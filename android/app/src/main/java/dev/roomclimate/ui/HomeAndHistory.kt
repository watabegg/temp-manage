package dev.roomclimate.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

@Composable fun HomeScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig,now: Instant,healthy: Boolean,onEnabled: Boolean,onSet: ()->Unit) {
    val status=state.status
    if(cfg.baseUrl.isEmpty())Section(R.string.settings_group_connection){Action(R.string.setup_check){vm.open(Screen.Connection)}}
    Section(R.string.home_section_room) {
        Column(Modifier.semantics(mergeDescendants=true){}) {
            Text(stringResource(R.string.value_temperature,number(status?.sensor?.temperatureC)),style=MaterialTheme.typography.displayMedium.copy(fontSize=44.sp,lineHeight=48.sp))
            // These wrap vertically under a large font; neither a fixed height nor a single-line cap is used.
            Text(stringResource(R.string.home_humidity_label)+stringResource(R.string.value_humidity,number(status?.sensor?.relativeHumidityPct)),style=MaterialTheme.typography.titleLarge)
            Text(stringResource(R.string.home_outdoor_label)+stringResource(R.string.value_temperature,number(status?.weather?.temperatureC)),style=MaterialTheme.typography.bodyMedium)
            val sensor=status?.sensor
            if(sensor==null)Label(R.string.home_fetched_never) else {
                Label(R.string.fetched_at,localTime(sensor.fetchedAt))
                if(sensor.measuredAt==null)Label(R.string.trend_indoor_note)else Label(R.string.measured_at,localTime(sensor.measuredAt))
            }
            status?.weather?.let { Label(R.string.weather_source_time,localTime(it.sourceTime)) }
        }
        state.settings?.settings?.let { values ->
            val sleeping=sleepWindow(now,values.sleep.start,values.sleep.end)!=null
            val band=when(values.season){CommonSeason.heat->if(sleeping)values.comfortBands.heat.sleep else values.comfortBands.heat.day;CommonSeason.cool->if(sleeping)values.comfortBands.cool.sleep else values.comfortBands.cool.day}
            Label(if(sleeping)R.string.band_sleep else R.string.band_day,number(band.minC),number(band.maxC))
            BandBar(band,status?.sensor?.temperatureC,!state.connected || status?.sensor?.let{now.minusSeconds(300)>Instant.parse(it.fetchedAt)}!=false)
            val temperature=status?.sensor?.temperatureC
            Label(when {temperature==null->R.string.band_state_undetermined;temperature<band.minC->R.string.band_state_below;temperature>band.maxC->R.string.band_state_above;else->R.string.band_state_in})
        }
    }
    Section(R.string.home_section_auto) {
        val autoText=when {
            !healthy || !cfg.homeConfigured -> stringResource(R.string.auto_blocked_permission)
            status==null -> stringResource(R.string.home_state_unconfirmed)
            status.control.paused -> if(status.control.pausedUntil!=null)stringResource(R.string.auto_paused,localTime(status.control.pausedUntil))else stringResource(R.string.auto_paused_indefinite)
            status.presence.observedState in listOf(CommonPresence.leaving,CommonPresence.away) -> stringResource(R.string.auto_away)
            !permissionLive(status,now) -> stringResource(R.string.presence_permit_none)
            status.sensor==null || now.minusSeconds(300)>Instant.parse(status.sensor.fetchedAt) || status.sensor.quality==CommonSensorQuality.invalid -> stringResource(R.string.auto_hold_stale)
            status.control.mode==CommonMode.monitor -> stringResource(R.string.auto_monitor)
            status.control.mode==CommonMode.shadow -> stringResource(R.string.auto_shadow)
            !status.control.actuationArmed -> stringResource(R.string.auto_not_armed)
            status.automationPermission.basis==PresencePermissionBasis.sleep -> stringResource(R.string.auto_on_sleep)
            else -> stringResource(R.string.auto_on)
        }
        Text(if(state.connected)autoText else stringResource(R.string.home_state_as_of,autoText,localTime(state.updatedAt)),style=MaterialTheme.typography.titleMedium)
        if(status?.control?.paused==true)Label(R.string.auto_paused_sub)
        if(!state.connected)Label(R.string.home_state_unconfirmed)
    }
    Section(R.string.home_section_presence) {
        Column(Modifier.semantics(mergeDescendants=true){}) {
            Label(when(status?.presence?.observedState){CommonPresence.home->R.string.presence_observed_home;CommonPresence.leaving->R.string.presence_observed_leaving;CommonPresence.away->R.string.presence_observed_away;else->R.string.presence_observed_unknown})
            status?.presence?.lastEvidence?.let { Label(R.string.presence_last_observation,localTime(it.observedAt),stringResource(if(it.source==PresenceEvidenceSource.manual)R.string.presence_source_manual else R.string.presence_source_location)) }
            val permissionText=when {
                status?.control?.paused==true -> stringResource(R.string.presence_permit_paused)
                status==null || !permissionLive(status,now) -> stringResource(R.string.presence_permit_none)
                status.automationPermission.basis==PresencePermissionBasis.sleep -> stringResource(R.string.presence_sleep_lease,localTime(status.automationPermission.expiresAt))
                else->stringResource(R.string.presence_permit_until,localTime(status.automationPermission.expiresAt))
            }
            Text(if(state.connected)permissionText else stringResource(R.string.home_state_as_of,permissionText,localTime(state.updatedAt)))
            if(!cfg.homeConfigured)Label(R.string.home_not_set)
        }
    }
    Section(R.string.home_section_ac) {
        Column(Modifier.semantics(mergeDescendants=true){}) {
            if(status?.acKnowledge?.lastCommand==null)Label(R.string.home_last_command_none) else {
                Label(R.string.home_last_command,commandText(status.acKnowledge.lastCommand))
                Text(localTime(status.acKnowledge.lastCommandAt),style=MaterialTheme.typography.bodyMedium)
                Text(resultText(status.acKnowledge.lastCommandResult),style=MaterialTheme.typography.bodyMedium)
            }
            Label(R.string.home_power_unknown)
            Label(when(status?.acKnowledge?.estimatedPower){StatusAcKnowledgeEstimatedPower.likely_on->R.string.home_estimate_likely_on;StatusAcKnowledgeEstimatedPower.likely_off->R.string.home_estimate_likely_off;else->R.string.home_estimate_none})
            status?.acKnowledge?.estimateEvidence?.forEach { Label(R.string.api_message,it) }
        }
        Action(R.string.home_action_set,onEnabled,onClick=onSet)
        if(!onEnabled && state.connected)Label(R.string.manual_home_required)
    }
    state.command?.let { Section(R.string.history_detail_result) {
        Text(resultText(it.result));Label(R.string.api_message,it.messageJa)
        if(it.result==CommonCommandResult.outcome_unknown)Label(R.string.command_outcome_unknown)
    } }
    if(state.unresolvedCommands>0)Section(R.string.history_detail_result){Action(R.string.action_results,manualEnabled(state,vm)){vm.reconcile()}}
    Section(R.string.settings_sleep_time) {
        Action(R.string.action_sleep_now,manualEnabled(state,vm)){vm.session("sleep")}
        Action(R.string.settings_morning){vm.open(Screen.Morning)}
    }
}
fun permissionLive(status: Status,now: Instant) = status.automationPermission.allowed && status.automationPermission.expiresAt?.let { Instant.parse(it)>now }==true
fun manualEnabled(state: ClimateState,vm: ClimateViewModel) = canSendManual(state,false,vm.repository.serverNow())

