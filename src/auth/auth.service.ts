import {
	Injectable,
	UnauthorizedException,
	UnprocessableEntityException,
} from "@nestjs/common";
import { LoginDto } from "./dto/login.dto";
import { prisma, UserInformation, UserRepository } from "@repositories";
import {
	DateUtils,
	emailVerificationLifetime,
	HashUtils,
	JWTPayload,
	JWTUtils,
	resetPasswordLifetime,
	StrUtils,
} from "@utils";
import { CacheService, MailService, SessionService, UserCache } from "@common";
import { RegisterDto } from "./dto/register.dto";
import { ResendEmailVerificationDto } from "./dto/resend-email-verification.dto";
import { EmailVerificationDto } from "./dto/email-verification.dto";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { ResetPasswordTokenValidationDto } from "./dto/reset-password-token-validation.dto";
import { RefreshTokenDto } from "./dto/refresh-token.dto";
import { getEnv } from "@config";
import { I18nService } from "nestjs-i18n";

/* A real bcrypt hash of a value nobody holds. Compared against when the email
   does not resolve, purely so the failed-login path costs the same either way. */
const TIMING_EQUALISER_HASH =
	"$2b$12$DrakTgtLZ2MQ0IpCaSt5keboSipZ799C8.89aZuE3QDuuv0GinMmK";

@Injectable()
export class AuthService {
	constructor(
		private readonly cacheService: CacheService,
		private readonly mailService: MailService,
		private readonly sessionService: SessionService,
		private readonly i18n: I18nService,
	) {}

