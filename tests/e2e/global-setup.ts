import { execFileSync } from "node:child_process";
import { ADMIN_EMAIL, ADMIN_PASSWORD, BASE } from "./client";

/** Ensures a known admin exists in the local D1 used by `wrangler dev`, and that the server is up. */
export default async function setup() {
  execFileSync("npx", ["tsx", "scripts/create-admin.ts", "--email", ADMIN_EMAIL, "--name", "E2E Admin"], {
    env: { ...process.env, ADMIN_PASSWORD },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/healthz/`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Server at ${BASE} did not become healthy`);
}
