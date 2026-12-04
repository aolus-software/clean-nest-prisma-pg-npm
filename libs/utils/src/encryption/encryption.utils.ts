import { getEnv } from "@config";
import {
	createCipheriv,
	createDecipheriv,
	randomBytes,
	scryptSync,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/** AES-256-GCM with a per-message salt and IV. Output is base64(salt | iv | tag | ciphertext). */
export class EncryptionUtils {
	static encrypt(text: string): string {
		return this.encryptWith(text, getEnv().APP_SECRET);
	}

	static decrypt(encryptedText: string): string {
		return this.decryptWith(encryptedText, getEnv().APP_SECRET);
	}

	static encryptPassword(text: string, passPhrase: string): string {
		return this.encryptWith(text, passPhrase);
	}

	static decryptPassword(encryptedText: string, passPhrase: string): string {
		return this.decryptWith(encryptedText, passPhrase);
	}

	private static encryptWith(text: string, secret: string): string {
		const salt = randomBytes(SALT_LENGTH);
		const iv = randomBytes(IV_LENGTH);
		const key = scryptSync(secret, salt, KEY_LENGTH);
		const cipher = createCipheriv(ALGORITHM, key, iv);
		const ciphertext = Buffer.concat([
			cipher.update(text, "utf8"),
			cipher.final(),
		]);
		return Buffer.concat([salt, iv, cipher.getAuthTag(), ciphertext]).toString(
			"base64",
		);
	}

	private static decryptWith(encryptedText: string, secret: string): string {
		const data = Buffer.from(encryptedText, "base64");
		if (data.length < SALT_LENGTH + IV_LENGTH + TAG_LENGTH) {
			throw new Error("Invalid encrypted payload");
		}
		const salt = data.subarray(0, SALT_LENGTH);
		const iv = data.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
		const tag = data.subarray(
			SALT_LENGTH + IV_LENGTH,
			SALT_LENGTH + IV_LENGTH + TAG_LENGTH,
		);
		const ciphertext = data.subarray(SALT_LENGTH + IV_LENGTH + TAG_LENGTH);
		const key = scryptSync(secret, salt, KEY_LENGTH);
		const decipher = createDecipheriv(ALGORITHM, key, iv);
		decipher.setAuthTag(tag);
		return Buffer.concat([
			decipher.update(ciphertext),
			decipher.final(),
		]).toString("utf8");
	}
}
