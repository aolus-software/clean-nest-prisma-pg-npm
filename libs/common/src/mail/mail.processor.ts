import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable } from "@nestjs/common";
import { Job } from "bullmq";
import { ISendMailOptions, MailerService } from "@nestjs-modules/mailer";
import { LoggerUtils } from "@utils";

export interface MailJobData extends Omit<
	ISendMailOptions,
	"to" | "cc" | "bcc" | "replyTo"
> {
	to?: string | string[];
	cc?: string | string[];
	bcc?: string | string[];
	replyTo?: string | string[];
}

@Processor("mail-queue")
@Injectable()
export class MailProcessor extends WorkerHost {
	constructor(private readonly _mailerService: MailerService) {
		super();
	}

	async process(job: Job<MailJobData>) {
		await this._mailerService.sendMail(job.data);

		/* Recipient addresses are personal data and stay out of the log; the job
		   id is enough to correlate a delivery. */
		LoggerUtils.info(`Mail job ${job.id} sent: ${job.data.subject}`);
	}

	/* Fires once a job has exhausted every attempt. Without it a permanently
	   failed email leaves no trace at all — the job moves to the failed set and
	   nothing is logged, so an operator has nothing to correlate against a user
	   reporting that mail never arrived. queue.md rule 6. */
	@OnWorkerEvent("failed")
	onFailed(job: Job<MailJobData>, error: Error): void {
		LoggerUtils.error(
			`Mail job ${job?.id} failed after ${job?.attemptsMade} attempt(s)`,
			error,
		);
	}
}
