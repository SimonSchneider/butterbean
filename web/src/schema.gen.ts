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
  };
}

export type TypeName = keyof Types;

export type RootTypeName = | "household" | "list";

/** Values of fields that were never written, or were set to null. */
export const defaults: { [T in TypeName]: Types[T] } = {
  household: { name: "" },
  list: { name: "" },
  listItem: { name: "", checked: false, createdAt: null },
};

/** Longest value the server accepts, for use as an input's maxLength. */
export const maxLength = {
  household: { name: 100 },
  list: { name: 100 },
  listItem: { name: 200 },
} as const;
