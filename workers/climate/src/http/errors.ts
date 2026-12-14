import type { Error as ErrorDto } from "../generated/contracts";
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 429 | 503,
    readonly code: ErrorDto["code"],
    messageJa: string,
    readonly retryable = false,
  ) {
    super(messageJa);
  }
}
export function errorResponse(error: unknown, requestId: string): Response {
  const e =
    error instanceof ApiError
      ? error
      : new ApiError(
          503,
          "dependency_unavailable",
          "現在処理できません。しばらくしてから再確認してください。",
          true,
        );
  return Response.json(
    {
      code: e.code,
      messageJa: e.message,
      retryable: e.retryable,
      requestId,
    } satisfies ErrorDto,
    { status: e.status },
  );
}
export function invalid(): never {
  throw new ApiError(400, "invalid_request", "入力内容を確認してください。");
}
