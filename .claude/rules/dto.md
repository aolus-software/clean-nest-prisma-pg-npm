---
paths:
  - "src/**/*.dto.ts"
---

# DTO Rules

## Decorate every property

Every property carries a Swagger decorator (`@ApiProperty` / `@ApiPropertyOptional` from `@nestjs/swagger`) **and** its class-validator decorators. Every `@ApiProperty` includes a realistic `example`.

```ts
export class CreateUserDto {
	@ApiProperty({ example: "John Doe" })
	@IsString()
	@IsNotEmpty()
	name: string;

	@ApiProperty({ example: "john@example.com" })
	@IsEmail()
	@IsNotEmpty()
	email: string;

	@ApiProperty({ example: "Password#123" })
	@IsString()
	@IsStrongPassword()
	password: string;

	@ApiProperty({ enum: UserStatus, example: UserStatus.ACTIVE })
	@IsEnum(UserStatus)
	status: UserStatus;
}
```

## Validation

All validation decorators come from `class-validator` (`@IsString`, `@IsEmail`, `@IsNotEmpty`, `@IsOptional`, `@IsUUID`, `@IsEnum`, `@IsStrongPassword`, ...). Optional fields must have **both** `@ApiPropertyOptional` and `@IsOptional()`. Use `@IsStrongPassword()` for password fields. No validation logic inside the class body.

Bound every input (`security.md`):

- Every `@IsString` field also carries `@MaxLength(n, { message: i18nValidationMessage("validation.MAX_LENGTH") })` — 255 by default, the column length when it is shorter (100 for role names and permission groups), and **72 for passwords** (bcrypt ignores everything after 72 bytes).
- Id arrays are `@IsArray()` + `@ArrayMaxSize(50, { message: ..."validation.ARRAY_MAX_SIZE" })` + `@IsUUID("all", { each: true, message: ..."validation.IS_UUID" })` — never `@IsString({ each: true })`, which lets a non-UUID reach Postgres as a 500.
- Every email field is `@IsEmail`, including the auth DTOs that only look an address up.

## Types

Explicit TypeScript type on every property — no implicit `any`. For enums, use the Prisma-generated enum: `@IsEnum(UserStatus)` and `@ApiProperty({ enum: UserStatus })` (import from `@prisma/client`).

## No logic

DTOs are data shapes only — no methods, computed properties, or business logic.

## Reuse with PartialType / OmitType

Build the update DTO from the create DTO instead of redeclaring fields:

```ts
export class UpdateUserDto extends OmitType(CreateUserDto, ["password"]) {}
// or, for fully-optional updates:
export class UpdateUserDto extends PartialType(CreateUserDto) {}
```

`OmitType` / `PartialType` come from `@nestjs/swagger`.
