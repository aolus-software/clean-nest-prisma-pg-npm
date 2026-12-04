import { ApiProperty } from "@nestjs/swagger";
import {
	ArrayMaxSize,
	IsArray,
	IsNotEmpty,
	IsString,
	MaxLength,
} from "class-validator";
import { i18nValidationMessage } from "nestjs-i18n";

export class CreatePermissionDto {
	@IsNotEmpty({ message: i18nValidationMessage("validation.NOT_EMPTY") })
	@IsArray({ message: i18nValidationMessage("validation.IS_ARRAY") })
	@ArrayMaxSize(50, {
		message: i18nValidationMessage("validation.ARRAY_MAX_SIZE"),
	})
	@IsString({
		each: true,
		message: i18nValidationMessage("validation.IS_STRING"),
	})
	@MaxLength(100, {
		each: true,
		message: i18nValidationMessage("validation.MAX_LENGTH"),
	})
	@ApiProperty({
		description:
			"The actions to create in this group. Each becomes a permission " +
			"named `<group>:<action>` — the form every @PermissionAuth string " +
			"uses and the form the seeder produces.",
		example: ["list", "create", "view", "update", "delete"],
		type: [String],
	})
	actions: string[];

	@IsString({ message: i18nValidationMessage("validation.IS_STRING") })
	@MaxLength(100, { message: i18nValidationMessage("validation.MAX_LENGTH") })
	@IsNotEmpty({ message: i18nValidationMessage("validation.NOT_EMPTY") })
	@ApiProperty({
		description: "The resource this group of actions applies to, singular.",
		example: "user",
	})
	group: string;
}
