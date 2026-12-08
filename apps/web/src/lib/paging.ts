// Paginated lists keep their page in the URL as ?page=N (1 when absent), 25 rows a
// page. Plain functions, so server pages and client components share them.

export const PAGE_SIZE = 25;

/** The page in `?page=`, and the API's offset and limit for it. */
export function pageOf(value: string | string[] | null | undefined, pageSize = PAGE_SIZE) {
  const number = Number(Array.isArray(value) ? value[0] : value);
  const page = Number.isSafeInteger(number) && number > 1 ? number : 1;
  return { page, offset: (page - 1) * pageSize, limit: pageSize };
}

/** The full count a paginated list endpoint sends in X-Total-Count. */
export function totalOf(response: Response): number {
  const total = Number(response.headers.get("X-Total-Count"));
  return Number.isSafeInteger(total) && total > 0 ? total : 0;
}
