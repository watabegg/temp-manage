import type { PresenceEvidence, SettingsValues } from "./types";
import type {
  PresenceState,
  PresencePermission,
  PresenceSyncRequest,
} from "../generated/contracts";
import { iso, MINUTE } from "./types";
import { sleepWindow } from "./time";
export type PresenceRuntime = {
  epoch: string | null;
  sequence: number;
  state: PresenceState;
  normalUntil: number;
  sleepLease: { key: string; expiresAt: number; evidenceId: string } | null;
  sleepGrant: { key: string; expiresAt: number } | null;
  episode: string | null;
  away: {
    id: string;
    startedAt: number;
    basis: "observation_age" | "received_at";
  } | null;
  revokedAt: number;
  lastSnapshotHealthy: boolean;
  lastSnapshotPending: number;
};
export const emptyPresence = (): PresenceRuntime => ({
  epoch: null,
  sequence: -1,
  state: {
    observedState: "unknown",
    lastEvidence: null,
    lastPresenceEvidenceAt: null,
    lastDeviceContactAt: null,
  },
  normalUntil: 0,
  sleepLease: null,
  sleepGrant: null,
  episode: null,
  away: null,
  revokedAt: 0,
  lastSnapshotHealthy: false,
  lastSnapshotPending: 10000,
});
export function permission(
  p: PresenceRuntime,
  now: number,
): PresencePermission {
  if (p.state.observedState !== "home")
    return {
      allowed: false,
      basis: null,
      expiresAt: null,
      evidenceEventId: null,
    };
  const sleep = p.sleepLease && p.sleepLease.expiresAt > now;
  const until = sleep ? p.sleepLease!.expiresAt : p.normalUntil;
  return until > now
    ? {
        allowed: true,
        basis: sleep ? "sleep" : "normal",
        expiresAt: iso(until),
        evidenceEventId: sleep
          ? p.sleepLease!.evidenceId
          : p.state.lastEvidence!.eventId,
      }
    : { allowed: false, basis: null, expiresAt: null, evidenceEventId: null };
}
export function revoke(p: PresenceRuntime, now: number): void {
  p.normalUntil = 0;
  p.sleepLease = null;
  p.revokedAt = Math.max(p.revokedAt, now);
}
export function grantSleep(
  p: PresenceRuntime,
  now: number,
  settings: SettingsValues,
  paused: boolean,
): boolean {
  const w = sleepWindow(now, settings),
    evidence = p.state.lastEvidence;
  if (
    paused ||
    !settings.sleep.allowPresenceExtension ||
    !w.active ||
    !evidence ||
    evidence.presence !== "home" ||
    !evidence.permissionsHealthy ||
    (p.state.observedState !== "home" &&
      !(
        p.state.observedState === "unknown" &&
        p.normalUntil > 0 &&
        p.normalUntil <= now
      )) ||
    !p.lastSnapshotHealthy ||
    p.lastSnapshotPending !== 0
  )
    return false;
  const effective = Date.parse(evidence.receivedAt) - evidence.observationAgeMs;
  if (
    w.start - effective > 4 * 60 * MINUTE ||
    effective > now ||
    effective <= p.revokedAt ||
    !p.episode ||
    p.away
  )
    return false;
  const key = w.nightId + ":" + p.episode;
  if (p.sleepLease?.key === key) return false;
  const expiresAt =
    p.sleepGrant?.key === key
      ? p.sleepGrant.expiresAt
      : Math.min(w.leaseEnd, now + 12 * 60 * MINUTE);
  if (expiresAt <= now) return false;
  p.state.observedState = "home";
  p.sleepGrant = { key, expiresAt };
  p.sleepLease = { key, expiresAt, evidenceId: evidence.eventId };
  return true;
}
export function applySnapshot(
  p: PresenceRuntime,
  input: PresenceSyncRequest,
  now: number,
  settings: SettingsValues,
  paused: boolean,
): string | null {
  p.state.lastDeviceContactAt = iso(now);
  p.lastSnapshotHealthy = input.snapshot.permissionsHealthy;
  // Zero means all entries carried in this request; no undisclosed pending history.
  p.lastSnapshotPending = Math.max(
    0,
    input.snapshot.pendingHistoryCount -
      new Set(
        [
          ...input.history,
          ...(input.snapshot.observation ? [input.snapshot.observation] : []),
        ].map((e) => e.eventId),
      ).size,
  );
  const e = input.snapshot.observation;
  // A higher sequence invalidates HOME even if its reported age suggests otherwise.
  const newerRevocation =
    e &&
    e.installEpoch === p.epoch &&
    input.history.some(
      (prior) =>
        prior.installEpoch === p.epoch &&
        prior.sequence > Math.max(e.sequence, p.sequence) &&
        (prior.presence !== "home" || !prior.permissionsHealthy),
    );
  if (!input.snapshot.permissionsHealthy || newerRevocation) {
    p.state.observedState = "unknown";
    revoke(p, now);
  }
  if (!e || e.installEpoch !== p.epoch || e.sequence <= p.sequence) return null;
  // An offline batch can contain a newer EXIT behind a delayed HOME snapshot.
  // Compare ages at the same receipt time, without replaying historical states.
  for (const prior of input.history) {
    if (
      e.presence === "home" &&
      prior.installEpoch === p.epoch &&
      prior.sequence > p.sequence &&
      prior.sequence < e.sequence &&
      prior.observationAgeMs <= e.observationAgeMs &&
      (prior.presence !== "home" || !prior.permissionsHealthy)
    ) {
      p.revokedAt = Math.max(p.revokedAt, now - prior.observationAgeMs);
    }
  }
  p.sequence = e.sequence;
  const evidence: PresenceEvidence = { ...e, receivedAt: iso(now) };
  p.state.lastEvidence = evidence;
  p.state.lastPresenceEvidenceAt = iso(now);
  const healthy = input.snapshot.permissionsHealthy && e.permissionsHealthy;
  // Server receipt minus monotonic observation age governs freshness; device wall-clock cannot renew HOME.
  const effective = now - e.observationAgeMs;
  if (!healthy || e.presence === "unknown") {
    p.state.observedState = "unknown";
    revoke(p, now);
    p.episode = null;
    p.away = null;
  } else if (e.presence === "leaving" || e.presence === "away") {
    p.state.observedState = e.presence;
    revoke(p, now);
    p.episode = null;
    p.away ??= {
      id: e.eventId,
      startedAt: e.observationAgeMs <= 10 * MINUTE ? effective : now,
      basis:
        e.observationAgeMs <= 10 * MINUTE ? "observation_age" : "received_at",
    };
  } else if (effective > p.revokedAt) {
    p.episode ??= e.eventId;
    p.away = null;
    p.normalUntil = effective + 120 * MINUTE;
    // Preserve expiry as distinct from an explicit revocation, including a delayed
    // HOME snapshot that can still qualify at the beginning of the sleep window.
    p.state.observedState =
      p.normalUntil > now || (p.sleepLease?.expiresAt ?? 0) > now
        ? "home"
        : "unknown";
  } else {
    p.state.observedState = "unknown";
    p.normalUntil = 0;
    p.sleepLease = null;
  }
  grantSleep(p, now, settings, paused);
  return e.eventId;
}
export function expirePresence(p: PresenceRuntime, now: number): boolean {
  const before = JSON.stringify([
    p.state.observedState,
    p.normalUntil,
    p.sleepLease,
  ]);
  if (
    p.state.observedState === "leaving" &&
    p.away &&
    now - p.away.startedAt >= 10 * MINUTE
  )
    p.state.observedState = "away";
  if (p.sleepLease && p.sleepLease.expiresAt <= now) p.sleepLease = null;
  if (p.state.observedState === "home" && !permission(p, now).allowed) {
    const evidence = p.state.lastEvidence;
    const observedUntil = evidence
      ? Date.parse(evidence.receivedAt) -
        evidence.observationAgeMs +
        120 * MINUTE
      : 0;
    // Pausing revokes execution permission without erasing a still-fresh HOME observation.
    if (observedUntil <= now) p.state.observedState = "unknown";
  }
  return (
    before !==
    JSON.stringify([p.state.observedState, p.normalUntil, p.sleepLease])
  );
}
