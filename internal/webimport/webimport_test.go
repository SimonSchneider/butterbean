package webimport

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"reflect"
	"strings"
	"testing"
)

func TestCheckPublic(t *testing.T) {
	for addr, want := range map[string]bool{
		"93.184.216.34:443":       true,
		"8.8.8.8:80":              true,
		"[2a00:1450:4001::1]:443": true,
		"8.8.8.8:22":              false,
		"8.8.8.8:8080":            false,
		"127.0.0.1:80":            false,
		"127.1.2.3:80":            false,
		"0.0.0.0:80":              false,
		"10.0.0.1:80":             false,
		"172.16.0.1:80":           false,
		"172.31.255.255:443":      false,
		"192.168.1.1:80":          false,
		"169.254.169.254:80":      false, // cloud metadata
		"100.100.100.100:80":      false,
		"224.0.0.1:80":            false,
		"255.255.255.255:80":      false,
		"[::]:80":                 false,
		"[::1]:80":                false,
		"[::ffff:192.168.1.1]:80": false,
		"[::ffff:8.8.8.8]:80":     true,
		"[::192.168.1.1]:80":      false,
		"[64:ff9b::c0a8:101]:80":  false,
		"[2002:c0a8:101::]:80":    false,
		"[2001:0:c0a8:101::]:80":  false,
		"[fe80::1%eth0]:80":       false,
		"[fd00::1]:80":            false,
		"[ff02::1]:80":            false,
	} {
		if err := checkPublic(netip.MustParseAddrPort(addr)); (err == nil) != want {
			t.Errorf("%s: %v", addr, err)
		}
	}
}

func TestPrivateAddressesAreRefused(t *testing.T) {
	reached := false
	private := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { reached = true }))
	defer private.Close()
	port := strings.TrimPrefix(private.URL, "http://127.0.0.1")
	im := New()
	for _, u := range []string{private.URL, "http://localhost" + port, "http://2130706433" + port, "http://[::ffff:127.0.0.1]" + port} {
		if _, err := im.Import(context.Background(), u); !errors.Is(err, ErrUnreachable) {
			t.Errorf("%s: %v", u, err)
		}
	}

	// A page on an allowed server that redirects to a private one.
	public := httptest.NewServer(http.RedirectHandler(private.URL, http.StatusFound))
	defer public.Close()
	allowed := netip.MustParseAddrPort(strings.TrimPrefix(public.URL, "http://"))
	im = newImporter(func(a netip.AddrPort) error {
		if a == allowed {
			return nil
		}
		return checkPublic(a)
	})
	if _, err := im.Import(context.Background(), public.URL); !errors.Is(err, ErrUnreachable) {
		t.Errorf("redirect: %v", err)
	}
	if reached {
		t.Error("the private server was reached")
	}
}

func TestAddresses(t *testing.T) {
	for _, u := range []string{"", "file:///etc/passwd", "ftp://example.com/x", "gopher://example.com", "http://", "https://user:pw@example.com/", "http://a b/"} {
		if _, err := New().Import(context.Background(), u); !errors.Is(err, ErrAddress) {
			t.Errorf("%q: %v", u, err)
		}
	}
}

