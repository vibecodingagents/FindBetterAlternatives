import { fromBase64Url, toBase64Url } from "./crypto";

/**
 * Time-based one-time passwords (RFC 6238: HMAC-SHA1, 6 digits, 30-second steps) and AES-GCM encryption of the shared
 * secret at rest. Works in Workers and Node via Web Crypto; no dependencies.
 */
export const STEP_SECONDS = 30;
const DIGITS = 6;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Invalid base32 character.");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export const generateSecret = (): Uint8Array => crypto.getRandomValues(new Uint8Array(20));

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/** HOTP value for one counter step (RFC 4226 dynamic truncation). */
export async function hotp(secret: Uint8Array, step: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", secret.slice(), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(step));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const bin =
    (((mac[offset] ?? 0) & 0x7f) << 24) |
    ((mac[offset + 1] ?? 0) << 16) |
    ((mac[offset + 2] ?? 0) << 8) |
    (mac[offset + 3] ?? 0);
  return String(bin % 10 ** DIGITS).padStart(DIGITS, "0");
}

/**
 * Returns the matching step when `code` is valid for now ±1 step and newer than `lastStep` (replay protection),
 * otherwise null.
 */
export async function verifyTotp(
  secret: Uint8Array,
  code: string,
  nowMs = Date.now(),
  lastStep: number | null = null,
): Promise<number | null> {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const current = stepAt(nowMs);
  for (const step of [current, current - 1, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if ((await hotp(secret, step)) === c) return step;
  }
  return null;
}

export function otpauthUri(secretB32: string, account: string, issuer = "FindBetterAlternatives"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

// ── Encryption at rest ──
async function aesKey(keyB64: string): Promise<CryptoKey> {
  const raw = fromBase64Url(keyB64.trim().replace(/=+$/, ""));
  if (raw.length !== 32) throw new Error("TOTP_ENC_KEY must be 32 random bytes, base64-encoded.");
  return crypto.subtle.importKey("raw", raw.slice(), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** True when the configured key is usable (32 bytes, base64 or base64url). */
export function isValidEncKey(keyB64: string | undefined): keyB64 is string {
  if (!keyB64) return false;
  try {
    return fromBase64Url(keyB64.trim().replace(/=+$/, "")).length === 32;
  } catch {
    return false;
  }
}

export async function encryptSecret(keyB64: string, secret: Uint8Array, userId: number): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  // The user id is bound as associated data, so a ciphertext copied to another account does not decrypt.
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`user:${userId}`) },
    await aesKey(keyB64),
    secret.slice(),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ct))}`;
}

export async function decryptSecret(keyB64: string, stored: string, userId: number): Promise<Uint8Array> {
  const [v, iv, ct] = stored.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("Unsupported TOTP secret format.");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(iv).slice(), additionalData: new TextEncoder().encode(`user:${userId}`) },
    await aesKey(keyB64),
    fromBase64Url(ct).slice(),
  );
  return new Uint8Array(pt);
}

// ── Recovery codes ──
export function generateRecoveryCodes(n = 10): string[] {
  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz"; // Crockford base32: 32 symbols, no i/l/o/u, so no bias
  return Array.from({ length: n }, () => {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    const s = [...bytes].map((b) => alphabet[b & 31]).join("");
    return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
  });
}

export const normalizeRecoveryCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, "");
