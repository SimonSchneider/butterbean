package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	*testing.T
	*Store
	path  string
	clock int64
}

func newFixture(t *testing.T) *fixture {
	path := filepath.Join(t.TempDir(), "test 1.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{T: t, Store: s, path: path, clock: time.Now().Add(-time.Second).UnixMilli()} // or edits would come after what the server does next
	t.Cleanup(func() { f.Store.Close() })
	return f
}

func (f *fixture) must(err error) {
	f.Helper()
	if err != nil {
		f.Fatal(err)
	}
}

func (f *fixture) wantErr(got, want error) {
	f.Helper()
	if !errors.Is(got, want) {
		f.Fatalf("got error %v, want %v", got, want)
	}
}

// device is a simplified web app: it remembers cursors and entities.
type device struct {
	f        *fixture
	user     string
	cursors  map[string]int64
	entities map[string]Entity
	scopes   map[string]ScopeState
}

func (f *fixture) user(name string) *device {
	f.Helper()
	u, err := f.UpsertUser(f.Context(), "https://id.example.com", name, name, name+"@example.com")
	f.must(err)
	return f.device(u.ID)
}

func (f *fixture) device(user string) *device {
	return &device{f: f, user: user, cursors: map[string]int64{}, entities: map[string]Entity{}}
}

func (f *fixture) op(typ, scope, id, fields string) Op {
	f.Helper()
	f.clock++
	op := Op{Type: typ, Scope: scope, ID: id, Stamp: fmt.Sprintf("%012x0000-testtest", f.clock)}
	f.must(json.Unmarshal([]byte(fields), &op.Fields))
	op.Create = scope == id && !strings.Contains(fields, "deleted")
	return op
}

func (d *device) sync(ops ...Op) []Rejection {
	d.f.Helper()
	var results []Rejection
	for {
		res, _, err := d.f.Sync(d.f.Context(), d.user, SyncRequest{Ops: ops, Cursors: d.cursors})
		d.f.must(err)
		results = append(results, res.Results...)
		d.cursors, d.scopes = map[string]int64{}, map[string]ScopeState{}
		for _, s := range res.Scopes {
			d.cursors[s.ID], d.scopes[s.ID] = s.Cursor, s
			if s.Reset {
				maps.DeleteFunc(d.entities, func(_ string, e Entity) bool { return e.Scope == s.ID })
			}
		}
		for _, e := range res.Changes {
			d.entities[e.ID] = e
		}
		maps.DeleteFunc(d.entities, func(_ string, e Entity) bool { _, ok := d.scopes[e.Scope]; return !ok })
		if !res.More {
			return results
		}
		ops = nil
	}
}

func (d *device) push(ops ...Op) {
	d.f.Helper()
	for i, r := range d.sync(ops...) {
		if r != Accepted {
			d.f.Fatalf("op %d (%s %s) was rejected: %s", i, ops[i].Type, ops[i].ID, r)
		}
	}
}

func (d *device) wantRejected(want Rejection, op Op) {
	d.f.Helper()
	if got := d.sync(op); got[0] != want {
		d.f.Fatalf("got %q, want %q for %s", got[0], want, mustJSON(op))
	}
}

func (d *device) want(ids ...string) {
	d.f.Helper()
	got := []string{}
	for id, e := range d.entities {
		if !isTrue(e.Fields["deleted"]) {
			got = append(got, id)
		}
	}
	slices.Sort(got)
	slices.Sort(ids)
	if !slices.Equal(got, ids) {
		d.f.Fatalf("got %v, want %v", got, ids)
	}
}

// join adds a user to a scope by way of an invitation.
func (f *fixture) join(owner, guest *device, scope string, role Role) {
	f.Helper()
	token, err := f.CreateInvite(f.Context(), owner.user, scope, role)
	f.must(err)
	_, _, err = f.AcceptInvite(f.Context(), guest.user, token)
	f.must(err)
}

func TestReopenKeepsData(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))
	f.must(f.Close())
	s, err := Open(f.path)
	f.must(err)
	f.Store = s
	fresh := f.device(a.user)
	fresh.sync()
	fresh.want("list-aaa")
}

