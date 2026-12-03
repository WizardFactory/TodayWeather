import { createHmac, createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addressKey, hmacSha256, sha256 } from "../src/address-key";

// #3277 AD-1: the key of a saved coordinate place is derived from a per-browser salt, never stored.
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("derived address keys (AD-1, AD-6)", () => {
  it("AD-1 SHA-256 and HMAC-SHA-256 match the platform's", () => {
    for (const text of ["", "abc", "p_37.5_127.1", "가".repeat(100), "x".repeat(55), "x".repeat(64), "y".repeat(119)])
      expect(hex(sha256(utf8(text)))).toBe(createHash("sha256").update(text).digest("hex"));
    for (const [key, message] of [
      ["salt", "p_37.5_127.1"],
      ["s".repeat(100), "current"],
      ["", ""],
    ])
      expect(hex(hmacSha256(utf8(key), utf8(message)))).toBe(
        createHmac("sha256", key).update(message).digest("hex"),
      );
  });

  it("AD-1 a key is 13 characters of a-z2-7 (65 bits of HMAC(salt, place ID)) and depends on the salt", () => {
    const salt = "q2VfXv0kq0mZ6l1H3R5tHw";
    const key = addressKey(salt, { id: "p_37.5_127.1" });
    expect(key).toMatch(/^[a-z2-7]{13}$/);
    // The first 65 bits of the HMAC, in base32.
    const digest = createHmac("sha256", salt).update("p_37.5_127.1").digest();
    let bits = "";
    for (const byte of digest.subarray(0, 9)) bits += byte.toString(2).padStart(8, "0");
    const expected = Array.from({ length: 13 }, (_, i) =>
      "abcdefghijklmnopqrstuvwxyz234567"[parseInt(bits.slice(i * 5, i * 5 + 5), 2)],
    ).join("");
    expect(key).toBe(expected);
    expect(addressKey("another-salt-value-0001", { id: "p_37.5_127.1" })).not.toBe(key);
    expect(addressKey(salt, { id: "p_37.5_127.2" })).not.toBe(key);
  });

  it("CODEX-3285-27 fixed vector: the HMAC key is the UTF-8 bytes of the stored 43-character salt string", () => {
    // Computed outside this code base: Python hmac.new(salt.encode("utf-8"), place_id.encode("utf-8"), sha256),
    // first 65 bits in base32 (a-z2-7). The salt is bytes 0..31 in base64url without padding.
    const salt = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    expect(addressKey(salt, { id: "p_37.5_127.1" })).toBe("tp43xjhsq2oif");
    expect(addressKey(salt, { id: "p_35.1_129", current: true })).toBe("purnreih2kbfv");
  });

  it("AD-6 the current-location entry's key is HMAC(salt, \"current\"), whatever its position", () => {
    const salt = "q2VfXv0kq0mZ6l1H3R5tHw";
    const here = addressKey(salt, { id: "p_37.5_127", current: true });
    expect(addressKey(salt, { id: "p_35.1_129", current: true })).toBe(here);
    expect(addressKey(salt, { id: "p_37.5_127" })).not.toBe(here);
  });
});
