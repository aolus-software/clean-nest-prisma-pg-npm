import { describe, expect, it } from "vitest";

import {
	maxPaginationLength,
	normalizePagination,
	paginationLength,
} from "./pagination-length";

describe("normalizePagination", () => {
	it("falls back to the defaults for missing or non-numeric values", () => {
		expect(normalizePagination(undefined, undefined)).toEqual({
			page: 1,
			limit: paginationLength,
		});
		expect(normalizePagination("abc", "xyz")).toEqual({
			page: 1,
			limit: paginationLength,
		});
	});

	it("rejects negative and zero values", () => {
		expect(normalizePagination(-5, -1)).toEqual({
			page: 1,
			limit: paginationLength,
		});
		expect(normalizePagination(0, 0)).toEqual({
			page: 1,
			limit: paginationLength,
		});
	});

	it("clamps an oversized limit", () => {
		expect(normalizePagination(2, 1_000_000)).toEqual({
			page: 2,
			limit: maxPaginationLength,
		});
	});

	it("truncates fractions and accepts numeric strings", () => {
		expect(normalizePagination("3", "25.9")).toEqual({ page: 3, limit: 25 });
	});
});
