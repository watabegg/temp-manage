import type { Clock, Notifier } from "../domain/types";
import type { EventsNotification } from "../generated/contracts";
import type { Env } from "./ports";
import { boundedJson, object, deadline } from "./io";
const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
const encoded = (value: unknown): string =>
  base64url(new TextEncoder().encode(JSON.stringify(value)));
export async function serviceAccountJwt(
  email: string,
  pem: string,
  now: number,
): Promise<string> {
  const seconds = Math.floor(now / 1000),
    head = encoded({ alg: "RS256", typ: "JWT" }),
    payload = encoded({
      iss: email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: seconds,
      exp: seconds + 3600,
    });
  const text = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""),
    bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return (
    head +
    "." +
    payload +
    "." +
    base64url(
      new Uint8Array(
        await crypto.subtle.sign(
          "RSASSA-PKCS1-v1_5",
          key,
          new TextEncoder().encode(head + "." + payload),
        ),
      ),
    )
  );
}
export class FcmNotifier implements Notifier {
  private token: { value: string; expiresAt: number } | null = null;
  constructor(
    private env: Env,
    private clock: Clock,
    private isCurrent: (
      notification: EventsNotification,
      destination: string,
    ) => boolean,
  ) {}
  private async accessToken(signal: AbortSignal): Promise<string> {
    if (this.token && this.token.expiresAt > this.clock.now() + 60000)
      return this.token.value;
    if (
      !this.env.FCM_CLIENT_EMAIL ||
      !this.env.FCM_PRIVATE_KEY ||
      !/^[a-z0-9-]+$/.test(this.env.FCM_PROJECT_ID) ||
      this.env.FCM_PROJECT_ID === "UNCONFIGURED"
    )
      throw new Error("push_unconfigured");
    return deadline(
      5000,
      async (s) => {
        const assertion = await serviceAccountJwt(
          this.env.FCM_CLIENT_EMAIL,
          this.env.FCM_PRIVATE_KEY,
          this.clock.now(),
        );
        const response = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          signal: s,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion,
          }),
        });
        if (!response.ok) throw new Error("oauth_http");
        const body = object(await boundedJson(response));
        if (
          typeof body.access_token !== "string" ||
          typeof body.expires_in !== "number" ||
          body.expires_in <= 0 ||
          body.expires_in > 3600
        )
          throw new Error("oauth_invalid");
        this.token = {
          value: body.access_token,
          expiresAt: this.clock.now() + body.expires_in * 1000,
        };
        return this.token.value;
      },
      signal,
    );
  }
  async send(
    destination: string,
    notification: EventsNotification,
    signal: AbortSignal,
  ): Promise<"accepted" | "unregistered"> {
    const token = await this.accessToken(signal);
    if (!this.isCurrent(notification, destination))
      throw new Error("notification_cancelled");
    return deadline(
      5000,
      async (s) => {
        const response = await fetch(
          `https://fcm.googleapis.com/v1/projects/${this.env.FCM_PROJECT_ID}/messages:send`,
          {
            method: "POST",
            signal: s,
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              message: {
                fid: destination,
                data: {
                  kind: notification.kind,
                  title:
                    notification.kind === "test"
                      ? "テスト通知"
                      : notification.kind === "away_reminder"
                        ? "外出から1時間です"
                        : "温湿度計の接続エラー",
                  body: notification.messageJa,
                  notificationId: notification.notificationId,
                  ...(notification.awayEpisodeId
                    ? { awayEpisodeId: notification.awayEpisodeId }
                    : {}),
                  expiresAt: notification.expiresAt,
                },
                android: {
                  priority: "high",
                  ttl:
                    Math.max(
                      0,
                      Math.min(
                        1800,
                        Math.floor(
                          (Date.parse(notification.expiresAt) -
                            this.clock.now()) /
                            1000,
                        ),
                      ),
                    ) + "s",
                  collapse_key:
                    notification.awayEpisodeId ?? notification.notificationId,
                },
              },
            }),
          },
        );
        const body = object(await boundedJson(response));
        if (response.ok) return "accepted";
        if (response.status === 401) this.token = null;
        const error = body.error ? object(body.error) : {};
        if (
          Array.isArray(error.details) &&
          error.details.some((d) => {
            const x = object(d);
            return (
              x["@type"] ===
                "type.googleapis.com/google.firebase.fcm.v1.FcmError" &&
              x.errorCode === "UNREGISTERED"
            );
          })
        )
          return "unregistered";
        throw new Error("fcm_http");
      },
      signal,
    );
  }
}