	async login(data: LoginDto): Promise<{
		user: UserInformation;
		accessToken: string;
		refreshToken: string;
	}> {
		const user = await UserRepository().findByMail(data.email);

		/* Verify the password before looking at account state, and answer an
		   unknown address and a wrong password with the same message. Checking
		   "is this email verified" first would let an unauthenticated caller
		   tell a registered address from an unknown one without ever holding a
		   valid password. The dummy comparison keeps the response time for an
		   unknown address in line with a real one, so timing does not leak what
		   the message no longer does. */
		const isPasswordValid = user
			? await HashUtils.compareHash(data.password, user.password)
			: await HashUtils.compareHash(data.password, TIMING_EQUALISER_HASH);

		if (!user || !isPasswordValid) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_credentials"),
				error: {
					email: [this.i18n.t("message.auth.invalid_credentials")],
				},
			});
		}

		if (!user.emailVerifiedAt) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.verify_email_required"),
				error: {
					email: [this.i18n.t("message.auth.verify_email_required")],
				},
			});
		}

		// Clear any existing cache for the user
		await this.cacheService.del(UserCache(user.id));
		const userInformation = await UserRepository().userInformation(user.id);
		if (!userInformation) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.user_info_failed"),
				error: {
					user: [this.i18n.t("message.auth.user_info_failed")],
				},
			});
		}

		await this.cacheService.set<UserInformation>(
			UserCache(user.id),
			userInformation,
			null,
		);

		const sid = StrUtils.uuid();
		const tokens = await this.issueTokens(
			user.id,
			sid,
			async (jti: string, ttl: number): Promise<boolean> => {
				await this.sessionService.start(user.id, sid, jti, ttl);
				return true;
			},
		);
		if (!tokens) {
			throw new UnauthorizedException(
				this.i18n.t("message.auth.invalid_refresh_token"),
			);
		}
		const { accessToken, refreshToken } = tokens;

		return {
			user: userInformation,
			accessToken,
			refreshToken,
		};
	}

	/* Exchange a refresh token for a new access + refresh pair. The token's
	   session id and refresh-token id must both match the user's session in
	   Redis, and SessionService.rotate swaps the id atomically, so each refresh
	   token works exactly once even under parallel requests, and anything that
	   revokes the session (password change or reset, delete, suspend) rejects
	   it at once. The user is re-read from the database, not the cache, so an
	   account deactivated or deleted since login cannot refresh. */
	async refresh(data: RefreshTokenDto): Promise<{
		accessToken: string;
		refreshToken: string;
	}> {
		let payload: JWTPayload;
		try {
			payload = JWTUtils.verifyRefreshToken(data.refreshToken);
		} catch {
			throw new UnauthorizedException(
				this.i18n.t("message.auth.invalid_refresh_token"),
			);
		}

		if (!payload.jti || !payload.sid) {
			throw new UnauthorizedException(
				this.i18n.t("message.auth.invalid_refresh_token"),
			);
		}

		const user = await UserRepository().userInformation(payload.sub);
		if (!user) {
			await this.cacheService.revokeSession(payload.sub);
			throw new UnauthorizedException(
				this.i18n.t("message.auth.invalid_refresh_token"),
			);
		}

		const sid = payload.sid;
		const currentJti = payload.jti;
		const tokens = await this.issueTokens(
			user.id,
			sid,
			(jti: string, ttl: number): Promise<boolean> =>
				this.sessionService.rotate(user.id, sid, currentJti, jti, ttl),
		);
		if (!tokens) {
			throw new UnauthorizedException(
				this.i18n.t("message.auth.invalid_refresh_token"),
			);
		}
		return tokens;
	}

	/* Mints a refresh token for the session and stores its id through `store`
	   (start a new session on login, rotate the existing one on refresh). The
	   access token carries the same session id, which AuthStrategy checks on
	   every request. Returns null when the store refuses, i.e. a refresh token
	   that was already used or revoked. */
	private async issueTokens(
		userId: string,
		sid: string,
		store: (jti: string, ttl: number) => Promise<boolean>,
	): Promise<{ accessToken: string; refreshToken: string } | null> {
		const jti = StrUtils.uuid();
		const refreshToken = JWTUtils.generateRefreshToken({
			sub: userId,
			jti,
			sid,
		});
		const expiresAt = JWTUtils.decodeToken(refreshToken)?.exp ?? 0;
		const ttl = Math.max(expiresAt - Math.floor(Date.now() / 1000), 1);
		if (!(await store(jti, ttl))) {
			return null;
		}

		return {
			accessToken: JWTUtils.generateAccessToken({ sub: userId, sid }),
			refreshToken,
		};
	}

	/* An address that is already registered gets the same 201 as a new one, so
	   the endpoint cannot be used to tell registered addresses from unknown
	   ones. An unverified account is sent a fresh verification link instead;
	   a verified one gets nothing. */
	async register(data: RegisterDto): Promise<void> {
		const isEmailExist = await UserRepository().findByMail(data.email);
		if (isEmailExist) {
			await this.resendVerificationEmail({ email: data.email });
			return;
		}

		const hashedPassword = await HashUtils.generateHash(data.password);

		/* The mail is enqueued only after the transaction commits. Redis and
		   Postgres share no transaction, so enqueuing inside the callback lets
		   the worker send a verification link whose token row is not committed
		   yet — or send one at all for a registration that rolled back. This is
		   what .claude/rules/queue.md rule 11 already requires. */
		const token = await prisma.$transaction(async (tx) => {
			const newUser = await tx.user.create({
				data: {
					name: data.name,
					email: data.email,
					password: hashedPassword,
				},
			});

			const verificationToken = HashUtils.generateToken();
			await tx.emailVerification.create({
				data: {
					userId: newUser.id,
					token: HashUtils.hashToken(verificationToken),
					expiresAt: emailVerificationLifetime(),
				},
			});

			return verificationToken;
		});

		await this.mailService.sendMail({
			subject: this.i18n.t("email.verify_email.subject"),
			to: data.email,
			template: "auth/verify-email",
			context: {
				name: data.name,
				verifyUrl: `${getEnv().FRONTEND_URL}/verify-email?token=${token}`,
			},
		});
	}

	async resendVerificationEmail(
		data: ResendEmailVerificationDto,
	): Promise<void> {
		const user = await UserRepository().findByMail(data.email);
		if (!user) {
			return;
		}

		/* Already verified: return as though the mail was sent. Throwing here
		   would tell an unauthenticated caller that the address is registered
		   and verified, which is what the silent branch above exists to
		   prevent. */
		if (user.emailVerifiedAt) {
			return;
		}

		const token = HashUtils.generateToken();
		await prisma.emailVerification.create({
			data: {
				userId: user.id,
				token: HashUtils.hashToken(token),
				expiresAt: emailVerificationLifetime(),
			},
		});

		await this.mailService.sendMail({
			subject: this.i18n.t("email.verify_email.subject"),
			to: user.email,
			template: "auth/verify-email",
			context: {
				name: user.name,
				verifyUrl: `${getEnv().FRONTEND_URL}/verify-email?token=${token}`,
			},
		});
	}

	async verifyEmail(data: EmailVerificationDto): Promise<void> {
		const emailVerification = await prisma.emailVerification.findFirst({
			where: { token: HashUtils.hashToken(data.token) },
			include: { user: true },
		});

		if (!emailVerification) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_verification_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_verification_token")],
				},
			});
		}

		if (emailVerification.usedAt) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_verification_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_verification_token")],
				},
			});
		}

		const now = DateUtils.now();
		const expiredAt = DateUtils.parse(
			emailVerification.expiresAt.toISOString(),
		);

		if (now.isAfter(expiredAt)) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_verification_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_verification_token")],
				},
			});
		}

		/* The token is consumed with a conditional update, so two concurrent
		   requests with the same token cannot both succeed; the user's other
		   outstanding verification tokens are retired with it. */
		await prisma.$transaction(async (tx) => {
			const consumed = await tx.emailVerification.updateMany({
				where: { id: emailVerification.id, usedAt: null },
				data: { usedAt: DateUtils.now().toDate() },
			});

			if (consumed.count === 0) {
				throw new UnprocessableEntityException({
					message: this.i18n.t("message.auth.invalid_verification_token"),
					error: {
						token: [this.i18n.t("message.auth.invalid_verification_token")],
					},
				});
			}

			await tx.emailVerification.updateMany({
				where: { userId: emailVerification.userId, usedAt: null },
				data: { usedAt: DateUtils.now().toDate() },
			});

			await tx.user.update({
				where: { id: emailVerification.userId },
				data: { emailVerifiedAt: DateUtils.now().toDate() },
			});
		});
	}

	async forgotPassword(data: ForgotPasswordDto) {
		const user = await UserRepository().findByMail(data.email);
		if (!user) {
			return;
		}

		/* Not yet verified: return silently rather than throwing. A distinct
		   error here would reveal that the address is registered — the same
		   disclosure the unknown-address branch above avoids. */
		if (!user.emailVerifiedAt) {
			return;
		}

		const token = HashUtils.generateToken();
		await prisma.resetPassword.create({
			data: {
				userId: user.id,
				token: HashUtils.hashToken(token),
				expiresAt: resetPasswordLifetime(),
			},
		});

		await this.mailService.sendMail({
			to: user.email,
			subject: this.i18n.t("email.forgot_password.subject"),
			template: "auth/forgot-password",
			context: {
				name: user.name,
				resetUrl: `${getEnv().FRONTEND_URL}/reset-password?token=${token}`,
			},
		});
	}

	async isResetPasswordTokenValid(
		data: ResetPasswordTokenValidationDto,
	): Promise<boolean> {
		const resetPassword = await prisma.resetPassword.findFirst({
			where: { token: HashUtils.hashToken(data.token) },
		});

		if (!resetPassword) {
			return false;
		}

		if (resetPassword.usedAt) {
			return false;
		}

		const now = DateUtils.now();
		const expiredAt = DateUtils.parse(resetPassword.expiresAt.toISOString());

		if (now.isAfter(expiredAt)) {
			return false;
		}

		return true;
	}

	async resetPassword(data: ResetPasswordDto) {
		const resetPassword = await prisma.resetPassword.findFirst({
			where: { token: HashUtils.hashToken(data.token) },
			include: { user: true },
		});

		if (!resetPassword) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_reset_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_reset_token")],
				},
			});
		}

		if (resetPassword.usedAt) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_reset_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_reset_token")],
				},
			});
		}

		const now = DateUtils.now();
		const expiredAt = DateUtils.parse(resetPassword.expiresAt.toISOString());

		if (now.isAfter(expiredAt)) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.auth.invalid_reset_token"),
				error: {
					token: [this.i18n.t("message.auth.invalid_reset_token")],
				},
			});
		}

		const hashedPassword = await HashUtils.generateHash(data.password);
		/* Consumed with a conditional update, as in verifyEmail(); every other
		   outstanding reset link for the user is retired in the same step. */
		await prisma.$transaction(async (tx) => {
			const consumed = await tx.resetPassword.updateMany({
				where: { id: resetPassword.id, usedAt: null },
				data: { usedAt: DateUtils.now().toDate() },
			});

			if (consumed.count === 0) {
				throw new UnprocessableEntityException({
					message: this.i18n.t("message.auth.invalid_reset_token"),
					error: {
						token: [this.i18n.t("message.auth.invalid_reset_token")],
					},
				});
			}

			await tx.resetPassword.updateMany({
				where: { userId: resetPassword.userId, usedAt: null },
				data: { usedAt: DateUtils.now().toDate() },
			});

			await tx.user.update({
				where: { id: resetPassword.userId },
				data: { password: hashedPassword },
			});
		});

		await this.cacheService.revokeSession(resetPassword.userId);
	}
}
