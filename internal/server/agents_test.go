package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/simonschneider/butterbean/internal/store"
)

const verifier, challenge = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" // from RFC 7636

type tokens struct {
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
}

func (e *env) register(redirects ...string) string {
	e.Helper()
	var client struct {
		ID string `json:"client_id"`
	}
	e.anonymous().call("POST", "/auth/agents/register", map[string]any{"client_name": "Claude", "redirect_uris": redirects}, 201, &client)
	return client.ID
}

func ask(client, redirect string) url.Values {
	return url.Values{"response_type": {"code"}, "client_id": {client}, "redirect_uri": {redirect}, "code_challenge": {challenge}, "code_challenge_method": {"S256"}, "state": {"s t"}}
}

func (e *env) token(form url.Values, wantStatus int) (out tokens) {
	e.Helper()
	res, err := http.PostForm(e.url+"/auth/agents/token", form)
	if err != nil {
		e.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != wantStatus {
		e.Fatalf("got %d %s, want %d", res.StatusCode, body, wantStatus)
	}
	json.Unmarshal(body, &out)
	return out
}

// connect does what a program does to get into someone's recipes.
func (c *client) connect() tokens {
	c.env.Helper()
	const registered, redirect = "http://localhost/callback", "http://localhost:3118/callback"
	id := c.env.register(registered)
	var asked struct{ Name, User, Deny string }
	query := "?" + ask(id, redirect).Encode()
	c.call("GET", "/api/agents/request"+query, nil, 200, &asked)
	if asked.Name != "Claude" || asked.User != c.user.Name || !strings.Contains(asked.Deny, "error=access_denied") {
		c.env.Fatalf("asked %+v", asked)
	}
	var allowed struct{ Redirect string }
	c.call("POST", "/api/agents/request"+query, nil, 200, &allowed)
	to, err := url.Parse(allowed.Redirect)
	if err != nil || to.Host != "localhost:3118" || to.Query().Get("state") != "s t" || to.Query().Get("iss") != c.env.url {
		c.env.Fatalf("sent to %s", allowed.Redirect)
	}
	form := url.Values{"grant_type": {"authorization_code"}, "code": {to.Query().Get("code")}, "client_id": {id}, "redirect_uri": {redirect}, "code_verifier": {verifier}}
	out := c.env.token(form, 200)
	c.env.token(form, 400) // a code works once
	return c.env.token(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {out.Refresh}, "client_id": {id}}, 200)
}

type answer struct {
	Result struct {
		ProtocolVersion string
		ResultType      string
		Tools           []struct {
			Name        string
			InputSchema struct{ Type string }
		}
		Content []struct{ Text string }
		IsError bool
	}
	Error *struct{ Code int }
}

func (e *env) post(token, body string, headers map[string]string) (*http.Response, answer) {
	e.Helper()
	req, err := http.NewRequest("POST", e.url+"/mcp", strings.NewReader(body))
	if err != nil {
		e.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	var out answer
	if len(b) > 0 && res.StatusCode != 401 {
		if err := json.Unmarshal(b, &out); err != nil {
			e.Fatalf("%v in %s", err, b)
		}
	}
	return res, out
}

// use calls a tool, and reads its answer into out.
func (e *env) use(token, tool string, args, out any) (problem string) {
	e.Helper()
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": map[string]any{"name": tool, "arguments": args}})
	res, got := e.post(token, string(body), nil)
	if res.StatusCode != 200 || got.Error != nil || len(got.Result.Content) != 1 {
		e.Fatalf("%s: %s %+v", tool, res.Status, got)
	}
	text := got.Result.Content[0].Text
	if got.Result.IsError {
		return text
	}
	if out != nil {
		if err := json.NewDecoder(bytes.NewReader([]byte(text))).Decode(out); err != nil {
			e.Fatal(err)
		}
	}
	return ""
}

func TestAgentFindsOutWhereToSignIn(t *testing.T) {
	e := newEnv(t)
	res, _ := e.post("", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`, nil)
	m := regexp.MustCompile(`^Bearer resource_metadata="([^"]+)"$`).FindStringSubmatch(res.Header.Get("WWW-Authenticate"))
	if res.StatusCode != 401 || m == nil {
		t.Fatal(res.Status, res.Header)
	}
	var resource struct {
		Resource string
		Servers  []string `json:"authorization_servers"`
	}
	e.anonymous().call("GET", strings.TrimPrefix(m[1], e.url), nil, 200, &resource)
	if resource.Resource != e.url+"/mcp" || len(resource.Servers) != 1 || resource.Servers[0] != e.url {
		t.Fatalf("got %+v", resource)
	}
	var server map[string]any
	e.anonymous().call("GET", "/.well-known/oauth-authorization-server", nil, 200, &server)
	if server["issuer"] != e.url || server["authorization_endpoint"] != e.url+"/connect" {
		t.Fatalf("got %v", server)
	}
}

