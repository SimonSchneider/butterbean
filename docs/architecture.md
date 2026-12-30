# Architecture

```
cmd/butterbean      the application
cmd/devoidc         login provider for development and browser tests
cmd/worker          the application as WebAssembly, for Cloudflare Workers
cmd/genschema       writes web/src/schema.gen.ts
internal/schema     every synced entity type, declared once
internal/app        settings, and how the parts fit together
internal/store      SQLite: users, sessions, sharing, sync
internal/auth       sign-in by OIDC or passkey, and session cookies
internal/passkey    checks what browsers answer about passkeys
internal/mcp        tools for AI agents, and the protocol they speak
internal/offers     store chains' discounts, one source per chain
internal/webimport  reads recipes from websites
internal/outbound   how the server connects to other websites
internal/server     HTTP API, live updates, static files
cloudflare          runs cmd/worker in a Durable Object
web/src/sync        on-device database, merging, talking to the server
web/src/names.ts    what an ingredient or item is, going by its name
web/src/lists.ts    what shopping lists can do, for every screen that uses them
web/src/plan.ts     what meal plans can do
web/src/suggest.ts  which recipes to suggest, and why
web/src/updates.ts  moves on to a new version of the app
web/src/transfer.ts takes data to another server, in a file
web/src/screens     one file per screen
web/src/ui          what screens are built from
e2e                 browser tests
testdata            cases for merging that the Go and TypeScript code must agree on
```

## Entities and scopes

All synced data consists of **entities**: an id, a type, and fields with simple values. The server stores them in one table, with the fields as JSON, so a new type needs no migration.

Every entity belongs to one **scope**, the unit of sharing. A scope is created by its **root entity** and has the same id. A list is a root entity, and its items are in its scope. Entities never move to another scope: to move something, create a copy and delete the original.

A **grant** gives a user, or everyone in a household, a role in a scope:

| Role | May |
| --- | --- |
| viewer | read |
| editor | read and write, including the root entity's fields |
| owner | also share and delete the scope |

A household is a scope too, and is the place for things its members share outside any one list. Through a household, nobody gets a higher role than they have in the household itself. Households can't be members of households. The SQL view `access` in [001_initial.sql](../internal/store/migrations/001_initial.sql) is the one definition of who can see what.

A scope always keeps at least one user as an owner. Deleting a scope can't be undone.

## Sync

There is one endpoint, `POST /api/sync`. The device sends its edits and a cursor per scope. The answer has:

- a result for every edit: accepted, or why it was rejected
- all scopes the user can see now
- the entities in those scopes that changed since the cursors

**Merging.** Each edit carries a stamp: time, counter and device id, in a form that sorts as text. The server remembers the stamp of every field and, for most fields, keeps the value with the greatest one. So the order in which edits arrive doesn't matter, and sending one twice is harmless. Devices correct their clocks by the server's time, and the server brings back stamps from more than a minute in the future. Deleting is a write to the field `deleted`.

**Combining edits.** For what people write, the last one shouldn't just win. The schema says with `Merge` how two changes to such a field are combined. Their edits also say what the value was before (`was`), so the server can tell what each one changed.

- If nobody else changed the field, the edit simply counts, even if it arrives late.
- If someone did, text is merged word by word ([words.go](../internal/store/words.go), [words.ts](../web/src/sync/words.ts)): "3 dl grädde" and "2 dl vispgrädde" become "3 dl vispgrädde". Changes to the same words or to neighbours can't be combined, so an amount never gets someone else's unit. In notes, what both add at the end is kept.
- Relative changes to list quantities carry `add` or `take`. Two devices independently adding 300 g to 500 g produce 1100 g even though both first show 800 g. Equal absolute edits agree. The editor keeps the opening row and submits only the fields the user changed.
- If they can't be combined, the later one wins, and the server keeps the other as an `overwritten` entity in the same scope. The app shows it for 30 days with the recipe, list or plan, and people can use it instead ([overwritten.ts](../web/src/overwritten.ts)). The same goes for a change to an ingredient or step that someone else deleted, but not for items, as clearing them is how shopping ends.
- What's worked out from a field (`From`) goes with it, and is cleared if the text is a new one.
- The server uses the operation stamp to recognize retries. It prunes stamps older than 90 days from `merged_edits` as new mergeable edits arrive.
- The server decides, in the order in which edits arrive. The device uses the same rules to show its outbox on top of what the server confirmed. An edit without `was`, as from an older version of the app, is merged by its stamp alone.

