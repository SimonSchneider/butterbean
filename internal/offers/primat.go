package offers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// primatURL is the API of Primat, a service that collects the prices of
// Swedish chains. We use it for chains whose own websites don't want automated
// visits, and for ordinary prices. Its terms ask for a visible credit wherever
// its prices show, and forbid passing the data on as a data set.
// See https://primat.nu/api and https://primat.nu/villkor.
const primatURL = "https://primat.nu/api/v3"

// The free plan allows 2,000 rows a day and 200 at a time, or 100 until the
// key is confirmed. A store has up to 1,500 offers.
const (
	primatPage  = 100
	primatPages = 20
)

// Primat reads the offers of one chain from Primat.
type Primat struct {
	Key   string
	chain string
}

// PrimatChains returns the chains that we read through Primat.
func PrimatChains(key string) []Source {
	return []Source{Primat{key, "hemkop"}, Primat{key, "ica"}}
}

func (p Primat) Chain() string { return p.chain }

// Credit is who to thank for the offers.
func (Primat) Credit() string { return "primat" }

// Primat has nearly all of a day's offers by complete. On Mondays, when most of
// them change, we look from early on, as last week's are over by then.
const (
	early    = 6
	complete = 11
)

// Due says when to read a store's offers again. They mostly change on Mondays,
// and may still be incomplete early that day, so they're read once more then.
// Reading them daily would use up the free plan.
func (Primat) Due(read time.Time) time.Time {
	t := read.In(stockholm)
	for day := 0; ; day++ {
		for _, hour := range []int{early, complete} {
			at := time.Date(t.Year(), t.Month(), t.Day()+day, hour, 0, 0, 0, stockholm)
			if (at.Weekday() == time.Monday || at.Weekday() == time.Thursday && hour == complete) && at.After(read) {
				return at
			}
		}
	}
}

// Ready says whether Primat has the day's offers of a store. While it still has
// the day before's, it says so in a note. Asking takes one row.
func (p Primat) Ready(ctx context.Context, c *Client, branch string) (bool, error) {
	if time.Now().In(stockholm).Hour() >= complete {
		return true, nil // the note can be about something else
	}
	var got struct {
		Note string `json:"note"`
	}
	query := url.Values{"stores": {p.chain + ":" + branch}, "offers": {"1"}, "limit": {"1"}}
	err := p.get(ctx, c, "/prices", query, &got)
	return got.Note == "", err
}

func (p Primat) get(ctx context.Context, c *Client, path string, query url.Values, into any) error {
	body, err := c.Get(ctx, primatURL+path+"?"+query.Encode(), "Authorization", "Bearer "+p.Key)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, into); err != nil {
		return fmt.Errorf("primat %s: %w", path, err)
	}
	return nil
}

// RowsLeft says how many rows the key may still read today. Asking is free.
func (p Primat) RowsLeft(ctx context.Context, c *Client) (int, error) {
	var got struct {
		Plan struct {
			Left *int `json:"rows_left_today"`
		} `json:"plan"`
	}
	if err := p.get(ctx, c, "/me", nil, &got); err != nil {
		return 0, err
	}
	if got.Plan.Left == nil {
		return math.MaxInt32, nil // a plan without a daily limit
	}
	return *got.Plan.Left, nil
}

func (p Primat) Branches(ctx context.Context, c *Client) ([]Branch, error) {
	var got struct {
		Data []struct {
			Chain     string `json:"chain"`
			ID        string `json:"store_id"`
			Name      string `json:"name"`
			City      string `json:"city"`
			Available bool   `json:"available"`
		} `json:"data"`
	}
	if err := p.get(ctx, c, "/stores", nil, &got); err != nil {
		return nil, err
	}
	var out []Branch
	for _, s := range got.Data {
		if s.Chain == p.chain && s.Available && s.ID != "" && len(s.ID) <= 50 && s.Name != "" {
			out = append(out, Branch{ID: s.ID, Name: s.Name, Place: s.City})
		}
	}
	return out, nil
}

