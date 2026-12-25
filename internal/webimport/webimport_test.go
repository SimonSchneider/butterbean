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
	"time"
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
		if !strings.Contains(r.Header.Get("Accept"), "*/*") {
			w.WriteHeader(http.StatusUnsupportedMediaType) // as undertian.com does
			return
		}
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

func TestParseMicrodata(t *testing.T) {
	// Built like the pages of undertian.com: the JSON-LD has no recipe, the
	// attributes aren't always apart, and there are scripts in between.
	got := parsed(t, `<html><head><title>A <b itemprop="name">title</title>
<script type="application/ld+json">{"@graph":[{"@type":"WebPage","name":"Gryta"}]}</script></head><body>
<!-- <div itemscope itemtype="http://schema.org/Recipe"> --><div itemscope itemtype="http://schema.org/WebPage">
<article class="recept" itemscope itemtype="http://schema.org/Recipe">
<svg><path d="M1 1"/></svg><img src="/img/g.jpg?a=1&amp;b=2" alt="Gryta > soppa"itemprop="image" >
<h1 itemprop="name">Gryta &amp; ris</h1>
<a href="/tag/1"><span itemprop="recipeCuisine">Vegetariskt</span></a><a href="/tag/2" itemprop="recipeCuisine">Veganskt</a>
<span itemprop="cookTime" content="PT30M"> 30 min </span><time itemprop=prepTime datetime=PT10M>10 min</time>
<meta itemprop="recipeYield" content="4 portioner">
<div itemprop="description"><p>En riktig
 storfavorit!<b><br />
</b></p><script>if (a < b) document.write("<p>no</p>")</script></div>
<div itemprop="recipeInstructions"><p>Koka riset.</p>
<p>Hacka lök<br>och vitlök.</div>
<div style="display: none"><span itemprop="recipeIngredient">4 port ris</span><span itemprop="recipeIngredient">  Salt</span>
<div itemprop="nutrition" itemscope itemtype="http://schema.org/NutritionInformation"><span itemprop="calories">400 kcal</span></div>
<div itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">Someone</span></div></div>
<div itemscope itemtype="http://schema.org/Recipe"><span itemprop="name">Another</span><span itemprop="recipeIngredient">1 ägg</span></div>
</article></div></body></html>`)
	want := Recipe{
		Title:       "Gryta & ris",
		Description: "En riktig storfavorit!",
		Servings:    "4 portioner",
		PrepMinutes: 10,
		CookMinutes: 30,
		Ingredients: []string{"4 port ris", "Salt"},
		Steps:       []Step{{"Koka riset.", false}, {"Hacka lök", false}, {"och vitlök.", false}},
		Tags:        []string{"Vegetariskt", "Veganskt"},
		Nutrition:   "Energy: 400 kcal",
		SourceName:  "example.se",
		SourceURL:   "https://www.example.se/recept/bullar",
		PhotoURL:    "https://www.example.se/img/g.jpg?a=1&b=2",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %+v\nwant %+v", got, want)
	}

	got = parsed(t, `<div itemscope itemtype="https://schema.org/Recipe"><p itemprop="name">A</p><ol>
<li itemprop="recipeInstructions" itemscope itemtype="https://schema.org/HowToStep"><span itemprop="text">Chop.</span></li>
<li itemprop="recipeInstructions" itemscope itemtype="https://schema.org/HowToStep">Fry.</li></ol>`)
	if want := []Step{{"Chop.", false}, {"Fry.", false}}; !reflect.DeepEqual(got.Steps, want) {
		t.Errorf("steps: %+v", got.Steps)
	}
}

func TestParsePortionsInScript(t *testing.T) {
	const script = `<script>
	window.recipeSettings = {
		ingredients: [{"part_name":"","part":[{"amount":"2","unit":"port","type":"ris","alternative":false}]}],
		multiplier: 4,
		unit: "portioner",
		unitSingle: "portion",
		steps: null                    }
	</script>`
	const recipe = `<div itemscope itemtype="http://schema.org/Recipe"><b itemprop="name">A</b><b itemprop="recipeIngredient">2 port ris</b>`
	if r := parsed(t, recipe+script); r.Servings != "4 portioner" {
		t.Errorf("%q", r.Servings)
	}
	if r := parsed(t, recipe+`<b itemprop="recipeYield">6 bitar</b>`+script); r.Servings != "6 bitar" {
		t.Errorf("what the recipe states goes first: %q", r.Servings)
	}
}

func TestParseHostilePages(t *testing.T) {
	const recipe = `<div itemscope itemtype="https://schema.org/Recipe">`
	for name, page := range map[string]string{
		"deep":              recipe + strings.Repeat(`<b itemprop="name">x`, 20_000),
		"many nested":       strings.Repeat(recipe+strings.Repeat(`<b itemprop="name">`, 400)+strings.Repeat("x", 2000)+strings.Repeat("</b>", 400)+"</div>", 10),
		"unclosed comments": recipe + strings.Repeat(`<!--<b>`, 20_000),
		"unclosed quotes":   recipe + strings.Repeat(`<a "<b>`, 20_000),
	} {
		start := time.Now()
		parse([]byte(page), &url.URL{})
		if d := time.Since(start); d > 10*time.Second {
			t.Errorf("%s took %v", name, d)
		}
	}
}

func TestMinutes(t *testing.T) {
	for s, want := range map[string]int{"PT45M": 45, "PT1H30M": 90, "P0DT0H20M0S": 20, "PT90M": 90, "P1D": 1440, "PT1.5H": 90, "PT": 0, "45 min": 0, "": 0} {
		if got := minutes(s); got != want {
			t.Errorf("%q: %d, want %d", s, got, want)
		}
	}
}