**Revoking access.** A device deletes everything in scopes that the answer doesn't mention. Getting access (again) starts with an empty cursor, which fetches the whole scope.

**On the device.** [store.ts](../web/src/sync/store.ts) keeps what the server confirmed apart from the outbox of edits it hasn't. Screens see the outbox merged onto the confirmed state. Edits therefore show immediately, and undo themselves if the server rejects them. A failed IndexedDB write leaves the batch in memory, out of the next sync. `saved()` reports failure until Retry or a subsequent edit persists that batch and any later edits together. The banner stays visible across navigation and automatic reload waits. Manually closing or reloading the tab can still lose those changes.

[storage.ts](../web/src/sync/storage.ts) keeps entities as JSON in bundles, about 16 for each scope, because browsers read thousands of small records slowly. When changing what's on the device, raise its `VERSION` and convert what's there: it may include edits that were never sent.

**Live updates.** `GET /api/events` is a server-sent event stream that only says "sync now". It never carries data, so access is checked in one place. When several tabs are open, one visible tab syncs, and the others follow through the shared database. Offline retries back off from a base of two seconds to a minute, with 25% jitter in either direction. At the cap that’s 45–75 seconds. The browser’s online event triggers an immediate attempt and resets the base to two seconds.

**Order and recovery.** Each changed entity gets a sequence number under SQLite’s write lock. Clients echo an opaque numeric cursor per scope. [sync.go](../internal/store/sync.go) looks it up in `sync_cursors` to find the sequence reached on the last page. Positions shared by several scopes reuse one cursor. A restored database can reuse a sequence number, but a newly issued cursor has a random value. Unknown cursors, including pre-migration sequence numbers, cause a fresh snapshot of that scope. The client clears confirmed rows and keeps its unsent edits. New checkpoints prune entries issued more than 90 days ago. Migration 010 applies on both SQLite and Workers.

## Shopping lists

[lists.ts](../web/src/lists.ts) is the way to read and change lists. Use its `addItem` wherever something is put on a list: it combines quantities and doesn't add things twice, also when the names differ. Someone's plain "potatis" joins the line "fast potatis", but fast and mjölig are two lines.

- An **item** (`listItem`) is a line on the list. What's true of every "Oat milk" is kept in a **product** instead, whose id follows from the list and the item's name: the stores that have it, and when it was last bought. So an item needs only a name, and is sorted correctly the next time too. What's chosen for one name goes for all that mean the same.
- An **`itemRecipe`** says that an item is for a recipe. `addItem` makes one when it's given the recipe, so an item that several recipes need has several. They go when the item is cleared, or comes back after it was crossed off. As not everyone on the list may see the recipe, they keep its title too. Ask `recipesByItem`.
- An **`itemPart`** records which recipe or meal contributed an ingredient, including its product name, quantity and package note. Older records fall back to the current list item name. Shopping compares the current scaled ingredient with that contribution. If the ingredient changes, the previous contribution appears under “Added earlier” on that list and stays until explicitly unticked. `takeOff` keeps enough for other recipes. Undo adds back only the amount actually removed and preserves newer notes. An empty item disappears if `forRecipes` says nobody added it by hand. Crossed-off items stay. Ask `addedFor` what’s still there.
- **Categories** come with the app. A list only stores a `category` entity for what was changed about one, or for one that people added. If nobody chose a category for a thing, [guess.ts](../web/src/guess.ts) works it out from the name, in Swedish or English. To teach it something, add a word there and a test. Matching offers and prices uses it too, so run all tests.
- **A chosen category goes for every list of the household.** It's an `ingredientCategory` in the household's scope, or in the user's own `tastes` for a list that no household uses, so that nobody hears what's on a private list. It's also in the list's `product`, for people from outside the household. The latest choice counts. As lists have categories of their own, it's kept as the key of a built-in one or the name of one that people added. Ask `categoryOf` where something goes. A choice for "potatis" also goes for "fast potatis", unless that has its own.
- **Tapping.** On a touch screen one tap on the checkbox crosses an item off. On the rest of the row one tap marks the item, which opens a bar to choose its category, and two cross it off, as single taps happen by accident. The bar waits until a second tap can't come anymore. A mouse click crosses off at once. Rows are dragged to a category after holding them, with [drag.ts](../web/src/ui/drag.ts). What's crossed off stays in its place until someone clears it. Each device remembers whether to hide it. Removing all items takes those for other stores and the hidden ones too, so it asks first and says so.
- **Stores** are `shop` entities, as "store" already means the on-device database. `chain` says which chain a shop belongs to. Its `branch` says which of the chain's real stores it is. Every list has shops of its own, and chain and branch are what connects them to the same offers.
- **For one store or any.** The stores chosen for a name are in its `product`, and an item is for those unless it's `anywhere`. The same thing for any store is a line of its own, so ask `itemShops` about an item. `addItem` adds for any store unless it's given `shops`, as when adding from a store's offers. While people type, the text itself comes first and is for any store, and what they chose stores for shows separately.
- **Needed or on offer.** Something that people need is usually for any store, and offers on it are only good to know. An offer that people want makes the item only for that store, and the item remembers it in its `offer…` fields, as offers change every week. Adding from a store's offers does that, and so does choosing one for an item that's on the list (`chooseOffer`). Ask `chosenOffer`, as it no longer counts once the item is for other stores. When its last day has been, the list says so.
- **All stores or one.** With all stores in view, what's only for some of them is in groups on top, which are folded until people open them, on each device. The rest is below, by category. In one store everything is by category. An offer is a small price tag, and the butter color is for chosen ones. No row takes more than two lines because of its offers: tapping the tag tells the product, the last day and what other stores ask.
- An `aisle` moves a category for one shop, to match its layout.

