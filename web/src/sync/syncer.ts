import type { Rejection, SyncRequest, SyncResponse } from "./protocol.ts";
import type { Store } from "./store.ts";

export type SyncStatus =
  | "synced"
  | "syncing"
  | "offline" // can't reach the server, will retry
  | "signedOut"; // the session has ended; local edits are kept until the next login

/** An HTTP response other than success. */
export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Transport {
  sync(req: SyncRequest): Promise<SyncResponse>;
}

const FIRST_RETRY = 2_000;
const LAST_RETRY = 60_000;

/** Exchanges edits with the server whenever asked to, one request at a time. */
export class Syncer {
  status: SyncStatus = "syncing";
  onStatus = (_status: SyncStatus): void => {};
  /** Edits the server turned down. They have been undone locally. */
  onRejected = (_rejections: Rejection[]): void => {};
  /** The session belongs to someone else than the open database. */
  onWrongUser = (): void => {};

  private readonly store: Store;
  private readonly transport: Transport;
  private wanted = false;
  private running: Promise<void> | undefined;
  private stopped = false;
  private retryDelay = FIRST_RETRY;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(store: Store, transport: Transport) {
    this.store = store;
    this.transport = transport;
  }

  /** Syncs now, or once more if a sync is under way already. */
  request(): Promise<void> {
    this.wanted = true;
    clearTimeout(this.timer);
    this.running ??= this.run().finally(() => (this.running = undefined));
    return this.running;
  }

  /**
   * Syncs as the connection is back. The first requests may still fail, before
   * the network really works, so it soon tries again.
   */
  reconnected(): Promise<void> {
    this.retryDelay = FIRST_RETRY;
    return this.request();
  }

  /** Finishes the request under way, if any, and makes no more. */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private async run(): Promise<void> {
    while (this.wanted && !this.stopped) {
      this.wanted = false;
      // Until it works, trying again changes nothing. Else the notice about being
      // offline would come and go, and move everything below it.
      if (this.status === "synced") this.setStatus("syncing");
      try {
        while (await this.exchange());
        this.retryDelay = FIRST_RETRY;
        this.setStatus("synced");
      } catch (err) {
        // Asked again meanwhile, perhaps because the connection just came back.
        if (this.wanted && !this.stopped && !(err instanceof HttpError)) continue;
        this.failed(err);
        return;
      }
    }
  }

  /** Makes one request and reports whether there's more to exchange. */
  private async exchange(): Promise<boolean> {
    const ops = this.store.pending();
    const started = Date.now();
    const res = await this.transport.sync({
      user: this.store.userId,
      device: this.store.clock.device,
      ops,
      cursors: this.store.cursors(),
    });
    const offset = Math.round(res.now - (started + Date.now()) / 2);
    await this.store.applySync(ops, res, offset);
    const rejected = res.results.filter((r, i) => {
      // Deleting something twice, or after losing access, is no loss.
      return r !== "" && ops[i]?.fields["deleted"] !== true;
    });
    if (rejected.length > 0) this.onRejected(rejected);
    return !this.stopped && (res.more || this.store.pending(1).length > 0);
  }

  private failed(err: unknown): void {
    if (err instanceof HttpError && err.status === 401) {
      this.setStatus("signedOut");
      return;
    }
    if (err instanceof HttpError && err.status === 409) {
      this.onWrongUser();
      return;
    }
    if (!(err instanceof TypeError)) console.error("sync failed", err); // fetch reports being offline as a TypeError
    this.setStatus("offline");
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      // Only here, as every edit made offline fails too, and says nothing about how long it'll take.
      this.retryDelay = Math.min(this.retryDelay * 2, LAST_RETRY);
      void this.request();
    }, this.retryDelay * (0.75 + Math.random() / 2));
  }

  private setStatus(status: SyncStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.onStatus(status);
  }
}
