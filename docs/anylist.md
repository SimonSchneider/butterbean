# Moving from AnyList

AnyList has no export for a whole account. [anylist-export.sh](../scripts/anylist-export.sh) makes one, by signing in the way AnyList's own apps do and saving their answer to a file. It only reads. It needs `curl`, which macOS and most Linux systems have.

1. Download the script and run it in a terminal:

   ```sh
   sh anylist-export.sh
   ```

   It asks for your AnyList email and password. The password is only sent to AnyList and isn't stored. If you sign in to AnyList with Apple or Google, set a password in AnyList first.
2. You get `anylist-export.pb`. It has everything in your account, including the names and email addresses of people you share with, so keep it private.
3. In Butterbean, go to Recipes, Add, Move from AnyList, and choose the file. It's read on your device.

What comes over:

- Recipes with their ingredients, steps, notes, times, servings and source. Importing again skips the ones you already have.
- Photos. The app fetches them after the import, for as long as it's open on the device you imported on. Account shows how many are left. Keep your AnyList account until that's done.
- Collections, as tags.
- Your ratings.
- The meal plan, with past meals, so Butterbean knows when you last cooked something. Labels such as Lunch or Middag become the time of day, and others go in the note. Importing again skips the meals you already have.
- Shopping lists with what's left to buy, and the stores of each item. Lists with the name of one you already have are skipped, and so is what's crossed off. Categories aren't copied, as Butterbean works them out itself.

The script uses an interface that AnyList doesn't document and may change at any time. The format is known from [codetheweb/anylist](https://github.com/codetheweb/anylist), and is read by [anylist.ts](../web/src/recipes/anylist.ts).
