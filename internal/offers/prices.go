package offers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"regexp"
	"slices"
	"time"

	"github.com/simonschneider/butterbean/internal/store"
)

// Product is something that shops sell, at its ordinary price: kronor per
// ComparePer, "kg", "l" or "st".
type Product struct {
	Name       string  `json:"name"`
	Compare    float64 `json:"compare"`
	ComparePer string  `json:"comparePer"`
	// What one package costs, and its size in g or ml. Zero if that's unknown.
	Pack     float64 `json:"pack,omitempty"`
	PackSize float64 `json:"packSize,omitempty"`
}

// Prices is what is known about the prices of one name.
type Prices struct {
	Products  []Product `json:"products"`
	FetchedAt int64     `json:"fetchedAt"`
}

const (
	// pricesFeed is where prices are kept among the feeds, by name. It's no chain.
	// The number goes up when the prices kept so far should be read again.
	pricesFeed = "prices3"
	// Ordinary prices change slowly, and the free plan is small.
	pricesLife  = 120 * 24 * time.Hour
	productRows = 10
	maxWaiting  = 2000 // a large recipe collection
	// Reading a name takes up to two searches. That many rows a day also stay
	// unused, for whatever else the key is used for.
	rowsPerName = 2 * productRows
	spareRows   = 200
	// A store's offers, if we haven't read them before.
	unknownOffers = 1500
)

// errSpent means that the rest of the day's rows are for offers.
var errSpent = errors.New("the day's share for prices is used up")

var priceName = regexp.MustCompile(`^[\p{L}\d][\p{L}\d %&'’.-]{0,59}$`)

// Prices returns what is known about each name, and has the rest read when the
// day's share allows. Unknown names are missing from the answer. It returns
// ErrNotFound if there's nowhere to read prices.
func (s *Service) Prices(ctx context.Context, names []string) (map[string]Prices, error) {
	if s.primat == nil {
		return nil, store.ErrNotFound
	}
	out := map[string]Prices{}
	asked := false
	for _, name := range names {
		if !priceName.MatchString(name) {
			continue
		}
		feed, err := s.store.Feed(ctx, pricesFeed, name)
		if err != nil {
			return nil, err
		}
		if feed.Data != nil {
			p := Prices{FetchedAt: feed.FetchedAt.UnixMilli()}
			if err := json.Unmarshal(feed.Data, &p.Products); err != nil {
				return nil, err
			}
			out[name] = p
		}
		if now := time.Now(); now.After(feed.FetchedAt.Add(pricesLife)) && now.After(feed.RetryAt) {
			s.mu.Lock()
			if len(s.names) < maxWaiting && !slices.Contains(s.names, name) {
				s.names = append(s.names, name)
			}
			s.mu.Unlock()
			asked = true
		}
	}
	if asked {
		poke(s.wakePrices)
		s.Asked()
	}
	return out, nil
}

// readPrices reads the prices that were asked for until the context ends.
func (s *Service) readPrices(ctx context.Context) {
	for {
		pause := s.readWaitingPrices(ctx, math.MaxInt)
		wake := s.wakePrices
		if pause != checkEvery {
			wake = nil // new questions don't cut it short
		}
		select {
		case <-ctx.Done():
			return
		case <-wake:
		case <-time.After(pause):
		}
	}
}

// readWaitingPrices reads what it may for now, up to a number of names. It
// returns how long to wait before trying again, 0 if there's more to read.
func (s *Service) readWaitingPrices(ctx context.Context, most int) time.Duration {
	for range most {
		if ctx.Err() != nil {
			return checkEvery
		}
		more, err := s.readPrice(ctx)
		if errors.Is(err, errSpent) {
			return time.Hour // offers may have been read by then
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("couldn't read prices", "err", err)
		}
		if errors.Is(err, ErrRefused) {
			return retryFailed // the day's rows may be used up
		}
		if err != nil || !more {
			return checkEvery
		}
	}
	return 0
}

