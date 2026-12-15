@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
package dev.roomclimate.ui

import androidx.compose.foundation.*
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

fun sensorAgeMinutes(fetchedAt: String,now: Instant) = (java.time.Duration.between(Instant.parse(fetchedAt),now).seconds.coerceAtLeast(0)/60).toString()
@Composable fun sensorAgeText(fetchedAt: String?,now: Instant,cached: Boolean): String = when {
    fetchedAt==null -> stringResource(R.string.home_age_never)
    cached -> stringResource(R.string.home_age_at_time,chartTime(fetchedAt))
    sensorAgeMinutes(fetchedAt,now)=="0" -> stringResource(R.string.home_age_just_now)
    else -> stringResource(R.string.home_age_minutes,sensorAgeMinutes(fetchedAt,now))
}
@Composable private fun Reading(key: Int,value: String,unit: Int,color: androidx.compose.ui.graphics.Color) {
    Column(Modifier.semantics(mergeDescendants=true){}) {
        SmallLabel(key)
        Row(verticalAlignment=Alignment.Bottom) {
            Text(value,style=MaterialTheme.typography.headlineLarge,color=color)
            Text(stringResource(unit),style=MaterialTheme.typography.bodySmall,color=color,modifier=Modifier.padding(bottom=3.dp))
        }
    }
}
@Composable fun SmallLabel(key: Int,vararg args: Any) {Text(stringResource(key,*args),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
fun manualEnabled(state: ClimateState,vm: ClimateViewModel) = canSendManual(state,false,vm.repository.serverNow())

@Composable fun HistoryScreen(vm: ClimateViewModel,state: ClimateState) {
    val now by vm.now.collectAsStateWithLifecycle()
    HistoryContent(state,{vm.selectedEvent.value=it;vm.open(Screen.Detail)},{vm.events(true)},{vm.reconcile(it)},now){TrendScreen(vm,state)}
}
@Composable fun HistoryContent(state: ClimateState,onEvent: (EventsItem)->Unit,onMore: ()->Unit,onResult: (String)->Unit,now: Instant=Instant.now(),graph:@Composable ()->Unit={TrendContent(state,6){}}) {
    var filter by remember{mutableIntStateOf(0)}
    val tabs=listOf(R.string.history_filter_all,R.string.history_filter_commands,R.string.history_filter_holds,R.string.history_filter_notifications)
    val filtered=historyEvents(state.events,filter)
    LazyColumn(Modifier.fillMaxSize()) {
        item { graph();HorizontalDivider() }
        item { FlowRow(Modifier.padding(horizontal=20.dp,vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            tabs.forEachIndexed {i,key->FilterChip(filter==i,{filter=i},label={Label(key)},shape=MaterialTheme.shapes.small)}
        } }
        if(filtered.isEmpty())item { Text(stringResource(R.string.history_empty),Modifier.padding(20.dp)) }
        val zone=java.time.ZoneId.of("Asia/Tokyo")
        val today=now.atZone(zone).toLocalDate()
        filtered.groupBy{Instant.parse(eventTime(it)).atZone(zone).toLocalDate()}.forEach { (day,events)->
            item {
                val date=java.time.format.DateTimeFormatter.ofPattern("M月d日",java.util.Locale.JAPAN).format(day)
                Text(stringResource(when(day){today->R.string.history_day_today;today?.minusDays(1)->R.string.history_day_yesterday;else->R.string.history_day_date},date),Modifier.padding(start=20.dp,top=18.dp,bottom=8.dp),style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
                HorizontalDivider(Modifier.padding(horizontal=20.dp))
            }
            items(events) {event->
                Column(Modifier.padding(horizontal=20.dp)) {
                    EventRow(event,onClick={onEvent(event)})
                    if(event is EventsItem.Command && event.data.result==CommonCommandResult.outcome_unknown)TextButton({onResult(event.data.commandId)},enabled=state.connected&&!state.busy){Label(R.string.common_check_result)}
                    HorizontalDivider()
                }
            }
        }
        if(state.nextCursor!=null)item{TextButton(onMore,Modifier.fillMaxWidth().heightIn(min=48.dp)){Label(R.string.action_more)}}
    }
}
@Composable fun eventTitle(event: EventsItem): String = when(event) {
    is EventsItem.Command -> if(event.data.desiredState.power==DesiredAcStatePower.off && event.data.source==CommandRecordSource.manual)stringResource(R.string.command_off_manual)else commandText(event.data.desiredState)
    is EventsItem.Decision -> stringResource(if(event.data.action==EventsDecisionAction.hold)R.string.history_item_hold else R.string.events_decision)
    is EventsItem.Notification -> stringResource(when(event.data.kind){EventsNotificationKind.away_reminder->R.string.history_item_away_hour;EventsNotificationKind.test->R.string.test_title;EventsNotificationKind.dependency_failure->R.string.notification_sensor_failure})
}
@Composable fun eventReason(event: EventsItem): String = when(event) {
    is EventsItem.Command -> stringResource(when {
        event.data.source==CommandRecordSource.manual && event.data.desiredState.power==DesiredAcStatePower.off -> R.string.history_reason_manual_off_home
        event.data.source==CommandRecordSource.manual -> R.string.history_reason_manual_set
        else -> R.string.command_automatic
    })
    is EventsItem.Decision -> {
        val reason=event.data.reasonJa
        val legacyLabel=event.data.gateReason()?.takeIf { "見送り" in reason }
        legacyLabel?.let { stringResource(it) }
            ?: reason.replace("見送りました","変更しませんでした").replace("見送り","変更なし")
    }
    is EventsItem.Notification -> event.data.messageJa
}
@Composable fun EventRow(event: EventsItem,onClick: ()->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=64.dp).clickable(onClick=onClick).padding(vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.Top) {
        Text(chartTime(eventTime(event)),Modifier.widthIn(min=40.dp),maxLines=1,softWrap=false,style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(3.dp)) {
            Text(eventTitle(event),style=MaterialTheme.typography.bodyMedium)
            if(event !is EventsItem.Notification)
                Text(eventReason(event),maxLines=2,overflow=androidx.compose.ui.text.style.TextOverflow.Ellipsis,style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if(event is EventsItem.Command && event.data.result==CommonCommandResult.failed_definite)
            Text(stringResource(R.string.history_badge_failed),color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.labelSmall)
    }
}
@Composable fun EventSummary(event: EventsItem,showTime: Boolean=true) {
    if(showTime)Text(localTime(eventTime(event)),style=MaterialTheme.typography.bodySmall)
    Text(eventTitle(event),style=MaterialTheme.typography.titleSmall)
    Text(eventReason(event),style=MaterialTheme.typography.bodyMedium)
}
fun commandResultLabel(result: CommonCommandResult) = when(result) {
    CommonCommandResult.api_accepted -> R.string.command_accepted
    CommonCommandResult.outcome_unknown -> R.string.command_unknown
    CommonCommandResult.failed_definite -> R.string.history_badge_failed
    CommonCommandResult.prepared -> R.string.history_command_prepared
    CommonCommandResult.issuing -> R.string.history_command_issuing
    CommonCommandResult.cancelled -> R.string.history_command_cancelled
}

fun ClimateState.latestEvent(selected: EventsItem): EventsItem = when(selected) {
    is EventsItem.Notification -> events.filterIsInstance<EventsItem.Notification>()
        .firstOrNull{it.data.notificationId==selected.data.notificationId} ?: selected
    is EventsItem.Command -> {
        val id=selected.data.commandId
        val history=events.filterIsInstance<EventsItem.Command>().firstOrNull { it.data.commandId==id }?.data
        val lookup=command?.takeIf { it.commandId==id }
        val latest=listOfNotNull(history,lookup,selected.data).maxBy {
            when(it.result) {
                CommonCommandResult.prepared -> 0
                CommonCommandResult.issuing -> 1
                CommonCommandResult.outcome_unknown -> 2
                else -> 3
            }
        }
        EventsItem.Command(latest)
    }
    is EventsItem.Decision -> selected
}

@Composable fun DetailScreen(vm: ClimateViewModel) {
    val event by vm.selectedEvent.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    event?.let { selected ->
        val latest=state.latestEvent(selected)
        Section(R.string.history_detail_result){
            EventSummary(latest)
            if(latest is EventsItem.Command) {
                Label(commandResultLabel(latest.data.result))
                Text(latest.data.messageJa)
                if(latest.data.result==CommonCommandResult.outcome_unknown)
                    Action(R.string.common_check_result,state.connected&&!state.busy){vm.reconcile(latest.data.commandId)}
            }
        }
        latest.decision(state.events)?.let { decision ->
            Section(R.string.history_detail_context) {
                if(latest is EventsItem.Command)Text(eventReason(EventsItem.Decision(decision)))
                decision.temperatureC?.let { KeyValue(R.string.trends_indoor_label,stringResource(R.string.trends_temp_value,number(it))) }
                decision.band?.let { Label(R.string.home_band_day,number(it.minC),number(it.maxC)) }
                decision.sensorAgeMs?.let { SmallLabel(R.string.history_age,it/60000) }
            }
        }
        if(latest is EventsItem.Command && latest.data.decisionId!=null && latest.decision(state.events)==null && state.nextCursor!=null)
            Action(R.string.action_more){vm.events(true)}
    }
}
@Composable fun AwayScreen(vm: ClimateViewModel,state: ClimateState,enabled: Boolean,onOff: ()->Unit) {
    val episode by vm.notificationEpisode.collectAsStateWithLifecycle()
    val now by vm.now.collectAsStateWithLifecycle()
    AwayContent(state,episode,now,enabled,onOff,{vm.open(Screen.Home)},{vm.reconcile()})
}
@Composable private fun Outdoor(weather:Weather?,now:Instant,color:androidx.compose.ui.graphics.Color) {
    Column {
        val fresh=weather?.takeIf{it.fresh(now)}
        Reading(R.string.home_outdoor_label,number(fresh?.temperatureC),R.string.common_unit_celsius,color)
        if(fresh!=null)Text(chartTime(fresh.sourceTime),style=MaterialTheme.typography.labelSmall)
        else if(weather!=null)SmallLabel(R.string.weather_stale)
    }
}
@Composable fun AwayContent(state:ClimateState,episode:String?,now:Instant,enabled:Boolean,onOff:()->Unit,onClose:()->Unit,onResult:()->Unit) {
    val active=state.activeEpisode(episode)?.takeUnless{state.busy && state.awaySeries==null}
    Column(Modifier.fillMaxSize().padding(horizontal=20.dp,vertical=8.dp)) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            val status=state.status
            if(active==null) {
                Label(when {
                    state.busy -> R.string.common_loading
                    !state.connected -> R.string.connection_failed
                    status?.presence?.observedState==CommonPresence.home -> R.string.away_detail_returned
                    else -> R.string.older_episode
                })
                return@Column
            }
            Label(R.string.away_detail_since,localTime(active.startedAt))
            Text(sensorAgeText(status?.sensor?.fetchedAt,now,false),style=MaterialTheme.typography.bodySmall)
            status?.sensor?.let{MeasurementTime(it.measuredAt)}
            FlowRow(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                Row(verticalAlignment=Alignment.Bottom){Text(number(status?.sensor?.temperatureC),style=MaterialTheme.typography.displayMedium);Label(R.string.common_unit_celsius)}
                Reading(R.string.home_humidity_label,number(status?.sensor?.relativeHumidityPct),R.string.common_unit_percent,MaterialTheme.colorScheme.onSurface)
                Outdoor(status?.weather,now,MaterialTheme.colorScheme.onSurface)
            }
            val series=state.awaySeries
            if(series==null || series.points.isEmpty())Label(if(state.busy)R.string.common_loading else R.string.trends_empty)
            else {
                val from=maxOf(Instant.parse(series.from),Instant.parse(active.startedAt))
                val to=Instant.parse(series.to)
                if(from>=to || to<now.minusSeconds(300))SmallLabel(R.string.trends_gap_label)
                else {
                    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                        SmallLabel(R.string.away_detail_chart_title)
                        SmallLabel(R.string.away_detail_chart_window,chartTime(utc(from)),chartTime(series.to))
                    }
                    ClimatePlot(series.copy(from=utc(from),points=series.points.filter{Instant.parse(it.at)>=from}),state.settings?.settings,emptyList(),mini=true)
                }
            }
            HorizontalDivider()
            SmallLabel(R.string.home_last_command)
            Text(commandText(status?.acKnowledge?.lastCommand),style=MaterialTheme.typography.titleMedium)
            status?.acKnowledge?.lastCommandAt?.let{Text(localTime(it),style=MaterialTheme.typography.bodySmall)}
            SmallLabel(R.string.home_running_unknown)
            SmallLabel(R.string.away_detail_no_auto_off)
        }
        if(active!=null) {
            if(state.command?.result==CommonCommandResult.outcome_unknown || state.unresolvedCommands>0)
                Action(R.string.common_check_result,state.connected&&!state.busy,onClick=onResult)
            else Action(R.string.away_detail_action_off,enabled,filled=true,onClick=onOff)
        }
        TextButton(onClose,Modifier.align(Alignment.CenterHorizontally)){Label(R.string.away_detail_action_dismiss)}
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
                if(night.points.any{it.temperatureC.gap})SmallLabel(R.string.trends_gap_label)
            }
        }
        Text(stringResource(R.string.morning_title),style=MaterialTheme.typography.titleMedium)
        val ratings=listOf(FeedbackRequestRating.hot,FeedbackRequestRating.comfortable,FeedbackRequestRating.cold)
        Segments(listOf(R.string.morning_hot,R.string.morning_comfortable,R.string.morning_cold),ratings.indexOf(rating)){rating=ratings[it]}
        OutlinedTextField(time,{time=it},label={Label(R.string.morning_log_time)},modifier=Modifier.fillMaxWidth(),singleLine=true,isError=time.isNotBlank()&&observed==null)
        OutlinedTextField(note,{if(it.length<=500)note=it},label={Label(R.string.morning_log_note)},modifier=Modifier.fillMaxWidth(),minLines=3)
        Action(R.string.common_save,rating!=null&&!state.busy&&(time.isBlank()||observed!=null),filled=true){rating?.let{onSave(it,observed,note.takeIf{it.isNotBlank()})}}
        Action(R.string.common_close,onClick=onClose)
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

@Composable fun MeasurementTime(measured:String?) {
    SmallLabel(measurementLabel(measured),localTime(measured))
}