// primatRow is one product in one store. Missing numbers are zero.
type primatRow struct {
	ID               string     `json:"product_id"`
	Name             string     `json:"name"`
	Brand            string     `json:"brand"`
	Amount           float64    `json:"amount"`
	Unit             string     `json:"unit"`
	ByWeight         bool       `json:"sold_by_weight"` // then prices are for about Amount
	Category         string     `json:"category"`       // "Mejeri, ost & ägg > Smör"
	MemberPrice      float64    `json:"member_price"`
	MultiPrice       float64    `json:"multi_price"` // for each of them
	MultiCount       int        `json:"multi_count"`
	MemberMultiPrice float64    `json:"member_multi_price"`
	MemberMultiCount int        `json:"member_multi_count"`
	OfferPrice       float64    `json:"offer_price"`
	NormalPrice      float64    `json:"offer_normal_price"`
	Label            string     `json:"offer_label"`
	Until            *time.Time `json:"offer_valid_until"`
}

func (p Primat) Offers(ctx context.Context, c *Client, branch string) ([]Offer, error) {
	var out []Offer
	rows, odd := 0, 0
	query := url.Values{"stores": {p.chain + ":" + branch}, "offers": {"1"}, "limit": {strconv.Itoa(primatPage)}}
	for range primatPages {
		var got struct {
			Data []primatRow `json:"data"`
			Next string      `json:"next_cursor"`
		}
		if err := p.get(ctx, c, "/prices", query, &got); err != nil {
			return nil, err
		}
		for _, r := range got.Data {
			rows++
			if onlineOnly.MatchString(r.Label) {
				continue
			}
			if o, ok := r.offer(); ok {
				out = append(out, o)
			} else {
				odd++
			}
		}
		if got.Next == "" {
			if odd*4 > rows {
				return nil, fmt.Errorf("primat: %d of %d offers are odd", odd, rows)
			}
			return out, nil
		}
		query.Set("cursor", got.Next)
	}
	return nil, errors.New("primat: more offers than expected")
}

var (
	onlineOnly = regexp.MustCompile(`(?i)online`)
	maxPerHome = regexp.MustCompile(`(?i)\bmax\s+\d+[^,.;]*`)
)

func (r primatRow) offer() (Offer, bool) {
	o := Offer{ID: r.ID, Name: r.Name, Brand: r.Brand, Size: formatSize(r.Amount, r.Unit), Count: 1, Unit: "st", Limit: maxPerHome.FindString(r.Label)}
	// OfferPrice is the campaign's price for each. The others say what it takes.
	each := r.OfferPrice
	is := func(price float64) bool { return math.Abs(price-each) < 0.01 }
	switch {
	case r.MemberPrice > 0 && is(r.MemberPrice):
		o.Member = true
	case r.MultiCount > 1 && is(r.MultiPrice):
		o.Count = r.MultiCount
	case r.MemberMultiCount > 1 && is(r.MemberMultiPrice):
		o.Count, o.Member = r.MemberMultiCount, true
	}
	if r.ID == "" || r.Name == "" || each <= 0 {
		return o, false
	}
	o.Category, _, _ = strings.Cut(r.Category, " > ")
	o.Compare, o.ComparePer = perUnit(each, r.Amount, r.Unit)
	normal := r.NormalPrice
	if r.ByWeight && o.Count == 1 && o.ComparePer == "kg" {
		normal, _ = perUnit(normal, r.Amount, r.Unit)
		each, o.Unit, o.Size = o.Compare, "kg", ""
	}
	o.Price = math.Round(each*float64(o.Count)*100) / 100
	o.Deal = formatDeal(o.Price, o.Count, o.Unit)
	if normal > each {
		o.Regular = normal
	}
	if r.Until != nil {
		o.To = r.Until.In(stockholm).Format(time.DateOnly)
	}
	return o, true
}

func formatSize(amount float64, unit string) string {
	if amount <= 0 || unit == "" {
		return ""
	}
	return strings.Replace(strconv.FormatFloat(amount, 'f', -1, 64), ".", ",", 1) + " " + unit
}

var statedSize = regexp.MustCompile(`(?i)(\d+(?:[.,]\d+)?)\s*(kg|hg|g|l|dl|cl|ml)(?:[^\p{L}]|$)`)

