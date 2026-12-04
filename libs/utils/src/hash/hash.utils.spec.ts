import { describe, expect, it } from "vitest";

import { HashUtils } from "./hash.utils";

describe("HashUtils tokens", () => {
	it("generates 256-bit base64url tokens that differ every call", () => {
		const token = HashUtils.generateToken();
		expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(HashUtils.generateToken()).not.toBe(token);
	});

	it("hashes tokens deterministically to SHA-256 hex", () => {
		const token = HashUtils.generateToken();
		expect(HashUtils.hashToken(token)).toBe(HashUtils.hashToken(token));
		expect(HashUtils.hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
		expect(HashUtils.hashToken(token)).not.toBe(token);
	});
});
