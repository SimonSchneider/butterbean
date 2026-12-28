package offers

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/simonschneider/butterbean/internal/store"
)

// primatSite answers in the shape that Primat's OpenAPI contract describes.
// The products and prices are made up.
type primatSite struct {
	mu     sync.Mutex
	log    []string
	status int
	rows   int // answered since midnight
	day    int
	note   string // on the first page of prices
}

func (s *primatSite) setNote(note string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.note = note
}

// refuse makes the site answer with a status from now on, with a fresh log.
func (s *primatSite) refuse(status int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.status, s.log = status, nil
}

func (s *primatSite) asked() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.log)
}

func (s *primatSite) RoundTrip(r *http.Request) (*http.Response, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	status, body := 200, "{}"
	if today := time.Now().UTC().YearDay(); today != s.day {
		s.day, s.rows = today, 0
	}
	switch r.URL.Path {
	case "/api/v3/me":
		body = fmt.Sprintf(`{"plan": {"rows_per_day": 2000, "rows_left_today": %d}}`, 2000-s.rows)
	case "/robots.txt":
		body = "User-agent: *\nDisallow: /?q="
	case "/api/v3/stores":
		body = `{"data": [
			{"chain": "hemkop", "store_id": "1", "name": "Hemköp Torget", "city": "Lund", "available": true},
			{"chain": "hemkop", "store_id": "2", "name": "Hemköp Stängd", "city": null, "available": false},
			{"chain": "ica", "store_id": "3", "name": "ICA Hamnen", "city": "Malmö", "available": true}]}`
	case "/api/v3/prices":
		if r.URL.Query().Get("cursor") == "" {
			body = fmt.Sprintf(`{"note": %q, `, s.note) + `"next_cursor": "x", "data": [
				{"product_id": "a", "name": "Smör", "brand": "Gården", "amount": 500, "unit": "g", "price": 60, "offer_price": 45, "offer_normal_price": 60, "member_price": 45, "offer_label": "Max 2 köp", "offer_valid_until": "2026-12-27T22:59:59Z"},
				{"product_id": "b", "name": "Kaffe", "amount": 450, "unit": "g", "offer_price": 50, "offer_normal_price": null, "multi_price": 50, "multi_count": 2}]}`
		} else {
			body = `{"next_cursor": null, "data": [
				{"product_id": "c", "name": "Te", "offer_price": 20, "offer_label": "Gäller endast online"},
				{"product_id": "d", "name": "Gurka", "amount": null, "unit": null, "offer_price": 12.5, "offer_label": null}]}`
		}
	case "/api/v3/products":
		s.rows += productRows
		if r.URL.Query().Get("q") == "kampanj" {
			body = `{"data": [{"name": "Kampanj", "prices": {"regular": 45, "comparison": {"price": 90, "unit": "kg"}, "offer": {"normal_price": null}}}]}`
			break
		}
		body = `{"data": [
			{"name": "Smör 500g", "prices": {"regular": 45, "comparison": {"price": 90, "unit": "kg"}, "offer": {"normal_price": 60}}},
			{"name": "Bregott", "amount": 500, "unit": "g", "prices": {"regular": 50, "comparison": {"price": 100, "unit": "kg"}, "offer": null}},
			{"name": "Smör extrapris", "prices": {"regular": 30, "comparison": {"price": 60, "unit": "kg"}, "offer": {"normal_price": null}}},
			{"name": "Smör i burk 125g", "amount": 79, "unit": "g", "prices": {"regular": 20, "comparison": {"price": 430.63, "unit": "kg"}, "offer": {"normal_price": 34.02}}},
			{"name": "Smör i bit", "amount": 500, "unit": "g", "sold_by_weight": true, "prices": {"regular": 50, "comparison": {"price": 100, "unit": "kg"}, "offer": null}},
			{"name": "Snöre", "prices": {"regular": 10, "comparison": {"price": 1, "unit": "m"}, "offer": null}},
			{"name": "Okänt", "prices": {"regular": 10, "comparison": null, "offer": null}}]}`
	}
	if r.URL.Path != "/robots.txt" && r.URL.Path != "/api/v3/me" {
		s.log = append(s.log, r.URL.Path+"?"+r.URL.RawQuery)
		if s.status != 0 {
			status = s.status
		}
		if r.Header.Get("Authorization") != "Bearer key" {
			status = 401
		}
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Request: r, Header: http.Header{}}, nil
}

