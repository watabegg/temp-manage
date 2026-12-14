package dev.roomclimate.ui

import androidx.annotation.StringRes
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

/** Display only: command eligibility and presence/lease transitions remain in the repository. */
data class HomePresentation(
    @param:StringRes val title: Int,
    @param:StringRes val note: Int? = null,
    val expiresAt: String? = null,
    val staleSensor: Boolean = false,
    val cached: Boolean = false,
    val uncertain: Boolean = false
)
fun homePresentation(state: ClimateState, configured: Boolean, healthy: Boolean, now: Instant): HomePresentation {
    val status = state.status
    val stale = status?.sensor.let { it == null || now.minusSeconds(300) > Instant.parse(it.fetchedAt) || it.quality == CommonSensorQuality.invalid }
    val cached = !state.connected
    val uncertain = state.uncertainMutation || state.command?.result == CommonCommandResult.outcome_unknown || state.unresolvedCommands > 0
    fun show(title: Int, note: Int? = null, expires: String? = null) = HomePresentation(title,note,expires,stale,cached,uncertain)
    return when {
        !healthy || !configured -> show(R.string.home_auto_permission_missing)
        status == null -> show(R.string.home_auto_unknown_presence)
        status.control.paused -> show(R.string.home_auto_paused)
        status.presence.observedState in listOf(CommonPresence.leaving,CommonPresence.away) -> show(R.string.home_auto_away)
        !permissionLive(status,now) -> show(R.string.home_auto_unknown_presence)
        stale -> show(R.string.home_auto_hold)
        status.control.mode == CommonMode.monitor -> show(R.string.home_auto_mode_monitor)
        status.control.mode == CommonMode.shadow -> show(R.string.home_auto_mode_shadow)
        !status.control.actuationArmed -> show(R.string.auto_not_armed)
        status.automationPermission.basis == PresencePermissionBasis.sleep -> show(R.string.home_auto_active_until,R.string.home_auto_note_sleep,status.automationPermission.expiresAt)
        else -> show(R.string.home_auto_active_until,null,status.automationPermission.expiresAt)
    }
}
fun permissionLive(status: Status, now: Instant) = status.automationPermission.allowed && status.automationPermission.expiresAt?.let { Instant.parse(it)>now }==true

@StringRes fun reasonLabel(code: String): Int = when(code) {
    "comfort_risk", "below_band", "forecast_low" -> R.string.reason_comfort
    "energy_opportunity" -> R.string.reason_energy
    "stable", "within_band" -> R.string.reason_stable
    "away_block" -> R.string.history_reason_away
    else -> R.string.reason_insufficient
}
@StringRes fun notificationResult(status: EventsNotificationStatus,ackAt: String?=null): Int = when(status) {
    EventsNotificationStatus.acknowledged -> if(ackAt!=null)R.string.history_reason_away_notif else R.string.history_reason_away_notif_queued
    EventsNotificationStatus.accepted -> R.string.history_reason_away_notif_queued
    EventsNotificationStatus.pending, EventsNotificationStatus.sending -> R.string.notification_pending
    EventsNotificationStatus.failed -> R.string.notification_failed
    EventsNotificationStatus.expired -> R.string.notification_expired
}

fun recentEvents(events: List<EventsItem>) = events.sortedByDescending { Instant.parse(eventTime(it)) }.take(3)
fun historyEvents(events: List<EventsItem>,filter: Int) = events.filter { when(filter) {
    1 -> it is EventsItem.Command
    2 -> it is EventsItem.Decision && it.data.action == EventsDecisionAction.hold
    3 -> it is EventsItem.Notification
    else -> true
} }.sortedByDescending { Instant.parse(eventTime(it)) }
