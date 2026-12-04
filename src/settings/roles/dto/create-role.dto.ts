import { ApiProperty } from "@nestjs/swagger";
import {
	ArrayMaxSize,
	IsArray,
	IsNotEmpty,
	IsString,
	IsUUID,
	MaxLength,
} from "class-validator";
import { i18nValidationMessage } from "nestjs-i18n";

export class CreateRoleDto {
	@IsString({ message: i18nValidationMessage("validation.IS_STRING") })
	@MaxLength(100, { message: i18nValidationMessage("validation.MAX_LENGTH") })
	@IsNotEmpty({ message: i18nValidationMessage("validation.NOT_EMPTY") })
	@ApiProperty({
		description: "Role name",
		example: "admin",
		format: "string",
	})
	name: string;

	@IsNotEmpty({ message: i18nValidationMessage("validation.NOT_EMPTY") })
	@IsArray({ message: i18nValidationMessage("validation.IS_ARRAY") })
	@ArrayMaxSize(50, {
		message: i18nValidationMessage("validation.ARRAY_MAX_SIZE"),
	})
	@IsUUID("all", {
		each: true,
		message: i18nValidationMessage("validation.IS_UUID"),
	})
	@ApiProperty({
		description: "Array of permission IDs associated with the role",
		example: ["perm_123", "perm_456", "perm_789"],
		type: [String],
	})
	permissionIds: string[];
}