func TestSyncMergesFields(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	phone := f.device(a.user)
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`), f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`))
	phone.sync()
	phone.want("list-aaa", "item-milk")

	// Both edit offline, and the older edits arrive last.
	older, check := f.op("listItem", "list-aaa", "item-milk", `{"name":"Soy milk"}`), f.op("listItem", "list-aaa", "item-milk", `{"checked":true}`)
	newer := f.op("listItem", "list-aaa", "item-milk", `{"name":"Oat milk"}`)
	a.push(newer)
	phone.push(older, check)
	a.sync()
	for name, d := range map[string]*device{"laptop": a, "phone": phone} {
		if got := mustJSON(d.entities["item-milk"].Fields); got != `{"checked":true,"name":"Oat milk"}` {
			t.Errorf("%s has %s", name, got)
		}
	}
}

func TestSyncIsIdempotent(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	ops := []Op{f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`), f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`)}
	a.push(ops...)
	before := a.cursors["list-aaa"]
	a.push(ops...)
	if a.cursors["list-aaa"] != before {
		t.Fatal("a retry counted as a change")
	}
}

func TestSyncPages(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	want := []string{}
	for l := range 3 {
		list := fmt.Sprintf("list-%04d", l)
		ops := []Op{f.op("list", list, list, `{"name":"Food"}`)}
		want = append(want, list)
		for i := range 450 {
			id := fmt.Sprintf("item-%d-%04d", l, i)
			ops = append(ops, f.op("listItem", list, id, `{"name":"x"}`))
			want = append(want, id)
		}
		a.push(ops...)
	}
	a.want(want...)
	fresh := f.device(a.user)
	fresh.sync()
	fresh.want(want...)
}

func TestDeletedEntities(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	phone := f.device(a.user)
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`), f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`))
	phone.sync()
	a.push(f.op("listItem", "list-aaa", "item-milk", `{"deleted":true}`))
	phone.sync()
	phone.want("list-aaa")
	fresh := f.device(a.user)
	fresh.sync()
	if _, ok := fresh.entities["item-milk"]; ok {
		t.Error("a new device was sent something deleted long ago")
	}
	a.push(f.op("listItem", "list-aaa", "item-milk", `{"deleted":false}`))
	fresh.sync()
	fresh.want("list-aaa", "item-milk")
}

