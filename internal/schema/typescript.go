package schema

import (
	"fmt"
	"strings"
)

// TypeScript renders the types for the web app.
func TypeScript() string {
	var b strings.Builder
	b.WriteString("// Code generated from internal/schema by `make generate`. DO NOT EDIT.\n\n")
	b.WriteString("export interface Types {\n")
	for _, t := range Types {
		fmt.Fprintf(&b, "  %s: {\n", t.Name)
		for _, f := range t.Fields {
			fmt.Fprintf(&b, "    %s: %s;\n", f.Name, tsType(f.Kind))
		}
		b.WriteString("  };\n")
	}
	b.WriteString("}\n\nexport type TypeName = keyof Types;\n\n")

	b.WriteString("export type RootTypeName =")
	for _, t := range Types {
		if t.Root {
			fmt.Fprintf(&b, " | %q", t.Name)
		}
	}
	b.WriteString(";\n\n/** Values of fields that were never written, or were set to null. */\n")
	b.WriteString("export const defaults: { [T in TypeName]: Types[T] } = {\n")
	for _, t := range Types {
		fmt.Fprintf(&b, "  %s: {", t.Name)
		for i, f := range t.Fields {
			if i > 0 {
				b.WriteString(",")
			}
			fmt.Fprintf(&b, " %s: %s", f.Name, tsDefault(f.Kind))
		}
		b.WriteString(" },\n")
	}
	b.WriteString("};\n\n/** Longest value the server accepts, for use as an input's maxLength. */\n")
	b.WriteString("export const maxLength = {\n")
	for _, t := range Types {
		fmt.Fprintf(&b, "  %s: {", t.Name)
		sep := ""
		for _, f := range t.Fields {
			if f.Kind == String {
				fmt.Fprintf(&b, "%s %s: %d", sep, f.Name, f.MaxLength())
				sep = ","
			}
		}
		b.WriteString(" },\n")
	}
	b.WriteString("} as const;\n")
	return b.String()
}

func tsType(k Kind) string {
	switch k {
	case Number:
		return "number | null"
	case Bool:
		return "boolean"
	case Ref:
		return "string | null"
	default:
		return "string"
	}
}

func tsDefault(k Kind) string {
	switch k {
	case Bool:
		return "false"
	case String:
		return `""`
	default:
		return "null"
	}
}
