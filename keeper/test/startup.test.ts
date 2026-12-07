import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// `npm start` runs the keeper with Node's strip-only TypeScript mode, which refuses syntax that needs
// a transform (constructor parameter properties, enums, namespaces). The unit tests run through vite and would not notice.
describe("the keeper's entry point", () => {
  it("loads under node --experimental-strip-types", () => {
    const r = spawnSync("node", ["--experimental-strip-types", "--no-warnings", "-e", "await import('./src/main.ts')"], { cwd: new URL("../", import.meta.url).pathname, encoding: "utf8", input: "" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});
