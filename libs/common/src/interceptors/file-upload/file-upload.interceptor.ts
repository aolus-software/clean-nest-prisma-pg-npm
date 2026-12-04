import {
	Injectable,
	NestInterceptor,
	ExecutionContext,
	CallHandler,
	UnprocessableEntityException,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { FastifyRequest } from "fastify";
import { MultipartFile } from "@fastify/multipart";
import { allowedImageMimeTypes, maxUploadFile } from "@utils";
import { I18nContext } from "nestjs-i18n";
export interface UploadedFileInfo {
	filename: string;
	filepath: string;
	mimetype: string;
}

export interface FastifyRequestWithUpload {
	uploadedFile: UploadedFileInfo;
}

export interface FileUploadOptions {
	destination?: string;
	preserveOriginalName?: boolean;
	maxUploadFile?: number;
	allowedMimeTypes?: string[];
}

@Injectable()
export class FileUploadInterceptor implements NestInterceptor {
	constructor(private readonly options: FileUploadOptions = {}) {}

	async intercept(
		context: ExecutionContext,
		next: CallHandler,
	): Promise<Observable<unknown>> {
		const request = context.switchToHttp().getRequest<FastifyRequest>();

		const file: MultipartFile | undefined = await request.file({
			limits: {
				fileSize: this.options.maxUploadFile ?? maxUploadFile,
				files: 1,
			},
		});

		if (!file) {
			throw new UnprocessableEntityException(
				I18nContext.current()?.t("message.common.file_required") ??
					"File is required",
			);
		}

		const allowedMimeTypes = this.options.allowedMimeTypes?.length
			? this.options.allowedMimeTypes
			: allowedImageMimeTypes;

		if (!allowedMimeTypes.includes(file.mimetype)) {
			throw new UnprocessableEntityException({
				message:
					I18nContext.current()?.t("message.common.unsupported_file_type") ??
					"Unsupported file type",
				error: {
					mimeType: [
						`Unsupported ${file.mimetype}, expected one of: ${allowedMimeTypes.join(
							", ",
						)}`,
					],
				},
			});
		}

		const uploadDir = this.options.destination ?? "./uploads";
		/* The client controls file.filename, so only a sanitised basename and a
		   short alphanumeric extension are kept; anything else (path separators,
		   "..", control characters) never reaches the filesystem path. */
		const clientName = basename(file.filename);
		const rawExtension = extname(clientName).toLowerCase();
		const extension = /^\.[a-z0-9]{1,10}$/.test(rawExtension)
			? rawExtension
			: "";
		const baseName = this.options.preserveOriginalName
			? basename(clientName, extname(clientName))
					.replace(/[^a-zA-Z0-9_-]/g, "_")
					.slice(0, 100) || "file"
			: randomUUID();

		const filename = `${baseName}-${Date.now()}${extension}`;
		const filepath = join(uploadDir, filename);

		await new Promise<void>((resolve, reject) => {
			const stream = createWriteStream(filepath);

			file.file.on("error", (err: Error) => reject(err));
			stream.on("error", (err: Error) => reject(err));
			stream.on("finish", () => resolve());

			file.file.pipe(stream);
		});

		if (file.file.truncated) {
			await unlink(filepath);
			throw new UnprocessableEntityException(
				I18nContext.current()?.t("message.common.file_too_large") ??
					"File is too large",
			);
		}

		const uploadedFile: UploadedFileInfo = {
			filename,
			filepath,
			mimetype: file.mimetype,
		};

		Object.assign(request as FastifyRequest & FastifyRequestWithUpload, {
			uploadedFile,
		});

		return next.handle();
	}
}
