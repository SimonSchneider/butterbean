// Package app puts the parts of the server together, wherever it runs.
package app

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/offers"
	"github.com/simonschneider/butterbean/internal/passkey"
	"github.com/simonschneider/butterbean/internal/server"
	"github.com/simonschneider/butterbean/internal/store"
	"github.com/simonschneider/butterbean/web"
)

// Config is everything that can be set.
type Config struct {
	Addr   string
	DB     string // file
	Auth   auth.Config
	Chains []offers.Source
	Primat string // API key
}

// LoadConfig reads the settings from the environment.
func LoadConfig() (Config, error) {
	var errs []error
	required := func(name string) string {
		v := os.Getenv(name)
		if v == "" {
			errs = append(errs, fmt.Errorf("%s is not set", name))
		}
		return v
	}
	c := Config{
		Addr:   Address(),
		DB:     DatabasePath(),
		Primat: os.Getenv("BUTTERBEAN_PRIMAT_KEY"),
		Auth: auth.Config{
			Issuer:       os.Getenv("BUTTERBEAN_OIDC_ISSUER"),
			ClientID:     os.Getenv("BUTTERBEAN_OIDC_CLIENT_ID"),
			ClientSecret: os.Getenv("BUTTERBEAN_OIDC_CLIENT_SECRET"),
			SetupCode:    os.Getenv("BUTTERBEAN_SETUP_CODE"),
		},
	}
	for name, into := range map[string]*string{"BUTTERBEAN_OIDC_CLIENT_SECRET_FILE": &c.Auth.ClientSecret, "BUTTERBEAN_PRIMAT_KEY_FILE": &c.Primat, "BUTTERBEAN_SETUP_CODE_FILE": &c.Auth.SetupCode} {
		if file := os.Getenv(name); file != "" {
			b, err := os.ReadFile(file)
			if err != nil {
				errs = append(errs, err)
			}
			*into = strings.TrimSpace(string(b))
		}
	}
	if raw := required("BUTTERBEAN_URL"); raw != "" {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || strings.Trim(u.Path, "/") != "" {
			errs = append(errs, fmt.Errorf("BUTTERBEAN_URL must look like https://food.example.com, got %q", raw))
		}
		c.Auth.PublicURL = u
	}
	switch v := envOr("BUTTERBEAN_PASSKEYS", "off"); v {
	case "on":
		if c.Auth.PublicURL != nil && c.Auth.PublicURL.Host != "" {
			site, err := passkey.NewSite(c.Auth.PublicURL)
			if err != nil {
				errs = append(errs, fmt.Errorf("BUTTERBEAN_URL: %w", err))
			}
			c.Auth.Passkeys = &site
		}
	case "off":
	default:
		errs = append(errs, fmt.Errorf("BUTTERBEAN_PASSKEYS must be on or off, got %q", v))
	}
	if os.Getenv("BUTTERBEAN_PASSKEYS") != "on" || c.Auth.Issuer != "" || c.Auth.ClientID != "" {
		required("BUTTERBEAN_OIDC_ISSUER")
		required("BUTTERBEAN_OIDC_CLIENT_ID")
	}
	if n := len(c.Auth.SetupCode); n > 0 && n < auth.MinSetupCode {
		// Nothing else keeps strangers from trying codes.
		errs = append(errs, fmt.Errorf("BUTTERBEAN_SETUP_CODE must have at least %d characters", auth.MinSetupCode))
	}
	switch v := envOr("BUTTERBEAN_OFFERS", "on"); v {
	case "on":
		c.Chains = offers.Chains()
		if c.Primat != "" {
			c.Chains = append(c.Chains, offers.PrimatChains(c.Primat)...)
		}
	case "off":
		c.Primat = ""
	default:
		errs = append(errs, fmt.Errorf("BUTTERBEAN_OFFERS must be on or off, got %q", v))
	}
	ttl, err := time.ParseDuration(envOr("BUTTERBEAN_SESSION_TTL", "2160h"))
	if err != nil || ttl <= 0 {
		errs = append(errs, errors.New("BUTTERBEAN_SESSION_TTL must be a duration such as 720h"))
	}
	c.Auth.SessionTTL = ttl
	return c, errors.Join(errs...)
}

// DatabasePath is where the database is.
func DatabasePath() string { return envOr("BUTTERBEAN_DB", "butterbean.db") }

// Address is what to listen on.
func Address() string { return envOr("BUTTERBEAN_ADDR", ":8080") }

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// New returns what handles requests, and what reads offers and prices. The
// caller has to keep the latter going. Live updates end with done.
func New(done context.Context, cfg Config, st *store.Store) (http.Handler, *offers.Service, error) {
	of := offers.New(st, offers.NewClient(nil), cfg.Chains...)
	if cfg.Primat != "" {
		of.ReadPrices(cfg.Primat)
	}
	handler, err := server.New(done, st, auth.New(cfg.Auth, st), of, cfg.Auth.PublicURL, web.Files())
	return handler, of, err
}
