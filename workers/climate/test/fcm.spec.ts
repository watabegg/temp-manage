import { it, expect, vi, afterEach } from "vitest";
import { FcmNotifier, serviceAccountJwt } from "../src/adapters/fcm";
import { harness } from "./harness";
import { iso, MINUTE } from "../src/domain/types";
import type { EventsNotification } from "../src/generated/contracts";
afterEach(() => vi.restoreAllMocks());
async function keys() {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  if (!("privateKey" in pair)) throw new Error("key pair expected");
  const raw = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  if (!(raw instanceof ArrayBuffer)) throw new Error("PKCS8 expected");
  return {
    pair,
    pem:
      "-----BEGIN PRIVATE KEY-----\n" +
      btoa(String.fromCharCode(...new Uint8Array(raw))) +
      "\n-----END PRIVATE KEY-----",
  };
}
function notification(now: number): EventsNotification {
  return {
    notificationId: "n",
    awayEpisodeId: "away",
    kind: "away_reminder",
    status: "sending",
    messageJa: "空調をご確認ください。運転状態は不明です。",
    createdAt: iso(now),
    sentAt: null,
    ackAt: null,
    expiresAt: iso(now + 30 * MINUTE),
  };
}
it("T17 service account JWT has correct scope, expiry and independently verifiable RS256 signature", async () => {
  const { pair, pem } = await keys(),
    now = Date.parse("2026-12-15T00:00:00Z");
  const jwt = await serviceAccountJwt("sender@example.test", pem, now);
  const [h, p, s] = jwt.split(".");
  const decode = (v: string) =>
    atob(v.replaceAll("-", "+").replaceAll("_", "/"));
  const claims = JSON.parse(decode(p!));
  expect(claims).toEqual({
    iss: "sender@example.test",
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: 1797292800,
    exp: 1797296400,
  });
  expect(
    await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      pair.publicKey,
      Uint8Array.from(decode(s!), (v) => v.charCodeAt(0)),
      new TextEncoder().encode(h + "." + p),
    ),
  ).toBe(true);
});
it("T17 OAuth token is cached and FCM UNREGISTERED is distinct from payload rejection", () =>
  harness(async (s, p, c) => {
    const { pem } = await keys();
    Object.assign(s.env, {
      FCM_CLIENT_EMAIL: "sender@example.test",
      FCM_PRIVATE_KEY: pem,
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ access_token: "short-lived", expires_in: 3600 }),
      )
      .mockResolvedValueOnce(Response.json({ name: "accepted" }))
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              details: [
                {
                  "@type":
                    "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                  errorCode: "UNREGISTERED",
                },
              ],
            },
          },
          { status: 404 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            error: {
              details: [
                {
                  "@type":
                    "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                  errorCode: "INVALID_ARGUMENT",
                },
              ],
            },
          },
          { status: 400 },
        ),
      );
    const notifier = new FcmNotifier(s.env, p.clock, () => true),
      n = notification(c.now),
      signal = new AbortController().signal;
    expect(await notifier.send("fid_test", n, signal)).toBe("accepted");
    expect(
      await notifier.send(
        "fid_test",
        { ...n, kind: "test", awayEpisodeId: null },
        signal,
      ),
    ).toBe("unregistered");
    await expect(notifier.send("fid_test", n, signal)).rejects.toThrow(
      "fcm_http",
    );
    expect(
      fetchSpy.mock.calls.filter((v) => String(v[0]).includes("oauth2")).length,
    ).toBe(1);
    const body = JSON.parse(fetchSpy.mock.calls[1]![1]!.body as string);
    expect(body.message.notification).toBeUndefined();
    expect(body.message.android.notification).toBeUndefined();
    expect(body.message.data).toMatchObject({
      kind: "away_reminder",
      awayEpisodeId: "away",
    });
    const test = JSON.parse(fetchSpy.mock.calls[2]![1]!.body as string).message
      .data;
    expect(test).toMatchObject({ kind: "test", title: "テスト通知" });
    expect(test).not.toHaveProperty("awayEpisodeId");
    expect(body.message.fid).toBe("fid_test");
    expect(body.message.android.ttl).toBe("1800s");
    expect(body.message.data).not.toHaveProperty("command");
  }));
it("T16 return during OAuth prevents the subsequent FCM send", () =>
  harness(async (s, p, c) => {
    const { pem } = await keys();
    Object.assign(s.env, {
      FCM_CLIENT_EMAIL: "sender@example.test",
      FCM_PRIVATE_KEY: pem,
    });
    let current = true;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => {
        current = false;
        return Response.json({ access_token: "token", expires_in: 3600 });
      });
    const notifier = new FcmNotifier(s.env, p.clock, () => current);
    await expect(
      notifier.send("fid", notification(c.now), new AbortController().signal),
    ).rejects.toThrow("notification_cancelled");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  }));
