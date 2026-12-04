import {
	ForbiddenException,
	Injectable,
	NotFoundException,
	UnprocessableEntityException,
} from "@nestjs/common";
import { CreateUserDto } from "./dto/create-user.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import {
	prisma,
	UserDetail,
	UserInformation,
	UserList,
	UserRepository,
} from "@repositories";
import { DatatableType, MailService, PaginationResponse } from "@common";
import { DateUtils, HashUtils } from "@utils";
import { UpdatePasswordDto } from "./dto/update-password.dto";
import { UpdateStatusDto } from "./dto/update-status.dto";
import { getEnv } from "@config";
import { I18nService } from "nestjs-i18n";
import { emailVerificationLifetime } from "@utils/default/token-lifetime";
import { CacheService, UserCache } from "@common";

@Injectable()
export class UsersService {
	constructor(
		private readonly mailService: MailService,
		private readonly i18n: I18nService,
		private readonly cacheService: CacheService,
	) {}

	async create(
		actor: UserInformation,
		createUserDto: CreateUserDto,
	): Promise<void> {
		await this.assertCanManage(actor, null, createUserDto.roleIds);

		const isEmailExist = await UserRepository().findByMail(createUserDto.email);
		if (isEmailExist) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.user.email_exists"),
				error: {
					email: [this.i18n.t("message.user.email_exists")],
				},
			});
		}

		const roleExists = await prisma.role.findMany({
			where: { id: { in: createUserDto.roleIds } },
		});

		if (roleExists.length !== createUserDto.roleIds.length) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.user.roles_invalid"),
				error: {
					roleIds: [this.i18n.t("message.user.roles_invalid")],
				},
			});
		}

		const password = await HashUtils.generateHash(createUserDto.password);
		const token = await prisma.$transaction(async (tx) => {
			const user = await tx.user.create({
				data: {
					email: createUserDto.email,
					name: createUserDto.name,
					password: password,
					status: createUserDto.status,
				},
			});

			const verificationToken = HashUtils.generateToken();
			await tx.emailVerification.create({
				data: {
					userId: user.id,
					token: HashUtils.hashToken(verificationToken),
					expiresAt: emailVerificationLifetime(),
				},
			});

			if (createUserDto.roleIds.length > 0) {
				await tx.userRole.createMany({
					data: createUserDto.roleIds.map((roleId) => ({
						userId: user.id,
						roleId,
					})),
				});
			}

			return verificationToken;
		});

		/* Enqueued only after the transaction commits — Redis and Postgres share
		   no transaction, so enqueuing inside the callback lets the worker send a
		   link whose token row is not committed yet, or send one at all for a
		   create that rolled back. queue.md rule 11. */
		await this.mailService.sendMail({
			subject: this.i18n.t("email.verify_email.subject"),
			to: createUserDto.email,
			template: "auth/verify-email",
			context: {
				name: createUserDto.name,
				verifyUrl: `${getEnv().FRONTEND_URL}/verify-email?token=${token}`,
			},
		});
	}

	async resendVerificationEmail(id: string): Promise<void> {
		const user = await UserRepository().user.findFirst({
			where: { id, deletedAt: null },
			select: { id: true, name: true, email: true, emailVerifiedAt: true },
		});
		if (!user) {
			return;
		}

		if (user.emailVerifiedAt) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.user.email_already_verified"),
				error: {
					email: [this.i18n.t("message.user.email_already_verified")],
				},
			});
		}

		const token = HashUtils.generateToken();
		await prisma.emailVerification.create({
			data: {
				userId: user.id,
				token: HashUtils.hashToken(token),
				expiresAt: DateUtils.addHours(DateUtils.now(), 2).toDate(),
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

	async findAll(
		queryParam: DatatableType,
	): Promise<PaginationResponse<UserList>> {
		return await UserRepository().findAll(queryParam);
	}

	async findOne(id: string): Promise<UserDetail> {
		const data = await UserRepository().findOne(id);
		if (!data) {
			throw new NotFoundException(
				this.i18n.t("message.user.not_found", { args: { id } }),
			);
		}

		return data;
	}

	async update(
		actor: UserInformation,
		id: string,
		updateUserDto: UpdateUserDto,
	): Promise<void> {
		const data = await UserRepository().findOne(id);
		if (!data) {
			throw new NotFoundException(
				this.i18n.t("message.user.not_found", { args: { id } }),
			);
		}

		await this.assertCanManage(actor, id, updateUserDto.roleIds);

		const isEmailExist = await UserRepository().findByMail(updateUserDto.email);
		if (isEmailExist && isEmailExist.id !== id) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.user.email_exists"),
				error: {
					email: [this.i18n.t("message.user.email_exists")],
				},
			});
		}

		const roleExists = await prisma.role.findMany({
			where: { id: { in: updateUserDto.roleIds } },
		});

		if (roleExists.length !== updateUserDto.roleIds.length) {
			throw new UnprocessableEntityException({
				message: this.i18n.t("message.user.roles_invalid"),
				error: {
					roleIds: [this.i18n.t("message.user.roles_invalid")],
				},
			});
		}

		await prisma.$transaction(async (tx) => {
			await tx.user.update({
				where: { id },
				data: {
					email: updateUserDto.email,
					name: updateUserDto.name,
					status: updateUserDto.status,
				},
			});

			await tx.userRole.deleteMany({ where: { userId: id } });

			if (updateUserDto.roleIds.length > 0) {
				await tx.userRole.createMany({
					data: updateUserDto.roleIds.map((roleId) => ({
						userId: id,
						roleId,
					})),
				});
			}
		});

		/* AuthStrategy resolves the caller's roles and permissions from the
		   cached user, so this write drops it. A user who is no longer active
		   also loses the stored refresh-token id, ending every session. */
		await this.dropSession(id, updateUserDto.status);
	}

	async remove(actor: UserInformation, id: string): Promise<void> {
		const data = await UserRepository().findOne(id);
		if (!data) {
			throw new NotFoundException(
				this.i18n.t("message.user.not_found", { args: { id } }),
			);
		}

		await this.assertCanManage(actor, id, null);

		await prisma.$transaction(async (tx) => {
			await tx.user.update({
				where: { id },
				data: {
					deletedAt: DateUtils.now().toDate(),
				},
			});
		});

		await this.cacheService.revokeSession(id);
	}

	async updateStatus(
		actor: UserInformation,
		id: string,
		data: UpdateStatusDto,
	): Promise<void> {
		const user = await UserRepository().findOne(id);
		if (!user) {
			throw new NotFoundException(
				this.i18n.t("message.user.not_found", { args: { id } }),
			);
		}

		await this.assertCanManage(actor, id, null);

		await prisma.user.update({
			where: { id },
			data: {
				status: data.status,
			},
		});

		await this.dropSession(id, data.status);
	}

	async updatePassword(id: string, data: UpdatePasswordDto): Promise<void> {
		const user = await UserRepository().findOne(id);
		if (!user) {
			throw new NotFoundException(
				this.i18n.t("message.user.not_found", { args: { id } }),
			);
		}

		const hashedPassword = await HashUtils.generateHash(data.newPassword);
		await prisma.user.update({
			where: { id },
			data: {
				password: hashedPassword,
			},
		});

		await this.cacheService.revokeSession(id);
	}

	async sendForgotPasswordEmail(id: string): Promise<void> {
		const user = await UserRepository().findOne(id);
		if (!user) {
			return;
		}

		const token = HashUtils.generateToken();
		await prisma.resetPassword.create({
			data: {
				userId: user.id,
				token: HashUtils.hashToken(token),
				expiresAt: DateUtils.addHours(DateUtils.now(), 2).toDate(),
			},
		});

		await this.mailService.sendMail({
			subject: this.i18n.t("email.forgot_password.subject"),
			to: user.email,
			template: "auth/forgot-password",
			context: {
				name: user.name,
				resetUrl: `${getEnv().FRONTEND_URL}/reset-password?token=${token}`,
			},
		});
	}

	/* user:create / user:update / user:delete must not be a path to superuser.
	   A non-superuser caller cannot grant the superuser role, cannot touch an
	   account that holds it (changing its email would hand over the reset
	   link), and cannot change their own roles. */
	private async assertCanManage(
		actor: UserInformation,
		targetId: string | null,
		roleIds: string[] | null,
	): Promise<void> {
		if (actor.roles.some((role) => role.name === "superuser")) {
			return;
		}

		if (roleIds && targetId === actor.id) {
			throw new ForbiddenException(
				this.i18n.t("message.user.own_roles_forbidden"),
			);
		}

		const grantsSuperuser: number =
			roleIds && roleIds.length > 0
				? await prisma.role.count({
						where: { id: { in: roleIds }, name: "superuser" },
					})
				: 0;

		const targetIsSuperuser: number = targetId
			? await prisma.userRole.count({
					where: { userId: targetId, role: { name: "superuser" } },
				})
			: 0;

		if (grantsSuperuser > 0 || targetIsSuperuser > 0) {
			throw new ForbiddenException(
				this.i18n.t("message.user.superuser_protected"),
			);
		}
	}

	private async dropSession(id: string, status: string): Promise<void> {
		if (status === "ACTIVE") {
			await this.cacheService.del(UserCache(id));
			return;
		}
		await this.cacheService.revokeSession(id);
	}
}
