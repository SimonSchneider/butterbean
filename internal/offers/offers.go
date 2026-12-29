// Package offers reads the current discounts of store chains, from their
// websites or from Primat. Each chain is a Source; everything else is shared.
package offers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/simonschneider/butterbean/internal/store"
)

// Source reads the website of one chain. Sources only fetch through the
// client, and return an error rather than guess when a page isn't as expected.
type Source interface {
	// Chain is a key of chains in web/src/lists.ts.
	Chain() string
	// Branches lists the chain's stores. A chain with the same offers
	// everywhere has just one.
	Branches(context.Context, *Client) ([]Branch, error)
	// Offers lists what is on offer in one of the branches.
	Offers(ctx context.Context, c *Client, branch string) ([]Offer, error)
}

// scheduler is a Source that isn't read daily.
type scheduler interface {
	// Due says when to read a branch again.
	Due(read time.Time) time.Time
}

// preparer is a Source that may not have the day's offers yet when they're due.
type preparer interface {
	Ready(ctx context.Context, c *Client, branch string) (bool, error)
}

// credited is a Source that wants to be named where its offers show.
type credited interface{ Credit() string }

// Branch is a store in the real world.
type Branch struct {
	ID    string `json:"id"` // the chain's own, at most 50 characters
	Name  string `json:"name"`
	Place string `json:"place"` // town or address, to tell branches apart
}

// Offer is one discount. Apart from ID, Name and Deal, sources leave out what
// the website doesn't say.
type Offer struct {
	ID    string `json:"id"` // unique in the branch
	Name  string `json:"name"`
	Brand string `json:"brand,omitempty"`
	Size  string `json:"size,omitempty"` // as published, such as "500 g"
	Deal  string `json:"deal"`           // as people read it, such as "2 för 45 kr"

	// The same in numbers: Price kronor for Count of Unit, "st" or "kg".
	Price float64 `json:"price,omitempty"`
	Count int     `json:"count,omitempty"`
	Unit  string  `json:"unit,omitempty"`

	// The comparison price: kronor per ComparePer, "kg", "l" or "st".
	Compare    float64 `json:"compare,omitempty"`
	ComparePer string  `json:"comparePer,omitempty"`

	Regular float64 `json:"regular,omitempty"` // what one costs otherwise
	Member  bool    `json:"member,omitempty"`  // only for the chain's members
	Limit   string  `json:"limit,omitempty"`   // such as "Max 2 köp per hushåll"

	// The department, in the chain's words. Only if it's known.
	Category string `json:"category,omitempty"`

	// The address of a small picture, under one of ImageSources.
	Image string `json:"image,omitempty"`

	// First and last day, such as "2026-12-24".
	From string `json:"from,omitempty"`
	To   string `json:"to,omitempty"`
}

// ImageSources is where offers' pictures are. Browsers load them from there,
// so the content security policy has to allow these and nothing else does.
var ImageSources = []string{coopImages, lidlImages}

// Chains returns every chain whose own website we can read.
func Chains() []Source { return []Source{Coop{}, Lidl{}} }

// CheckEvery is how often to look for something that is due.
const CheckEvery = 15 * time.Minute

const (
	branchesLife = 30 * 24 * time.Hour
	offersLife   = 20 * time.Hour // so that it's read daily, a bit earlier every time if need be
	checkEvery   = CheckEvery
	askReady     = 10 * time.Minute // less than checkEvery, so that every check may ask

	retryFailed  = 6 * time.Hour
	retryRefused = 24 * time.Hour
)

// Service keeps the offers of every branch that somebody's list uses.
type Service struct {
	store   *store.Store
	client  *Client
	sources []Source

	// Asked is called when somebody asks for what has to be read first. A host
	// that calls Step itself should then do that soon.
	Asked func()

	wake   chan struct{}
	mu     sync.Mutex
	wanted map[[2]string]bool // asked for, in case the list hasn't synced yet
	// When a source last wasn't ready, as Step may be called many times in a row.
	unready map[[2]string]time.Time

	// For ordinary prices, see prices.go.
	primat     *Primat
	wakePrices chan struct{}
	names      []string // asked for, with mu held
	rows       int      // of the day's rows, what prices may still use for sure
	rowsDay    time.Time
	pauseUntil time.Time // only for Step
}

// New returns a service that reads nothing until Run.
func New(st *store.Store, client *Client, sources ...Source) *Service {
	return &Service{Asked: func() {}, store: st, client: client, sources: sources, wake: make(chan struct{}, 1), wakePrices: make(chan struct{}, 1), wanted: map[[2]string]bool{}, unready: map[[2]string]time.Time{}}
}

