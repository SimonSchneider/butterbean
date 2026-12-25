// Command butterbean is the whole application in one binary.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/simonschneider/butterbean/internal/app"
	"github.com/simonschneider/butterbean/internal/store"
)

func main() {
	run := serve
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		run = healthcheck
	} else if len(os.Args) == 3 && os.Args[1] == "backup" {
		run = backup
	} else if len(os.Args) == 3 && os.Args[1] == "recover" {
		run = recoverAccount
	} else if len(os.Args) > 1 {
		fmt.Fprintln(os.Stderr, "usage: butterbean [healthcheck | backup FILE | recover NAME]\n\nSettings are read from the environment, see the README.")
		os.Exit(2)
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "butterbean:", err)
		os.Exit(1)
	}
}

func serve() error {
	cfg, err := app.LoadConfig()
	if err != nil {
		return err
	}
	st, err := store.Open(cfg.DB)
	if err != nil {
		return err
	}
	defer st.Close()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	handler, of, err := app.New(ctx, cfg, st)
	if err != nil {
		return err
	}
	go tidy(ctx, st)
	srv := &http.Server{
		Addr:              cfg.Addr,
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
	slog.Info("butterbean is running", "addr", cfg.Addr, "url", cfg.Auth.PublicURL.String(), "db", cfg.DB)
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
	return store.Backup(context.Background(), app.DatabasePath(), os.Args[2])
}

// recoverAccount prints a link that lets someone who lost their passkeys add a
// new one, also while a server is using the database.
func recoverAccount() error {
	cfg, err := app.LoadConfig()
	if err != nil {
		return err
	}
	if cfg.Auth.Passkeys == nil {
		return errors.New("this only helps with passkeys, and BUTTERBEAN_PASSKEYS isn't on")
	}
	if _, err := os.Stat(cfg.DB); err != nil {
		return err // or this would make a new, empty database
	}
	st, err := store.Open(cfg.DB)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()
	users, err := st.FindUsers(ctx, os.Args[2])
	if err != nil {
		return err
	}
	switch len(users) {
	case 0:
		return fmt.Errorf("there's nobody called %q", os.Args[2])
	case 1:
	default:
		fmt.Fprintln(os.Stderr, "Several people have that name. Use one of these ids instead:")
		for _, u := range users {
			fmt.Fprintf(os.Stderr, "  %s  %s %s\n", u.ID, u.Name, u.Email)
		}
		return errors.New("no link was made")
	}
	token, err := st.CreatePasskeyLink(ctx, users[0].ID, store.RecoveryLinkTTL)
	if err != nil {
		return err
	}
	fmt.Printf("Send this link to %s only. It lets whoever opens it into the account, once, for 24 hours:\n\n  %s\n", users[0].Name, cfg.Auth.PublicURL.JoinPath("passkey", token))
	return nil
}

// healthcheck asks a running server on this machine how it is doing. The
// Docker image has no other tool that could.
func healthcheck() error {
	_, port, err := net.SplitHostPort(app.Address())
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
