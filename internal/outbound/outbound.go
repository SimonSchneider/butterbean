//go:build !js

// Package outbound makes the server's requests to other websites. How depends
// on where the server runs.
package outbound

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"syscall"
	"time"
)

// Default makes requests to any address.
func Default() http.RoundTripper { return http.DefaultTransport }

// Checked only makes connections that check allows.
func Checked(check func(netip.AddrPort) error, timeout time.Duration) http.RoundTripper {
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
	// No Proxy: a proxy would make the connection for us, without the check.
	return &http.Transport{
		DialContext:            dialer.DialContext,
		ForceAttemptHTTP2:      true,
		TLSHandshakeTimeout:    timeout,
		MaxResponseHeaderBytes: 1 << 20,
		DisableKeepAlives:      true,
	}
}
