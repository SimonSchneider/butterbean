import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

const port = 8095;
const loginPort = 8096;

// Tests run against the real binary, with a fresh database. `make e2e` builds
// the binary first.
export default defineConfig({
  testDir: ".",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  reporter: "list",
  outputDir: "../test-results",
  use: { ...devices["Pixel 7"], baseURL: `http://localhost:${port}`, trace: "retain-on-failure" },
  webServer: [
    {
      command: `go run ./cmd/devoidc -addr localhost:${loginPort}`,
      cwd: "..",
      url: `http://localhost:${loginPort}/jwks`,
    },
    {
      command: "./butterbean",
      cwd: "..",
      url: `http://localhost:${port}/healthz`,
      env: {
        BUTTERBEAN_ADDR: `localhost:${port}`,
        BUTTERBEAN_URL: `http://localhost:${port}`,
        BUTTERBEAN_DB: join(mkdtempSync(join(tmpdir(), "butterbean-e2e-")), "test.db"),
        BUTTERBEAN_OFFERS: "off", // tests mustn't bother real stores
        BUTTERBEAN_OIDC_ISSUER: `http://localhost:${loginPort}`,
        BUTTERBEAN_OIDC_CLIENT_ID: "butterbean",
        BUTTERBEAN_OIDC_CLIENT_SECRET: "dev-secret",
      },
    },
  ],
});
