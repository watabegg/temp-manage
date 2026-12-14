package dev.roomclimate.data

import java.time.*
import java.time.temporal.ChronoUnit

interface ClimateClock { fun elapsedMs(): Long; fun wallNow(): Instant; fun bootId(): Int }

/** A status timestamp anchored to elapsed realtime; changes to the device clock cannot extend an intent. */
data class ServerAnchor(val serverTime: Instant, val midpointMs: Long, val receivedMs: Long, val roundTripMs: Long) {
    fun now(elapsedMs: Long): Instant {
        require(elapsedMs >= receivedMs && elapsedMs - receivedMs <= 5 * 60_000 && roundTripMs < 10_000)
        return estimate(elapsedMs)
    }
    fun estimate(elapsedMs: Long): Instant {
        require(elapsedMs >= receivedMs)
        return serverTime.plusMillis(elapsedMs - midpointMs)
    }
}
fun utc(time: Instant): String = time.truncatedTo(ChronoUnit.MILLIS).toString()

data class SleepWindow(val nightId: String, val startsAt: Instant, val wakesAt: Instant) {
    fun leaseDeadline(issuedAt: Instant): Instant = minOf(wakesAt.plusSeconds(3600), issuedAt.plusSeconds(12 * 3600))
}
/** Includes the sleep interval, never the grace period after waking, for catch-up eligibility. */
fun sleepWindow(now: Instant, start: String, end: String): SleepWindow? {
    val zone = ZoneId.of("Asia/Tokyo")
    val local = now.atZone(zone)
    val startTime = LocalTime.parse(start); val endTime = LocalTime.parse(end)
    require(startTime != endTime)
    val date = if (endTime <= startTime && local.toLocalTime() < endTime) local.toLocalDate().minusDays(1) else local.toLocalDate()
    val starts = date.atTime(startTime).atZone(zone).toInstant()
    val wakes = date.plusDays(if (endTime <= startTime) 1 else 0).atTime(endTime).atZone(zone).toInstant()
    return if (now >= starts && now < wakes) SleepWindow(date.toString(), starts, wakes) else null
}

fun SettingsValues.validate() {
    listOf(comfortBands.heat.day, comfortBands.heat.sleep, comfortBands.cool.day, comfortBands.cool.sleep).forEach {
        require(it.minC.isFinite() && it.maxC.isFinite() && it.minC >= 10 && it.maxC <= 35 && it.minC < it.maxC)
    }
    require(Regex("^(?:[01]\\d|2[0-3]):[0-5]\\d$").matches(sleep.start))
    require(Regex("^(?:[01]\\d|2[0-3]):[0-5]\\d$").matches(sleep.end))
    require(sleep.start != sleep.end)
}
fun defaultSettings() = SettingsValues(
    CommonSeason.heat,
    SettingsValuesComfortBands(
        SettingsValuesComfortBandsHeat(SettingsBand(20.0,24.0), SettingsBand(20.0,23.0)),
        SettingsValuesComfortBandsCool(SettingsBand(25.0,28.0), SettingsBand(25.0,27.0))
    ), SettingsValuesSleep("00:00", "08:00", false), true
)

fun lastCompletedSleep(now: Instant,start: String,end: String): SleepWindow {
    val zone=ZoneId.of("Asia/Tokyo");val local=now.atZone(zone)
    val startTime=LocalTime.parse(start);val endTime=LocalTime.parse(end)
    require(startTime!=endTime)
    var date=local.toLocalDate()
    fun window(day: LocalDate) = SleepWindow(day.toString(),day.atTime(startTime).atZone(zone).toInstant(),
        day.plusDays(if(endTime<=startTime)1 else 0).atTime(endTime).atZone(zone).toInstant())
    var candidate=window(date)
    while(candidate.wakesAt>now) {date=date.minusDays(1);candidate=window(date)}
    return candidate
}

/** Use a timestamp returned by the server itself, so RTT uncertainty cannot revive an unsent intent. */
fun mayLookupExpiredIntent(createdAt: String,confirmedServerTime: String?): Boolean =
    confirmedServerTime?.let { Instant.parse(it) >= Instant.parse(createdAt).plusSeconds(31) } == true
