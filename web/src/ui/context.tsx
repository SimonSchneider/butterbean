import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { User } from "../api.ts";
import { myBranches, type Offers } from "../offers/offers.ts";
import type { Photos } from "../photos/photos.ts";
import type { Store } from "../sync/store.ts";
import type { SyncStatus } from "../sync/syncer.ts";

export interface Toast {
  text: string;
  action?: { label: string; run: () => void };
}

export interface App {
  user: User;
  store: Store;
  offers: Offers;
  photos: Photos;
  status: SyncStatus;
  toast: (toast: Toast) => void;
  signOut: () => Promise<void>;
}

export const AppContext = createContext<App | undefined>(undefined);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("useApp outside the app");
  return app;
}

/** The store, rendering again whenever anything in it changes. */
export function useStore(): Store {
  const { store } = useApp();
  const [, render] = useState(0);
  useEffect(() => store.subscribe(() => render((n) => n + 1)), [store]);
  return store;
}

/** The stores' offers, rendering again when there are new ones. */
export function useOffers(): Offers {
  const { offers, store } = useApp();
  const [, render] = useState(0);
  useEffect(() => {
    const stop = offers.subscribe(() => render((n) => n + 1));
    void offers.refresh(myBranches(store));
    return stop;
  }, [offers, store]);
  return offers;
}
