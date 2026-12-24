// Command genschema writes the web app's copy of the entity schema to stdout.
package main

import (
	"fmt"

	"github.com/simonschneider/butterbean/internal/schema"
)

func main() {
	fmt.Print(schema.TypeScript())
}