// ReadPrices makes ordinary prices available too. Call it before Run.
func (s *Service) ReadPrices(key string) { s.primat = &Primat{Key: key} }

// Run keeps everything up to date until the context ends.
func (s *Service) Run(ctx context.Context) {
	var wg sync.WaitGroup
	defer wg.Wait()
	if s.primat != nil {
		wg.Go(func() { s.readPrices(ctx) })
	}
	wakes := make([]chan struct{}, len(s.sources))
	for i, src := range s.sources {
		// Chains don't wait for each other's delays.
		wakes[i] = make(chan struct{}, 1)
		wg.Go(func() {
			for {
				s.refreshOrLog(ctx, src, math.MaxInt)
				select {
				case <-ctx.Done():
					return
				case <-wakes[i]:
				case <-time.After(checkEvery):
				}
			}
		})
	}
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
			for _, w := range wakes {
				poke(w)
			}
		}
	}
}

// pricesPerStep is how many names a Step looks up, each with up to two
// requests.
const pricesPerStep = 15

// Step does a small part of what Run keeps doing, for hosts that can't keep a
// program running or only allow it so many requests at a time: it reads one
// list of offers, or a few prices. It says whether there's more to do now. If
// not, call it again after CheckEvery. It isn't safe for concurrent use.
func (s *Service) Step(ctx context.Context) (more bool) {
	for _, src := range s.sources {
		if s.refreshOrLog(ctx, src, 1) > 0 {
			return true
		}
	}
	if s.primat == nil || time.Now().Before(s.pauseUntil) {
		return false
	}
	pause := s.readWaitingPrices(ctx, pricesPerStep)
	if pause > checkEvery {
		s.pauseUntil = time.Now().Add(pause)
	}
	return pause == 0
}

// refreshOrLog returns how many feeds it read.
func (s *Service) refreshOrLog(ctx context.Context, src Source, most int) int {
	n, err := s.refresh(ctx, src, most)
	if err != nil && ctx.Err() == nil {
		slog.Error("offers", "chain", src.Chain(), "err", err)
		return 0
	}
	return n
}

func poke(c chan struct{}) {
	select {
	case c <- struct{}{}:
	default:
	}
}

func (s *Service) source(chain string) (Source, error) {
	for _, src := range s.sources {
		if src.Chain() == chain {
			return src, nil
		}
	}
	return nil, store.ErrNotFound
}

// Branches returns a chain's branches. If they haven't been read yet it
// returns none, and has them read soon. Chains without a source are
// ErrNotFound.
func (s *Service) Branches(ctx context.Context, chain string) ([]Branch, error) {
	if _, err := s.source(chain); err != nil {
		return nil, err
	}
	out, err := s.branches(ctx, chain)
	if err == nil && len(out) == 0 {
		s.want(chain, "")
	}
	return out, err
}

func (s *Service) want(chain, branch string) {
	s.mu.Lock()
	s.wanted[[2]string{chain, branch}] = true
	s.mu.Unlock()
	poke(s.wake)
	s.Asked()
}

func (s *Service) branches(ctx context.Context, chain string) ([]Branch, error) {
	feed, err := s.store.Feed(ctx, chain, "")
	out := []Branch{}
	if err != nil || feed.Data == nil {
		return out, err
	}
	return out, json.Unmarshal(feed.Data, &out)
}

// Current is what is known about a branch's offers.
type Current struct {
	Offers    []Offer `json:"offers"`
	FetchedAt *int64  `json:"fetchedAt"`        // null until they have been read
	Failing   bool    `json:"failing"`          // the last attempt failed, so they may be outdated
	Credit    string  `json:"credit,omitempty"` // "primat" if that's where they are from
}

// Offers returns what was last read, and has it read soon if that's needed.
func (s *Service) Offers(ctx context.Context, chain, branch string) (Current, error) {
	out := Current{Offers: []Offer{}}
	known, err := s.Branches(ctx, chain)
	if err != nil {
		return out, err
	}
	if src, err := s.source(chain); err == nil {
		if c, ok := src.(credited); ok {
			out.Credit = c.Credit()
		}
	}
	if !slices.ContainsFunc(known, func(b Branch) bool { return b.ID == branch }) {
		return out, store.ErrNotFound
	}
	feed, err := s.store.Feed(ctx, chain, branch)
	if err != nil {
		return out, err
	}
	out.Failing = !feed.RetryAt.IsZero()
	if feed.Data != nil {
		at := feed.FetchedAt.UnixMilli()
		out.FetchedAt = &at
		return out, json.Unmarshal(feed.Data, &out.Offers)
	}
	s.want(chain, branch)
	return out, nil
}

