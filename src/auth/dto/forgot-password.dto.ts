import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsNotEmpty, IsString, MaxLength } from "class-validator";
import { i18nValidationMessage } from "nestjs-i18n";

export class ForgotPasswordDto {
	@IsString({ message: i18nValidationMessage("validation.IS_STRING") })
	@IsEmail({}, { message: i18nValidationMessage("validation.IS_EMAIL") })
	@MaxLength(255, { message: i18nValidationMessage("validation.MAX_LENGTH") })
	@IsNotEmpty({ message: i18nValidationMessage("validation.NOT_EMPTY") })
	@ApiProperty({
		description: "User email address for password reset",
		example: "someuser@example.com",
		type: String,
		format: "email",
	})
	email: string;
}
