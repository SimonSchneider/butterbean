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
    forRecipes: boolean;
    anywhere: boolean;
    offerDeal: string;
    offerName: string;
    offerTo: string;
    offerMember: boolean;
    offerShop: string | null;
  };
  itemRecipe: {
    item: string | null;
    recipe: string | null;
    title: string;
  };
  itemPart: {
    item: string | null;
    source: string | null;
    ingredient: string | null;
    recipe: string | null;
    name: string;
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
    categoryAt: number | null;
    boughtAt: number | null;
    sameAs: string;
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
    photo: string;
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
    preparation: string;
  };
  step: {
    recipe: string | null;
    position: number | null;
    text: string;
    heading: boolean;
  };
  subrecipe: {
    recipe: string | null;
    uses: string | null;
    title: string;
    batches: number | null;
    position: number | null;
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
  price: {
    name: string;
    kronor: number | null;
    quantity: number | null;
    unit: string;
  };
  plan: {
    name: string;
  };
  meal: {
    date: string;
    slot: string;
    recipe: string | null;
    title: string;
    servings: number | null;
    note: string;
    createdAt: number | null;
    shoppedAt: number | null;
  };
  queued: {
    recipe: string | null;
    title: string;
    addedAt: number | null;
  };
  swipe: {
    recipe: string | null;
    user: string;
    yes: number | null;
    no: number | null;
    passes: number | null;
    at: number | null;
  };
  leftOut: {
    book: string | null;
    tag: string;
  };
  tastes: {
    name: string;
  };
  ingredientRule: {
    ingredient: string;
    replacement: string;
  };
  atHome: {
    name: string;
    always: boolean;
    addedAt: number | null;
  };
  homeSkip: {
    name: string;
    always: boolean;
    at: number | null;
  };
  ingredientCategory: {
    name: string;
    category: string;
    categoryName: string;
    at: number | null;
  };
  overwritten: {
    about: string | null;
    entity: string | null;
    kind: string;
    field: string;
    value: string;
    at: number | null;
  };
}

export type TypeName = keyof Types;

export type RootTypeName = | "household" | "list" | "book" | "plan" | "tastes";

/** Values of fields that were never written, or were set to null. */
export const defaults: { [T in TypeName]: Types[T] } = {
  household: { name: "" },
  list: { name: "" },
  listItem: { name: "", checked: false, createdAt: null, quantity: "", note: "", forRecipes: false, anywhere: false, offerDeal: "", offerName: "", offerTo: "", offerMember: false, offerShop: null },
  itemRecipe: { item: null, recipe: null, title: "" },
  itemPart: { item: null, source: null, ingredient: null, recipe: null, name: "", quantity: "", note: "" },
  shop: { name: "", chain: "", branch: "", position: null },
  category: { name: "", position: null, hidden: false },
  aisle: { shop: null, category: null, position: null },
  product: { name: "", category: null, categoryAt: null, boughtAt: null, sameAs: "" },
  productShop: { product: null, shop: null },
  book: { name: "" },
  recipe: { title: "", servings: null, servingsUnit: "", prepMinutes: null, cookMinutes: null, notes: "", nutrition: "", sourceName: "", sourceUrl: "", photoUrl: "", photo: "", importId: "", createdAt: null },
  ingredient: { recipe: null, position: null, text: "", heading: false, quantity: null, quantityMax: null, unit: "", name: "", note: "", preparation: "" },
  step: { recipe: null, position: null, text: "", heading: false },
  subrecipe: { recipe: null, uses: null, title: "", batches: null, position: null },
  recipeTag: { recipe: null, name: "" },
  rating: { recipe: null, user: "", stars: null },
  price: { name: "", kronor: null, quantity: null, unit: "" },
  plan: { name: "" },
  meal: { date: "", slot: "", recipe: null, title: "", servings: null, note: "", createdAt: null, shoppedAt: null },
  queued: { recipe: null, title: "", addedAt: null },
  swipe: { recipe: null, user: "", yes: null, no: null, passes: null, at: null },
  leftOut: { book: null, tag: "" },
  tastes: { name: "" },
  ingredientRule: { ingredient: "", replacement: "" },
  atHome: { name: "", always: false, addedAt: null },
  homeSkip: { name: "", always: false, at: null },
  ingredientCategory: { name: "", category: "", categoryName: "", at: null },
  overwritten: { about: null, entity: null, kind: "", field: "", value: "", at: null },
};

/** Longest value the server accepts, for use as an input's maxLength. */
export const maxLength = {
  household: { name: 100 },
  list: { name: 100 },
  listItem: { name: 200, quantity: 100, note: 500, offerDeal: 200, offerName: 200, offerTo: 10 },
  itemRecipe: { title: 200 },
  itemPart: { name: 200, quantity: 100, note: 500 },
  shop: { name: 100, chain: 50, branch: 50 },
  category: { name: 100 },
  aisle: { },
  product: { name: 200, sameAs: 200 },
  productShop: { },
  book: { name: 100 },
  recipe: { title: 200, servingsUnit: 100, notes: 10000, nutrition: 2000, sourceName: 200, sourceUrl: 2000, photoUrl: 2000, photo: 64, importId: 100 },
  ingredient: { text: 500, unit: 20, name: 200, note: 500, preparation: 200 },
  step: { text: 5000 },
  subrecipe: { title: 200 },
  recipeTag: { name: 50 },
  rating: { user: 64 },
  price: { name: 200, unit: 20 },
  plan: { name: 100 },
  meal: { date: 10, slot: 20, title: 200, note: 500 },
  queued: { title: 200 },
  swipe: { user: 64 },
  leftOut: { tag: 50 },
  tastes: { name: 100 },
  ingredientRule: { ingredient: 200, replacement: 200 },
  atHome: { name: 200 },
  homeSkip: { name: 200 },
  ingredientCategory: { name: 200, category: 20, categoryName: 100 },
  overwritten: { kind: 50, field: 50, value: 10000 },
} as const;

/** How two changes to a field are combined. For all others the last one wins. */
export type Merge = "words" | "prose" | "amounts" | "keep";
export const merging: Partial<Record<string, Partial<Record<string, Merge>>>> = {
  listItem: { name: "words", quantity: "amounts", note: "words" },
  recipe: { title: "words", servings: "keep", servingsUnit: "keep", prepMinutes: "keep", cookMinutes: "keep", notes: "prose" },
  ingredient: { text: "words", preparation: "words" },
  step: { text: "words" },
  meal: { title: "words", servings: "keep", note: "prose" },
};

/** Fields that are worked out from another one, and written together with it. */
export const workedOutFrom: Partial<Record<string, Partial<Record<string, string>>>> = {
  ingredient: { quantity: "text", quantityMax: "text", unit: "text", name: "text", note: "text" },
};

/** Types that are lines of something, and the field that says of what. */
export const partOf: Partial<Record<string, string>> = { ingredient: "recipe", step: "recipe" };
