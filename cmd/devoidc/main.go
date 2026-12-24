// Command devoidc runs a login provider for local development and the browser
// tests. It lets anyone sign in as anyone: never expose it.
package main

import (
	"flag"
	"log"
	"net/http"

	"github.com/simonschneider/butterbean/internal/oidctest"
)

func main() {
	addr := flag.String("addr", "localhost:9096", "address to listen on")
	flag.Parse()
	log.Printf("development login provider on http://%s", *addr)
	log.Fatal(http.ListenAndServe(*addr, oidctest.New("http://"+*addr, "butterbean", "dev-secret")))
}