func TestImport(t *testing.T) {
	mux := http.NewServeMux()
	serve := func(path string, status int, contentType, body string) {
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", contentType)
			w.WriteHeader(status)
			w.Write([]byte(body))
		})
	}
	serve("/ok", 200, "text/html; charset=utf-8", `<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["water"]}</script>`)
	serve("/plain", 200, "text/html", `<h1>Hello</h1>`)
	serve("/pdf", 200, "application/pdf", `%PDF`)
	serve("/forbidden", 403, "text/html", ``)
	serve("/missing", 404, "text/html", ``)
	mux.Handle("/moved", http.RedirectHandler("/ok", http.StatusMovedPermanently))
	mux.Handle("/loop", http.RedirectHandler("/loop", http.StatusFound))
	mux.Handle("/file", http.RedirectHandler("file:///etc/passwd", http.StatusFound))
	srv := httptest.NewServer(mux)
	defer srv.Close()
	im := newImporter(func(netip.AddrPort) error { return nil })
	for path, want := range map[string]error{
		"/ok": nil, "/moved": nil, "/plain": ErrNoRecipe, "/pdf": ErrNoRecipe, "/forbidden": ErrRefused,
		"/missing": ErrUnreachable, "/loop": ErrUnreachable, "/file": ErrUnreachable,
	} {
		r, err := im.Import(context.Background(), srv.URL+path)
		if !errors.Is(err, want) {
			t.Errorf("%s: %v, want %v", path, err, want)
		}
		if want == nil && (r.Title != "Soup" || r.SourceURL != srv.URL+"/ok" || r.SourceName != "127.0.0.1") {
			t.Errorf("%s: %+v", path, r)
		}
	}
}

func TestPhoto(t *testing.T) {
	files := map[string]string{
		"/a.jpg":  "\xff\xd8\xff\xe0 jpeg",
		"/a.webp": "RIFF\x00\x00\x00\x00WEBPVP8 ",
		"/a.avif": "\x00\x00\x00\x20ftypavif",
		"/a.svg":  "<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>",
		"/page":   "<html>",
		"/huge":   "\xff\xd8\xff" + strings.Repeat("x", maxPhoto),
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg") // whatever the server claims
		w.Write([]byte(files[r.URL.Path]))
	}))
	defer srv.Close()
	im := newImporter(func(netip.AddrPort) error { return nil })
	for path, want := range map[string]string{"/a.jpg": "image/jpeg", "/a.webp": "image/webp", "/a.avif": "image/avif", "/a.svg": "", "/page": "", "/huge": ""} {
		data, got, err := im.Photo(context.Background(), srv.URL+path)
		if got != want || (want == "") != errors.Is(err, ErrNoPhoto) || want != "" && string(data) != files[path] {
			t.Errorf("%s: %q %v", path, got, err)
		}
	}
	if _, _, err := New().Photo(context.Background(), srv.URL+"/a.jpg"); !errors.Is(err, ErrUnreachable) {
		t.Errorf("private address: %v", err)
	}
}

func parsed(t *testing.T, page string) Recipe {
	t.Helper()
	u, _ := url.Parse("https://www.example.se/recept/bullar")
	r, ok := parse([]byte(page), u)
	if !ok {
		t.Fatal("no recipe found")
	}
	return r
}

func TestParseFullRecipe(t *testing.T) {
	// The mistakes are on purpose: a line break in a string, double escaping.
	got := parsed(t, `<html><head><meta property="og:site_name" content="Mat &amp; Gl&auml;dje">
<script type="application/ld+json">{"@type":"WebSite","name":"x"}</script>
<script async type='application/ld+json' data-x="1">
{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},{"@type":["Recipe","NewsArticle"],
"name":"Kanelbullar &amp;amp; kaffe","description":"<p>Mjuka
 bullar.</p><p>Goda.</p>","image":[{"@type":"ImageObject","url":"/img/b.jpg"}],
"recipeYield":["20","20 bullar"],"prepTime":"PT1H","totalTime":"P0DT1H30M",
"recipeCategory":"Fika","recipeCuisine":["Svenskt"],"keywords":"bullar, fika,jäst",
"recipeIngredient":["2&nbsp;dl  mjölk","½ tsk salt",""," 5 dl vetemjöl"],
"recipeInstructions":[{"@type":"HowToSection","name":"Deg","itemListElement":[{"@type":"HowToStep","name":"Blanda","text":"Blanda allt."},{"@type":"HowToStep","text":"Jäs."}]},
{"@type":"HowToSection","name":"Bak","itemListElement":[{"@type":"HowToStep","text":"Grädda i 225&deg;."}]}],
"nutrition":{"@type":"NutritionInformation","calories":"210 kcal","fatContent":"7 g"}}]}
</script></head></html>`)
	want := Recipe{
		Title:       "Kanelbullar & kaffe",
		Description: "Mjuka bullar.\nGoda.",
		Servings:    "20 bullar",
		PrepMinutes: 60,
		CookMinutes: 30,
		Ingredients: []string{"2 dl mjölk", "½ tsk salt", "5 dl vetemjöl"},
		Steps:       []Step{{"Deg", true}, {"Blanda allt.", false}, {"Jäs.", false}, {"Bak", true}, {"Grädda i 225°.", false}},
		Tags:        []string{"Fika", "Svenskt", "bullar", "jäst"},
		Nutrition:   "Energy: 210 kcal\nFat: 7 g",
		SourceName:  "Mat & Glädje",
		SourceURL:   "https://www.example.se/recept/bullar",
		PhotoURL:    "https://www.example.se/img/b.jpg",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %+v\nwant %+v", got, want)
	}
}

