// Command butterbean is the whole application in one binary.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/simonschneider/butterbean/internal/auth"
	"github.com/simonschneider/butterbean/internal/offers"
	"github.com/simonschneider/butterbean/internal/server"
	"github.com/simonschneider/butterbean/internal/store"
	"github.com/simonschneider/butterbean/web"
)

func main() {
	run := serve
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		run = healthcheck
	} else if len(os.Args) == 3 && os.Args[1] == "backup" {
		run = backup
	} else if len(os.Args) > 1 {
		fmt.Fprintln(os.Stderr, "usage: butterbean [healthcheck | backup FILE]\n\nSettings are read from the environment, see the README.")
		os.Exit(2)
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "butterbean:", err)
		os.Exit(1)
	}
}

type config struct {
	addr, db string
	auth     auth.Config
	chains   []offers.Source
	primat   string // API key
}

func loadConfig() (config, error) {
	var errs []error
	required := func(name string) string {
		v := os.Getenv(name)
		if v == "" {
			errs = append(errs, fmt.Errorf("%s is not set", name))
		}
		return v
	}
	c := config{
		addr:   envOr("BUTTERBEAN_ADDR", ":8080"),
		db:     databasePath(),
		primat: os.Getenv("BUTTERBEAN_PRIMAT_KEY"),
		auth: auth.Config{
			Issuer:       required("BUTTERBEAN_OIDC_ISSUER"),
			ClientID:     required("BUTTERBEAN_OIDC_CLIENT_ID"),
			ClientSecret: os.Getenv("BUTTERBEAN_OIDC_CLIENT_SECRET"),
		},
	}
	for name, into := range map[string]*string{"BUTTERBEAN_OIDC_CLIENT_SECRET_FILE": &c.auth.ClientSecret, "BUTTERBEAN_PRIMAT_KEY_FILE": &c.primat} {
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
		c.auth.PublicURL = u
	}
	switch v := envOr("BUTTERBEAN_OFFERS", "on"); v {
	case "on":
		c.chains = offers.Chains()
		if c.primat != "" {
			c.chains = append(c.chains, offers.PrimatChains(c.primat)...)
		}
	case "off":
		c.primat = ""
	default:
		errs = append(errs, fmt.Errorf("BUTTERBEAN_OFFERS must be on or off, got %q", v))
	}
	ttl, err := time.ParseDuration(envOr("BUTTERBEAN_SESSION_TTL", "2160h"))
	if err != nil || ttl <= 0 {
		errs = append(errs, errors.New("BUTTERBEAN_SESSION_TTL must be a duration such as 720h"))
	}
	c.auth.SessionTTL = ttl
	return c, errors.Join(errs...)
}

func databasePath() string { return envOr("BUTTERBEAN_DB", "butterbean.db") }

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func serve() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	st, err := store.Open(cfg.db)
	if err != nil {
		return err
	}
	defer st.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	of := offers.New(st, offers.NewClient(nil), cfg.chains...)
	if cfg.primat != "" {
		of.ReadPrices(cfg.primat)
	}
	handler, err := server.New(ctx, st, auth.New(cfg.auth, st), of, cfg.auth.PublicURL, web.Files())
	if err != nil {
		return err
	}
	go tidy(ctx, st)
	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       time.Minute,
		IdleTimeout:       2 * time.Minute,
		// No WriteTimeout: live update connections stay open.
	}
	reading := make(chan struct{})
	go func() { of.Run(ctx); close(reading) }()
	defer func() { stop(); <-reading }() // before the database closes
	failed := make(chan error, 1)
	go func() { failed <- srv.ListenAndServe() }()
	slog.Info("butterbean is running", "addr", cfg.addr, "url", cfg.auth.PublicURL.String(), "db", cfg.db)
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdown)
}

// tidy deletes what isn't needed any more, now and then once a day.
func tidy(ctx context.Context, st *store.Store) {
	day := time.NewTicker(24 * time.Hour)
	defer day.Stop()
	for {
		if err := st.DeleteUnusedPhotos(ctx); err != nil && ctx.Err() == nil {
			slog.Error("delete unused photos", "err", err)
		}
		select {
		case <-day.C:
		case <-ctx.Done():
			return
		}
	}
}

// backup copies the database, also while a server is using it.
func backup() error {
	return store.Backup(context.Background(), databasePath(), os.Args[2])
}

// healthcheck asks a running server on this machine how it is doing. The
// Docker image has no other tool that could.
func healthcheck() error {
	_, port, err := net.SplitHostPort(envOr("BUTTERBEAN_ADDR", ":8080"))
	if err != nil {
		return err
	}
	client := &http.Client{Timeout: 5 * time.Second}
	res, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/healthz")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return errors.New(res.Status)
	}
	return nil
}