func TestRejections(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`), f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`))
	b.push(f.op("list", "list-bbb", "list-bbb", `{"name":"Tools"}`))

	b.wantRejected(RejectedForbidden, f.op("listItem", "list-aaa", "item-milk", `{"name":"Poison"}`))
	b.wantRejected(RejectedForbidden, f.op("list", "list-aaa", "list-aaa", `{"name":"Mine now"}`))
	b.wantRejected(RejectedForbidden, f.op("listItem", "list-zzz", "item-new0", `{"name":"x"}`))
	b.wantRejected(RejectedConflict, f.op("listItem", "list-bbb", "item-milk", `{"name":"Stolen"}`))
	a.wantRejected(RejectedInvalid, f.op("nope", "list-aaa", "item-new0", `{"name":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("listItem", "list-aaa", "item-new0", `{"nope":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("listItem", "list-aaa", "list-aaa", `{"name":"x"}`))
	a.wantRejected(RejectedInvalid, f.op("list", "list-aaa", "item-new0", `{"name":"x"}`))
	unknown := f.op("list", "list-zzz", "list-zzz", `{"name":"x"}`)
	unknown.Create = false
	a.wantRejected(RejectedForbidden, unknown)
	bad := f.op("listItem", "list-aaa", "item-new0", `{"name":"x"}`)
	bad.Stamp = "zzz"
	a.wantRejected(RejectedInvalid, bad)

	// One bad op doesn't hold up the others.
	got := a.sync(bad, f.op("listItem", "list-aaa", "item-good", `{"name":"x"}`))
	if !slices.Equal(got, []Rejection{RejectedInvalid, Accepted}) {
		t.Fatal(got)
	}
	a.want("list-aaa", "item-milk", "item-good")
	if got := string(a.entities["item-milk"].Fields["name"]); got != `"Milk"` {
		t.Fatal("milk became", got)
	}
}

func TestFutureStampsAreBroughtBack(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))
	far := func(name string) Op {
		op := f.op("list", "list-aaa", "list-aaa", `{"name":"`+name+`"}`)
		op.Stamp = "0fffffffffff0000-testtest"
		return op
	}
	a.push(far("one"), far("two"))
	if got := string(a.entities["list-aaa"].Fields["name"]); got != `"two"` {
		t.Fatal("the later of two edits lost, got", got)
	}
	f.clock = time.Now().Add(time.Second).UnixMilli()
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"three"}`))
	if got := string(a.entities["list-aaa"].Fields["name"]); got != `"three"` {
		t.Fatal("a wrong clock blocks later edits, got", got)
	}
}

func TestSharingAndRevoking(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`), f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`),
		f.op("list", "list-priv", "list-priv", `{"name":"Secret"}`))
	b.sync()
	b.want()

	f.join(a, b, "list-aaa", Editor)
	b.push(f.op("listItem", "list-aaa", "item-eggs", `{"name":"Eggs"}`))
	b.want("list-aaa", "item-milk", "item-eggs")
	if n := b.scopes["list-aaa"].Members; n != 2 {
		t.Error("members:", n)
	}
	b.wantRejected(RejectedForbidden, f.op("list", "list-aaa", "list-aaa", `{"deleted":true}`))

	_, err := f.SetMemberRole(f.Context(), a.user, "list-aaa", b.user, Viewer)
	f.must(err)
	b.wantRejected(RejectedForbidden, f.op("listItem", "list-aaa", "item-eggs", `{"checked":true}`))
	b.want("list-aaa", "item-milk", "item-eggs")

	affected, err := f.RemoveMember(f.Context(), a.user, "list-aaa", b.user)
	f.must(err)
	if !slices.Contains(affected, b.user) || !slices.Contains(affected, a.user) {
		t.Error("not everyone is told about the change:", affected)
	}
	a.push(f.op("listItem", "list-aaa", "item-wine", `{"name":"Surprise"}`))
	b.sync()
	b.want()
	b.wantRejected(RejectedForbidden, f.op("listItem", "list-aaa", "item-eggs", `{"checked":true}`))

	// Getting access back brings everything, not just what is new.
	f.join(a, b, "list-aaa", Viewer)
	b.sync()
	b.want("list-aaa", "item-milk", "item-eggs", "item-wine")
}

func TestHouseholds(t *testing.T) {
	f := newFixture(t)
	a, b, c := f.user("anna"), f.user("bert"), f.user("cleo")
	a.push(f.op("household", "home-aaa", "home-aaa", `{"name":"Home"}`))
	list := f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`)
	list.Household = "home-aaa"
	a.push(list)
	f.join(a, b, "home-aaa", Editor)
	f.join(a, c, "home-aaa", Viewer)

	b.push(f.op("listItem", "list-aaa", "item-milk", `{"name":"Milk"}`))
	b.want("home-aaa", "list-aaa", "item-milk")
	if got := b.scopes["list-aaa"]; got.Role != Editor || got.Members != 3 || !slices.Equal(got.Households, []string{"home-aaa"}) {
		t.Errorf("bert sees %+v", got)
	}
	c.wantRejected(RejectedForbidden, f.op("listItem", "list-aaa", "item-milk", `{"checked":true}`))
	c.want("home-aaa", "list-aaa", "item-milk")

	// Leaving the household takes its lists along, except those shared directly.
	f.join(a, c, "list-aaa", Viewer)
	for _, d := range []*device{b, c} {
		_, err := f.RemoveMember(f.Context(), d.user, "home-aaa", d.user)
		f.must(err)
		d.sync()
	}
	b.want()
	c.want("list-aaa", "item-milk")

	// Sharing with a household you aren't in isn't possible, in either way.
	b.push(f.op("list", "list-bbb", "list-bbb", `{"name":"Tools"}`))
	_, err := f.ShareWithHousehold(f.Context(), b.user, "list-bbb", "home-aaa", Editor)
	f.wantErr(err, ErrNotFound)
	sneaky := f.op("list", "list-ccc", "list-ccc", `{"name":"Junk"}`)
	sneaky.Household = "home-aaa"
	b.push(sneaky)
	a.sync()
	a.want("home-aaa", "list-aaa", "item-milk")
	_, err = f.ShareWithHousehold(f.Context(), a.user, "home-aaa", "home-aaa", Editor)
	f.wantErr(err, ErrInvalid)

	_, err = f.UnshareWithHousehold(f.Context(), a.user, "list-aaa", "home-aaa")
	f.must(err)
	f.join(a, b, "home-aaa", Editor)
	b.sync()
	b.want("home-aaa", "list-bbb", "list-ccc")
}