func TestPrimatOffers(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		c := NewClient(&primatSite{})
		p := PrimatChains("key")[0]
		branches, err := p.Branches(t.Context(), c)
		if err != nil || fmt.Sprint(branches) != "[{1 Hemköp Torget Lund}]" {
			t.Error(branches, err)
		}
		got, err := p.Offers(t.Context(), c, "1")
		if err != nil {
			t.Fatal(err)
		}
		want := []Offer{
			{ID: "a", Name: "Smör", Brand: "Gården", Size: "500 g", Deal: "45 kr/st", Price: 45, Count: 1, Unit: "st", Compare: 90, ComparePer: "kg", Regular: 60, Member: true, Limit: "Max 2 köp", To: "2026-12-27"},
			{ID: "b", Name: "Kaffe", Size: "450 g", Deal: "2 för 100 kr", Price: 100, Count: 2, Unit: "st", Compare: 111.11, ComparePer: "kg"},
			{ID: "d", Name: "Gurka", Deal: "12,50 kr/st", Price: 12.5, Count: 1, Unit: "st"},
		}
		if fmt.Sprintf("%+v", got) != fmt.Sprintf("%+v", want) {
			t.Errorf("got  %+v\nwant %+v", got, want)
		}
	})
}

// The rows have the shape and the numbers of real ones, with other products.
func TestPrimatDeals(t *testing.T) {
	for row, want := range map[string]Offer{
		`{"amount": 100, "unit": "g", "member_price": 15, "multi_price": 19.5, "multi_count": 2, "offer_price": 15, "offer_normal_price": 25, "offer_label": "Klubbpris, 15,00, Max 3 köp"}`: {Deal: "15 kr/st", Price: 15, Count: 1, Unit: "st", Member: true, Limit: "Max 3 köp", Size: "100 g", Compare: 150, ComparePer: "kg", Regular: 25},
		`{"amount": 500, "unit": "g", "price": 16.04, "member_multi_price": 12.5, "member_multi_count": 2, "offer_price": 12.5, "offer_normal_price": 16.04}`:                                {Deal: "2 för 25 kr", Price: 25, Count: 2, Unit: "st", Member: true, Size: "500 g", Compare: 25, ComparePer: "kg", Regular: 16.04},
		`{"amount": 275, "unit": "g", "price": 22.28, "multi_price": 16, "multi_count": 2, "offer_price": 16, "offer_normal_price": 20.63, "category": "Skafferi > Majonnäs"}`:               {Deal: "2 för 32 kr", Price: 32, Count: 2, Unit: "st", Size: "275 g", Compare: 58.18, ComparePer: "kg", Regular: 20.63, Category: "Skafferi"},
		`{"amount": 160, "unit": "g", "sold_by_weight": true, "offer_price": 4, "offer_normal_price": 6.4, "offer_label": "25 kr/kg"}`:                                                       {Deal: "25 kr/kg", Price: 25, Count: 1, Unit: "kg", Compare: 25, ComparePer: "kg", Regular: 40},
	} {
		var r primatRow
		if err := json.Unmarshal([]byte(row), &r); err != nil {
			t.Fatal(err)
		}
		r.ID, r.Name = "x", "X"
		want.ID, want.Name = "x", "X"
		if got, ok := r.offer(); !ok || got != want {
			t.Errorf("%s\ngot  %+v\nwant %+v", row, got, want)
		}
	}
}

func TestPrimatIsReadOnMondaysAndThursdays(t *testing.T) {
	for read, want := range map[string]string{
		"2026-12-21T09:00:00Z": "2026-12-21T10:00:00Z", // Monday, before eleven in Sweden
		"2026-12-21T10:00:00Z": "2026-12-24T10:00:00Z",
		"2026-12-24T12:00:00Z": "2026-12-28T05:00:00Z", // when last week's offers are over
	} {
		at, _ := time.Parse(time.RFC3339, read)
		if got := (Primat{}).Due(at).UTC().Format(time.RFC3339); got != want {
			t.Errorf("read %s: got %s, want %s", read, got, want)
		}
	}
}

// sleep lets everything that is due by then finish.
func sleep(d time.Duration) {
	time.Sleep(d)
	synctest.Wait()
}

func startPrices(t *testing.T, s *primatSite, sources ...Source) *Service {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	service := New(st, NewClient(s), sources...)
	service.ReadPrices("key")
	done := make(chan struct{})
	go func() { service.Run(ctx); close(done) }()
	t.Cleanup(func() { stop(); <-done; st.Close() })
	return service
}

