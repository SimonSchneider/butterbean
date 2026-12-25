import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const port = 8095;
const loginPort = 8096;

/** The server that most tests use, with a login provider. */
export const providerUrl = `http://localhost:${port}`;
/** Another server, where people sign in with passkeys only. */
export const passkeysUrl = "http://localhost:8097";
export const setupCode = "setup-code-for-tests";

const worker = !!process.env["E2E_WORKER"];

/** The binary, or the version for Cloudflare Workers, with a fresh database. */
function server(url: string, settings: Record<string, string>) {
  const data = mkdtempSync(join(tmpdir(), "butterbean-e2e-"));
  const { host, port } = new URL(url);
  const env = {
    BUTTERBEAN_OFFERS: "off", // tests mustn't bother real stores
    ...settings,
  };
  const ready = `${url}/healthz`;
  if (!worker) {
    return { url: ready, cwd: "..", command: "./butterbean", env: { ...env, BUTTERBEAN_URL: url, BUTTERBEAN_ADDR: host, BUTTERBEAN_DB: join(data, "test.db") } };
  }
  // It finds out its address by itself, and that it needs passkeys.
  const vars = Object.entries(env).map(([name, value]) => `--var ${name}:${value}`);
  return {
    url: ready,
    cwd: "../cloudflare",
    command: `npx wrangler dev --port ${port} --inspector-port 0 --persist-to ${data} --show-interactive-dev-session=false ${vars.join(" ")}`,
  };
}

// Tests run against the real thing. `make e2e` and `make e2e-worker` build it
// first.
export default defineConfig({
  testDir: ".",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  reporter: "list",
  outputDir: "../test-results",
  use: { ...devices["Pixel 7"], baseURL: providerUrl, trace: "retain-on-failure" },
  webServer: [
    {
      command: `go run ./cmd/devoidc -addr localhost:${loginPort}`,
      cwd: "..",
      url: `http://localhost:${loginPort}/jwks`,
    },
    server(providerUrl, {
      BUTTERBEAN_OIDC_ISSUER: `http://localhost:${loginPort}`,
      BUTTERBEAN_OIDC_CLIENT_ID: "butterbean",
      BUTTERBEAN_OIDC_CLIENT_SECRET: "dev-secret",
    }),
    server(passkeysUrl, { ...(!worker && { BUTTERBEAN_PASSKEYS: "on" }), BUTTERBEAN_SETUP_CODE: setupCode }),
  ],
});
