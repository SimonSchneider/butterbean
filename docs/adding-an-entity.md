# Adding a synced entity

Say recipes need a home, with recipe books that can be shared separately.

1. Add the types to `Types` in [schema.go](../internal/schema/schema.go):

   ```go
   {Name: "book", Root: true, Fields: []Field{
   	{Name: "name", Kind: String, Max: 100},
   }},
   {Name: "recipe", Fields: []Field{
   	{Name: "title", Kind: String, Max: 200},
   	{Name: "servings", Kind: Number},
   }},
   ```

2. Run `make generate`.

That's all. The types now sync, merge, work offline, and follow the sharing of their scope. Use them in a screen:

```tsx
const store = useStore(); // renders again on every change

const book = store.createRoot("book", { name: "Weekdays" }, householdId); // household is optional
const id = store.create("recipe", book, { title: "Bean stew" });

const recipe = store.get("recipe", id); // undefined once deleted or unshared
store.all("recipe", book); // one book's recipes; without the book, all of them
if (recipe) {
  store.update(recipe, { servings: 4 }); // only name the fields that change
  rate(store, recipe, store.userId, 4); // from web/src/recipes/recipes.ts
}
store.batch(() => { … }); // many edits at once: all or nothing, and one render
store.can("editor", book); // whether to offer editing at all
```

For a new root type, also let [Sharing.tsx](../web/src/screens/Sharing.tsx) and [Invite.tsx](../web/src/screens/Invite.tsx) handle it.

## Choosing types and fields

- **Root or not?** Make it a root type if people will share it by itself. Otherwise put it in the scope whose members should see it.
- **One field per thing people edit.** Fields merge separately, but within a field the last write wins, unless `Merge` in the schema says how to combine two changes. Give one to text that people write and would miss, and pass `store.update` the row that they saw. Anything list-like, such as ingredients, should be entities of its own, or two people's additions will overwrite each other.
- **At most one of something?** Then derive its id from what makes it unique, starting with the scope’s ID or a globally unique parent’s ID, and write it with `store.put`. Two devices that create it offline end up with one entity instead of two. IDs can have at most 64 characters. A rating uses the recipe ID and the user ID, and stores both fields with the stars. If the id is made of another entity's id or a user's, add it to `derived` in [transfer.ts](../web/src/transfer.ts), as an import gives everything new ids.
- **References** (`Ref`) are ids. The entity may be deleted, not have arrived yet, or be in a scope the user can't see, so always handle `undefined`.
- **Every field can be missing.** Then it has its default: `""`, `false` or `null`.
- **Never rename or remove a field or type, or change its kind.** Devices may hold offline edits from an older version, which would be rejected. Add a new field instead.

When adding a type that can be removed during replacement, give it a name or group in [Move.tsx](../web/src/screens/Move.tsx). Test copy into an existing destination, replacement after a concurrent edit and revival of a deleted row with default values. If an ID combines several references, update both the import and move logic.

## Tests

- `make test` checks the generated file, and runs the store and sync tests.
- Sync itself is covered, so a new type doesn't need sync tests. Add a browser test in `e2e` for the feature.
- If you change merging, add a case to `testdata/merge.json`, or to `testdata/conflicts.json` if it's about combining edits. Both implementations run it.
