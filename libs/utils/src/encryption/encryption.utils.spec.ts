import { describe, expect, it, vi } from "vitest";

vi.mock("@config", () => ({
	getEnv: (): { APP_SECRET: string } => ({ APP_SECRET: "s".repeat(64) }),
}));

import { EncryptionUtils } from "./encryption.utils";

describe("EncryptionUtils", () => {
	it("round-trips with the app secret and a fresh IV each time", () => {
		const first = EncryptionUtils.encrypt("hello");
		expect(EncryptionUtils.decrypt(first)).toBe("hello");
		expect(EncryptionUtils.encrypt("hello")).not.toBe(first);
	});

	it("rejects a tampered ciphertext", () => {
		const data = Buffer.from(EncryptionUtils.encrypt("hello"), "base64");
		data[data.length - 1] ^= 0xff;
		expect(() => EncryptionUtils.decrypt(data.toString("base64"))).toThrow();
	});

	it("rejects the wrong passphrase", () => {
		const encrypted = EncryptionUtils.encryptPassword("hello", "right");
		expect(() => EncryptionUtils.decryptPassword(encrypted, "wrong")).toThrow();
	});
});
