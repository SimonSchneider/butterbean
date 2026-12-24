// Package webimport reads recipes from websites.
//
// The addresses come from users, while the server often runs inside a home
// network. So it only ever connects to public addresses.
package webimport

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"syscall"
	"time"
)

// Errors that the user can do something about. Their texts are shown as they
// are. They don't say why a connection failed, or the server could be used to
// look around in its network.
var (
	ErrAddress     = errors.New("That isn’t a web address.")
	ErrUnreachable = errors.New("Couldn’t open that page. Check the address, or try again later.")
	ErrRefused     = errors.New("That website doesn’t let Butterbean in. You can copy the recipe by hand instead.")
	ErrNoPhoto     = errors.New("There’s no photo at that address.")
	ErrNoRecipe    = errors.New("There’s no recipe on that page that Butterbean can read. You can copy it by hand instead.")
)

const (
	timeout      = 15 * time.Second
	maxPage      = 5 << 20
	maxPhoto     = 15 << 20
	maxRedirects = 5
)

// Importer fetches web pages and finds the recipes in them.
type Importer struct {
	client *http.Client
}

// New returns an importer that connects to public addresses only.
func New() *Importer { return newImporter(checkPublic) }

func newImporter(check func(netip.AddrPort) error) *Importer {
	dialer := &net.Dialer{
		Timeout: timeout,
		// This runs for every connection, after the name has been looked up. So
		// neither redirects nor names that point to a private address get by.
		ControlContext: func(_ context.Context, _, address string, _ syscall.RawConn) error {
			addr, err := netip.ParseAddrPort(address)
			if err != nil {
				return err
			}
			return check(addr)
		},
	}
	return &Importer{client: &http.Client{
		Timeout: timeout,
		// No Proxy: a proxy would make the connection for us, without the check.
		Transport: &http.Transport{
			DialContext:            dialer.DialContext,
			ForceAttemptHTTP2:      true,
			TLSHandshakeTimeout:    timeout,
			MaxResponseHeaderBytes: 1 << 20,
			DisableKeepAlives:      true,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxRedirects {
				return errors.New("too many redirects")
			}
			return checkURL(req.URL)
		},
	}}
}

// Ranges that aren't on the public internet, or that lead into other ranges,
// beyond those netip has methods for.
var special = func() []netip.Prefix {
	var out []netip.Prefix
	for _, s := range []string{
		"0.0.0.0/8",       // this network
		"100.64.0.0/10",   // carrier-grade NAT, also used by Tailscale
		"192.0.0.0/24",    // protocol assignments
		"192.0.2.0/24",    // documentation
		"192.88.99.0/24",  // 6to4 relays
		"198.18.0.0/15",   // benchmarks
		"198.51.100.0/24", // documentation
		"203.0.113.0/24",  // documentation
		"240.0.0.0/4",     // reserved, and broadcast
		"2001::/23",       // protocol assignments, such as Teredo
		"2001:db8::/32",   // documentation
		"2002::/16",       // 6to4, which holds an IPv4 address
		"3fff::/20",       // documentation
	} {
		out = append(out, netip.MustParsePrefix(s))
	}
	return out
}()

// All public IPv6 addresses are in here. NAT64, unique local and link-local
// addresses aren't.
var publicIPv6 = netip.MustParsePrefix("2000::/3")

func checkPublic(addr netip.AddrPort) error {
	ip := addr.Addr().WithZone("").Unmap()
	ok := ip.IsGlobalUnicast() && !ip.IsPrivate() && (ip.Is4() || publicIPv6.Contains(ip))
	for _, p := range special {
		ok = ok && !p.Contains(ip)
	}
	if !ok || addr.Port() != 80 && addr.Port() != 443 {
		return fmt.Errorf("%s isn't a public web server", addr)
	}
	return nil
}

func checkURL(u *url.URL) error {
	if u.Scheme != "http" && u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return ErrAddress
	}
	return nil
}

// Import fetches a page and reads the recipe in it.
func (im *Importer) Import(ctx context.Context, address string) (Recipe, error) {
	address = strings.TrimSpace(address)
	if !strings.Contains(address, "://") {
		address = "https://" + address
	}
	res, err := im.get(ctx, address, "text/html,application/xhtml+xml")
	if err != nil {
		return Recipe{}, err
	}
	defer res.Body.Close()
	if t, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type")); t != "" && t != "text/html" && t != "application/xhtml+xml" {
		return Recipe{}, ErrNoRecipe
	}
	// Recipes tend to be near the top, so a page that's cut off is still useful.
	page, err := io.ReadAll(io.LimitReader(res.Body, maxPage))
	if err != nil {
		return Recipe{}, ErrUnreachable
	}
	recipe, ok := parse(page, res.Request.URL)
	if !ok {
		return Recipe{}, ErrNoRecipe
	}
	return recipe, nil
}

// Photo fetches an image, and returns it with its type.
func (im *Importer) Photo(ctx context.Context, address string) (data []byte, contentType string, err error) {
	res, err := im.get(ctx, address, "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.5")
	if err != nil {
		return nil, "", err
	}
	defer res.Body.Close()
	data, err = io.ReadAll(io.LimitReader(res.Body, maxPhoto+1))
	if err != nil {
		return nil, "", ErrUnreachable
	}
	contentType = PhotoType(data)
	if contentType == "" || len(data) > maxPhoto {
		return nil, "", ErrNoPhoto
	}
	return data, contentType, nil
}

// PhotoType tells the type of an image by its contents, or "" if it's anything
// but a plain picture. SVG isn't one, as it can hold scripts.
func PhotoType(data []byte) string {
	if len(data) >= 12 && string(data[4:12]) == "ftypavif" {
		return "image/avif"
	}
	switch t := http.DetectContentType(data); t {
	case "image/jpeg", "image/png", "image/webp", "image/gif":
		return t
	}
	return ""
}

// get makes a request. The caller closes the body of the answer.
func (im *Importer) get(ctx context.Context, address, accept string) (*http.Response, error) {
	u, err := url.Parse(address)
	if err != nil {
		return nil, ErrAddress
	}
	if err := checkURL(u); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, ErrAddress
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; Butterbean recipe import)")
	req.Header.Set("Accept", accept)
	req.Header.Set("Accept-Language", "sv, en;q=0.8, *;q=0.5")
	res, err := im.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		slog.Info("import failed", "host", u.Host, "err", err)
		return nil, ErrUnreachable
	}
	switch {
	case res.StatusCode == http.StatusOK:
		return res, nil
	case res.StatusCode == http.StatusUnauthorized, res.StatusCode == http.StatusForbidden, res.StatusCode == http.StatusTooManyRequests:
		err = ErrRefused
	default:
		err = ErrUnreachable
	}
	res.Body.Close()
	return nil, err
}