@Composable fun HistoryScreen(vm: ClimateViewModel,state: ClimateState) {
    var filter by remember {mutableStateOf(0)}
    val filtered=state.events.filter { when(filter){1->it is EventsItem.Command;2->it is EventsItem.Decision && it.data.action==EventsDecisionAction.hold;3->it is EventsItem.Notification;else->true} }
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal=8.dp),horizontalArrangement=Arrangement.spacedBy(4.dp)) {
            listOf(R.string.history_filter_all,R.string.history_filter_command,R.string.history_filter_hold,R.string.history_filter_notification).forEachIndexed { index,key ->
                FilterChip(filter==index,{filter=index},label={Label(key)},modifier=Modifier.weight(1f).heightIn(min=48.dp))
            }
        }
        if(filtered.isEmpty())Label(R.string.history_empty,modifier=Modifier.padding(16.dp))
        LazyColumn(Modifier.weight(1f)) {
            items(filtered) { event ->
                HorizontalDivider()
                Column(Modifier.fillMaxWidth().clickable {vm.selectedEvent.value=event;vm.open(Screen.Detail)}.padding(16.dp).semantics(mergeDescendants=true){},verticalArrangement=Arrangement.spacedBy(4.dp)) {
                    EventSummary(event)
                }
            }
            if(state.nextCursor!=null)item{TextButton({vm.events(true)},Modifier.fillMaxWidth().heightIn(min=48.dp)){Label(R.string.action_more)}}
        }
    }
}
@Composable fun EventSummary(event: EventsItem) {
    when(event) {
        is EventsItem.Command->{
            Text(localTime(event.data.preparedAt),style=MaterialTheme.typography.labelMedium)
            Label(R.string.home_last_command,commandText(event.data.desiredState));Text(resultText(event.data.result))
            Label(R.string.api_message,event.data.messageJa)
            if(event.data.result==CommonCommandResult.outcome_unknown)Label(R.string.history_unknown_body)
        }
        is EventsItem.Decision->{Text(localTime(event.data.at),style=MaterialTheme.typography.labelMedium);Label(if(event.data.action==EventsDecisionAction.hold)R.string.history_hold else R.string.events_decision);Label(R.string.api_message,event.data.reasonJa)}
        is EventsItem.Notification->{Text(localTime(event.data.createdAt),style=MaterialTheme.typography.labelMedium);Label(R.string.events_notification);Label(R.string.api_message,event.data.messageJa);Label(R.string.history_notif_undelivered)}
    }
}
@Composable fun DetailScreen(vm: ClimateViewModel) {
    val event by vm.selectedEvent.collectAsStateWithLifecycle()
    event?.let { Section(R.string.history_detail_result){EventSummary(it);if(it is EventsItem.Decision)KeyValue(R.string.reason_code,it.data.reasonCode.name)} }
    Section(R.string.history_detail_context){Label(R.string.events_no_context);Action(R.string.history_detail_diag_link){vm.open(Screen.Diagnostics)}}
}
@Composable fun AwayScreen(vm: ClimateViewModel,state: ClimateState,enabled: Boolean,onOff: ()->Unit) {
    val episode by vm.notificationEpisode.collectAsStateWithLifecycle()
    Section(R.string.away_title) {
        if(state.status?.presence?.observedState==CommonPresence.home)Label(R.string.away_returned,localTime(state.status.presence.lastPresenceEvidenceAt))
        else Label(R.string.away_still_away,localTime(state.updatedAt))
        // A stale notification opens details; it never dispatches a command.
        state.events.filterIsInstance<EventsItem.Notification>().find { it.data.awayEpisodeId==episode }?.let {Label(R.string.api_message,it.data.messageJa)}
        Label(R.string.home_last_command,commandText(state.status?.acKnowledge?.lastCommand))
        Text(resultText(state.status?.acKnowledge?.lastCommandResult))
        Label(R.string.home_power_unknown);Label(R.string.away_no_auto_off)
        Action(R.string.away_action_off,enabled,filled=true,onClick=onOff)
        Action(R.string.away_action_dismiss){vm.open(Screen.Home)}
        state.command?.let { Text(resultText(it.result));Label(R.string.api_message,it.messageJa) }
    }
}
@Composable fun MorningScreen(vm: ClimateViewModel,state: ClimateState) {
    var rating by remember {mutableStateOf<FeedbackRequestRating?>(null)}
    val now by vm.now.collectAsStateWithLifecycle()
    val settings=state.settings?.settings
    if(settings!=null)Section(R.string.morning_summary_title) {
        val window=lastCompletedSleep(now,settings.sleep.start,settings.sleep.end)
        val points=state.series?.points?.filter {val time=Instant.parse(it.at);time>=window.startsAt && time<window.wakesAt} ?: emptyList()
        Label(R.string.trend_axis,localTime(utc(window.startsAt)),localTime(utc(window.wakesAt)),stringResource(R.string.trend_indoor_note))
        if(points.isEmpty())Label(R.string.morning_no_data) else {
            val min=points.mapNotNull{it.temperatureC.min}.minOrNull();val max=points.mapNotNull{it.temperatureC.max}.maxOrNull()
            Label(R.string.morning_minmax,number(min),number(max),points.sumOf{it.temperatureC.count})
            if(points.any{it.temperatureC.gap})Label(R.string.trend_gap)
        }
        Label(R.string.trend_cache_at,localTime(state.seriesUpdatedAt))
    }
    Section(R.string.morning_question) {
        listOf(FeedbackRequestRating.hot to R.string.morning_hot,FeedbackRequestRating.comfortable to R.string.morning_ok,FeedbackRequestRating.cold to R.string.morning_cold).forEach { (value,key)->
            Row(Modifier.fillMaxWidth().heightIn(min=48.dp).clickable{rating=value},verticalAlignment=androidx.compose.ui.Alignment.CenterVertically) {
                RadioButton(rating==value,{rating=value});Label(key)
            }
        }
        Label(R.string.morning_optional_note);Label(R.string.morning_optional_note)
        Action(R.string.morning_save,rating!=null && !state.busy,filled=true){rating?.let{vm.feedback(it)}}
        Action(R.string.morning_skip){vm.open(Screen.Home)}
    }
}

