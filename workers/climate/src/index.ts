import { Hono } from "hono";
import type { Env } from "./adapters/ports";
import { errorResponse, ApiError } from "./http/errors";
import { knownRoute } from "./http/router";
export { Home } from "./home/home";
export async function authorized(
  header: string | null,
  token: string,
): Promise<boolean> {
  if (!header || !/^Bearer [A-Za-z0-9._~-]{16,512}$/.test(header) || !token)
    return false;
  const encoder = new TextEncoder();
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(header.slice(7))),
    crypto.subtle.digest("SHA-256", encoder.encode(token)),
  ]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}
const app = new Hono<{ Bindings: Env }>();
app.get("/healthz", () => Response.json({ status: "ok" }));
app.all("*", async (c) => {
  const requestId = crypto.randomUUID();
  try {
    if (
      !(await authorized(
        c.req.header("authorization") ?? null,
        c.env.APP_TOKEN,
      ))
    )
      throw new ApiError(
        401,
        "unauthorized",
        "認証できません。接続設定を確認してください。",
      );
    const path = new URL(c.req.url).pathname;
    if (!knownRoute(c.req.method, path))
      throw new ApiError(404, "not_found", "見つかりません。");
    if (Number(c.req.header("content-length")) > 131072)
      throw new ApiError(400, "invalid_request", "送信内容が大きすぎます。");
    return await c.env.HOME.getByName("home").fetch(c.req.raw);
  } catch (e) {
    return errorResponse(e, requestId);
  }
});
export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await env.HOME.getByName("home").tick(controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
