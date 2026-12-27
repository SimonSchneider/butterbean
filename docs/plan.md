# Plan

Butterbean replaces AnyList: a recipe collector, meal planner and shopping list app that people host themselves.

## Decisions

- **Backend:** Go, compiled to a single binary with the web app embedded. SQLite. A small Docker image. The same code also runs on Cloudflare Workers, for those without a server.
- **Web app:** TypeScript and Preact, designed for phones first, with a layout for wide screens, and installable. A native app may come later.
- **Offline first:** the app reads and writes a database on the device. Content editing, planning, shopping, cooking and file exports work offline. Sign-in, managing accounts and assistants, access changes, website imports, fresh offers and replacing existing data require a connection.
- **Sync:** offline edits queue up and are sent on reconnecting; changes are pushed to other devices live. Edits to different items or fields all survive. Two changes to the same text or quantity are combined where possible. Otherwise the last write wins, and people can choose the other one.
- **Login:** OpenID Connect, with PocketID as the reference provider, or passkeys for those without a provider. No passwords are stored. With passkeys, accounts are by invitation, and anyone with an account may invite others.
- **Sharing:** per list and per recipe book, with people or with whole households.
- **Few dependencies.** Prefer the standard library and the browser. A new dependency needs a good reason.

## Stages

1. **Foundation** (built): login, sync, households and sharing, Docker, automated tests, and just enough of shopping lists to prove it all works.
2. **Shopping lists** (built): several lists, categories, stores.
3. **Recipes:** recipe books, ratings, import from websites, adding ingredients to a list, importing existing AnyList data, always skipping or replacing an ingredient, staples that needn't be bought, a screen to cook from, and recipes that use other recipes (built).
4. **Planning** (calendar and queue built): a meal calendar and a queue.
5. **Prices** (Coop and Lidl offers, optional ICA and Hemköp offers through Primat, cost and calories built): store discounts, estimated cost and calories per recipe, recipe suggestions based on discounts. Scrapers break when stores change their sites, so each store is a separate plug-in. The stores that matter, most important first: Hemköp, Coop, Lidl, ICA.
6. **Swipe mode** (built): surfaces recipes one at a time; a yes puts the recipe in the queue. It starts with simple, explainable scoring on what's at home, ratings, how recently a recipe was cooked, variety over the week, discounts and past swipes.

Each feature is a pull request of its own, merged once CI passes.