// drained says how much of the size in a product's name is left without the
// liquid, or 1. "Ansjovis 125g" is priced by its 79 g of fish, but recipes go
// by what it says on the tin.
func drained(name string, amount float64, unit string) float64 {
	m := statedSize.FindStringSubmatch(name)
	if m == nil {
		return 1
	}
	n, err := strconv.ParseFloat(strings.Replace(m[1], ",", ".", 1), 64)
	if err != nil {
		return 1
	}
	inTin, per := inUnits(amount, unit)
	onTin, statedPer := inUnits(n, m[2])
	if per != statedPer || inTin >= onTin || inTin/onTin < 0.4 {
		return 1
	}
	return inTin / onTin
}

// inUnits converts an amount to kg, l or st. It returns "" for anything else.
func inUnits(amount float64, unit string) (float64, string) {
	if amount <= 0 {
		return 0, ""
	}
	switch strings.ToLower(unit) {
	case "g":
		return amount / 1000, "kg"
	case "hg":
		return amount / 10, "kg"
	case "kg":
		return amount, "kg"
	case "ml":
		return amount / 1000, "l"
	case "cl":
		return amount / 100, "l"
	case "dl":
		return amount / 10, "l"
	case "l":
		return amount, "l"
	case "st":
		return amount, "st"
	}
	return 0, ""
}

// perUnit works out the price per kg, l or st.
func perUnit(price, amount float64, unit string) (float64, string) {
	n, per := inUnits(amount, unit)
	if per == "" {
		return 0, ""
	}
	return toOre(price / n), per
}

func toOre(kronor float64) float64 { return math.Round(kronor*100) / 100 }

// Products finds what is sold under a name, with ordinary prices. Without
// stores, such as "hemkop:4256", each chain answers for its cheapest store in
// the country.
func (p Primat) Products(ctx context.Context, c *Client, name string, stores []string) ([]Product, error) {
	var got struct {
		Data []struct {
			Name   string  `json:"name"`
			Amount float64 `json:"amount"`
			Unit   string  `json:"unit"`
			// Then prices are for about Amount.
			ByWeight bool `json:"sold_by_weight"`
			Prices   struct {
				Regular    float64 `json:"regular"`
				Comparison struct {
					Price float64 `json:"price"`
					Unit  string  `json:"unit"`
				} `json:"comparison"`
				Offer *struct {
					Normal float64 `json:"normal_price"`
				} `json:"offer"`
			} `json:"prices"`
		} `json:"data"`
	}
	query := url.Values{"q": {name}, "limit": {strconv.Itoa(productRows)}}
	if len(stores) > 0 {
		query.Set("stores", strings.Join(stores, ","))
	}
	if err := p.get(ctx, c, "/products", query, &got); err != nil {
		return nil, err
	}
	out, unsure := []Product{}, 0
	for _, r := range got.Data {
		price, per, pack := r.Prices.Comparison.Price, r.Prices.Comparison.Unit, r.Prices.Regular
		if r.Name == "" || price <= 0 || (per != "kg" && per != "l" && per != "st") {
			continue
		}
		// During a campaign, "regular" and the comparison can be the campaign's
		// price. That mustn't be kept as the ordinary one.
		if offer, now := r.Prices.Offer, r.Prices.Regular; offer != nil {
			if offer.Normal <= 0 || now <= 0 {
				unsure++
				continue
			}
			price *= max(offer.Normal/now, 1)
			pack = max(offer.Normal, now)
		}
		left := drained(r.Name, r.Amount, r.Unit)
		p := Product{Name: r.Name, Compare: toOre(price * left), ComparePer: per}
		if size, in := inUnits(r.Amount, r.Unit); pack > 0 && !r.ByWeight && (in == "kg" || in == "l") {
			p.Pack, p.PackSize = toOre(pack), math.Round(size/left*1000)
		}
		out = append(out, p)
	}
	if len(out) == 0 && unsure > 0 {
		return nil, errors.New("primat: only campaign prices right now")
	}
	return out, nil
}