## Names

"Stora fasta potatisar" and "Potatis Fast" are the same thing. [names.ts](../web/src/names.ts) reads a name as a **food** and, if it matters in the shop, a **variety**: potatis, fast. It drops the words that only say how to prepare it.

- It goes by lists of words, so it works offline. To teach it something, add a line there and a test.
- A word it doesn't know makes the name a food of its own. A wrong match puts the wrong thing in the basket, so it never goes by similar spelling.
- Without a variety, any will do. Two different ones never match.
- `covers` answers whether a name is a kind of another. Store the name and not what was read from it, as that changes when the lists do.
- **Same as.** For a name it gets wrong, people choose in the item's sheet what it's the same as. That's `sameAs` of the list's `product`. `meaning` in lists.ts follows it, so pass names through that before matching. Recipes go by the choices on all of the user's lists.
- Estimates may be less strict: `findFood` in [energy.ts](../web/src/recipes/energy.ts) is content with a similar food.

## Recipes

A recipe `book` is a root, so books are shared like lists. In a book's scope are its `recipe`s, and for each of them `ingredient`s, `step`s, `recipeTag`s and at most one `rating` per person. [recipes.ts](../web/src/recipes/recipes.ts) reads and writes them together.

People edit ingredients and steps as text, one per line. Saving compares the text with what the user started from ([lines.ts](../web/src/recipes/lines.ts)) and only writes the lines that changed, so two people can edit a recipe at the same time. If they change the same line, their changes are combined.

An ingredient's `text` is what counts: it's shown as written. [ingredient.ts](../web/src/recipes/ingredient.ts) works out `quantity`, `unit`, `name` and `note` from it, in Swedish and English, and they are always saved together. Units have one spelling, so "2 msk" and "2 tablespoons" both have the unit `tbsp`. Use these fields for calculations. When an agent rewrites a line, the server clears derived fields. `allIngredients` parses the line again on the device. For `list_ingredients` the server extracts just the shopping name with [ingredient.go](../internal/store/ingredient.go). Both parsers run the [same name fixtures](../testdata/ingredient-names.json). Both sides also recognize older category choices saved under the full line, such as `300 g flour`.

An ingredient’s `preparation` is what to do with it before cooking. Write `1 onion > finely chopped`, with spaces around the separator. Use `\>` for a literal separator. The editor preserves untouched lines, comparisons in parentheses and percentage comparisons. Website imports treat the sign as literal text. A preparation appears on the cooking screen and does not apply to a substitute selected by a rule.

Recipe tags are counted once per recipe by `tagKey`, ignoring case. Counts, filters and tag completion share the same spelling and matching rules.

Websites describe their recipes as schema.org data, most as JSON-LD and some as microdata. [microdata.go](../internal/webimport/microdata.go) turns the second into the form of the first, so [parse.go](../internal/webimport/parse.go) reads both the same way.

Ratings are always shown as five stars (`Stars` in [widgets.tsx](../web/src/ui/widgets.tsx)), never as a number. A recipe without a photo gets its name in large type on green instead (`.beans`).