func TestAgentOnlyGetsAnAnswerWhereItRegistered(t *testing.T) {
	e := newEnv(t)
	anna := e.login("Anna")
	for _, bad := range []string{"javascript:alert(1)", "http://evil.example/", "https://a@evil.example/", "/here", "https://evil.example/#x"} {
		e.anonymous().call("POST", "/auth/agents/register", map[string]any{"redirect_uris": []string{bad}}, 400, nil)
	}
	id := e.register("https://claude.example/callback", "http://127.0.0.1/callback")
	request := func(change func(url.Values), want int) {
		t.Helper()
		q := ask(id, "https://claude.example/callback")
		change(q)
		anna.call("POST", "/api/agents/request?"+q.Encode(), nil, want, nil)
	}
	set := func(name, value string) func(url.Values) { return func(q url.Values) { q.Set(name, value) } }
	request(set("state", "x"), 200)
	request(set("resource", e.url+"/mcp"), 200)
	request(set("redirect_uri", "http://127.0.0.1:99/callback"), 200)
	request(set("redirect_uri", "https://claude.example:99/callback"), 400)
	request(set("redirect_uri", "https://evil.example/callback"), 400)
	request(set("redirect_uri", "http://localhost/callback"), 400)
	request(set("resource", "https://other.example/mcp"), 400)
	request(set("code_challenge_method", "plain"), 400)
	request(set("client_id", "nonsense"), 400)
	e.anonymous().call("POST", "/api/agents/request?"+ask(id, "https://claude.example/callback").Encode(), nil, 401, nil)
}

func TestAgentChangesRecipes(t *testing.T) {
	e := newEnv(t)
	anna := e.login("Anna")
	const book, recipe, stock, onion = "book-book-1", "stew-stew-1", "stock-stock", "onion-onion"
	add := func(typ, id string, fields map[string]any) map[string]any {
		op := write(typ, book, id, "")
		op["fields"] = fields
		return op
	}
	res := anna.sync(write("book", book, book, "Weekdays"),
		add("recipe", recipe, map[string]any{"title": "Stew & more"}),
		add("recipe", stock, map[string]any{"title": "Stock"}),
		add("ingredient", onion, map[string]any{"recipe": recipe, "position": 0, "text": "1 gul lök", "name": "gul lök"}))
	if slices.ContainsFunc(res.Results, func(r store.Rejection) bool { return r != store.Accepted }) {
		t.Fatal(res.Results)
	}
	agent := anna.connect()

	var list struct{ Recipes []store.RecipeSummary }
	e.use(agent.Access, "list_recipes", map[string]any{"without": "preparation", "search": "STEW"}, &list)
	if len(list.Recipes) != 1 || list.Recipes[0].Title != "Stew & more" {
		t.Fatalf("got %+v", list)
	}
	if p := e.use(agent.Access, "set_preparations", map[string]any{"recipe": recipe, "preparations": []any{map[string]string{"ingredient": onion, "preparation": "finhackad"}}}, nil); p != "" {
		t.Fatal(p)
	}
	var read struct{ Recipes []store.Recipe }
	e.use(agent.Access, "get_recipes", map[string]any{"ids": []string{recipe}}, &read)
	if read.Recipes[0].Ingredients[0].Preparation != "finhackad" {
		t.Fatalf("got %+v", read)
	}
	change := map[string]any{"id": recipe, "version": read.Recipes[0].Version, "tags": []string{"vardag"}, "subrecipes": []any{map[string]any{"recipe": stock, "batches": 0.5}}}
	var changed store.Recipe
	if p := e.use(agent.Access, "update_recipe", change, &changed); p != "" {
		t.Fatal(p)
	}
	if len(changed.Subrecipes) != 1 || changed.Subrecipes[0].Title != "Stock" || changed.Subrecipes[0].Batches != 0.5 {
		t.Fatalf("got %+v", changed)
	}
	if p := e.use(agent.Access, "update_recipe", change, nil); !strings.Contains(p, "Read it again") {
		t.Fatalf("got %q", p)
	}
	if p := e.use(agent.Access, "update_recipe", map[string]any{"id": recipe, "titel": "x"}, nil); !strings.Contains(p, "titel") {
		t.Fatalf("got %q", p)
	}
	if p := e.use(agent.Access, "set_ingredient_categories", map[string]any{"choices": []any{map[string]string{"name": "gul lök", "category": "produce"}}}, nil); p != "" {
		t.Fatal(p)
	}
	var ingredients struct{ Ingredients []store.IngredientUse }
	e.use(agent.Access, "list_ingredients", nil, &ingredients)
	if len(ingredients.Ingredients) != 1 || ingredients.Ingredients[0].Category != "produce" {
		t.Fatalf("got %+v", ingredients)
	}

	// Its token is for this only, and gone once it's removed.
	req, _ := http.NewRequest("GET", e.url+"/api/me", nil)
	req.Header.Set("Authorization", "Bearer "+agent.Access)
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != 401 {
		t.Fatal(res.Status, err)
	}
	var agents []store.Agent
	anna.call("GET", "/api/agents", nil, 200, &agents)
	if len(agents) != 1 || agents[0].Name != "Claude" {
		t.Fatalf("got %+v", agents)
	}
	anna.call("DELETE", "/api/agents/"+agents[0].ID, nil, 204, nil)
	if res, _ := e.post(agent.Access, `{}`, nil); res.StatusCode != 401 {
		t.Fatal(res.Status)
	}
}

