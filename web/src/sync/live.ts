import type { SyncStatus } from "./syncer.ts";
import { Syncer, type Transport } from "./syncer.ts";
import type { Rejection } from "./protocol.ts";
import type { Store } from "./store.ts";

/** The server pings every 25 seconds. */
const SILENCE_LIMIT = 60_000;
const REOPEN_DELAY = 10_000;

export interface LiveSyncOptions {
  store: Store;
  transport: Transport;
  eventsUrl: string;
  onStatus: (status: SyncStatus) => void;
  onRejected: (rejections: Rejection[]) => void;
  onWrongUser: () => void;
}

/**
 * Keeps the store in sync for as long as the app is open.
 *
 * Tabs share one database, so only one syncs at a time: the holder of a lock,
 * which a tab gives up when it goes to the background, as it may be frozen
 * there. The others follow along through the database.
 */
export class LiveSync {
  private readonly opts: LiveSyncOptions;
  private readonly channel: BroadcastChannel;
  private active: { syncer: Syncer; end: () => void } | undefined;
  private waiting: AbortController | undefined;

  constructor(opts: LiveSyncOptions, channel: BroadcastChannel) {
    this.opts = opts;
    this.channel = channel;
  }

  start(): void {
    this.opts.store.onEdit = () => void this.active?.syncer.request();
    this.channel.addEventListener("message", (e) => {
      if (e.data === "changed") {
        void this.opts.store.reload().then(() => {
          if (this.active && this.opts.store.pending(1).length > 0) void this.active.syncer.request();
        });
      } else if (typeof e.data?.status === "string" && !this.active) {
        this.opts.onStatus(e.data.status);
      } else if (e.data === "status?" && this.active) {
        this.channel.postMessage({ status: this.active.syncer.status });
      }
    });
    addEventListener("online", () => void this.active?.syncer.reconnected());
    document.addEventListener("visibilitychange", () => this.visibilityChanged());
    this.visibilityChanged();
  }

  /** Syncs now, for the tab that syncs. */
  request(): void {
    void this.active?.syncer.request();
  }

  private visibilityChanged(): void {
    if (document.visibilityState === "hidden") {
      this.waiting?.abort();
      this.waiting = undefined;
      this.active?.end();
    } else if (!this.waiting) {
      this.waiting = new AbortController();
      void this.lead(this.waiting.signal);
      this.channel.postMessage("status?");
    }
  }

  private async lead(signal: AbortSignal): Promise<void> {
    if (!("locks" in navigator)) return this.syncUntilHidden(signal); // only on plain http
    try {
      await navigator.locks.request(`butterbean-sync-${this.opts.store.userId}`, { signal }, () => this.syncUntilHidden(signal));
    } catch (err) {
      if (!signal.aborted) throw err;
    }
  }

  private async syncUntilHidden(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    // The previous lock holder may have synced since we last looked.
    await this.opts.store.reload();
    if (signal.aborted) return;
    const syncer = new Syncer(this.opts.store, this.opts.transport);
    syncer.onStatus = (status) => {
      this.opts.onStatus(status);
      this.channel.postMessage({ status });
    };
    syncer.onRejected = this.opts.onRejected;
    syncer.onWrongUser = this.opts.onWrongUser;
    const ended = new Promise<void>((end) => (this.active = { syncer, end }));
    void syncer.request();
    const closeEvents = this.listen(syncer);
    await ended;
    this.active = undefined;
    closeEvents();
    await syncer.stop();
  }

  /** Syncs whenever the server says there's something new. */
  private listen(syncer: Syncer): () => void {
    let events: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    const open = () => {
      events = new EventSource(`${this.opts.eventsUrl}?device=${this.opts.store.clock.device}`);
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(reopen, SILENCE_LIMIT);
      };
      alive();
      events.onopen = () => {
        alive();
        void syncer.request(); // anything may have changed while we weren't listening
      };
      events.onmessage = () => {
        alive();
        void syncer.request();
      };
      events.addEventListener("ping", alive);
      events.onerror = () => {
        // The browser retries by itself, unless the server turned us away.
        if (events.readyState !== EventSource.CLOSED) return;
        clearTimeout(timer);
        timer = setTimeout(reopen, REOPEN_DELAY);
      };
    };
    const reopen = () => {
      events.close();
      open();
    };
    open();
    return () => {
      clearTimeout(timer);
      events.close();
    };
  }
}
