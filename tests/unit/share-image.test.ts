import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHARE_IMAGE_KINDS, SHARE_IMAGE_VERSION, shareImage } from "~/lib/share-image";

describe("social share images", () => {
  it("builds an absolute, versioned URL on the origin that served the page", () => {
    const s = shareImage("compare", "https://staging.example.workers.dev");
    expect(s.url).toBe(`https://staging.example.workers.dev/og/compare-v${SHARE_IMAGE_VERSION}.jpg`);
    expect(s.alt).toMatch(/compare software/i);
  });

  it("has a committed 1200×630 JPEG for every card kind", () => {
    for (const kind of SHARE_IMAGE_KINDS) {
      const file = `public/og/${kind}-v${SHARE_IMAGE_VERSION}.jpg`;
      expect(existsSync(file), file).toBe(true);
      const buf = readFileSync(file);
      expect(buf.subarray(0, 2).toString("hex"), `${file} is a JPEG`).toBe("ffd8");
      // Find the SOF0/SOF2 frame header to read the pixel size.
      let size: [number, number] | null = null;
      for (let i = 2; i < buf.length - 8;) {
        const marker = buf.readUInt16BE(i);
        const len = buf.readUInt16BE(i + 2);
        if (marker === 0xffc0 || marker === 0xffc2) {
          size = [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
          break;
        }
        i += 2 + len;
      }
      expect(size, file).toEqual([1200, 630]);
      expect(buf.length, `${file} stays small`).toBeLessThan(300_000);
    }
  });
});
