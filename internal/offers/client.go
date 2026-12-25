package offers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/simonschneider/butterbean/internal/outbound"
)

const (
	// robotsName is what a robots.txt would call us.
	robotsName = "mealplanner"
	userAgent  = "Mozilla/5.0 (compatible; MealPlanner; reads weekly offers once a day)"

	minDelay   = 3 * time.Second
	maxDelay   = time.Minute
	robotsLife = 24 * time.Hour
	maxBody    = 20 << 20
)

// ErrRefused means that a website doesn't want us there. Nothing in this
// package tries to get around that.
var ErrRefused = errors.New("the website refuses automated visits")

// ErrClosed means that robots.txt asks to come back at another time of day.
var ErrClosed = errors.New("the website asks for visits at another time")

// Client fetches pages the way websites ask for: it obeys robots.txt,
// including its delays and visiting hours, and makes one request at a time.
type Client struct {
	http  *http.Client
	mu    sync.Mutex
	hosts map[string]*host
}

type host struct {
	busy     chan struct{} // full during a request
	last     time.Time
	rules    robots
	rulesAge time.Time
}

// NewClient returns a client. A nil transport is the default one.
func NewClient(transport http.RoundTripper) *Client {
	if transport == nil {
		transport = outbound.Default()
	}
	return &Client{hosts: map[string]*host{}, http: &http.Client{
		Timeout:   30 * time.Second,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			// The rules were checked for the first address. Another host has
			// rules of its own.
			if len(via) > 3 || req.URL.Host != via[0].URL.Host || req.URL.Scheme != via[0].URL.Scheme {
				return fmt.Errorf("unexpected redirect to %s", req.URL)
			}
			return nil
		},
	}}
}

// Get fetches a page, with any number of extra headers given as name, value.
func (c *Client) Get(ctx context.Context, address string, headers ...string) ([]byte, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	h := c.hosts[u.Host]
	if h == nil {
		h = &host{busy: make(chan struct{}, 1)}
		c.hosts[u.Host] = h
	}
	c.mu.Unlock()
	select {
	case h.busy <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-h.busy }()

	if h.rulesAge.IsZero() || time.Since(h.rulesAge) > robotsLife {
		if err := c.readRobots(ctx, h, u); err != nil {
			return nil, err
		}
	}
	if !h.rules.allows(u.RequestURI()) {
		return nil, fmt.Errorf("%w: robots.txt disallows %s", ErrRefused, u.Path)
	}
	if err := h.wait(ctx); err != nil {
		return nil, err
	}
	if !h.rules.open(time.Now()) {
		return nil, ErrClosed
	}
	status, body, err := c.do(ctx, h, u.String(), headers...)
	switch {
	case err != nil:
		return nil, err
	case status == http.StatusUnauthorized, status == http.StatusForbidden, status == http.StatusTooManyRequests:
		return nil, fmt.Errorf("%w: %s answers %d", ErrRefused, u.Host, status)
	case status != http.StatusOK:
		return nil, fmt.Errorf("%s answers %d", u, status)
	}
	return body, nil
}

func (c *Client) readRobots(ctx context.Context, h *host, u *url.URL) error {
	if err := h.wait(ctx); err != nil {
		return err
	}
	status, body, err := c.do(ctx, h, u.Scheme+"://"+u.Host+"/robots.txt")
	switch {
	case err != nil:
		return fmt.Errorf("robots.txt: %w", err)
	case status == http.StatusOK:
		h.rules = parseRobots(string(body), robotsName)
	case status == http.StatusNotFound || status == http.StatusGone:
		h.rules = robots{}
	default:
		return fmt.Errorf("%w: robots.txt answers %d", ErrRefused, status)
	}
	h.rulesAge = time.Now()
	return nil
}

func (h *host) wait(ctx context.Context) error {
	if h.last.IsZero() {
		return nil
	}
	t := time.NewTimer(time.Until(h.last.Add(min(max(h.rules.delay, minDelay), maxDelay))))
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

func (c *Client) do(ctx context.Context, h *host, address string, headers ...string) (int, []byte, error) {
	defer func() { h.last = time.Now() }()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept-Language", "sv")
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := c.http.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, maxBody+1))
	if err == nil && len(body) > maxBody {
		err = fmt.Errorf("%s is too large", address)
	}
	return res.StatusCode, body, err
}
