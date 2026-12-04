import { CacheService } from "@common/cache/cache.service";
import { UserCache } from "@common/cache/const";
import { SessionService } from "@common/session/session.service";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import {
	UserInformation,
	UserRepository,
} from "@repositories/repositories/user.repository";
import { JWTPayload } from "@utils";
import { Strategy, ExtractJwt } from "passport-jwt";
import { getEnv } from "@config";
import { I18nContext } from "nestjs-i18n";

@Injectable()
export class AuthStrategy extends PassportStrategy(Strategy, "jwt") {
	constructor(
		private readonly _cacheService: CacheService,
		private readonly _sessionService: SessionService,
	) {
		// eslint-disable-next-line @typescript-eslint/no-unsafe-call
		super({
			// eslint-disable-next-line
			jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
			ignoreExpiration: false,
			secretOrKey: getEnv().JWT_SECRET,
			algorithms: ["HS256"],
		});
	}

	async validate(payload: JWTPayload): Promise<UserInformation> {
		if (payload.type !== "access") {
			throw new UnauthorizedException(
				I18nContext.current()?.t("message.auth.invalid_access_token") ??
					"Invalid access token",
			);
		}

		/* The access token is bound to the user's session. Revoking it (password
		   change or reset, delete, suspend) invalidates every access token at
		   once instead of letting it live until expiry. */
		if (
			!payload.sid ||
			!(await this._sessionService.isActive(payload.sub, payload.sid))
		) {
			throw new UnauthorizedException(
				I18nContext.current()?.t("message.auth.invalid_access_token") ??
					"Invalid access token",
			);
		}

		let user: UserInformation | null | undefined =
			await this._cacheService.get<UserInformation>(UserCache(payload.sub));
		if (!user) {
			user = await UserRepository().userInformation(payload.sub);
			if (!user) {
				throw new UnauthorizedException(
					I18nContext.current()?.t("message.common.user_not_found") ??
						"User not found",
				);
			}
			await this._cacheService.set(UserCache(payload.sub), user, null);
		}

		return user;
	}
}
