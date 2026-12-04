import { getEnv } from "@config";
import {
	Global,
	Inject,
	Injectable,
	Module,
	OnApplicationShutdown,
} from "@nestjs/common";
import { Redis } from "ioredis";

export const REDIS_CLIENT = Symbol("REDIS_CLIENT");

/* Closes the shared connection on shutdown so PM2 reloads do not leave
   half-open sockets behind. */
@Injectable()
class RedisShutdown implements OnApplicationShutdown {
	constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

	async onApplicationShutdown(): Promise<void> {
		await this.redis.quit();
	}
}

/* One ioredis connection for the features that need atomic Redis operations
   cache-manager cannot express: session rotation (SessionService) and the
   shared throttler counters (RedisThrottlerStorage). */
@Global()
@Module({
	providers: [
		{
			provide: REDIS_CLIENT,
			useFactory: (): Redis =>
				new Redis({
					host: getEnv().REDIS_HOST,
					port: getEnv().REDIS_PORT,
					password: getEnv().REDIS_PASSWORD || undefined,
					maxRetriesPerRequest: 3,
				}),
		},
		RedisShutdown,
	],
	exports: [REDIS_CLIENT],
})
export class RedisModule {}