// refresh reads what is due from one chain, if anybody uses it, up to a number
// of feeds. It returns how many it read, or tried to.
func (s *Service) refresh(ctx context.Context, src Source, most int) (n int, err error) {
	chain := src.Chain()
	branches, err := s.store.ChosenBranches(ctx, chain)
	if err != nil {
		return n, err
	}
	s.mu.Lock()
	used := len(branches) > 0
	for w := range s.wanted {
		if w[0] != chain {
			continue
		}
		used = true
		if w[1] != "" && !slices.Contains(branches, w[1]) {
			branches = append(branches, w[1])
		}
	}
	s.mu.Unlock()
	if !used {
		return n, nil
	}
	monthly := func(read time.Time) time.Time { return read.Add(branchesLife) }
	due := func(read time.Time) time.Time { return read.Add(offersLife) }
	if own, ok := src.(scheduler); ok {
		due = own.Due
	}
	read, err := s.read(ctx, chain, "", monthly, func() (any, int, error) {
		b, err := src.Branches(ctx, s.client)
		return b, len(b), err
	})
	if err != nil {
		return n, err
	}
	if read {
		n++
	}
	known, err := s.branches(ctx, chain)
	if err != nil {
		return n, err
	}
	for _, id := range branches {
		if n >= most {
			break
		}
		if !slices.ContainsFunc(known, func(b Branch) bool { return b.ID == id }) {
			continue // an id from a user mustn't end up in a request
		}
		read, err := s.read(ctx, chain, id, due, func() (any, int, error) {
			if err := s.ready(ctx, src, id); err != nil {
				return nil, 0, err
			}
			o, err := src.Offers(ctx, s.client, id)
			return o, len(o), err
		})
		if err != nil {
			return n, err
		}
		if read {
			n++
		}
		s.mu.Lock()
		delete(s.wanted, [2]string{chain, id})
		s.mu.Unlock()
	}
	return n, nil
}

// ready returns ErrClosed if it's better to wait for a branch's new offers. If
// there are no earlier ones to show meanwhile, it isn't.
func (s *Service) ready(ctx context.Context, src Source, branch string) error {
	p, ok := src.(preparer)
	if !ok {
		return nil
	}
	feed, err := s.store.Feed(ctx, src.Chain(), branch)
	if err != nil || feed.Data == nil {
		return err
	}
	key := [2]string{src.Chain(), branch}
	s.mu.Lock()
	last := s.unready[key]
	s.mu.Unlock()
	if time.Since(last) < askReady {
		return ErrClosed
	}
	if ok, err := p.Ready(ctx, s.client, branch); ok || err != nil {
		return err
	}
	s.mu.Lock()
	s.unready[key] = time.Now()
	s.mu.Unlock()
	return ErrClosed
}

// read fetches one feed if it's due. Problems with the website are logged and
// tried again later; the error is for problems of our own. It says whether it was due.
func (s *Service) read(ctx context.Context, chain, branch string, due func(read time.Time) time.Time, fetch func() (any, int, error)) (bool, error) {
	feed, err := s.store.Feed(ctx, chain, branch)
	now := time.Now()
	if err != nil || now.Before(feed.RetryAt) || now.Before(due(feed.FetchedAt)) {
		return false, err
	}
	found, n, err := fetch()
	if ctx.Err() != nil {
		return false, ctx.Err()
	}
	if errors.Is(err, ErrClosed) {
		return false, nil // the next check may be at the right time
	}
	if err == nil && n == 0 {
		// More likely a changed website than a store without any offers.
		err = errors.New("found nothing")
	}
	if err != nil {
		retry := retryFailed
		if errors.Is(err, ErrRefused) {
			retry = retryRefused
		}
		slog.Warn("couldn't read offers", "chain", chain, "branch", branch, "retry", retry, "err", err)
		return true, s.store.FailFeed(ctx, chain, branch, time.Now().Add(retry))
	}
	data, err := json.Marshal(found)
	if err != nil {
		return false, fmt.Errorf("encode %s offers: %w", chain, err)
	}
	slog.Info("read offers", "chain", chain, "branch", branch, "count", n)
	return true, s.store.SaveFeed(ctx, chain, branch, data, time.Now())
}