func TestParseVariants(t *testing.T) {
	script := func(s string) string { return `<script type="application/ld+json">` + s + `</script>` }
	steps := func(r Recipe) string {
		var out []string
		for _, s := range r.Steps {
			out = append(out, s.Text)
		}
		return strings.Join(out, "|")
	}
	t.Run("instructions as HTML", func(t *testing.T) {
		r := parsed(t, script(`{"@type":"Recipe","name":"A","recipeInstructions":"<ol><li>Chop.</li><li>Fry at &lt; 200.</li></ol>"}`))
		if steps(r) != "Chop.|Fry at < 200." {
			t.Error(steps(r))
		}
	})
	t.Run("instructions as lines and lists", func(t *testing.T) {
		r := parsed(t, script(`[{"@type":"http://schema.org/Recipe","name":"A","recipeInstructions":[["Chop.\nFry."],"Eat.",{"@type":"ItemList","itemListElement":["Rest."]}]}]`))
		if steps(r) != "Chop.|Fry.|Eat.|Rest." {
			t.Error(steps(r))
		}
	})
	t.Run("the fullest of several recipes", func(t *testing.T) {
		r := parsed(t, script(`{"@type":"Recipe","name":"Teaser","recipeIngredient":["1 egg"]}`)+
			script(`{"@type":"WebPage","mainEntity":{"@type":"Recipe","name":"Main","recipeYield":4,"recipeIngredient":["1 egg","2 eggs"]}}`))
		if r.Title != "Main" || r.Servings != "4" {
			t.Errorf("%+v", r)
		}
	})
	t.Run("broken data next to good data", func(t *testing.T) {
		r := parsed(t, script(`{"@type":`)+script(`<!-- {"@type":"Recipe","name":"A","ingredients":"1 egg"}; -->`))
		if len(r.Ingredients) != 1 {
			t.Errorf("%+v", r)
		}
	})
	t.Run("unsafe photo", func(t *testing.T) {
		if r := parsed(t, script(`{"@type":"Recipe","name":"A","image":"javascript:alert(1)","recipeIngredient":["x"]}`)); r.PhotoURL != "" {
			t.Error(r.PhotoURL)
		}
	})
	t.Run("a name alone isn't a recipe", func(t *testing.T) {
		if _, ok := parse([]byte(script(`{"@type":"Recipe","name":"A"}`)), &url.URL{}); ok {
			t.Error("found one")
		}
	})
}

func TestMinutes(t *testing.T) {
	for s, want := range map[string]int{"PT45M": 45, "PT1H30M": 90, "P0DT0H20M0S": 20, "PT90M": 90, "P1D": 1440, "PT1.5H": 90, "PT": 0, "45 min": 0, "": 0} {
		if got := minutes(s); got != want {
			t.Errorf("%q: %d, want %d", s, got, want)
		}
	}
}
