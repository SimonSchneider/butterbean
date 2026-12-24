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
}

export type TypeName = keyof Types;

export type RootTypeName = | "household" | "list";

/** Values of fields that were never written, or were set to null. */
export const defaults: { [T in TypeName]: Types[T] } = {
  household: { name: "" },
  list: { name: "" },
  listItem: { name: "", checked: false, createdAt: null, quantity: "", note: "" },
  shop: { name: "", chain: "", position: null },
  category: { name: "", position: null, hidden: false },
  aisle: { shop: null, category: null, position: null },
  product: { name: "", category: null, boughtAt: null },
  productShop: { product: null, shop: null },
};

/** Longest value the server accepts, for use as an input's maxLength. */
export const maxLength = {
  household: { name: 100 },
  list: { name: 100 },
  listItem: { name: 200, quantity: 100, note: 500 },
  shop: { name: 100, chain: 50 },
  category: { name: 100 },
  aisle: { },
  product: { name: 200 },
  productShop: { },
} as const;
