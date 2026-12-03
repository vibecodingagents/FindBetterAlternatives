import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hotp,
  isValidEncKey,
  normalizeRecoveryCode,
  otpauthUri,
  stepAt,
  verifyTotp,
} from "~/lib/auth/totp";
import { toBase64Url } from "~/lib/auth/crypto";

// RFC 6238 Appendix B (SHA-1 secret "12345678901234567890"); 8-digit values truncated to our 6 digits.
const RFC_SECRET = new TextEncoder().encode("12345678901234567890");
const VECTORS: [number, string][] = [
  [59, "287082"],
  [1111111109, "081804"],
  [1111111111, "050471"],
  [1234567890, "005924"],
  [2000000000, "279037"],
];
const KEY = toBase64Url(new Uint8Array(32).fill(7));

describe("TOTP", () => {
  it("matches the RFC 6238 test vectors", async () => {
    for (const [t, code] of VECTORS) expect(await hotp(RFC_SECRET, stepAt(t * 1000))).toBe(code);
  });

  it("accepts the adjacent step, rejects others and refuses replays", async () => {
    const now = 1111111111_000;
    expect(await verifyTotp(RFC_SECRET, "050471", now)).toBe(stepAt(now));
    expect(await verifyTotp(RFC_SECRET, "050471", now + 30_000)).toBe(stepAt(now));
    expect(await verifyTotp(RFC_SECRET, "050471", now + 90_000)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, "050471", now, stepAt(now))).toBeNull();
    expect(await verifyTotp(RFC_SECRET, "12345", now)).toBeNull();
    expect(await verifyTotp(RFC_SECRET, "abcdef", now)).toBeNull();
  });

  it("round-trips base32 and builds an otpauth URI", () => {
    expect(base32Encode(new TextEncoder().encode("foobar"))).toBe("MZXW6YTBOI");
    expect(new TextDecoder().decode(base32Decode("mzxw 6ytb oi"))).toBe("foobar");
    expect(otpauthUri("ABC", "a@b.test")).toBe(
      "otpauth://totp/FindBetterAlternatives%3Aa%40b.test?secret=ABC&issuer=FindBetterAlternatives&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("secret encryption", () => {
  it("encrypts with AES-GCM bound to the user id", async () => {
    const secret = crypto.getRandomValues(new Uint8Array(20));
    const enc = await encryptSecret(KEY, secret, 5);
    expect(enc).toMatch(/^v1\./);
    expect(enc).not.toContain(base32Encode(secret));
    expect(await decryptSecret(KEY, enc, 5)).toEqual(secret);
    await expect(decryptSecret(KEY, enc, 6)).rejects.toThrow();
    await expect(decryptSecret(toBase64Url(new Uint8Array(32).fill(8)), enc, 5)).rejects.toThrow();
  });

  it("validates the key", () => {
    expect(isValidEncKey(KEY)).toBe(true);
    expect(isValidEncKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(1))))).toBe(true);
    expect(isValidEncKey("short")).toBe(false);
    expect(isValidEncKey(undefined)).toBe(false);
  });

  it("generates distinct, well-formed recovery codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[0-9a-hjkmnp-tv-z]{4}-[0-9a-hjkmnp-tv-z]{4}-[0-9a-hjkmnp-tv-z]{4}$/);
    expect(normalizeRecoveryCode(" AB12-cd34-EF56 ")).toBe("ab12cd34ef56");
  });
});