// readPrice reads the prices of the name that has waited the longest, and says
// whether to go on with the next one.
func (s *Service) readPrice(ctx context.Context) (bool, error) {
	s.mu.Lock()
	name := ""
	if len(s.names) > 0 {
		name = s.names[0]
	}
	s.mu.Unlock()
	if name == "" {
		return false, nil
	}
	now := time.Now().UTC() // as Primat's days are
	if !s.rowsDay.Equal(now.Truncate(24 * time.Hour)) {
		s.rows = 0
	}
	if s.rows < rowsPerName {
		// It's cheaper to assume the worst for each name, and to ask Primat what
		// is really left once that's used up.
		left, err := s.primat.RowsLeft(ctx, s.client)
		if err != nil {
			return false, err
		}
		kept, err := s.rowsForOffers(ctx, now)
		if err != nil {
			return false, err
		}
		s.rows = left - kept - spareRows
		if s.rows < rowsPerName {
			s.rows = 0
			return false, errSpent
		}
		s.rowsDay = now.Truncate(24 * time.Hour)
	}
	s.rows -= rowsPerName
	stores, err := s.priceStores(ctx)
	if err != nil {
		return false, err
	}
	found, err := s.primat.Products(ctx, s.client, name, stores)
	if err == nil && len(found) == 0 && len(stores) > 0 {
		found, err = s.primat.Products(ctx, s.client, name, nil)
	}
	if errors.Is(err, ErrRefused) || ctx.Err() != nil {
		return false, err
	}
	s.mu.Lock()
	s.names = s.names[1:]
	s.mu.Unlock()
	if err != nil {
		slog.Warn("couldn't read prices", "name", name, "err", err)
		return true, s.store.FailFeed(ctx, pricesFeed, name, now.Add(retryRefused))
	}
	data, err := json.Marshal(found)
	if err != nil {
		return false, fmt.Errorf("encode prices: %w", err)
	}
	// Finding nothing is an answer too.
	return true, s.store.SaveFeed(ctx, pricesFeed, name, data, now)
}

// rowsForOffers says how many rows the offers that are still to be read today
// will take.
func (s *Service) rowsForOffers(ctx context.Context, now time.Time) (int, error) {
	tomorrow := now.Truncate(24 * time.Hour).Add(24 * time.Hour)
	rows := 0
	for _, src := range s.sources {
		p, ok := src.(Primat)
		if !ok {
			continue
		}
		chosen, err := s.store.ChosenBranches(ctx, p.Chain())
		if err != nil {
			return 0, err
		}
		for _, id := range chosen {
			feed, err := s.store.Feed(ctx, p.Chain(), id)
			if err != nil {
				return 0, err
			}
			times := 1
			if feed.Data != nil {
				due := p.Due(feed.FetchedAt)
				if !due.Before(tomorrow) {
					continue
				}
				if due.Before(now) {
					due = now
				}
				if p.Due(due).Before(tomorrow) {
					times = 2 // early on a Monday, and once more later
				}
			}
			if !feed.RetryAt.Before(tomorrow) {
				continue
			}
			var last []json.RawMessage
			if feed.Data != nil {
				if err := json.Unmarshal(feed.Data, &last); err != nil {
					return 0, err
				}
			}
			if len(last) == 0 {
				rows += unknownOffers
			} else {
				rows += times * (len(last)*5/4 + primatPage) // some weeks have more
			}
		}
	}
	return rows, nil
}

// priceStores picks a store of each chain whose prices to go by, among those
// that people have chosen.
func (s *Service) priceStores(ctx context.Context) ([]string, error) {
	var out []string
	for _, src := range s.sources {
		if _, ok := src.(Primat); !ok {
			continue
		}
		known, err := s.branches(ctx, src.Chain())
		if err != nil {
			return nil, err
		}
		chosen, err := s.store.ChosenBranches(ctx, src.Chain())
		if err != nil {
			return nil, err
		}
		for _, id := range chosen {
			// An id from a user mustn't end up in a request.
			if slices.ContainsFunc(known, func(b Branch) bool { return b.ID == id }) {
				out = append(out, src.Chain()+":"+id)
				break
			}
		}
	}
	return out, nil
}
