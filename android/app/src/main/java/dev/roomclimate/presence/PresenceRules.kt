package dev.roomclimate.presence

import dev.roomclimate.data.*

/** Coordinates never cross this boundary: the reducer takes only a local distance and accuracy. */
data class LocalPresence(val state: CommonPresence = CommonPresence.unknown, val leavingSinceMs: Long? = null)
object PresenceReducer {
    const val MAX_LOCATION_AGE_MS = 120_000L
    const val DWELL_MS = 300_000L
    const val LEAVING_MS = 600_000L
    fun location(previous: LocalPresence, distanceM: Float, accuracyM: Float, ageMs: Long,
                 nowElapsedMs: Long, innerM: Float = 150f, outerM: Float = 300f): LocalPresence? {
        if (!distanceM.isFinite() || !accuracyM.isFinite() || accuracyM <= 0 || ageMs !in 0..MAX_LOCATION_AGE_MS) return null
        if (accuracyM > innerM / 2) return null
        return when {
            distanceM + accuracyM <= innerM -> LocalPresence(CommonPresence.home)
            distanceM - accuracyM >= outerM -> if (previous.state == CommonPresence.away) previous
                else if (previous.state == CommonPresence.leaving) advance(previous,nowElapsedMs) else leave(nowElapsedMs)
            else -> null // hysteresis is not new HOME evidence
        }
    }
    fun leave(elapsedMs: Long) = LocalPresence(CommonPresence.leaving, elapsedMs)
    fun dwell() = LocalPresence(CommonPresence.home)
    fun advance(previous: LocalPresence, elapsedMs: Long): LocalPresence =
        if(previous.state == CommonPresence.leaving && previous.leavingSinceMs != null && elapsedMs - previous.leavingSinceMs >= LEAVING_MS)
            LocalPresence(CommonPresence.away, previous.leavingSinceMs) else previous
}
fun PresenceRow.observation(clock: ClimateClock): PresenceObservation {
    // elapsedRealtime is meaningful only within the boot where the observation was made.
    val age = if(clock.bootId()!=bootId || clock.elapsedMs()<elapsedMs) 31_536_000_000L
              else (initialAgeMs + clock.elapsedMs() - elapsedMs).coerceIn(0,31_536_000_000L)
    return PresenceObservation(eventId,installEpoch,sequence,CommonPresence.valueOf(presence),
        PresenceObservationSource.valueOf(source),observedAt,age,permissionsHealthy)
}
fun presenceBatch(epoch: String, latest: PresenceRow?, pending: List<PresenceRow>, total: Int, healthy: Boolean, clock: ClimateClock): PresenceSyncRequest {
    val snapshot = latest?.takeUnless { it.acknowledged }?.observation(clock)
    return PresenceSyncRequest(epoch,PresenceSnapshot(snapshot,healthy,total.coerceAtMost(10000).toLong()),
        pending.filter { it.eventId != snapshot?.eventId }.take(100).map { it.observation(clock) })
}

// Legacy AWAY rows may have lost a later EXIT during pruning. Use commit time
// as a conservative bound until a new observation arrives in this boot.
private fun PresenceRow.revocationMs(): Long? = latestRevocationMs ?: when (presence) {
    "home" -> null
    "away" -> elapsedMs
    else -> elapsedMs - initialAgeMs
}

fun newerHome(last: PresenceRow?, boot: Int, fixMs: Long) =
    last == null || last.bootId != boot ||
        fixMs > maxOf(last.elapsedMs - last.initialAgeMs, last.revocationMs() ?: -1L)

data class ObservationTiming(val ageMs: Long, val latestRevocationMs: Long?)

fun observationTiming(last: PresenceRow?, boot: Int, now: Long, fixMs: Long?,
                      nextState: LocalPresence, advanceOnly: Boolean = false): ObservationTiming? {
    val observed = fixMs ?: now
    val previous = last?.takeIf { it.bootId == boot }?.revocationMs()
    if (nextState.state == CommonPresence.home) {
        if (!newerHome(last, boot, observed)) return null
        return ObservationTiming(now - observed, previous)
    }
    // A timer changes the state without observing another departure.
    if (advanceOnly) {
        val start = requireNotNull(nextState.leavingSinceMs)
        return ObservationTiming(now - start, previous ?: start)
    }
    if (fixMs != null && previous != null && fixMs <= previous) return null
    return ObservationTiming(now - observed, maxOf(previous ?: observed, observed))
}
