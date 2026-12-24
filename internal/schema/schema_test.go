package schema

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestGeneratedTypeScriptIsCurrent(t *testing.T) {
	got, err := os.ReadFile("../../web/src/schema.gen.ts")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != TypeScript() {
		t.Fatal("web/src/schema.gen.ts is out of date, run `make generate`")
	}
}

func TestTypesAreWellFormed(t *testing.T) {
	names := map[string]bool{}
	for _, typ := range Types {
		if names[typ.Name] {
			t.Errorf("type %s declared twice", typ.Name)
		}
		names[typ.Name] = true
		fields := map[string]bool{DeletedField: true, "id": true, "scope": true, "type": true}
		for _, f := range typ.Fields {
			if fields[f.Name] {
				t.Errorf("%s.%s is reserved or declared twice", typ.Name, f.Name)
			}
			fields[f.Name] = true
			if tsType(f.Kind) == "string" && f.Kind != String {
				t.Errorf("%s.%s has unknown kind %q", typ.Name, f.Name, f.Kind)
			}
		}
	}
}

func TestValidate(t *testing.T) {
	item, _ := Lookup("listItem")
	tests := []struct {
		name, fields string
		ok           bool
	}{
		{"partial", `{"checked":true}`, true},
		{"null resets", `{"name":null}`, true},
		{"deleted is implicit", `{"deleted":true}`, true},
		{"number", `{"createdAt":12.5}`, true},
		{"empty", `{}`, false},
		{"unknown field", `{"nope":1}`, false},
		{"wrong kind", `{"checked":"yes"}`, false},
		{"longest", `{"name":"` + strings.Repeat("ö", 200) + `"}`, true},
		{"too long", `{"name":"` + strings.Repeat("x", 201) + `"}`, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var values map[string]json.RawMessage
			if err := json.Unmarshal([]byte(tt.fields), &values); err != nil {
				t.Fatal(err)
			}
			if err := item.Validate(values); (err == nil) != tt.ok {
				t.Fatalf("ok = %v, err = %v", tt.ok, err)
			}
		})
	}
}
