package store

import (
	"testing"
	"time"
)

func TestPasskeyChallengesAndLinksExpire(t *testing.T) {
	f := newFixture(t)
	anna := f.user("anna")
	now := time.Now()
	f.now = func() time.Time { return now }

	challenge, _, err := f.CreateChallenge(f.Context(), Challenge{Purpose: ForMyself, User: User{ID: anna.user}})
	f.must(err)
	signIn, _, err := f.CreateChallenge(f.Context(), Challenge{Purpose: SignIn})
	f.must(err)
	now = now.Add(challengeTTL)
	_, err = f.AddPasskey(f.Context(), challenge, anna.user, Passkey{ID: "key", PublicKey: []byte{1}}, time.Hour)
	f.wantErr(err, ErrNotFound)
	_, err = f.TakeSignIn(f.Context(), signIn, "key")
	f.wantErr(err, ErrNotFound)

	token, err := f.CreatePasskeyLink(f.Context(), anna.user, time.Minute)
	f.must(err)
	u, err := f.PasskeyLink(f.Context(), token)
	f.must(err)
	if u.ID != anna.user {
		t.Errorf("got %+v", u)
	}
	now = now.Add(time.Minute)
	_, err = f.PasskeyLink(f.Context(), token)
	f.wantErr(err, ErrNotFound)
}

func TestPasskeyChallengesAreForOnePurpose(t *testing.T) {
	f := newFixture(t)
	f.user("anna")
	signIn, _, err := f.CreateChallenge(f.Context(), Challenge{Purpose: SignIn})
	f.must(err)
	// Signing in has no user, and neither does a device that's signed out.
	_, err = f.AddPasskey(f.Context(), signIn, "", Passkey{ID: "key", PublicKey: []byte{1}}, time.Hour)
	f.wantErr(err, ErrNotFound)
}

func TestFindUsers(t *testing.T) {
	f := newFixture(t)
	anna := f.user("Anna")
	f.user("Bert")
	for _, who := range []string{"anna", "ANNA@example.com", anna.user} {
		got, err := f.FindUsers(f.Context(), who)
		f.must(err)
		if len(got) != 1 || got[0].ID != anna.user {
			t.Errorf("%s: got %+v", who, got)
		}
	}
}