The recipe list is sorted by `sortRecipes`. Each device remembers how, for all books.

Texts are plain, never HTML. Both imports take out codes such as `&ouml;` and tags: [parse.go](../internal/webimport/parse.go) for websites and [html.ts](../web/src/recipes/html.ts) for AnyList. Migration 004 did the same to recipes imported before that. It kept their stamps, so that edits still waiting on a device win as usual.

[energy.ts](../web/src/recipes/energy.ts) estimates the calories from the ingredients, on the device. The values are from the Swedish Food Agency's food database, copied into [foods.ts](../web/src/recipes/foods.ts) for common ingredients, together with our own rough weights for spoons and pieces. To cover another ingredient, add a line there. A name is looked up with what a comma says about its kind (`lookupName`), as in "kokosmjölk, lätt". Tins count without their liquid, "1 krossade tomater" is one tin (`withTin`), and the fresh food's value is never used for a dried one. The estimate says what it leaves out, and isn't shown when too much is unknown. Only then does the app show the calories that the recipe states itself, and says so, as those don't follow what people skip and replace.

[cost.ts](../web/src/recipes/cost.ts) does the same for the cost. A price that someone entered, a `price` in the recipe's book, goes before the ordinary price from [Primat](https://primat.nu). An offer in a store on the user's lists counts if it's cheaper. A price in one book is used for all recipes that the user can see, but the book's own price goes first. An ordinary price that can't be right for the amount counts as unknown (`plausible`), as do more calories than one line can have, since one wrong product can add hundreds of kronor. Until most prices are known, it only says how many are.

`savings` in the same file says what offers take off the whole recipe, in kronor and as a share of what it costs without them. Half off something that's 1% of the cost is 0.5%. It compares with the price that would count otherwise or the store's own regular price, whichever is lower. Without either, or with too many prices missing for a share, it says so. [Facts.tsx](../web/src/screens/Facts.tsx) shows the time, cost and calories in one line, on the swipe card and at the top of a recipe. What offers save has the butter color, as everything on offer does. Keep these calm: what's unknown is left out there, and the estimates below a recipe's ingredients say what's missing.

Ordinary prices come from Primat's API, if there's a key. [regular.ts](../web/src/offers/regular.ts) asks our server, and [prices.go](../internal/offers/prices.go) asks Primat, once for each kind of food and then not for four months. Once an hour at most, an open app asks for the ingredients of all recipes, starting with those that most recipes use (`namesToPrice`), and the server reads them in that order. It asks Primat how many of the day's rows are left, and stops before it gets to those that the day's offers need. It goes by one Hemköp and one ICA store that people have chosen on their lists, or by every chain's cheapest store if there's none. A name may also be looked for among the products of another (`elsewhere`), such as frozen peas among peas. What counts is the middle one of the products that match the closest, of the right variety if there are any. Matching happens on the device, so a better match reaches the stored prices without another request, unless the name they are stored under (`priceName`) changes. Primat's terms want a credit wherever its prices or offers show (`Credit`), and forbid passing the data on as a data set.

**Skipping and replacing.** People can always skip an ingredient, or always use another instead. An `ingredientRule` is in a household's scope and goes for all its members, or in the scope of a person's own `tastes` root, which is never shared. A person's own rule goes first. Recipes keep their text: [rules.ts](../web/src/recipes/rules.ts) works out what's used each time. Whatever shows, counts or buys ingredients calls its `applyRules` first, which finds the rule by name with `meaning` and `covers`, so that cost, calories, offers and shopping go by the replacement. If a rule doesn't say how to convert an amount and it can't simply be kept, the replacement has none. While people type an ingredient, `suggestIngredients` completes it from their recipes, lists and rules, and from the foods in foods.ts.

Adding ingredients to a shopping list goes through `addItem` of the list model, which combines quantities. What people have at home starts unticked there, under "You have these", so that they can still refill it. What was added before is ticked, and unticking it takes it off the list.

**At home.** Water, salt and pepper always count as being at home. People add their other staples, such as flour, as `atHome` entities, in the same places as rules: a household's scope, or their own `tastes`. Without `always`, an entity is something that's there now, which people take off when it's gone. There are no amounts and nothing changes by itself, as this isn't an inventory. A `homeSkip` keeps an ingredient out of the suggestions of what to add: for good as a staple, and otherwise for a month or until it's bought. Ask `stockOf` in [home.ts](../web/src/recipes/home.ts) whether something is there. Everything at home still counts in the cost, so that recipes can be compared, and in what offers save. But an offer on it gives a recipe no points. `needsByRecipe` says which things that are there now a recipe uses, and how many are left to buy. What uses the most of them comes first in the queue on screen (`homeFirst`), and `queue` itself keeps the order people added recipes in.

