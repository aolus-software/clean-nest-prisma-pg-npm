import * as bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";

const BCRYPT_ROUNDS = 12;

export class HashUtils {
	static async generateHash(value: string): Promise<string> {
		return await bcrypt.hash(value, BCRYPT_ROUNDS);
	}

	static async compareHash(value: string, hash: string): Promise<boolean> {
		return await bcrypt.compare(value, hash);
	}

	/* An unguessable single-use token (256 bits from the OS CSPRNG) for email
	   verification and password reset links. Only its hashToken() digest is
	   stored, so a database or Redis read does not yield a usable link. */
	static generateToken(): string {
		return randomBytes(32).toString("base64url");
	}

	static hashToken(token: string): string {
		return createHash("sha256").update(token).digest("hex");
	}
}
