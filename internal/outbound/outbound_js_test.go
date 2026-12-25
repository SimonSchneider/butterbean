package outbound

import (
	"errors"
	"net/http"
	"net/netip"
	"testing"
)

func TestChecked(t *testing.T) {
	private := errors.New("private")
	f := Checked(func(addr netip.AddrPort) error {
		if addr.Addr().IsPrivate() {
			return private
		}
		return nil
	}, 0).(fetch)
	for address, ok := range map[string]bool{
		"https://example.com/":     true,
		"http://example.com:443/":  true,
		"https://example.com:22/":  false,
		"http://93.184.215.14/":    true,
		"http://192.168.1.1/":      false,
		"https://[fd00::1]:443/":   false,
		"http://192.168.1.1:8080/": false,
	} {
		r, err := http.NewRequest("GET", address, nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := f.allowed(r); (err == nil) != ok {
			t.Errorf("%s: %v", address, err)
		}
	}
}
