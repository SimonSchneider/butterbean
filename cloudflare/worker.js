// Runs the application, the same Go code as elsewhere, on Cloudflare: one
// Durable Object holds the database and answers all requests.
import "./build/wasm_exec.js";
import program from "./build/butterbean.wasm";
import { DurableObject } from "cloudflare:workers";

// More than the application accepts anywhere. The object's memory is limited.
const maxBody = 9 << 20;

export default {
  /** @param {Request} request */
  fetch(request, env) {
    return env.BUTTERBEAN.get(env.BUTTERBEAN.idFromName("main")).fetch(request);
  },
};

export class Butterbean extends DurableObject {
  /** The running program's function that answers requests, once it's ready. */
  #program;

  /** @param {Request} request */
  async fetch(request) {
    const body = await read(request);
    if (!body) return new Response("Too large\n", { status: 413 });
    this.#program ??= this.#start().catch((err) => {
      this.#program = undefined; // the next request tries again
      throw err;
    });
    let serve;
    try {
      serve = await this.#program;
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

  /** Starts the program. This takes a request, as nothing may run before one. */
  #start() {
    const { storage } = this.ctx;
    return new Promise((ready, failed) => {
      const go = new Go();
      let running = false;
      for (const [name, value] of Object.entries(this.env)) {
        if (name.startsWith("BUTTERBEAN_") && typeof value === "string") go.env[name] = value;
      }
      // The program picks this up right away, before anything else can run.
      const host = {
        ready(serve) {
          running = true;
          ready(serve);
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