**Subrecipes.** A recipe can use others as its parts, such as the same pastry in every pie. A `subrecipe` in its book's scope only stores the link and how many batches to make. [subrecipes.ts](../web/src/recipes/subrecipes.ts) puts them together each time, so a change to the pastry shows in every pie. The parts come first, each under a heading with its title, and people take out themselves what a part replaces. Whatever shows, counts or buys what a recipe takes reads it with `wholeRecipe`, or with `ingredientsByUse` for all recipes at once. `readRecipe` is only for editing what's the recipe's own. A part may be deleted, or in a book that someone can't see, and then only its heading is left. Recipes can't be made with themselves, but two people can cause that offline, so reading stops there, and after three levels.

Moving a recipe to another book gives it a new ID. A nested ingredient’s shopping reference contains the link IDs along its path and the ingredient ID. Both moving a recipe and importing a copy remap the known components, so the list can still recognize the contribution.

## Photos

A recipe's `photo` field holds the id of its photo, and syncs like any field. The photo itself never changes, so it needs no merging and stays out of sync: [photos.ts](../web/src/photos/photos.ts) moves photos separately, after each sync.

- **Adding** makes the photo smaller (at most 1200 pixels, JPEG) and stores it on the device, so it works offline. It's uploaded to `PUT /api/photos/{id}` when there's a connection.
- **Viewing** is always from the device. Photos of all recipes the user can see are downloaded ahead of time. If a recipe arrives before its photo, the server wakes the devices concerned once it has it.
- **Importing** queues the addresses on the device that imports. The server fetches each one with the same guard as recipes, and passes it back to be made smaller and added like any other. A photo that someone chose is never replaced.

On the server, photos are in the database, so a backup is one file. Anyone signed in can get a photo by its id, but ids are random and only found in recipes. The server deletes a photo when no recipe has had it for 30 days.

[Cook.tsx](../web/src/screens/Cook.tsx) is the screen to cook from: all steps at once, to tick off in any order. [cook.ts](../web/src/recipes/cook.ts) reads from a step's text which ingredients it needs and which times are worth a timer. A step gets the first unambiguous mention of each ingredient. When nouns match several ingredients, headings and preceding words such as “red” in “red onion” can narrow the choice. Ambiguous mentions are skipped. Before the steps come two lists of ingredients, as people first take everything out and then prepare it. The one to prepare only has those with a `preparation`, or with one in the line itself, as in "1 lök, hackad" (`needsWork`). A phone shows one of the three at a time, and a wide screen has the steps next to a list. How far someone got stays on the device for twelve hours. A timer runs on its step, and is also at the bottom of the screen while that step is out of sight. Timers only ring while the screen is open, so it keeps the phone awake. Finishing puts a meal on today's calendar, unless the recipe is planned for today already.

## Meal plans

A `plan` is a root, so it's shared like a list. In its scope are `meal`s, each on a day, and the queue: `queued` recipes that someone wants to cook some time. [plan.ts](../web/src/plan.ts) reads and writes both.

- **Days** are text such as "2026-12-24", never times. Weeks start on Monday.
- **The week on screen** is the one in the address, or else the last one opened on this device, from [session.ts](../web/src/session.ts). This week isn't remembered, and neither is a week that has gone by since, so the plan moves on by itself.
- **The queue** has a recipe once, as the id of a `queued` follows from the plan and the recipe. Use `enqueue` to put a recipe there. Planning a recipe takes it out.
- **The past is the record of what was cooked.** A meal counts as cooked once its day has come, so nobody has to tick anything. People remove or move what they didn't cook. `lastCooked` answers when each recipe was last cooked, over all plans the user sees.
- **Shopping** for a week adds the ingredients of its remaining meals with the same step as a single recipe, scaled to the planned servings. A meal's `shoppedAt` says that this was done, so what isn't on the list any more starts unticked the next time. It's reset when all of them are taken off again.
- **Recipes stay in their books**, which some people in the plan may not see. Meals and the queue therefore keep the recipe's title too. Moving a recipe to another book updates the plans and lists that the person who moves it can edit.

