package offers

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Coop reads coop.se. Offers differ per store. A store's page says which
// number it has in Coop's offer service, and how the page itself asks that
// service for the store's offers.
type Coop struct{}

const coopStores = "https://www.coop.se/butiker-erbjudanden/"

func (Coop) Chain() string { return "coop" }

// Branches come from the site map. A branch's id is the end of its address,
// such as "stora-coop/stora-coop-boden".
func (Coop) Branches(ctx context.Context, c *Client) ([]Branch, error) {
	page, err := c.Get(ctx, "https://www.coop.se/sitemap_pages.xml")
	if err != nil {
		return nil, err
	}
	return parseCoopBranches(page)
}

func parseCoopBranches(page []byte) ([]Branch, error) {
	var sitemap struct {
		URLs []struct {
			Loc string `xml:"loc"`
		} `xml:"url"`
	}
	if err := xml.Unmarshal(page, &sitemap); err != nil {
		return nil, fmt.Errorf("site map: %w", err)
	}
	var out []Branch
	for _, u := range sitemap.URLs {
		id, ok := strings.CutPrefix(strings.TrimSpace(u.Loc), coopStores)
		id = strings.Trim(id, "/")
		if group, store, two := strings.Cut(id, "/"); ok && two && group != "" && store != "" && !strings.ContainsAny(id, "?#%") && strings.Count(id, "/") == 1 && len(id) <= 50 {
			out = append(out, Branch{ID: id, Name: nameFromSlug(store)})
		}
	}
	return out, nil
}

// nameFromSlug makes "Stora Coop Harnosand" of "stora-coop-harnosand". The
// site map has no better names.
func nameFromSlug(slug string) string {
	words := strings.Split(slug, "-")
	for i, w := range words {
		if r, n := utf8.DecodeRuneInString(w); n > 0 {
			words[i] = string(unicode.ToUpper(r)) + w[n:]
		}
	}
	return strings.Join(words, " ")
}

// Offers makes two requests: the store's page, and the one that page makes.
func (Coop) Offers(ctx context.Context, c *Client, branch string) ([]Offer, error) {
	page, err := c.Get(ctx, coopStores+branch+"/")
	if err != nil {
		return nil, err
	}
	address, key, err := parseCoopStore(page)
	if err != nil {
		return nil, err
	}
	data, err := c.Get(ctx, address, "Ocp-Apim-Subscription-Key", key)
	if err != nil {
		return nil, err
	}
	return parseCoopOffers(data)
}

var (
	coopNumber  = regexp.MustCompile(`"ledgerAccountNumber":"?(\d+)`)
	coopService = regexp.MustCompile(`"dkeUrl":"(https://external\.api\.coop\.se/[^"?#]+)"`)
	coopKey     = regexp.MustCompile(`"dkeKey":"([^"]+)"`)
)

// parseCoopStore finds what the page uses to load its offers. The key is the
// same for every visitor and is part of the page.
func parseCoopStore(page []byte) (address, key string, err error) {
	number, service, k := coopNumber.FindSubmatch(page), coopService.FindSubmatch(page), coopKey.FindSubmatch(page)
	if number == nil || service == nil || k == nil {
		return "", "", errors.New("the store's page doesn't say where its offers are")
	}
	// The page gives the number without its leading zeros.
	id := string(number[1])
	id = strings.Repeat("0", max(0, 6-len(id))) + id
	query := url.Values{"api-version": {"v3"}, "clustered": {"true"}, "grouped": {"true"}}
	return string(service[1]) + "sorting-groups/" + id + "?" + query.Encode(), string(k[1]), nil
}

const coopImages = "https://res.cloudinary.com/coopsverige/image/upload/"

// coopImage asks for a small version, as the originals can be several MB.
func coopImage(address string) string {
	if strings.HasPrefix(address, "//") {
		address = "https:" + address
	}
	file, ok := strings.CutPrefix(address, coopImages)
	if !ok || file == "" {
		return ""
	}
	return coopImages + "c_fit,w_200,h_200,f_auto,q_auto/" + file
}

func parseCoopOffers(data []byte) ([]Offer, error) {
	var res struct {
		SortingGroups []struct {
			ID     string
			Offers []struct {
				ID                string
				CampaignStartDate string
				CampaignEndDate   string
				PriceInformation  struct {
					DiscountValue float64
					IsMemberPrice bool
					Unit          string
					TermStyle     string
					Quantity      int
				}
				Content struct {
					Title                string
					Brand                string
					ImageURL             string
					AmountInformation    string
					ComparativePriceText string
					DealOfferLimitText   string
				}
			}
		}
	}
	if err := json.Unmarshal(data, &res); err != nil {
		return nil, fmt.Errorf("offers: %w", err)
	}
	var out []Offer
	var odd []string
	seen := map[string]bool{}
	for _, g := range res.SortingGroups { // the first has all of them, the others are parts of it
		for _, o := range g.Offers {
			p, text := o.PriceInformation, o.Content
			if seen[o.ID] || p.TermStyle == "Regular Price" {
				continue
			}
			seen[o.ID] = true
			if o.ID == "" || text.Title == "" || p.DiscountValue <= 0 || p.Quantity < 1 || p.TermStyle != "Discount Price" && p.TermStyle != "Percentage Off" {
				odd = append(odd, fmt.Sprintf("%s: %+v", o.ID, p))
				continue
			}
			if p.Unit != "kg" {
				p.Unit = "st" // sometimes it's an internal code
			}
			offer := Offer{
				ID: o.ID, Name: strings.TrimSpace(text.Title), Brand: strings.Trim(text.Brand, " ."),
				Size: strings.TrimSuffix(strings.TrimSpace(text.AmountInformation), "."),
				Deal: formatDeal(p.DiscountValue, p.Quantity, p.Unit), Price: p.DiscountValue, Count: p.Quantity, Unit: p.Unit,
				Member: p.IsMemberPrice, Limit: strings.TrimSuffix(strings.TrimSpace(text.DealOfferLimitText), "."),
			}
			offer.Compare, offer.ComparePer = parseCompare(text.ComparativePriceText)
			offer.Image = coopImage(text.ImageURL)
			if p.TermStyle == "Percentage Off" {
				offer.Deal = strconv.FormatFloat(p.DiscountValue, 'f', -1, 64) + " % rabatt"
				offer.Price, offer.Count, offer.Unit = 0, 0, ""
			} else if offer.Compare == 0 && p.Unit == "kg" {
				offer.Compare, offer.ComparePer = p.DiscountValue/float64(p.Quantity), "kg"
			}
			// Local times, such as 2026-12-27T23:59:59.
			offer.From, _, _ = strings.Cut(o.CampaignStartDate, "T")
			offer.To, _, _ = strings.Cut(o.CampaignEndDate, "T")
			out = append(out, offer)
		}
	}
	if len(odd)*4 > len(out) {
		return nil, fmt.Errorf("%d of %d offers aren't as expected, such as %s", len(odd), len(out)+len(odd), odd[0])
	}
	return out, nil
}
