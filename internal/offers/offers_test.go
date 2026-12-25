package offers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/simonschneider/butterbean/internal/store"
)

func TestRobots(t *testing.T) {
	r := parseRobots(`
User-agent: Googlebot
Disallow: /

User-agent: *
Disallow: /kassa   # checkout
Disallow: /*?sort=
Allow: /kassa/info$
Crawl-delay: 10
Visit-time: 0400-0845
Sitemap: https://example.com/sitemap.xml
`, robotsName)
	for path, want := range map[string]bool{"/": true, "/kassa/1": false, "/kassa/info": true, "/kassa/info/x": false, "/a?sort=b": false, "/a?q=b": true} {
		if r.allows(path) != want {
			t.Errorf("%s: want %v", path, want)
		}
	}
	if r.delay != 10*time.Second {
		t.Error(r.delay)
	}
	for clock, want := range map[string]bool{"03:59": false, "04:00": true, "08:44": true, "08:45": false} {
		at, _ := time.Parse("15:04", clock)
		if r.open(at) != want {
			t.Errorf("%s: want %v", clock, want)
		}
	}
	if own := parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: other\nUser-agent: MealPlanner\nDisallow: /a", robotsName); !own.allows("/b") || own.allows("/a") {
		t.Error("the group with our name should win")
	}
}

// site is a pretend website. It isn't modelled on a real one.
type site struct {
	robots string
	status int
	log    []string
}

func (s *site) RoundTrip(r *http.Request) (*http.Response, error) {
	s.log = append(s.log, time.Now().UTC().Format("15:04:05 ")+r.URL.Path)
	status, body := s.status, "ok"
	if r.URL.Path == "/robots.txt" {
		status, body = 200, s.robots
	}
	return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Request: r, Header: http.Header{}}, nil
}

type fake struct{ empty atomic.Bool }

func (*fake) Chain() string { return "hemkop" }

func (*fake) Branches(ctx context.Context, c *Client) ([]Branch, error) {
	_, err := c.Get(ctx, "https://shop.example/branches")
	return []Branch{{"1", "One", "Lund"}, {"2", "Two", "Malmö"}}, err
}

func (f *fake) Offers(ctx context.Context, c *Client, branch string) ([]Offer, error) {
	_, err := c.Get(ctx, "https://shop.example/offers/"+branch)
	if f.empty.Load() {
		return nil, err
	}
	return []Offer{{ID: "a", Name: "Smör", Deal: "45 kr"}}, err
}

func start(t *testing.T, s *site) (*Service, *fake) {
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(t.Context())
	src := &fake{}
	service := New(st, NewClient(s), src)
	done := make(chan struct{})
	go func() { service.Run(ctx); close(done) }()
	t.Cleanup(func() { stop(); <-done; st.Close() })
	return service, src
}

func TestReadsPolitelyAndOnlyWhatIsUsed(t *testing.T) {
	synctest.Test(t, func(t *testing.T) { // starts at midnight UTC
		s := &site{status: 200, robots: "User-agent: *\nCrawl-delay: 10\nVisit-time: 0400-0845"}
		service, _ := start(t, s)
		time.Sleep(time.Hour)
		if len(s.log) != 0 {
			t.Error("read what nobody asked for:", s.log)
		}
		if got, err := service.Branches(t.Context(), "hemkop"); err != nil || len(got) != 0 {
			t.Error(got, err)
		}
		time.Sleep(4 * time.Hour)
		if _, err := service.Offers(t.Context(), "hemkop", "../kassa"); !errors.Is(err, store.ErrNotFound) {
			t.Error("unknown branch:", err)
		}
		if _, err := service.Offers(t.Context(), "nope", "1"); !errors.Is(err, store.ErrNotFound) {
			t.Error("unknown chain:", err)
		}
		if got, err := service.Offers(t.Context(), "hemkop", "2"); err != nil || got.FetchedAt != nil {
			t.Error(got, err)
		}
		time.Sleep(time.Minute)
		if got, err := service.Offers(t.Context(), "hemkop", "2"); err != nil || got.FetchedAt == nil || len(got.Offers) != 1 {
			t.Error(got, err)
		}
		want := "[01:00:00 /robots.txt 04:00:10 /branches 05:00:00 /offers/2]"
		if got := fmt.Sprint(s.log); got != want {
			t.Errorf("got  %s\nwant %s", got, want)
		}
	})
}

func TestKeepsOldOffersWhenTheWebsiteChangesOrRefuses(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &site{status: 200}
		service, src := start(t, s)
		service.Branches(t.Context(), "hemkop")
		time.Sleep(time.Minute)
		if err := service.store.SaveFeed(t.Context(), "hemkop", "1", []byte(`[{"id":"a","name":"Smör","deal":"45 kr"}]`), time.Now().Add(-offersLife)); err != nil {
			t.Fatal(err)
		}
		service.mu.Lock()
		service.wanted[[2]string{"hemkop", "1"}] = true
		service.mu.Unlock()
		src.empty.Store(true)
		time.Sleep(checkEvery)
		got, err := service.Offers(t.Context(), "hemkop", "1")
		if err != nil || len(got.Offers) != 1 || !got.Failing {
			t.Fatal(got, err)
		}
		s.status, s.log = 403, nil
		time.Sleep(retryFailed + retryRefused + time.Hour)
		if len(s.log) > 4 {
			t.Error("asked too often after being refused:", s.log)
		}
	})
}

func TestStepsReadWhatWasAskedFor(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatal(err)
		}
		defer st.Close()
		s := &site{status: 200}
		service := New(st, NewClient(s), &fake{})
		asked := 0
		service.Asked = func() { asked++ }
		step := func(want bool) {
			t.Helper()
			if service.Step(t.Context()) != want {
				t.Error("more to do:", !want)
			}
		}
		step(false)
		if len(s.log) != 0 || asked != 0 {
			t.Error("read what nobody asked for:", s.log)
		}
		service.Branches(t.Context(), "hemkop")
		if asked != 1 {
			t.Error("the host doesn't know about the question")
		}
		step(true)
		step(false)
		service.Offers(t.Context(), "hemkop", "1")
		service.Offers(t.Context(), "hemkop", "2")
		step(true)
		step(true)
		step(false)
		if got, err := service.Offers(t.Context(), "hemkop", "2"); err != nil || len(got.Offers) != 1 || asked != 3 {
			t.Error(got, asked, err)
		}
	})
}
