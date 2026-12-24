package offers

import (
	"context"
	"fmt"
	"io"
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
	switch r.URL.Path {
	case "/robots.txt":
		body = "User-agent: *\nDisallow: /?q="
	case "/api/v3/stores":
		body = `{"data": [
			{"chain": "hemkop", "store_id": "1", "name": "Hemköp Torget", "city": "Lund", "available": true},
			{"chain": "hemkop", "store_id": "2", "name": "Hemköp Stängd", "city": null, "available": false},
			{"chain": "ica", "store_id": "3", "name": "ICA Hamnen", "city": "Malmö", "available": true}]}`
	case "/api/v3/prices":
		if r.URL.Query().Get("cursor") == "" {
			body = `{"next_cursor": "x", "data": [
				{"product_id": "a", "name": "Smör", "brand": "Gården", "amount": 500, "unit": "g", "price": 60, "offer_price": 45, "offer_normal_price": 60, "member_price": 45, "offer_label": "Max 2 köp", "offer_valid_until": "2026-12-27T22:59:59Z"},
				{"product_id": "b", "name": "Kaffe", "amount": 450, "unit": "g", "offer_price": 50, "offer_normal_price": null, "multi_price": 50, "multi_count": 2}]}`
		} else {
			body = `{"next_cursor": null, "data": [
				{"product_id": "c", "name": "Te", "offer_price": 20, "offer_label": "Gäller endast online"},
				{"product_id": "d", "name": "Gurka", "amount": null, "unit": null, "offer_price": 12.5, "offer_label": null}]}`
		}
	case "/api/v3/products":
		if r.URL.Query().Get("q") == "kampanj" {
			body = `{"data": [{"name": "Kampanj", "prices": {"regular": 45, "comparison": {"price": 90, "unit": "kg"}, "offer": {"normal_price": null}}}]}`
			break
		}
		body = `{"data": [
			{"name": "Smör 500g", "prices": {"regular": 45, "comparison": {"price": 90, "unit": "kg"}, "offer": {"normal_price": 60}}},
			{"name": "Bregott", "prices": {"regular": 50, "comparison": {"price": 100, "unit": "kg"}, "offer": null}},
			{"name": "Smör extrapris", "prices": {"regular": 30, "comparison": {"price": 60, "unit": "kg"}, "offer": {"normal_price": null}}},
			{"name": "Snöre", "prices": {"regular": 10, "comparison": {"price": 1, "unit": "m"}, "offer": null}},
			{"name": "Okänt", "prices": {"regular": 10, "comparison": null, "offer": null}}]}`
	}
	if r.URL.Path != "/robots.txt" {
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

func TestPrimatIsReadOnMondaysAndThursdays(t *testing.T) {
	for read, want := range map[string]string{
		"2026-12-21T09:00:00Z": "2026-12-21T10:00:00Z", // Monday, before eleven in Sweden
		"2026-12-21T10:00:00Z": "2026-12-24T10:00:00Z",
		"2026-12-24T12:00:00Z": "2026-12-28T10:00:00Z",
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

func startPrices(t *testing.T, s *primatSite) *Service {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	service := New(st, NewClient(s))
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
		if got := fmt.Sprint(ask()["smör"].Products); got != "[{Smör 500g 120 kg} {Bregott 100 kg}]" {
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

func TestPricesStayWithinTheDaysShare(t *testing.T) {
	synctest.Test(t, func(t *testing.T) { // starts at midnight UTC
		s := &primatSite{}
		service := startPrices(t, s)
		var names []string
		for i := range pricesPerDay + 5 {
			names = append(names, fmt.Sprint("vara ", i))
		}
		service.Prices(t.Context(), names)
		sleep(23 * time.Hour)
		if len(s.asked()) != pricesPerDay {
			t.Error("the first day:", len(s.asked()))
		}
		sleep(2 * time.Hour)
		if len(s.asked()) != pricesPerDay+5 {
			t.Error("the next day:", len(s.asked()))
		}
		s.refuse(429)
		service.Prices(t.Context(), []string{"en till"})
		sleep(retryFailed - time.Hour)
		service.Prices(t.Context(), []string{"två till"})
		sleep(time.Minute)
		if len(s.asked()) != 1 {
			t.Error("asked again after being refused:", s.asked())
		}
	})
}