@Composable private fun BandBar(band: SettingsBand,temperature: Double?,stale: Boolean) {
    val primary=MaterialTheme.colorScheme.primary
    val track=MaterialTheme.colorScheme.surfaceVariant
    val marker=MaterialTheme.colorScheme.onSurface
    androidx.compose.foundation.Canvas(Modifier.fillMaxWidth().height(26.dp).clearAndSetSemantics {}) {
        val low=minOf(16.0,band.minC,temperature ?: 16.0)
        val high=maxOf(28.0,band.maxC,temperature ?: 28.0)
        fun x(value: Double)=((value-low)/(high-low)*size.width).toFloat()
        val y=size.height/2
        drawLine(track,androidx.compose.ui.geometry.Offset(0f,y),androidx.compose.ui.geometry.Offset(size.width,y),6.dp.toPx())
        drawLine(primary.copy(alpha=.45f),androidx.compose.ui.geometry.Offset(x(band.minC),y),androidx.compose.ui.geometry.Offset(x(band.maxC),y),6.dp.toPx())
        temperature?.let {drawLine(marker.copy(alpha=if(stale).4f else 1f),androidx.compose.ui.geometry.Offset(x(it),y-9.dp.toPx()),androidx.compose.ui.geometry.Offset(x(it),y+9.dp.toPx()),3.dp.toPx())}
    }
}
