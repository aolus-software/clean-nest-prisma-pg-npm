export const paginationLength = 10;
export const maxPaginationLength = 100;

/* Coerces list query params into a safe page window: page >= 1 and
   1 <= limit <= maxPaginationLength. A missing, non-numeric, negative or
   oversized value falls back or is clamped instead of reaching the database
   as a negative offset or an unbounded read. */
export const normalizePagination = (
	page: unknown,
	limit: unknown,
): { page: number; limit: number } => {
	const pageNumber = Math.trunc(Number(page));
	const limitNumber = Math.trunc(Number(limit));
	return {
		page: Number.isFinite(pageNumber) && pageNumber >= 1 ? pageNumber : 1,
		limit:
			Number.isFinite(limitNumber) && limitNumber >= 1
				? Math.min(limitNumber, maxPaginationLength)
				: paginationLength,
	};
};
