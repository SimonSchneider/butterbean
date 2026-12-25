// Package outbound makes the server's requests to other websites. How depends
// on where the server runs.
package outbound

import (
	"errors"
	"net/http"
	"net/netip"
	"time"
)

// Default makes requests to any address.
func Default() http.RoundTripper { return fetch{} }

// Checked refuses addresses that check doesn't allow, and ports other than 80
// and 443. It can't tell what a name leads to, which is fine: from Cloudflare's
// network there's no way into anybody's private one.
func Checked(check func(netip.AddrPort) error, _ time.Duration) http.RoundTripper {
	return fetch{check}
}

// fetch makes requests with JavaScript's function of that name.
type fetch struct {
	check func(netip.AddrPort) error
}

func (f fetch) RoundTrip(r *http.Request) (*http.Response, error) {
	if f.check != nil {
		if err := f.allowed(r); err != nil {
			if r.Body != nil {
				r.Body.Close()
			}
			return nil, err
		}
	}
	r = r.Clone(r.Context())
	// Leaves redirects to http.Client, which has rules for them.
	r.Header.Set("js.fetch:redirect", "manual")
	return http.DefaultTransport.RoundTrip(r)
}

func (f fetch) allowed(r *http.Request) error {
	port := uint16(80)
	if r.URL.Scheme == "https" {
		port = 443
	}
	if p := r.URL.Port(); p != "" && p != "80" && p != "443" {
		return errors.New("only ports 80 and 443 are allowed")
	}
	if ip, err := netip.ParseAddr(r.URL.Hostname()); err == nil {
		return f.check(netip.AddrPortFrom(ip, port))
	}
	return nil
}