## Suggestions

Swipe mode shows recipes one at a time, and a yes puts the recipe in the plan's queue. [suggest.ts](../web/src/suggest.ts) picks them on the device, so it works offline. Each recipe gets points, and the card says what they're for, with stars for the rating:

| What | Points |
| --- | --- |
| Things at home now that it uses | 1.5 for one, 2.25 for two, 3 for more |
| Ingredients on offer that aren't at home | 0.75 each, for up to three |
| Average rating | -2 to 2. Not rated yet is 2, so that new recipes mix with the favorites, or 0 if nothing is rated |
| Last cooked | -3 for this week, rising to 1 after three months. Never is 0.5 once there is cooking history, otherwise 0 |
| Kinds of dish the week has already | -0.5 for one of the same kind, -2 for two, -3 for more |
| Earlier answers about the recipe | -0.5 for each no since the last yes, up to four, or else 0.5 for a yes |
| Earlier answers about others with its tags | -1 to 1 |
| Luck, new every day | 0 to 1 |

- What's in the queue or planned is left out.
- [kinds.ts](../web/src/recipes/kinds.ts) tells the kind of dish, such as Asian, stew or pasta, from words in the title and tags, and from typical ingredients. Only the kind that's most repeated counts. The week is the last six days, everything planned from today on, and the queue, without breakfasts and snacks. With more than seven dishes, the numbers are scaled down to a week's share.
- After a no, a recipe stays away for a week, after the second for two, and so on up to eight. "Start over" (`startOver`) sets `passes` back to 0 for everything that the user passed on in the plan, so all of it comes back at once. The queue and tag history stay. Undo restores the previous pass counts only for answers that still match the reset state. A newer answer received from another tab or device takes precedence.
- People can leave out tags and whole books, as `leftOut` entities in the plan, so that goes for everyone in it. Choosing such a tag or book to swipe through still shows all of it.
- Answers are `swipe` entities in the plan, one per person and recipe. They only affect that person's suggestions.
- What's on offer comes from the `OfferIndex` of each real store that the user's lists refer to. Without any, offers don't count.

## Export and import

[transfer.ts](../web/src/transfer.ts) takes scopes to another server in one file. Both ends work on the device: an export is what the device has, and an import is ordinary edits and photos to upload. So the server needs nothing for it, and the size of a request never matters, which it would on Cloudflare. Only automatic backups come from the server.

- **Add a copy** creates new roots except for a household chosen as a destination and existing personal settings. Matching IDs alone never authorize replacement. When reusing a destination, existing rules and staples win and the import adds missing entries. References follow remapped IDs, including nested ingredients.
- **The exporter's ratings and swipes** become those of whoever imports the file. Others' ratings keep the id of a user who doesn't exist here, and others' swipes aren't exported.
- A household in the file can be mapped to an existing one where the importer has edit access.
- **Replace it** works only for selected original scopes the importer can edit. A review binds the file, the selected roots and their current rows. The dialog counts all removals, including settings and child records. The client rechecks the affected rows before importing and again if the store changed while saving photos. If they differ, it shows a new review. Other devices’ unsent edits can still arrive later.
- The replacement writes only differences for live rows and restores all fields including defaults for revived rows. Existing sharing stays. Existing swipes and ratings stay except ratings for removed recipes. Missing roots are copied with new IDs. Unselected scopes are left alone.
- **The file** is JSON followed by the photos, which are read one at a time. Types and fields that the app doesn't know are left out.
- **Automatic backups** are for programs, which have no device to export from. With a token from the account page, `GET /api/backup` answers with that JSON for everything the user can see ([export.go](../internal/store/export.go)), and `GET /api/backup/photos/{id}` with one photo of its `photos`. A photo never changes, so a program only downloads new ones. To make an export file: `Butterbean export 1 `, the length of the JSON in bytes, a newline, the JSON, and the photos in the order in which the JSON lists them. When changing what `exportFile` writes, change `Export` too. [backup.spec.ts](../e2e/backup.spec.ts) checks that both say the same.

## Signing in

The OIDC provider is only involved in signing in. After that the device has Butterbean's own session cookie, valid for 90 days by default. The app opens with the on-device data without asking the server at all. If the session has ended, the app keeps working and holds on to edits until the user signs in again.

Each user has a separate on-device database. The device names its user in every sync, and the server refuses if the session is someone else's, so edits can't end up in the wrong account.

