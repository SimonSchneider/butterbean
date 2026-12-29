package offers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"regexp"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // the Docker image has none
)

// Lidl reads lidl.se. Offers are the same in the whole country, on a handful
// of pages that the front page links to, for this week and the next.
type Lidl struct{}

const (
	lidlBranch = "se"
	lidlImages = "https://www.lidl.se/assets/"
)

func (Lidl) Chain() string { return "lidl" }

func (Lidl) Branches(context.Context, *Client) ([]Branch, error) {
	return []Branch{{ID: lidlBranch, Name: "All of Lidl Sweden"}}, nil
}

func (Lidl) Offers(ctx context.Context, c *Client, _ string) ([]Offer, error) {
	front, err := c.Get(ctx, "https://www.lidl.se/")
	if err != nil {
		return nil, err
	}
	pages := parseLidlFront(front)
	if len(pages) == 0 {
		return nil, errors.New("the front page links to no offers")
	}
	var out []Offer
	seen := map[string]bool{}
	for _, path := range pages {
		page, err := c.Get(ctx, "https://www.lidl.se"+path)
		if err != nil {
			return nil, err
		}
		found, err := parseLidlOffers(page)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		for _, o := range found { // many are on several pages
			if !seen[o.ID] {
				seen[o.ID] = true
				out = append(out, o)
			}
		}
	}
	return out, nil
}

var (
	lidlLink = regexp.MustCompile(`href="(/c/store/([a-z0-9-]+)/a\d+)"`)
	// Pages without food, to save Lidl and ourselves the trouble. Whatever
	// else is on the other pages is left out by its category.
	lidlOther = regexp.MustCompile(`^(verktyg|sport|mode|koek|hem-|badrum|baby|veckans-blommor|husdjur)`)
)

func parseLidlFront(page []byte) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range lidlLink.FindAllSubmatch(page, -1) {
		if path := string(m[1]); !seen[path] && !lidlOther.Match(m[2]) {
			seen[path] = true
			out = append(out, path)
		}
	}
	return out
}

type lidlPrice struct {
	Price     float64
	OldPrice  float64
	BasePrice struct{ Text string }
	Packaging struct{ Text string }
	Discount  struct{ DiscountText string }
}

type lidlProduct struct {
	ProductID      int64
	FullTitle      string
	Image          string
	StoreStartDate int64 // seconds
	StoreEndDate   int64
	Brand          struct {
		Name      string
		ShowBrand bool
	}
	Keyfacts struct{ WonCategoryPrimary string }
	// By region. All regions have had the same prices, under one key.
	RegionsPrices map[string]struct {
		CurrentPrice         *lidlPrice
		CurrentLidlPlusPrice *struct {
			Price         lidlPrice
			HighlightText string
		}
	}
}

var (
	lidlData    = regexp.MustCompile(`data-grid-data="([^"]*)"`)
	lidlSeveral = regexp.MustCompile(`^(\d+) för:?$`)
	lidlLoose   = regexp.MustCompile(`^/(kg|st)\b\s*(?:\(([^)]*)\))?`)
	stockholm   = func() *time.Location {
		l, err := time.LoadLocation("Europe/Stockholm")
		if err != nil {
			panic(err)
		}
		return l
	}()
)

func parseLidlOffers(page []byte) ([]Offer, error) {
	var out []Offer
	for _, m := range lidlData.FindAllSubmatch(page, -1) {
		var p lidlProduct
		if err := json.Unmarshal([]byte(html.UnescapeString(string(m[1]))), &p); err != nil {
			return nil, fmt.Errorf("product: %w", err)
		}
		if !strings.Contains(p.Keyfacts.WonCategoryPrimary, "/Mat och nära mat/") && !strings.Contains(p.Keyfacts.WonCategoryPrimary, "/Vin, öl och sprit/") ||
			strings.Contains(p.Keyfacts.WonCategoryPrimary, "/Blommor") {
			continue
		}
		if o, ok := p.offer(); ok {
			out = append(out, o)
		}
	}
	return out, nil
}

// offer returns false for products that are shown without a price.
func (p lidlProduct) offer() (Offer, bool) {
	prices, ok := p.RegionsPrices["1"]
	if !ok || p.FullTitle == "" || p.StoreStartDate == 0 || p.StoreEndDate == 0 {
		return Offer{}, false
	}
	var price lidlPrice
	var how string
	o := Offer{Name: strings.TrimSpace(p.FullTitle), Count: 1, Unit: "st"}
	switch {
	case prices.CurrentLidlPlusPrice != nil && prices.CurrentLidlPlusPrice.Price.Price > 0:
		price, o.Member = prices.CurrentLidlPlusPrice.Price, true
		how = prices.CurrentLidlPlusPrice.HighlightText
	case prices.CurrentPrice != nil && prices.CurrentPrice.Price > 0:
		price = *prices.CurrentPrice
		how = price.Discount.DiscountText
	default:
		return Offer{}, false
	}
	if p.Brand.ShowBrand {
		o.Brand = p.Brand.Name
		o.Name = strings.TrimSpace(strings.TrimPrefix(o.Name, p.Brand.Name))
	}
	if strings.HasPrefix(p.Image, lidlImages) {
		o.Image = p.Image
	}
	from, to := time.Unix(p.StoreStartDate, 0).In(stockholm), time.Unix(p.StoreEndDate, 0).In(stockholm)
	o.From, o.To = from.Format(time.DateOnly), to.Format(time.DateOnly)
	o.ID = strconv.FormatInt(p.ProductID, 10) + "-" + o.From

	o.Price, o.Size = price.Price, strings.TrimSuffix(price.Packaging.Text, "/förp.")
	if m := lidlSeveral.FindStringSubmatch(how); m != nil {
		o.Count, _ = strconv.Atoi(m[1])
	} else if price.OldPrice > price.Price {
		o.Regular = price.OldPrice // of several it's the sum
	}
	if strings.HasPrefix(how, "Kupong") {
		o.Limit = "Kupong i Lidl Plus"
	}
	base := price.BasePrice.Text
	if m := lidlLoose.FindStringSubmatch(base); m != nil { // sold by weight or piece: "/kg (Ca 500 g)"
		o.Unit = m[1]
		if o.Size == "" {
			o.Size = m[2]
		}
	} else if m := lidlLoose.FindStringSubmatch(price.Packaging.Text); m != nil {
		o.Unit, o.Size = m[1], m[2]
	} else {
		o.Compare, o.ComparePer = parseCompare(base)
	}
	if o.Unit == "kg" {
		o.Compare, o.ComparePer = o.Price/float64(o.Count), "kg"
	}
	o.Deal = formatDeal(o.Price, o.Count, o.Unit)
	return o, true
}
