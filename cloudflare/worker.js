// Runs the application, the same Go code as elsewhere, on Cloudflare: one
// Durable Object holds the database and answers all requests.
import "./build/wasm_exec.js";
import program from "./build/butterbean.wasm";
import { DurableObject } from "cloudflare:workers";

// More than the application accepts anywhere. The object's memory is limited.
const maxBody = 9 << 20;

const minute = 60_000;
const day = 24 * 60 * minute;

export default {
  /** @param {Request} request */
  fetch(request, env) {
    return env.BUTTERBEAN.get(env.BUTTERBEAN.idFromName("main")).fetch(request);
  },
};

export class Butterbean extends DurableObject {
  /** The running program's functions, once it's ready. */
  #program;
  /** Whether there's background work that shouldn't wait for the next alarm. */
  #asked = false;
  #working = false;

  /** @param {Request} request */
  async fetch(request) {
    const body = await read(request);
    if (!body) return new Response("Too large\n", { status: 413 });
    let serve;
    try {
      ({ serve } = await this.#running(new URL(request.url)));
    } catch (err) {
      console.error(err);
      return new Response("Butterbean couldn't start. The Worker's logs say why.\n", { status: 500 });
    }
    return new Promise((answer) => {
      let out;
      let ended = false; // though not everything may have been sent yet
      const stream = new ReadableStream({ start: (c) => void (out = c), cancel: () => ended || cancel() });
      let open = true;
      const cancel = serve(
        { method: request.method, url: request.url, headers: [...request.headers], body },
        {
          begin: (status, headers) => answer(new Response([204, 304].includes(status) ? null : stream, { status, headers })),
          write(chunk) {
            try {
              out.enqueue(chunk);
            } catch {
              open = false;
            }
            return open;
          },
          end() {
            ended = true;
            try {
              out.close();
            } catch {
              // the client left first
            }
          },
        },
      );
    });
  }

  /**
   * Works in the background, such as reading offers, and sets the alarm for the
   * next time. In between, the object can sleep, which costs nothing.
   */
  async alarm() {
    const { storage } = this.ctx;
    await storage.setAlarm(Date.now() + 60 * minute); // in case this one fails
    const { work } = await this.#running();
    const tidy = Date.now() - ((await storage.get("tidied")) ?? 0) > day;
    this.#working = true;
    this.#asked = false;
    let wait = await new Promise((done) => work(tidy, done));
    this.#working = false;
    if (this.#asked) wait = 0;
    if (tidy) await storage.put("tidied", Date.now());
    await storage.setAlarm(Date.now() + wait);
  }

  async #firstAlarm() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + minute);
  }

  /** @param {URL} [opened] the address that somebody opened */
  #running(opened) {
    this.#program ??= this.#settings(opened).then((settings) => this.#start(settings)).catch((err) => {
      this.#program = undefined; // the next request tries again
      throw err;
    });
    return this.#program;
  }

  /**
   * The settings for the program, with defaults that make sense here. Without
   * BUTTERBEAN_URL, it's the first address that somebody opened. That's kept, as
   * passkeys belong to an address.
   * @param {URL} [opened]
   */
  async #settings(opened) {
    const settings = {};
    for (const [name, value] of Object.entries(this.env)) {
      if (name.startsWith("BUTTERBEAN_") && typeof value === "string") settings[name] = value;
    }
    if (!settings.BUTTERBEAN_OIDC_ISSUER) settings.BUTTERBEAN_PASSKEYS ??= "on"; // or nobody could sign in
    if (!settings.BUTTERBEAN_URL) {
      let address = await this.ctx.storage.get("address");
      if (!address && opened) {
        if (opened.hostname !== "localhost") opened.protocol = "https:";
        address = opened.origin;
        await this.ctx.storage.put("address", address);
      }
      if (address) settings.BUTTERBEAN_URL = address;
    }
    return settings;
  }

  /** Starts the program. This takes a request, as nothing may run before one. */
  #start(settings) {
    const { storage } = this.ctx;
    return new Promise((ready, failed) => {
      const go = new Go();
      let running = false;
      Object.assign(go.env, settings);
      // The program picks this up right away, before anything else can run.
      const host = {
        ready: (serve, work) => {
          running = true;
          ready({ serve, work });
          this.ctx.waitUntil(this.#firstAlarm());
        },
        /** Asks for background work soon. */
        wake: () => {
          this.#asked = true;
          if (!this.#working) this.ctx.waitUntil(storage.setAlarm(Date.now()));
        },
        failed: (message) => failed(new Error(message)),
        exec(query, ...values) {
          const cursor = storage.sql.exec(query, ...values);
          return { columns: cursor.columnNames, rows: [...cursor.raw()] };
        },
        /** Keeps a transaction open until the function it passes on is called. */
        begin: (started) =>
          storage.transaction(async (tx) => {
            if (!(await new Promise((end) => started(end)))) tx.rollback();
          }),
      };
      WebAssembly.instantiate(program, go.importObject)
        .then((instance) => {
          globalThis.butterbean = host;
          return go.run(instance);
        })
        .then(() => {
          // It couldn't start, or it crashed. Then the object starts over.
          failed(new Error("the program ended"));
          if (running) this.ctx.abort("the program crashed");
        }, failed);
    });
  }
}

/** Reads a request's body, or returns nothing if it's too large. */
async function read(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > maxBody) return undefined;
    chunks.push(chunk);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.length;
  }
  return body;
}
