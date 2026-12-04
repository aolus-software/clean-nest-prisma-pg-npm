import { Inject, Injectable } from "@nestjs/common";
import { Redis } from "ioredis";

import { REDIS_CLIENT } from "../redis/redis.module";

const SessionKey = (userId: string): string => `session:${userId}`;

/* Swaps the refresh-token id only when both the session id and the presented
   refresh-token id still match, in one atomic step: two parallel refreshes
   with the same token cannot both succeed. */
const ROTATE_SCRIPT = `
local current = redis.call("HMGET", KEYS[1], "sid", "jti")
if current[1] ~= ARGV[1] or current[2] ~= ARGV[2] then
	return 0
end
redis.call("HSET", KEYS[1], "jti", ARGV[3])
redis.call("EXPIRE", KEYS[1], ARGV[4])
return 1
`;

/* One session per user, stored as a Redis hash { sid, jti }. The session id
   (sid) is carried by both the access and the refresh token; the refresh-token
   id (jti) changes on every refresh. Deleting the hash revokes every access
   and refresh token the user holds at once. */
@Injectable()
export class SessionService {
	constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

	async start(
		userId: string,
		sid: string,
		jti: string,
		ttlSeconds: number,
	): Promise<void> {
		await this.redis
			.multi()
			.del(SessionKey(userId))
			.hset(SessionKey(userId), { sid, jti })
			.expire(SessionKey(userId), ttlSeconds)
			.exec();
	}

	async rotate(
		userId: string,
		sid: string,
		currentJti: string,
		nextJti: string,
		ttlSeconds: number,
	): Promise<boolean> {
		const result = await this.redis.eval(
			ROTATE_SCRIPT,
			1,
			SessionKey(userId),
			sid,
			currentJti,
			nextJti,
			String(ttlSeconds),
		);
		return result === 1;
	}

	async isActive(userId: string, sid: string): Promise<boolean> {
		return (await this.redis.hget(SessionKey(userId), "sid")) === sid;
	}

	async revoke(userId: string): Promise<void> {
		await this.redis.del(SessionKey(userId));
	}
}