func TestProtocolVersions(t *testing.T) {
	e := newEnv(t)
	token := e.login("Anna").connect().Access
	headers := func(version, method string) map[string]string {
		return map[string]string{"MCP-Protocol-Version": version, "Mcp-Method": method}
	}
	modern := func(version, method string) string {
		return `{"jsonrpc":"2.0","id":1,"method":"` + method + `","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"` + version + `"}}}`
	}
	for _, tt := range []struct {
		name, body   string
		headers      map[string]string
		status, code int
	}{
		{"initialize", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`, nil, 200, 0},
		{"initialized", `{"jsonrpc":"2.0","method":"notifications/initialized"}`, nil, 202, 0},
		{"old list", `{"jsonrpc":"2.0","id":"a","method":"tools/list"}`, map[string]string{"MCP-Protocol-Version": "2025-06-18"}, 200, 0},
		{"old unknown method", `{"jsonrpc":"2.0","id":1,"method":"resources/list"}`, nil, 200, -32601},
		{"discover", modern("2026-07-28", "server/discover"), headers("2026-07-28", "server/discover"), 200, 0},
		{"new list", modern("2026-07-28", "tools/list"), headers("2026-07-28", "tools/list"), 200, 0},
		{"new unknown method", modern("2026-07-28", "ping"), headers("2026-07-28", "ping"), 404, -32601},
		{"future version", modern("2030-01-01", "tools/list"), headers("2030-01-01", "tools/list"), 400, -32022},
		{"other method in header", modern("2026-07-28", "tools/list"), headers("2026-07-28", "tools/call"), 400, -32020},
		{"no headers", modern("2026-07-28", "tools/list"), nil, 400, -32020},
		{"several at once", `[]`, nil, 400, -32600},
		{"not JSON", `{`, nil, 400, -32700},
	} {
		res, got := e.post(token, tt.body, tt.headers)
		code := 0
		if got.Error != nil {
			code = got.Error.Code
		}
		if res.StatusCode != tt.status || code != tt.code {
			t.Errorf("%s: got %d and %d, want %d and %d", tt.name, res.StatusCode, code, tt.status, tt.code)
		}
		if strings.HasSuffix(tt.name, "list") {
			if len(got.Result.Tools) != 6 || (got.Result.ResultType == "complete") != (tt.name == "new list") {
				t.Errorf("%s: got %+v", tt.name, got.Result)
			}
			for _, tool := range got.Result.Tools {
				if tool.InputSchema.Type != "object" {
					t.Errorf("%s has no schema", tool.Name)
				}
			}
		}
		if tt.name == "initialize" && got.Result.ProtocolVersion != "2025-06-18" {
			t.Errorf("got %+v", got.Result)
		}
	}
	res, err := http.DefaultClient.Do(&http.Request{Method: "GET", URL: mustParse(e.url + "/mcp"), Header: http.Header{"Authorization": {"Bearer " + token}}})
	if err != nil || res.StatusCode != 405 {
		t.Error(res.Status, err)
	}
}

func mustParse(raw string) *url.URL {
	u, err := url.Parse(raw)
	if err != nil {
		panic(err)
	}
	return u
}

func TestCategoriesAreThoseOfTheApp(t *testing.T) {
	src, err := os.ReadFile("../../web/src/guess.ts")
	if err != nil {
		t.Fatal(err)
	}
	_, list, _ := strings.Cut(string(src), "export const builtIn = {")
	list, _, _ = strings.Cut(list, "}")
	var keys []string
	for _, m := range regexp.MustCompile(`(?m)^\s+(\w+):`).FindAllStringSubmatch(list, -1) {
		keys = append(keys, m[1])
	}
	if want := append(keys, "other"); !slices.Equal(store.Categories, want) {
		t.Errorf("got %q, want %q", store.Categories, want)
	}
}

func TestAgentOnlyClearsExplicitValues(t *testing.T) {
	e := newEnv(t)
	a := e.login("Cook")
	const book, recipe, ingredient = "book-00001", "dish-00001", "line-00001"
	line := write("ingredient", book, ingredient, "")
	line["fields"] = map[string]any{"recipe": recipe, "text": "1 onion", "name": "onion", "preparation": "dice"}
	dish := write("recipe", book, recipe, "")
	dish["fields"] = map[string]any{"title": "Test"}
	for _, r := range a.sync(write("book", book, book, "Kitchen"), dish, line).Results {
		if r != store.Accepted {
			t.Fatal(r)
		}
	}
	agent := a.connect()
	prepare := func(items ...map[string]any) string {
		return e.use(agent.Access, "set_preparations", map[string]any{"recipe": recipe, "preparations": items}, nil)
	}
	choose := func(items ...map[string]any) string {
		return e.use(agent.Access, "set_ingredient_categories", map[string]any{"choices": items}, nil)
	}
	check := func(preparation, category string) {
		t.Helper()
		var recipes struct{ Recipes []store.Recipe }
		if p := e.use(agent.Access, "get_recipes", map[string]any{"ids": []string{recipe}}, &recipes); p != "" {
			t.Fatal(p)
		}
		if got := recipes.Recipes[0].Ingredients[0].Preparation; got != preparation {
			t.Errorf("preparation became %q, want %q", got, preparation)
		}
		var list store.IngredientList
		if p := e.use(agent.Access, "list_ingredients", nil, &list); p != "" {
			t.Fatal(p)
		}
		if got := list.Ingredients[0].Category; got != category {
			t.Errorf("category became %q, want %q", got, category)
		}
	}
	if p := choose(map[string]any{"name": "onion", "category": "produce"}); p != "" {
		t.Fatal(p)
	}
	clearPrep := map[string]any{"ingredient": ingredient, "preparation": ""}
	clearChoice := map[string]any{"name": "onion", "category": ""}
	for name, problem := range map[string]string{
		"missing preparation":       prepare(map[string]any{"ingredient": ingredient}),
		"whitespace preparation":    prepare(map[string]any{"ingredient": ingredient, "preparation": "  "}),
		"too many categories":       choose(slices.Repeat([]map[string]any{clearChoice}, 201)...),
		"missing category":          choose(map[string]any{"name": "onion"}),
		"null preparation in batch": prepare(clearPrep, map[string]any{"ingredient": ingredient, "preparation": nil}),
		"null category in batch":    choose(clearChoice, map[string]any{"name": "onion", "category": nil}),
		"no preparations":           prepare(),
		"no categories":             choose(),
	} {
		if problem == "" {
			t.Errorf("accepted %s", name)
		}
	}
	check("dice", "produce")
	if p := prepare(clearPrep); p != "" {
		t.Fatal(p)
	}
	if p := choose(clearChoice); p != "" {
		t.Fatal(p)
	}
	check("", "")
}
