// @ts-check
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";

// ADR-001: all CMS-driven routes are server-rendered on Cloudflare Workers from D1.
export default defineConfig({
  site: "https://findbetteralternatives.com",
  output: "server",
  trailingSlash: "always",
  adapter: cloudflare({
    // Media is served from R2 by our own route (ADR-007); no Cloudflare Images binding needed.
    imageService: "passthrough",
  }),
  // Admin sessions are first-party and stored in D1 (ADR-003), so Astro's KV session driver is disabled.
  session: false,
  security: { checkOrigin: true },
  vite: {
    plugins: [tailwindcss()],
    // Never inline scripts into pages: the CSP allows only same-origin script files (script-src 'self').
    build: { assetsInlineLimit: 0 },
  },
});
