import { describe, expect, it } from "vitest";

import { StrUtils } from "./str.utils";

describe("StrUtils security helpers", () => {
	it("escapes LIKE wildcards and the escape character", () => {
		expect(StrUtils.escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
		expect(StrUtils.escapeLike("plain")).toBe("plain");
	});

	it("generates random strings of the requested length from the alphabet", () => {
		const value = StrUtils.random(64);
		expect(value).toHaveLength(64);
		expect(value).toMatch(/^[A-Za-z0-9]+$/);
		expect(StrUtils.random(64)).not.toBe(value);
	});

	it("generates RFC 4122 v4 UUIDs", () => {
		expect(StrUtils.isUuid(StrUtils.uuid())).toBe(true);
	});
});
