import { seconds } from "@nestjs/throttler";

/* Stricter than the global policy for the unauthenticated credential routes:
   login, token refresh, registration, verification and password reset are the
   brute-force and mail-flooding targets, so each client gets 5 calls a minute. */
export const AuthThrottle = {
	default: { limit: 5, ttl: seconds(60) },
};