func TestDeletingAScope(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("household", "home-aaa", "home-aaa", `{"name":"Home"}`))
	f.join(a, b, "home-aaa", Editor)
	list := f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`)
	list.Household = "home-aaa"
	a.push(list)
	b.sync()
	b.want("home-aaa", "list-aaa")

	_, affected, err := f.Sync(f.Context(), a.user, SyncRequest{Ops: []Op{f.op("household", "home-aaa", "home-aaa", `{"deleted":true}`)}})
	f.must(err)
	if !slices.Contains(affected, b.user) {
		t.Error("bert isn't told")
	}
	b.sync()
	b.want()
	a.sync()
	a.want("list-aaa") // its owner keeps the list
	a.wantRejected(RejectedForbidden, f.op("household", "home-aaa", "home-aaa", `{"name":"Back"}`))
}

func TestInvites(t *testing.T) {
	f := newFixture(t)
	ctx := f.Context()
	a, b, c := f.user("anna"), f.user("bert"), f.user("cleo")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))

	_, err := f.CreateInvite(ctx, b.user, "list-aaa", Editor)
	f.wantErr(err, ErrNotFound)
	token, err := f.CreateInvite(ctx, a.user, "list-aaa", Editor)
	f.must(err)
	p, err := f.PreviewInvite(ctx, token)
	f.must(err)
	if want := (InvitePreview{Scope: "list-aaa", Type: "list", Name: "Food", Role: Editor, InvitedBy: "anna"}); p != want {
		t.Errorf("got %+v", p)
	}
	// Opening your own link doesn't use it up or change your role.
	_, _, err = f.AcceptInvite(ctx, a.user, token)
	f.must(err)
	_, _, err = f.AcceptInvite(ctx, b.user, token)
	f.must(err)
	_, _, err = f.AcceptInvite(ctx, c.user, token)
	f.wantErr(err, ErrNotFound)
	_, err = f.CreateInvite(ctx, b.user, "list-aaa", Owner)
	f.wantErr(err, ErrForbidden)

	token, err = f.CreateInvite(ctx, a.user, "list-aaa", Editor)
	f.must(err)
	sharing, err := f.Sharing(ctx, a.user, "list-aaa")
	f.must(err)
	if len(sharing.Members) != 2 || len(sharing.Invites) != 1 {
		t.Fatalf("got %+v", sharing)
	}
	if s, err := f.Sharing(ctx, b.user, "list-aaa"); err != nil || len(s.Invites) != 0 {
		t.Errorf("an editor sees invites: %+v %v", s, err)
	}
	f.must(f.DeleteInvite(ctx, a.user, "list-aaa", sharing.Invites[0].ID))
	_, err = f.PreviewInvite(ctx, token)
	f.wantErr(err, ErrNotFound)

	token, err = f.CreateInvite(ctx, a.user, "list-aaa", Editor)
	f.must(err)
	f.now = func() time.Time { return time.Now().Add(inviteTTL + time.Second) }
	_, _, err = f.AcceptInvite(ctx, c.user, token)
	f.wantErr(err, ErrNotFound)
}

func TestInviteStopsWorkingWithItsMaker(t *testing.T) {
	f := newFixture(t)
	a, b, c := f.user("anna"), f.user("bert"), f.user("cleo")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))
	f.join(a, b, "list-aaa", Owner)
	token, err := f.CreateInvite(f.Context(), b.user, "list-aaa", Editor)
	f.must(err)
	_, err = f.RemoveMember(f.Context(), a.user, "list-aaa", b.user)
	f.must(err)
	_, _, err = f.AcceptInvite(f.Context(), c.user, token)
	f.wantErr(err, ErrNotFound)
}

func TestLastOwnerStays(t *testing.T) {
	f := newFixture(t)
	a, b := f.user("anna"), f.user("bert")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))
	f.join(a, b, "list-aaa", Editor)
	_, err := f.RemoveMember(f.Context(), a.user, "list-aaa", a.user)
	f.wantErr(err, ErrLastOwner)
	_, err = f.SetMemberRole(f.Context(), a.user, "list-aaa", a.user, Editor)
	f.wantErr(err, ErrLastOwner)
	_, err = f.SetMemberRole(f.Context(), a.user, "list-aaa", b.user, Owner)
	f.must(err)
	_, err = f.RemoveMember(f.Context(), a.user, "list-aaa", a.user)
	f.must(err)
}

func TestRestoredBackupResetsDevices(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	a.push(f.op("list", "list-aaa", "list-aaa", `{"name":"Food"}`))
	a.cursors["list-aaa"] = 1000
	a.entities["item-gone"] = Entity{ID: "item-gone", Scope: "list-aaa"}
	a.sync()
	a.want("list-aaa")
}

func TestSessions(t *testing.T) {
	f := newFixture(t)
	a := f.user("anna")
	token, err := f.CreateSession(f.Context(), a.user, time.Hour)
	f.must(err)
	u, _, err := f.Session(f.Context(), token)
	f.must(err)
	if u.ID != a.user || u.Name != "anna" {
		t.Fatalf("got %+v", u)
	}
	_, _, err = f.Session(f.Context(), strings.ToLower(token))
	f.wantErr(err, ErrNotFound)
	f.now = func() time.Time { return time.Now().Add(2 * time.Hour) }
	_, _, err = f.Session(f.Context(), token)
	f.wantErr(err, ErrNotFound)
	f.now = time.Now
	f.must(f.DeleteSession(f.Context(), token))
	_, _, err = f.Session(f.Context(), token)
	f.wantErr(err, ErrNotFound)
}

func TestRestoreWithReusedSequence(t *testing.T) {
	f := newFixture(t)
	d := f.user("shopper")
	const list = "list-list-1"
	d.push(f.op("list", list, list, `{"name":"Groceries"}`))
	backup := t.TempDir() + "/snapshot.db"
	f.must(Backup(f.Context(), f.path, backup))
	d.push(f.op("listItem", list, "item-coffee", `{"name":"Coffee"}`))
	other := f.device(d.user)
	other.sync()
	f.must(f.Store.Close())
	restored, err := Open(backup)
	f.must(err)
	f.Store = restored
	// A different device makes the first change after the restore.
	fresh := f.device(d.user)
	fresh.push(f.op("listItem", list, "item-butter", `{"name":"Butter"}`))
	fresh.want(list, "item-butter")
	d.sync()
	d.sync()
	d.want(list, "item-butter")
	// Also cover a server that has moved past the stale cursor. A device
	// carrying an unsent local change should keep it while rebuilding its view.
	fresh.push(f.op("listItem", list, "item-salt", `{"name":"Salt"}`))
	other.push(f.op("listItem", list, "item-milk", `{"name":"Milk"}`))
	other.want(list, "item-butter", "item-salt", "item-milk")
	fresh.sync()
	fresh.want(list, "item-butter", "item-salt", "item-milk")
}

func TestSyncCursorsAreOpaqueAndReusable(t *testing.T) {
	f := newFixture(t)
	d := f.user("shopper")
	const list = "list-list-1"
	d.push(f.op("list", list, list, `{"name":"Groceries"}`))
	cursor := d.cursors[list]
	if cursor < 1<<52 || cursor >= 1<<53 {
		t.Fatalf("cursor %d is outside the safe range", cursor)
	}
	again, _, err := f.Sync(f.Context(), d.user, SyncRequest{Cursors: d.cursors})
	f.must(err)
	if len(again.Changes) != 0 || again.Scopes[0].Reset || again.Scopes[0].Cursor != cursor {
		t.Fatalf("an unchanged list sent a new snapshot: %+v", again)
	}
	// Before the upgrade this device would have the raw sequence number 1.
	d.cursors[list] = 1
	d.entities["item-gone"] = Entity{ID: "item-gone", Scope: list}
	d.sync()
	d.want(list)
	if !d.scopes[list].Reset {
		t.Error("an unrecognized old cursor needs a full snapshot")
	}
	// An old cursor can be discarded safely once new changes arrive.
	f.now = func() time.Time { return time.Now().Add(91 * 24 * time.Hour) }
	other := f.device(d.user)
	other.push(f.op("listItem", list, "item-salt", `{"name":"Salt"}`))
	d.sync()
	d.want(list, "item-salt")
	if !d.scopes[list].Reset {
		t.Error("an expired cursor needs a full snapshot")
	}
}
