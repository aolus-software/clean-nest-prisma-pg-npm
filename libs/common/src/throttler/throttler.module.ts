import { getEnv } from "@config";
import { Module } from "@nestjs/common";
import { Redis } from "ioredis";

import { REDIS_CLIENT } from "../redis/redis.module";
import { RedisThrottlerStorage } from "./redis-throttler.storage";
import { APP_GUARD } from "@nestjs/core";
import {
	ThrottlerModule as NodeThrottlerModule,
	seconds,
	ThrottlerGuard,
} from "@nestjs/throttler";

@Module({
	imports: [
		/* Counters live in Redis (RedisThrottlerStorage) so every PM2 worker
		   shares one count per client. */
		NodeThrottlerModule.forRootAsync({
			inject: [REDIS_CLIENT],
			useFactory: (redis: Redis) => ({
				throttlers: [
					{
						ttl: seconds(getEnv().THROTTLER_TTL),
						limit: getEnv().THROTTLER_LIMIT,
					},
				],
				storage: new RedisThrottlerStorage(redis),
			}),
		}),
	],
	providers: [
		{
			provide: APP_GUARD,
			useClass: ThrottlerGuard,
		},
	],
})
export class ThrottlerModule {}