**Passkeys** are the other way to sign in, for servers without a provider or next to one. [passkeys.ts](../web/src/passkeys.ts) talks to the browser, [passkey.go](../internal/passkey/passkey.go) checks its answers with the standard library, and [store/passkeys.go](../internal/store/passkeys.go) decides who may have one.

- Creating or using a passkey takes a challenge from the server, which works once and for five minutes. A challenge for a new passkey also remembers what entitles someone to it: the setup code while there are no users, an invitation, a link, or being signed in.
- An invitation is used up in the same transaction that creates the account, so it never makes two. Joining and creating the account are one step.
- A link adds a passkey to an account that exists. People make one for their other device, and `butterbean recover` makes one for someone who lost theirs.
- A session remembers its passkey. Removing the passkey ends the session.
- `/signin` and `/passkey/…` are shown before anyone's data is opened, as whoever signs in may be someone else than the device's last user.

## Online-only features

Website imports, scraping, sharing and account and assistant management use the server. The web app calls JSON endpoints through [api.ts](../web/src/api.ts). Local file parsing and export run on the device. Replacement requires an up-to-date connection. If the result should be available offline, write it as entities. When the server itself changes entities, it has to go through the store's merging with a stamp from its own clock, and then notify the users concerned, as `Sync` does. `edit` in [recipes.go](../internal/store/recipes.go) does the first for agents.

**Importing from websites.** `POST /api/import` fetches a page and answers with the recipe in it, from the schema.org data that sites publish for search engines. It saves nothing: the app shows the result in its recipe form and saves it like any other. The address comes from a user, and the server is often inside a home network, so [fetch.go](../internal/webimport/fetch.go) only connects to public addresses on ports 80 and 443. [outbound.go](../internal/outbound/outbound.go) checks the address of each connection as it's made, which covers redirects and names that resolve to something private. Keep it that way for anything else that fetches what users ask for.

Some websites refuse the server. Don't work around that. People can copy the whole page in their own browser and paste it, and [pasted.ts](../web/src/recipes/pasted.ts) finds the recipe among the menus and comments on the device, without the server. The copied HTML also says which image is the photo. The server fetches it as usual, unless the browser copied the image along. If that's refused too, a copied image can be pasted into the form.

**Offers.** The server reads the discounts of the store chains from their websites. A chain is a `Source` in [internal/offers](../internal/offers/offers.go), which lists the chain's branches and the offers in one of them. The rest is shared:

- Once a day the server reads the branches that some list's shops refer to, and no others. It stores the result as is in the table `feeds`. A failed attempt leaves the previous offers in place. `Run` does this all the time, and `Step` a small part of it, for hosts that sleep in between.
- All requests go through [client.go](../internal/offers/client.go). It follows robots.txt, including delays and visiting hours, and backs off for a day when a site refuses. Don't work around bot protection or logins: a chain that needs that isn't supported.
- [Coop](../internal/offers/coop.go) has offers per store and [Lidl](../internal/offers/lidl.go) has the same ones everywhere. With offers enabled and `BUTTERBEAN_PRIMAT_KEY` set, [Primat](../internal/offers/primat.go) also supplies ICA and Hemköp offers. Those are read on Mondays and Thursdays at 11:00, when Primat has all of them, as reading them daily would use up its free plan. Last week's are over on Monday morning, so then they're also read from 06:00 on, as soon as Primat no longer says that the new ones are still to come.
- Chains without a source don't exist for `/api/chains`, and the app then says nothing about offers. A source is added only after it has read the real website.
- Offers aren't entities, as they would have to be copied into every list each week. [offers.ts](../web/src/offers/offers.ts) keeps the last ones on the device, so they show offline.
- An offer's `image` is the address of a small picture on the store's own website, for Coop and Lidl. Primat only gives them to paying customers. The browser loads them from there, as they're only decoration and not worth passing through the server: offline, one that isn't in the browser's cache is left blank. The content security policy allows the addresses in `ImageSources` and nothing else, so a source that adds pictures has to add its own there.
- [match.ts](../web/src/offers/match.ts) finds offers by the name of an ingredient or item, in Swedish. An offer on another variety, such as mjölig potatis for fast, doesn't count, nor does one on something made from it or with its flavour, such as inlagd chili, smaksatt olivolja or yoghurt jordgubb. It knows that shops write "Lök Röd", "Sallad Isberg" and "Gruyére". Add another word for the same product to its `synonyms`, and a dish that is named after an ingredient to `dishes`. Use its `OfferIndex` for anything that needs to know what's on offer, such as ranking recipes.

