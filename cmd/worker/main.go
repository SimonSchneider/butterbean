//go:build js

// Command worker is the application as WebAssembly, for Cloudflare Workers.
// cloudflare/worker.js runs it in a Durable Object.
package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"runtime/debug"
	"syscall/js"
	"time"

	"github.com/simonschneider/butterbean/internal/app"
	"github.com/simonschneider/butterbean/internal/offers"
	"github.com/simonschneider/butterbean/internal/store"
)

func main() {
	// The object may use 128 MB, and what WebAssembly has once taken stays taken.
	debug.SetMemoryLimit(64 << 20)
	host := js.Global().Get("butterbean")
	handler, work, err := start(func() { host.Call("wake") })
	if err != nil {
		slog.Error("couldn't start", "err", err)
		host.Call("failed", err.Error())
		return
	}
	host.Call("ready", js.FuncOf(func(_ js.Value, args []js.Value) any {
		return serve(handler, args[0], args[1])
	}), js.FuncOf(func(_ js.Value, args []js.Value) any {
		go func() { args[1].Invoke(work(args[0].Bool()).Milliseconds()) }()
		return nil
	}))
	select {}
}

// start returns what answers requests and what works in the background. The
// latter does a small part of what there is to do, and returns how long to wait
// before the next one. Before that, wake asks for it.
func start(wake func()) (http.Handler, func(tidy bool) time.Duration, error) {
	cfg, err := app.LoadConfig()
	if err != nil {
		return nil, nil, err
	}
	st, err := store.Open(cfg.DB)
	if err != nil {
		return nil, nil, err
	}
	ctx := context.Background()
	handler, of, err := app.New(ctx, cfg, st)
	if err != nil {
		return nil, nil, err
	}
	of.Asked = wake
	if who := os.Getenv("BUTTERBEAN_RECOVER"); who != "" {
		// There's no command line, but only the owner can read the logs.
		if text, err := app.Recover(ctx, cfg, st, who); err != nil {
			slog.Error("BUTTERBEAN_RECOVER", "err", err)
		} else {
			fmt.Println(text)
		}
	}
	return handler, func(tidy bool) time.Duration {
		if tidy {
			if err := st.DeleteUnusedPhotos(ctx); err != nil {
				slog.Error("delete unused photos", "err", err)
			}
		}
		switch {
		case len(cfg.Chains) == 0:
			return 24 * time.Hour
		case of.Step(ctx):
			return 0
		}
		return offers.CheckEvery
	}, nil
}

// serve answers a request in the background. It returns a function that
// cancels it.
func serve(handler http.Handler, req, res js.Value) js.Func {
	ctx, cancel := context.WithCancel(context.Background())
	body := make([]byte, req.Get("body").Length())
	js.CopyBytesToGo(body, req.Get("body"))
	var onCancel js.Func
	onCancel = js.FuncOf(func(js.Value, []js.Value) any { cancel(); return nil })
	go func() {
		defer onCancel.Release()
		defer cancel()
		w := &response{header: http.Header{}, to: res}
		defer w.close()
		defer func() { // like net/http, so that one request can't take down the rest
			if err := recover(); err != nil {
				slog.Error("panic", "err", err, "stack", string(debug.Stack()))
				w.WriteHeader(http.StatusInternalServerError)
			}
		}()
		r, err := http.NewRequestWithContext(ctx, req.Get("method").String(), req.Get("url").String(), bytes.NewReader(body))
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		r.RequestURI = r.URL.RequestURI()
		headers := req.Get("headers")
		for i := range headers.Length() {
			r.Header.Add(headers.Index(i).Index(0).String(), headers.Index(i).Index(1).String())
		}
		handler.ServeHTTP(w, r)
	}()
	return onCancel
}

// response passes on what a handler writes, as it's written.
type response struct {
	header http.Header
	to     js.Value
	begun  bool
}

func (w *response) Header() http.Header { return w.header }

func (w *response) WriteHeader(status int) {
	if w.begun {
		return
	}
	w.begun = true
	headers := []any{}
	for name, values := range w.header {
		for _, v := range values {
			headers = append(headers, []any{name, v})
		}
	}
	w.to.Call("begin", status, headers)
}

func (w *response) Write(b []byte) (int, error) {
	w.WriteHeader(http.StatusOK)
	chunk := js.Global().Get("Uint8Array").New(len(b))
	js.CopyBytesToJS(chunk, b)
	if !w.to.Call("write", chunk).Bool() {
		return 0, errors.New("the client is gone")
	}
	return len(b), nil
}

// Flush has nothing to do, but live updates check that it's there.
func (w *response) Flush() {}

func (w *response) close() {
	w.WriteHeader(http.StatusOK)
	w.to.Call("end")
}
