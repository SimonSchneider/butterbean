// From a recipe to a shopping list.
import { addItem } from "../lists.ts";
import { nameKey } from "../names.ts";
import type { Row, Store } from "../sync/store.ts";
import { toItem } from "./ingredient.ts";

// Things nobody shops for just because a recipe says so.
const pantry = new Set([
  ...["vatten", "kallt vatten", "varmt vatten", "ljummet vatten", "kokande vatten", "salt", "peppar", "svartpeppar", "salt och peppar", "salt och svartpeppar"],
  ...["water", "cold water", "warm water", "boiling water", "pepper", "black pepper", "salt and pepper", "salt and black pepper"],
].map(nameKey));

/** Whether people have it at home anyway. */
export function isPantry(name: string): boolean {
  return pantry.has(nameKey(name));
}

/** @param source the meal they're for, or the recipe if that isn't planned */
export function addToList(store: Store, list: string, ingredients: Row<"ingredient">[], factor: number, source: string): void {
  // Not in a batch, as addItem has to see the previous ones to combine them.
  for (const i of ingredients) {
    addItem(store, list, toItem(i.text, factor), { source, ingredient: i.id, recipe: i.recipe ? store.get("recipe", i.recipe) : undefined });
  }
}
