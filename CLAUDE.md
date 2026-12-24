# Butterbean

Read docs/plan.md for the goals and decisions, docs/architecture.md for how it works, and docs/adding-an-entity.md before adding data.

- `make check test` before every commit, `make e2e` before every pull request. All three must pass before merging.
- Run `make generate` after changing internal/schema. Never edit web/src/schema.gen.ts by hand.
- Everything except imports, scraping and sharing must work offline: write through the store, not through new endpoints.
- Avoid new dependencies. Use the standard library, the browser and what's already here.
- Design for a phone held in one hand. Support light and dark.
- The repository is public. Don't commit secrets or personal data, such as exported recipes.
