import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { User } from "../api.ts";
import { myBranches, type Offers } from "../offers/offers.ts";
import type { RegularPrices } from "../offers/regular.ts";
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
  regularPrices: RegularPrices;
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
  const { version } = store;
  useEffect(() => {
    // It may have changed since the first render, as effects run a bit later.
    if (store.version !== version) render((n) => n + 1);
    return store.subscribe(() => render((n) => n + 1));
  }, [store]);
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

/** Ordinary prices, rendering again once those of the names are here. */
export function useRegularPrices(names: string[]): RegularPrices {
  const { regularPrices } = useApp();
  const [, render] = useState(0);
  useEffect(() => regularPrices.subscribe(() => render((n) => n + 1)), [regularPrices]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let left = 7;
    let pause = 5_000;
    const ask = async () => {
      // The server reads a few a minute, and may have offers to read first.
      if ((await regularPrices.refresh(names)) === 0 || left-- <= 0) return;
      timer = setTimeout(() => void ask(), pause);
      pause *= 2;
    };
    void ask();
    return () => {
      left = 0;
      clearTimeout(timer);
    };
  }, [regularPrices, names.join("\n")]);
  return regularPrices;
}
