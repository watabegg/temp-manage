@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
package dev.roomclimate.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant

@Composable fun HomeScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig,now: Instant,healthy: Boolean,onEnabled: Boolean,onOff: ()->Unit,onPause: ()->Unit,onSet: ()->Unit) {
    HomeContent(state,cfg.homeConfigured,healthy,now,onEnabled,manualEnabled(state,vm),onOff,onPause,onSet,
        {vm.open(Screen.Trend)},{vm.session("sleep")},{vm.open(Screen.History)},{vm.reconcile()},{vm.open(Screen.Settings)})
}
@Composable fun HomeContent(state: ClimateState,configured: Boolean,healthy: Boolean,now: Instant,onEnabled: Boolean,manualEnabled: Boolean,
    onOff: ()->Unit,onPause: ()->Unit,onSet: ()->Unit,onTrend: ()->Unit,onSleep: ()->Unit,onHistory: ()->Unit,onResult: ()->Unit,onSettings: ()->Unit) {
    val status=state.status
    val view=homePresentation(state,configured,healthy,now)
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(16.dp)) {
        if(view.staleSensor && status?.sensor!=null)Banner(stringResource(R.string.home_sensor_stale_title)+"\n"+stringResource(R.string.home_sensor_stale_meta,localTime(status.sensor.fetchedAt)),true)
        FlowRow(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            Reading(R.string.home_indoor,number(status?.sensor?.temperatureC),R.string.unit_temperature,true)
            Reading(R.string.home_humidity,number(status?.sensor?.relativeHumidityPct),R.string.unit_humidity)
            Reading(R.string.outdoor_short,number(status?.weather?.temperatureC),R.string.unit_temperature)
        }
        Column(verticalArrangement=Arrangement.spacedBy(2.dp)) {
            if(status?.sensor==null)SmallLabel(R.string.home_fetched_never) else {
                if(status.sensor.measuredAt==null) {
                    val age=java.time.Duration.between(Instant.parse(status.sensor.fetchedAt),now).seconds.coerceAtLeast(0)
                    SmallLabel(R.string.home_fetch_meta,stringResource(if(age<60)R.string.elapsed_seconds else R.string.elapsed_minutes,if(age<60)age else age/60))
                }else {SmallLabel(R.string.fetched_at,localTime(status.sensor.fetchedAt));SmallLabel(R.string.measured_at,localTime(status.sensor.measuredAt))}
            }
        }
        Column(Modifier.fillMaxWidth().clickable(onClick=onTrend).semantics { role=Role.Button },verticalArrangement=Arrangement.spacedBy(6.dp)) {
            FlowRow(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,itemVerticalAlignment=Alignment.CenterVertically) {
                state.settings?.settings?.let {comfortBand(it,now).let{band->SmallLabel(R.string.home_comfort_band,number(band.minC),number(band.maxC))}}
                Text(stringResource(R.string.home_trends),color=MaterialTheme.colorScheme.primary,style=MaterialTheme.typography.bodyMedium,modifier=Modifier.heightIn(min=48.dp).wrapContentHeight())
            }
            val series=state.series?.let {sixHourSeries(it)}
            if(series==null)SmallLabel(R.string.trends_empty)else ClimatePlot(series,state.settings?.settings,state.events,mini=true)
        }
        val boxColor=when { view.staleSensor && state.connected->MaterialTheme.colorScheme.tertiaryContainer
            view.cached || status?.control?.paused==true || status?.presence?.observedState!=CommonPresence.home->MaterialTheme.colorScheme.surfaceVariant
            else->MaterialTheme.colorScheme.primaryContainer.copy(alpha=.65f) }
        Column(Modifier.fillMaxWidth().background(boxColor,MaterialTheme.shapes.large).padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            val title=if(view.expiresAt==null)stringResource(view.title)else stringResource(view.title,chartTime(view.expiresAt))
            Text(if(view.cached)stringResource(R.string.home_state_as_of,title,localTime(state.updatedAt))else title,style=MaterialTheme.typography.titleMedium,modifier=Modifier.semantics{heading()})
            status?.presence?.lastEvidence?.let {evidence->
                if(evidence.presence==CommonPresence.home && evidence.source!=PresenceEvidenceSource.manual)SmallLabel(R.string.home_presence_observed,chartTime(evidence.observedAt))
                else SmallLabel(R.string.presence_last_observation,localTime(evidence.observedAt),stringResource(if(evidence.source==PresenceEvidenceSource.manual)R.string.presence_source_manual else R.string.presence_source_location))
            }
            view.note?.let{SmallLabel(it)}
            if(view.cached)SmallLabel(R.string.home_current_settings_unconfirmed)
            if(!view.cached && view.expiresAt!=null && view.note==null)state.settings?.settings?.let {settings->
                val band=comfortBand(settings,now)
                SmallLabel(R.string.home_day_schedule,stringResource(if(settings.season==CommonSeason.heat)R.string.season_heat else R.string.season_cool),number(band.minC),number(band.maxC))
            }
            Action(if(status?.control?.paused==true)R.string.home_action_resume_auto else R.string.home_action_pause_auto,manualEnabled,filled=!view.staleSensor && !view.cached,onClick=onPause)
            if(status?.control?.paused==true)SmallLabel(R.string.home_auto_pause_power_note)
            if(!healthy || !configured)Action(R.string.home_location_settings,onClick=onSettings)
        }
        Column(verticalArrangement=Arrangement.spacedBy(8.dp)) {
            Column(Modifier.fillMaxWidth().heightIn(min=48.dp).clickable(onClick=onHistory).semantics(mergeDescendants=true){role=Role.Button}) {
                Text(if(status?.acKnowledge?.lastCommand==null)stringResource(R.string.home_last_command_empty)else stringResource(R.string.home_last_command,commandText(status.acKnowledge.lastCommand)),style=MaterialTheme.typography.titleMedium)
                SmallLabel(R.string.home_running_state_unknown)
                if(status?.acKnowledge?.lastCommand!=null)Text(status.acKnowledge.lastCommandAt?.let{chartTime(it)} ?: stringResource(R.string.value_unknown),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if(view.uncertain) {
                SmallLabel(R.string.home_command_outcome_unknown)
                Action(R.string.common_check_result,state.connected && !state.busy,onClick=onResult)
            }else Action(R.string.home_action_manual_off,manualEnabled,onClick=onOff)
            SmallLabel(when{!state.connected->R.string.away_detail_offline_blocked;status?.control?.paused==true->R.string.home_auto_pause_power_note;status?.presence?.observedState==CommonPresence.away->R.string.home_away_off_note;else->R.string.home_manual_off_note})
        }
        // Secondary manual controls remain available below the primary dashboard.
        TextButton(onSet,Modifier.heightIn(min=48.dp),enabled=onEnabled){Label(R.string.home_action_set)}
        if(!onEnabled && state.connected)SmallLabel(R.string.home_manual_on_home_required)
        FlowRow(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            TextButton(onSleep,Modifier.heightIn(min=48.dp),enabled=manualEnabled){Glyph(ClimateGlyph.Sleep);Label(R.string.home_sleep_now_action)}
            var details by remember{mutableStateOf(false)}
            TextButton({details=!details},Modifier.heightIn(min=48.dp)){Label(R.string.fetch_details)}
            if(details)Column(Modifier.fillMaxWidth()) {
                SmallLabel(R.string.fetched_at,localTime(status?.sensor?.fetchedAt))
                status?.weather?.let{SmallLabel(R.string.diag_weather_time);SmallLabel(R.string.fetched_at,localTime(it.fetchedAt));SmallLabel(R.string.weather_source_time,localTime(it.sourceTime))}
            }
        }
    }
}
fun sixHourSeries(series: SeriesResponse): SeriesResponse {
    val from=Instant.parse(series.to).minusSeconds(6*3600)
    return series.copy(from=utc(maxOf(Instant.parse(series.from),from)),points=series.points.filter{Instant.parse(it.at)>=from})
}
@Composable private fun Reading(key: Int,value: String,unit: Int,large: Boolean=false) {
    Column(Modifier.semantics(mergeDescendants=true){}) {
        Row(horizontalArrangement=Arrangement.spacedBy(4.dp),verticalAlignment=Alignment.CenterVertically){Glyph(when(key){R.string.home_indoor->ClimateGlyph.Temperature;R.string.home_humidity->ClimateGlyph.Humidity;else->ClimateGlyph.Cloud},Modifier.size(20.dp),if(key==R.string.home_humidity)humidityColor()else MaterialTheme.colorScheme.primary);SmallLabel(key)}
        Row(verticalAlignment=Alignment.Bottom) {
            Text(value,style=if(large)MaterialTheme.typography.displayMedium else MaterialTheme.typography.headlineLarge,color=if(large)MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
            Text(stringResource(unit),style=MaterialTheme.typography.titleMedium,modifier=Modifier.padding(bottom=4.dp,start=2.dp))
        }
    }
}
@Composable fun SmallLabel(key: Int,vararg args: Any) {Text(stringResource(key,*args),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}
fun manualEnabled(state: ClimateState,vm: ClimateViewModel) = canSendManual(state,false,vm.repository.serverNow())

@Composable fun HistoryScreen(vm: ClimateViewModel,state: ClimateState) {
    HistoryContent(state,{vm.selectedEvent.value=it;vm.open(Screen.Detail)},{vm.events(true)},{vm.reconcile(it)})
}
@Composable fun HistoryContent(state: ClimateState,onEvent: (EventsItem)->Unit,onMore: ()->Unit,onResult: (String)->Unit) {
    var filter by remember{mutableIntStateOf(0)}
    val tabs=listOf(R.string.history_tab_decisions,R.string.history_tab_commands,R.string.history_tab_notifications)
    val filtered=state.events.filter {when(filter){0->it is EventsItem.Decision;1->it is EventsItem.Command;else->it is EventsItem.Notification}}
    Column(Modifier.fillMaxWidth()) {
        Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Segments(tabs,filter){filter=it}}
        if(filtered.isEmpty())Text(stringResource(R.string.history_empty,stringResource(tabs[filter])),Modifier.padding(20.dp))
        LazyColumn {
            items(filtered) {event->
                Row(Modifier.fillMaxWidth().clickable{onEvent(event)}.padding(horizontal=20.dp,vertical=14.dp),horizontalArrangement=Arrangement.spacedBy(12.dp)) {
                    Text(chartTime(eventTime(event)),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
                    Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(4.dp)) {
                        EventSummary(event,showTime=false)
                        if(event is EventsItem.Command && event.data.result==CommonCommandResult.outcome_unknown)TextButton({onResult(event.data.commandId)},enabled=state.connected&&!state.busy){Label(R.string.common_check_result)}
                    }
                }
                HorizontalDivider(Modifier.padding(horizontal=20.dp))
            }
            if(state.nextCursor!=null)item{TextButton(onMore,Modifier.fillMaxWidth().heightIn(min=48.dp)){Label(R.string.action_more)}}
        }
    }
}
fun eventTime(event: EventsItem) = when(event){is EventsItem.Command->event.data.preparedAt;is EventsItem.Decision->event.data.at;is EventsItem.Notification->event.data.createdAt}
@Composable fun EventSummary(event: EventsItem,showTime: Boolean=true) {
    if(showTime)SmallLabel(R.string.value_number,localTime(eventTime(event)))
    when(event) {
        is EventsItem.Command->{
            Text(commandText(event.data.desiredState),style=MaterialTheme.typography.titleSmall)
            Text(resultText(event.data.result),style=MaterialTheme.typography.bodyMedium)
            if(event.data.result==CommonCommandResult.outcome_unknown)SmallLabel(R.string.home_command_outcome_unknown)
            SmallLabel(R.string.home_running_state_unknown)
        }
        is EventsItem.Decision->{
            Text(stringResource(if(event.data.action==EventsDecisionAction.hold)R.string.history_hold else R.string.events_decision),style=MaterialTheme.typography.titleSmall)
            Text(event.data.reasonJa,style=MaterialTheme.typography.bodyMedium)
            SmallLabel(reasonLabel(event.data.reasonCode.name))
        }
        is EventsItem.Notification->{
            Text(stringResource(when(event.data.kind){EventsNotificationKind.away_reminder->R.string.away_notify_title;EventsNotificationKind.test->R.string.onboarding_test_notifications;else->R.string.notification_connection}),style=MaterialTheme.typography.titleSmall)
            Text(event.data.messageJa,style=MaterialTheme.typography.bodyMedium)
            SmallLabel(notificationResult(event.data.status,event.data.ackAt))
        }
    }
}
@Composable fun DetailScreen(vm: ClimateViewModel) {
    val event by vm.selectedEvent.collectAsStateWithLifecycle()
    event?.let {Section(R.string.history_detail_result){EventSummary(it)}}
    Section(R.string.history_detail_context){Label(R.string.events_no_context);Action(R.string.history_detail_diag_link){vm.open(Screen.Diagnostics)}}
}
@Composable fun AwayScreen(vm: ClimateViewModel,state: ClimateState,enabled: Boolean,onOff: ()->Unit) {
    val episode by vm.notificationEpisode.collectAsStateWithLifecycle()
    AwayContent(state,episode,enabled,onOff,{vm.open(Screen.Home)},{vm.reconcile()})
}
@Composable fun AwayContent(state: ClimateState,episode: String?,enabled: Boolean,onOff: ()->Unit,onClose: ()->Unit,onResult: ()->Unit) {
    Section(R.string.away_detail_title) {
        val status=state.status
        val notification=state.events.filterIsInstance<EventsItem.Notification>().find{it.data.awayEpisodeId==episode}
        when {
            status?.presence?.observedState==CommonPresence.home->Label(R.string.away_detail_already_home)
            !state.connected || status==null->Label(R.string.away_detail_status_unknown)
            else->Label(R.string.away_still_away,localTime(state.updatedAt))
        }
        status?.presence?.lastEvidence?.let {SmallLabel(R.string.presence_last_observation,localTime(it.observedAt),stringResource(if(it.source==PresenceEvidenceSource.manual)R.string.presence_source_manual else R.string.presence_source_location))}
        notification?.let {SmallLabel(R.string.away_detail_notified);Text(localTime(it.data.createdAt));Text(it.data.messageJa)}
        Label(R.string.home_last_command,commandText(status?.acKnowledge?.lastCommand))
        Text(resultText(status?.acKnowledge?.lastCommandResult))
        Label(R.string.home_running_state_unknown)
        if(state.command?.result==CommonCommandResult.outcome_unknown || state.unresolvedCommands>0) {
            Label(R.string.away_detail_outcome_unknown);Label(R.string.home_command_outcome_unknown)
            Action(R.string.common_check_result,state.connected&&!state.busy,onClick=onResult)
        }else Action(R.string.away_detail_action_send_off,enabled,filled=true,onClick=onOff)
        if(!state.connected)SmallLabel(R.string.away_detail_offline_blocked)
        Action(R.string.away_detail_cancel,onClick=onClose)
    }
}
@Composable fun MorningScreen(vm: ClimateViewModel,state: ClimateState) {
    val now by vm.now.collectAsStateWithLifecycle()
    MorningContent(state,now,{rating,time,note->vm.feedback(rating,time,note)},{vm.open(Screen.Home)})
}
@Composable fun MorningContent(state: ClimateState,now: Instant,onSave: (FeedbackRequestRating,Instant?,String?)->Unit,onClose: ()->Unit) {
    var rating by remember{mutableStateOf<FeedbackRequestRating?>(null)}
    val settings=state.settings?.settings
    var time by androidx.compose.runtime.saveable.rememberSaveable{mutableStateOf("")}
    var note by androidx.compose.runtime.saveable.rememberSaveable{mutableStateOf("")}
    val observed=feedbackTime(time,now,settings)
    Column(Modifier.padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(16.dp)) {
        if(settings!=null) {
            val window=lastCompletedSleep(now,settings.sleep.start,settings.sleep.end)
            Text(stringResource(R.string.chart_period,localTime(utc(window.startsAt)),localTime(utc(window.wakesAt))),style=MaterialTheme.typography.titleSmall)
            val night=state.series?.copy(from=utc(window.startsAt),to=utc(window.wakesAt),points=state.series.points.filter{Instant.parse(it.at)>=window.startsAt && Instant.parse(it.at)<window.wakesAt})
            if(night==null || night.points.isEmpty())Label(R.string.morning_no_data)else {
                ClimatePlot(night,settings,emptyList(),mini=true)
                SmallLabel(R.string.morning_minmax,number(night.points.mapNotNull{it.temperatureC.min}.minOrNull()),number(night.points.mapNotNull{it.temperatureC.max}.maxOrNull()),night.points.sumOf{it.temperatureC.count})
                if(night.points.any{it.temperatureC.gap})SmallLabel(R.string.trends_missing_gap_note)
            }
        }
        Text(stringResource(R.string.morning_log_title),style=MaterialTheme.typography.titleMedium)
        val ratings=listOf(FeedbackRequestRating.hot,FeedbackRequestRating.comfortable,FeedbackRequestRating.cold)
        Segments(listOf(R.string.morning_log_hot,R.string.morning_log_comfortable,R.string.morning_log_cold),ratings.indexOf(rating)){rating=ratings[it]}
        OutlinedTextField(time,{time=it},label={Label(R.string.morning_log_time)},modifier=Modifier.fillMaxWidth(),singleLine=true,isError=time.isNotBlank()&&observed==null)
        OutlinedTextField(note,{if(it.length<=500)note=it},label={Label(R.string.morning_log_note)},modifier=Modifier.fillMaxWidth(),minLines=3)
        SmallLabel(R.string.morning_optional_note)
        if(!state.connected)SmallLabel(R.string.morning_offline_local)
        Action(R.string.morning_log_save,rating!=null&&!state.busy&&(time.isBlank()||observed!=null),filled=true){rating?.let{onSave(it,observed,note.takeIf{it.isNotBlank()})}}
        Action(R.string.morning_log_skip_note,onClick=onClose)
    }
}

/** An optional clock time belongs to the last completed sleep, including a midnight crossing. */
fun feedbackTime(value: String,now: Instant,settings: SettingsValues?): Instant? = runCatching {
    if(value.isBlank() || settings==null)return null
    val time=java.time.LocalTime.parse(value)
    val window=lastCompletedSleep(now,settings.sleep.start,settings.sleep.end)
    val zone=java.time.ZoneId.of("Asia/Tokyo")
    var at=window.startsAt.atZone(zone).toLocalDate().atTime(time).atZone(zone).toInstant()
    if(at<window.startsAt)at=at.plusSeconds(86400)
    at.takeIf{it>=window.startsAt && it<window.wakesAt}
}.getOrNull()