func TestPricesAreKeptForMonths(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &primatSite{}
		service := startPrices(t, s)
		ask := func() map[string]Prices {
			t.Helper()
			got, err := service.Prices(t.Context(), []string{"smör", "../<b>"})
			if err != nil {
				t.Fatal(err)
			}
			return got
		}
		if got := ask(); len(got) != 0 {
			t.Error(got)
		}
		sleep(time.Minute)
		if got := fmt.Sprint(ask()["smör"].Products); got != "[{Smör 500g 120 kg 0 0} {Bregott 100 kg 50 500} {Smör i burk 125g 462.94 kg 34.02 125} {Smör i bit 100 kg 0 0}]" {
			t.Error(got)
		}
		sleep(pricesLife - time.Hour)
		ask()
		sleep(time.Minute)
		if len(s.asked()) != 1 {
			t.Error("asked again too soon:", s.asked())
		}
		sleep(time.Hour)
		if len(ask()) != 1 {
			t.Error("old prices should stay until there are new ones")
		}
		sleep(time.Minute)
		if len(s.asked()) != 2 {
			t.Error("old prices weren't read again:", s.asked())
		}
	})
}

func TestPricesAreFromChosenStores(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &primatSite{}
		service := startPrices(t, s, PrimatChains("key")...)
		user, err := service.store.UpsertUser(t.Context(), "https://id.example.com", "anna", "Anna", "anna@example.com")
		if err != nil {
			t.Fatal(err)
		}
		op := func(n int, typ, id, chain, branch string) store.Op {
			fields := map[string]json.RawMessage{"name": json.RawMessage(`"x"`)}
			if chain != "" {
				fields["chain"], fields["branch"] = json.RawMessage(`"`+chain+`"`), json.RawMessage(`"`+branch+`"`)
			}
			return store.Op{Type: typ, ID: id, Scope: "list-aaa", Fields: fields, Stamp: fmt.Sprintf("%012x0000-testtest", n), Create: typ == "list"}
		}
		res, _, err := service.store.Sync(t.Context(), user.ID, store.SyncRequest{Ops: []store.Op{
			op(1, "list", "list-aaa", "", ""),
			op(2, "shop", "shop-aaa", "hemkop", "1"),
			op(3, "shop", "shop-bbb", "ica", "made up"),
		}})
		if err != nil || fmt.Sprintf("%q", res.Results) != `["" "" ""]` {
			t.Fatal(res.Results, err)
		}
		sleep(checkEvery + time.Minute) // reads the branches
		if _, err := service.Prices(t.Context(), []string{"smör"}); err != nil {
			t.Fatal(err)
		}
		sleep(time.Minute)
		log := s.asked()
		if last := log[len(log)-1]; last != "/api/v3/products?limit=10&q=sm%C3%B6r&stores=hemkop%3A1" {
			t.Error(last)
		}
	})
}

func TestCampaignPricesArentKeptAsOrdinary(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &primatSite{}
		service := startPrices(t, s)
		for range 2 {
			if got, err := service.Prices(t.Context(), []string{"kampanj"}); err != nil || len(got) != 0 {
				t.Error(got, err)
			}
			sleep(retryRefused + time.Hour)
		}
		if len(s.asked()) != 2 {
			t.Error("should try again the next day:", s.asked())
		}
	})
}

func TestPricesUseWhatOffersLeave(t *testing.T) {
	synctest.Test(t, func(t *testing.T) { // starts at midnight UTC
		s := &primatSite{}
		service := startPrices(t, s)
		var names []string
		for i := range 200 {
			names = append(names, fmt.Sprint("vara ", i))
		}
		service.Prices(t.Context(), names)
		sleep(23 * time.Hour)
		// It stops somewhere in the last two names' worth above the spare rows.
		first := len(s.asked())
		if rows := first * productRows; rows > 2000-spareRows || rows < 2000-spareRows-2*rowsPerName {
			t.Error("rows on the first day:", rows)
		}
		if !strings.Contains(s.asked()[0], "vara+0") {
			t.Error("not in the order asked for:", s.asked()[0])
		}
		sleep(3 * time.Hour)
		if len(s.asked()) != len(names) {
			t.Error("the next day:", len(s.asked()))
		}
		s.refuse(429)
		service.Prices(t.Context(), []string{"en till"})
		sleep(retryFailed - time.Hour)
		service.Prices(t.Context(), []string{"två till"})
		sleep(time.Minute)
		if len(s.asked()) > 1 {
			t.Error("asked again after being refused:", s.asked())
		}
	})
}

// choose puts a store on somebody's list.
func choose(t *testing.T, st *store.Store, chain, branch string) {
	t.Helper()
	user, err := st.UpsertUser(t.Context(), "https://id.example.com", "anna", "Anna", "anna@example.com")
	if err != nil {
		t.Fatal(err)
	}
	fields := map[string]json.RawMessage{"name": json.RawMessage(`"x"`)}
	for k, v := range map[string]string{"chain": chain, "branch": branch} {
		fields[k], _ = json.Marshal(v)
	}
	if _, _, err := st.Sync(t.Context(), user.ID, store.SyncRequest{Ops: []store.Op{
		{Type: "list", ID: "list-aaa", Scope: "list-aaa", Fields: map[string]json.RawMessage{"name": json.RawMessage(`"x"`)}, Stamp: "0000000000010000-testtest", Create: true},
		{Type: "shop", ID: "shop-aaa", Scope: "list-aaa", Fields: fields, Stamp: "0000000000020000-testtest"},
	}}); err != nil {
		t.Fatal(err)
	}
}

