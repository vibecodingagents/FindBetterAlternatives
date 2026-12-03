import { execFileSync } from "node:child_process";
import { ADMIN_EMAIL, ADMIN_PASSWORD, BASE } from "./client";

/** Ensures a known admin exists in the local D1 used by `wrangler dev`, and that the server is up. */
export default async function setup() {
  execFileSync("npx", ["tsx", "scripts/create-admin.ts", "--email", ADMIN_EMAIL, "--name", "E2E Admin"], {
    env: { ...process.env, ADMIN_PASSWORD },
    stdio: "ignore",
  });
  // Repeated local runs share one D1; reset login/search rate-limit buckets so runs are repeatable.
  if (!process.env["E2E_BASE_URL"])
    execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--command", "DELETE FROM rate_limits"], {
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
