package dev.roomclimate.ui

import androidx.annotation.StringRes
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

/** Display only: command eligibility and presence/lease transitions remain in the repository. */
data class HomePresentation(
    @param:StringRes val title: Int,
    @param:StringRes val note: Int?,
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
        state.uncertainMutation -> show(R.string.home_auto_pause_unconfirmed,R.string.common_outcome_unknown)
        !healthy || !configured -> show(R.string.home_presence_background_blocked)
        status == null -> show(R.string.home_presence_unknown)
        status.control.paused -> show(R.string.home_auto_paused,R.string.home_auto_paused_note)
        status.presence.observedState == CommonPresence.leaving -> show(R.string.home_presence_leaving,R.string.home_away_expired)
        status.presence.observedState == CommonPresence.away -> show(R.string.home_presence_leaving_or_away,R.string.home_away_expired)
        !permissionLive(status,now) -> show(R.string.home_presence_unknown)
        stale -> show(R.string.home_auto_hold_sensor_title,R.string.home_auto_hold_sensor_note)
        status.control.mode == CommonMode.monitor -> show(R.string.home_mode_monitor,R.string.home_mode_monitor_note)
        status.control.mode == CommonMode.shadow -> show(R.string.home_mode_shadow,R.string.home_mode_shadow_note)
        !status.control.actuationArmed -> show(R.string.auto_not_armed)
        status.automationPermission.basis == PresencePermissionBasis.sleep -> show(R.string.home_presence_sleep_active,null,status.automationPermission.expiresAt)
        else -> show(R.string.home_presence_home_normal,null,status.automationPermission.expiresAt)
    }
}
fun permissionLive(status: Status, now: Instant) = status.automationPermission.allowed && status.automationPermission.expiresAt?.let { Instant.parse(it)>now }==true

@StringRes fun reasonLabel(code: String): Int = when(code) {
    "comfort_risk", "below_band", "forecast_low" -> R.string.reason_comfort
    "energy_opportunity" -> R.string.reason_energy
    "stable", "within_band" -> R.string.reason_stable
    "away_block" -> R.string.history_hold_away
    else -> R.string.reason_insufficient
}
@StringRes fun notificationResult(status: EventsNotificationStatus,ackAt: String?=null): Int = when(status) {
    EventsNotificationStatus.acknowledged -> if(ackAt!=null)R.string.history_notify_shown_confirmed else R.string.history_notify_delivered_unknown
    EventsNotificationStatus.accepted -> R.string.history_notify_delivered_unknown
    EventsNotificationStatus.pending, EventsNotificationStatus.sending -> R.string.notification_pending
    EventsNotificationStatus.failed -> R.string.notification_failed
    EventsNotificationStatus.expired -> R.string.notification_expired
}
