import { Inject, Injectable } from "@nestjs/common";
import { ThrottlerStorage } from "@nestjs/throttler";
import { Redis } from "ioredis";

import { REDIS_CLIENT } from "../redis/redis.module";

type ThrottlerStorageRecord = Awaited<
	ReturnType<ThrottlerStorage["increment"]>
>;

/* Counts a hit and reports the window in one round trip. Returns
   { hits, msUntilWindowEnds, msUntilBlockEnds }. When the limit is exceeded
   the key is blocked for blockDuration, matching the in-memory storage. */
const INCREMENT_SCRIPT = `
local hitsKey = KEYS[1]
local blockKey = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])

local blockTtl = redis.call("PTTL", blockKey)
if blockTtl > 0 then
	local hits = tonumber(redis.call("GET", hitsKey) or limit + 1)
	return { hits, redis.call("PTTL", hitsKey), blockTtl }
end

local hits = redis.call("INCR", hitsKey)
if hits == 1 then
	redis.call("PEXPIRE", hitsKey, ttl)
end
local windowTtl = redis.call("PTTL", hitsKey)

if hits > limit then
	redis.call("SET", blockKey, "1", "PX", blockDuration)
	return { hits, windowTtl, blockDuration }
end
return { hits, windowTtl, 0 }
`;

/* Throttler counters in Redis instead of process memory, so every PM2 worker
   shares one count per client and the configured limit is the real limit. */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
	constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

	async increment(
		key: string,
		ttl: number,
		limit: number,
		blockDuration: number,
		throttlerName: string,
	): Promise<ThrottlerStorageRecord> {
		const prefix = `throttler:${throttlerName}:${key}`;
		const [hits, windowTtl, blockTtl] = (await this.redis.eval(
			INCREMENT_SCRIPT,
			2,
			`${prefix}:hits`,
			`${prefix}:blocked`,
			String(ttl),
			String(limit),
			String(blockDuration),
		)) as [number, number, number];

		return {
			totalHits: hits,
			timeToExpire: Math.max(Math.ceil(windowTtl / 1000), 0),
			isBlocked: blockTtl > 0,
			timeToBlockExpire: Math.max(Math.ceil(blockTtl / 1000), 0),
		};
	}
}