func TestRowsAreKeptForOffers(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	service := New(st, NewClient(&primatSite{}), PrimatChains("key")...)
	choose(t, st, "ica", "3")
	check := func(at string, want int) {
		t.Helper()
		now, _ := time.Parse(time.RFC3339, at)
		if got, err := service.rowsForOffers(t.Context(), now); err != nil || got != want {
			t.Error(at, got, err)
		}
	}
	check("2026-12-24T06:00:00Z", unknownOffers)
	read, _ := time.Parse(time.RFC3339, "2026-12-21T12:00:00Z") // a Monday
	if err := st.SaveFeed(t.Context(), "ica", "3", json.RawMessage(`[{}, {}, {}, {}]`), read); err != nil {
		t.Fatal(err)
	}
	check("2026-12-22T06:00:00Z", 0)
	check("2026-12-24T06:00:00Z", 5+primatPage)
	check("2026-12-28T04:00:00Z", 2*(5+primatPage)) // a Monday, with two readings to come
	check("2026-12-28T08:00:00Z", 2*(5+primatPage))
	check("2026-12-28T10:30:00Z", 5+primatPage)
}

func TestNewOffersAreReadOnMondayMorning(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &primatSite{note: "Hemköp's prices for the day are still to come"}
		service := startPrices(t, s, PrimatChains("key")[0])
		choose(t, service.store, "hemkop", "1")
		read := func() (n int) { // so far
			for _, r := range s.asked() {
				if strings.HasPrefix(r, "/api/v3/prices") && !strings.Contains(r, "limit=1&") && !strings.Contains(r, "cursor") {
					n++
				}
			}
			return n
		}
		// The clock starts on a Saturday at 01:00 in Sweden. A store without
		// any offers is read at once, whatever the note says.
		sleep(time.Hour)
		if n := read(); n != 1 {
			t.Fatal("first reading:", n)
		}
		sleep(2*24*time.Hour + 5*time.Hour + 30*time.Minute) // Monday 07:30
		if n := read(); n != 1 {
			t.Error("read last week's offers again:", n)
		}
		s.setNote("")
		sleep(30 * time.Minute)
		if n := read(); n != 2 {
			t.Error("not read once they were there:", n)
		}
		s.setNote("Another store has gone quiet")
		sleep(2 * time.Hour) // 10:00
		if n := read(); n != 2 {
			t.Error("read again too early:", n)
		}
		sleep(2 * time.Hour)
		if n := read(); n != 3 {
			t.Error("not read when complete:", n)
		}
	})
}

func TestTinsArePricedByTheSizeInTheirName(t *testing.T) {
	for _, c := range []struct {
		name   string
		amount float64
		unit   string
		want   float64
	}{
		{"Ansjovis 125g", 79, "g", 0.632},
		{"ICA Ansjovis 100g", 65, "g", 0.65},
		{"Köttbullar 1kg", 1000, "g", 1},
		{"Tonfisk 3x80g", 240, "g", 1},
		{"Olivolja 5dl", 460, "g", 1},
		{"Proteinbar 55g", 1, "st", 1},
		{"Godis 100g", 10, "g", 1}, // too little to be true
		{"Ansjovis", 79, "g", 1},
	} {
		if got := drained(c.name, c.amount, c.unit); math.Abs(got-c.want) > 0.001 {
			t.Error(c.name, got)
		}
	}
}

func TestStepsReadPrices(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer st.Close()
		s := &primatSite{}
		service := New(st, NewClient(s))
		service.ReadPrices("key")
		asked := 0
		service.Asked = func() { asked++ }
		var names []string
		for i := range pricesPerStep + 1 {
			names = append(names, fmt.Sprint("vara ", i))
		}
		service.Prices(t.Context(), names)
		if asked != 1 {
			t.Error("asked", asked)
		}
		if !service.Step(t.Context()) || service.Step(t.Context()) {
			t.Error("should take two steps")
		}
		if got, err := service.Prices(t.Context(), names); err != nil || len(got) != len(names) {
			t.Error(got, err)
		}
		s.asked()
		s.refuse(429)
		service.Prices(t.Context(), []string{"ost"})
		for range 3 {
			service.Step(t.Context())
			sleep(CheckEvery)
		}
		if n := len(s.asked()); n > 1 {
			t.Error("asked again after being refused:", n)
		}
	})
}
