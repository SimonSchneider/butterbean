// Code generated from internal/schema by `make generate`. DO NOT EDIT.

export interface Types {
  household: {
    name: string;
  };
  list: {
    name: string;
  };
  listItem: {
    name: string;
    checked: boolean;
    createdAt: number | null;
    quantity: string;
    note: string;
  };
  shop: {
    name: string;
    chain: string;
    branch: string;
    position: number | null;
  };
  category: {
    name: string;
    position: number | null;
    hidden: boolean;
  };
  aisle: {
    shop: string | null;
    category: string | null;
    position: number | null;
  };
  product: {
    name: string;
    category: string | null;
    boughtAt: number | null;
  };
  productShop: {
    product: string | null;
    shop: string | null;
  };
  book: {
    name: string;
  };
  recipe: {
    title: string;
    servings: number | null;
    servingsUnit: string;
    prepMinutes: number | null;
    cookMinutes: number | null;
    notes: string;
    nutrition: string;
    sourceName: string;
    sourceUrl: string;
    photoUrl: string;
    importId: string;
    createdAt: number | null;
  };
  ingredient: {
    recipe: string | null;
    position: number | null;
    text: string;
    heading: boolean;
    quantity: number | null;
    quantityMax: number | null;
    unit: string;
    name: string;
    note: string;
  };
  step: {
    recipe: string | null;
    position: number | null;
    text: string;
    heading: boolean;
  };
  recipeTag: {
    recipe: string | null;
    name: string;
  };
  rating: {
    recipe: string | null;
    user: string;
    stars: number | null;
  };
}

export type TypeName = keyof Types;

export type RootTypeName = | "household" | "list" | "book";

/** Values of fields that were never written, or were set to null. */
export const defaults: { [T in TypeName]: Types[T] } = {
  household: { name: "" },
  list: { name: "" },
  listItem: { name: "", checked: false, createdAt: null, quantity: "", note: "" },
  shop: { name: "", chain: "", branch: "", position: null },
  category: { name: "", position: null, hidden: false },
  aisle: { shop: null, category: null, position: null },
  product: { name: "", category: null, boughtAt: null },
  productShop: { product: null, shop: null },
  book: { name: "" },
  recipe: { title: "", servings: null, servingsUnit: "", prepMinutes: null, cookMinutes: null, notes: "", nutrition: "", sourceName: "", sourceUrl: "", photoUrl: "", importId: "", createdAt: null },
  ingredient: { recipe: null, position: null, text: "", heading: false, quantity: null, quantityMax: null, unit: "", name: "", note: "" },
  step: { recipe: null, position: null, text: "", heading: false },
  recipeTag: { recipe: null, name: "" },
  rating: { recipe: null, user: "", stars: null },
};

/** Longest value the server accepts, for use as an input's maxLength. */
export const maxLength = {
  household: { name: 100 },
  list: { name: 100 },
  listItem: { name: 200, quantity: 100, note: 500 },
  shop: { name: 100, chain: 50, branch: 50 },
  category: { name: 100 },
  aisle: { },
  product: { name: 200 },
  productShop: { },
  book: { name: 100 },
  recipe: { title: 200, servingsUnit: 100, notes: 10000, nutrition: 2000, sourceName: 200, sourceUrl: 2000, photoUrl: 2000, importId: 100 },
  ingredient: { text: 500, unit: 20, name: 200, note: 500 },
  step: { text: 5000 },
  recipeTag: { name: 50 },
  rating: { user: 64 },
} as const;