## Agents

`/mcp` lets AI agents read and change a user's recipes. [mcp.go](../internal/mcp/mcp.go) has the protocol, in the versions with and without `initialize`, and [recipes.go](../internal/mcp/recipes.go) the tools and what agents should know about recipes.

- **Changes** go through the same checks and merging as a device's, as the user, and wake everyone's devices. A clock may be ahead by a minute, so the server's stamps are made greater than those of what it changes (`clock.see`).
- **`update_recipe`** takes whole lists of ingredients and steps, where lines keep their ids. As what's left out is deleted, it also takes the `version` that was read, and is refused if anything changed since. An edit from a device that was offline then is combined with the agent's when it arrives. Use this for any tool that replaces something.
- **`list_ingredients`** includes editable household names and IDs, visible custom category names and category choices. A household choice can affect every list that uses it. No tool reads the items on a shopping list, reads a meal plan or deletes a recipe.
- **`set_preparations` and `set_ingredient_categories`** validate the batch before applying it. Missing or null values fail the call. Supply an explicit empty string to remove a preparation or reset a category. Each category batch takes 1–200 choices.
- **Reading costs money** on Cloudflare, and agents go through hundreds of recipes. A recipe's parts are found with the index `recipe_parts`.

Agents sign in with OAuth, in [auth/agents.go](../internal/auth/agents.go). The user allows them on the screen `/connect`. Registering is open to anyone, as clients expect, and keeps nothing: a client's id contains its name and addresses. So the name proves nothing, and the screen also shows where the answer goes. Tokens only work for `/mcp`. The access token lasts one hour. A successful refresh rotates the single-use refresh token with a new 90-day lifetime. Retrying the immediately previous token is refused. Within one minute of rotation the connection stays active to allow for simultaneous requests. After that, reuse of that previous token disconnects the agent.

## Wide screens

From 60rem wide, the app has a sidebar instead of tabs, and its screens use the room: a week as seven columns, recipes as a grid, a list in two columns with an item's details beside it. From 75rem the sidebar also has the books and lists. It's the same screens and addresses, not another app. What only looks different is in the media queries at the end of [style.css](../web/src/style.css), and what is built differently asks `useWide` in [wide.ts](../web/src/ui/wide.ts). Both have the same limit, so change them together. A `Screen` without `full` stays one column, which is right for forms.

Meals and queued recipes can be dragged with a mouse, but everything that dragging does also has a button. The tests run on a phone, except for [desktop.spec.ts](../e2e/desktop.spec.ts).

## The app shell

[sw.ts](../web/src/sw.ts) caches the app's own files, never data. A new version is fetched in the background. [updates.ts](../web/src/updates.ts) then loads the page again as soon as that disturbs nobody: on a screen where nothing has been done yet, such as right after opening the app or going to another screen, and only after pending edits are saved locally, timers stop and messages close. So a screen has to keep whatever should survive that in the store, the address or the history.

## On Cloudflare Workers

The same Go code also runs on Cloudflare, compiled to WebAssembly. Every request goes to one Durable Object, which holds the database and keeps live updates open. One object is enough for a household, and it means there's still a single place that decides the order of edits. [worker.js](../cloudflare/worker.js) starts the program and passes requests on to it. It also has defaults for settings, so that a new installation needs only a setup code.

What differs is in files that end in `_js.go`:

- [open_js.go](../internal/store/open_js.go) is a `database/sql` driver for the object's SQLite. It has no `PRAGMA`s for migrations to use, always enforces foreign keys and takes at most 100 parameters in a query. Transactions can't be nested and run one at a time, so don't make requests to other websites in one.
- [outbound_js.go](../internal/outbound/outbound_js.go) makes requests with `fetch`. It can't check what a name leads to, but nothing private can be reached from there.

While nobody has the app open, the object sleeps and the program is gone. So nothing may rely on being remembered between requests, and work in the background goes by the object's alarm: each one reads one list of offers or a few prices, as a Worker may only make so many requests at a time, and then sets the next.

There's no command line and there are no files. The setting `BUTTERBEAN_RECOVER` replaces `recover`, and there's no `backup`. `make e2e-worker` runs the browser tests against it, in Cloudflare's own runtime on your computer. Wrangler, the tool for that and for deploying, is only installed in [cloudflare](../cloudflare).
