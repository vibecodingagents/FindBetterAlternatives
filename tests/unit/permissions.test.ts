import { describe, expect, it } from "vitest";
import { can, assertCan, ForbiddenError } from "~/lib/auth/permissions";
import { hashPassword, verifyPassword, validatePasswordStrength } from "~/lib/auth/password";
import { timingSafeEqual } from "~/lib/auth/crypto";

describe("permission matrix", () => {
  it("only publishers and admins can publish", () => {
    expect(can("admin", "content.publish")).toBe(true);
    expect(can("publisher", "content.publish")).toBe(true);
    for (const r of ["reviewer", "editor", "monetization", "viewer"] as const)
      expect(can(r, "content.publish")).toBe(false);
  });
  it("editors cannot touch monetization or settings; monetization managers cannot edit content", () => {
    expect(can("editor", "monetization.manage")).toBe(false);
    expect(can("editor", "settings.manage")).toBe(false);
    expect(can("monetization", "content.edit")).toBe(false);
    expect(can("monetization", "monetization.manage")).toBe(true);
  });
  it("anonymous users have no permissions", () => {
    expect(can(null, "admin.read")).toBe(false);
    expect(() => assertCan(undefined, "admin.read")).toThrow(ForbiddenError);
  });
});

describe("password hashing", () => {
  it("round-trips and uses a unique salt", async () => {
    const a = await hashPassword("a long enough passphrase", 1000);
    const b = await hashPassword("a long enough passphrase", 1000);
    expect(a).not.toBe(b);
    expect(await verifyPassword("a long enough passphrase", a)).toBe(true);
    expect(await verifyPassword("a long enough passphrasE", a)).toBe(false);
  });
  it("rejects malformed or over-iterated hashes", async () => {
    expect(await verifyPassword("x", "md5$abc")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2_sha256$999999999$AAAA$AAAA")).toBe(false);
  });
  it("enforces minimum strength", () => {
    expect(validatePasswordStrength("short")).toMatch(/12/);
    expect(validatePasswordStrength("aaaaaaaaaaaaaaaa")).toMatch(/repetitive/);
    expect(validatePasswordStrength("a perfectly fine passphrase")).toBeNull();
  });
  it("timingSafeEqual compares correctly", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
