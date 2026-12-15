package dev.roomclimate.ui

import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

fun historyEvents(events: List<EventsItem>,filter: Int) = events.filter { when(filter) {
    1 -> it is EventsItem.Command
    2 -> it is EventsItem.Decision && it.data.action == EventsDecisionAction.hold
    3 -> it is EventsItem.Notification
    else -> true
} }.sortedByDescending { Instant.parse(eventTime(it)) }

fun Weather.fresh(now:Instant) = listOf(sourceTime,fetchedAt).all {
    Instant.parse(it)>now.minusSeconds(3600)
}
fun ClimateState.activeEpisode(id:String?) = status?.presence?.awayEpisode?.takeIf {
    connected && it.id==id && status.presence.observedState in listOf(CommonPresence.away,CommonPresence.leaving)
}
fun EventsItem.decision(events:List<EventsItem>):EventsDecision? = when(this) {
    is EventsItem.Decision -> data
    is EventsItem.Command -> events.filterIsInstance<EventsItem.Decision>().firstOrNull{it.data.decisionId==data.decisionId}?.data
    else -> null
}
fun EventsDecision.gateReason()=when(gate) {
    EventsDecisionGate.paused->R.string.history_reason_paused
    EventsDecisionGate.permission->R.string.history_reason_presence_unknown
    EventsDecisionGate.cooldown->R.string.history_reason_cooldown
    EventsDecisionGate.cancelled->R.string.decision_cancelled
    EventsDecisionGate.busy->R.string.decision_busy
    EventsDecisionGate.disarmed,EventsDecisionGate.shadow,EventsDecisionGate.monitor->R.string.history_reason_mode_inactive
    else->null
}

fun measurementLabel(measured:String?)=if(measured==null)R.string.measurement_unknown else R.string.measurement_at
fun notificationScreen(episode:String?)=if(episode.isNullOrBlank())Screen.Diagnostics else Screen.Away
