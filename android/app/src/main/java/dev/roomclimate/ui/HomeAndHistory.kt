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

@Composable fun HomeScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig,now: Instant,healthy: Boolean,onOff: ()->Unit,onPause: ()->Unit) {
    HomeContent(state,cfg.homeConfigured,healthy,now,manualEnabled(state,vm),onOff,onPause,
        {vm.open(Screen.Trend)},{vm.open(Screen.History)},{vm.reconcile()},{vm.open(Screen.Settings)})
}
@Composable fun HomeContent(state: ClimateState,configured: Boolean,healthy: Boolean,now: Instant,manualEnabled: Boolean,
    onOff: ()->Unit,onPause: ()->Unit,onTrend: ()->Unit,onHistory: ()->Unit,onResult: ()->Unit,onSettings: ()->Unit) {
    val status=state.status
    val view=homePresentation(state,configured,healthy,now)
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        if(view.staleSensor && status?.sensor!=null)Banner(stringResource(R.string.strip_sensor_stale,sensorAgeMinutes(status.sensor.fetchedAt,now)),true)
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
            SmallLabel(R.string.home_indoor_label)
            Text(sensorAgeText(status?.sensor?.fetchedAt,now,view.cached),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
            val readingColor=if(view.cached||view.staleSensor)MaterialTheme.colorScheme.onSurface.copy(alpha=.5f)else MaterialTheme.colorScheme.onSurface
            Row(verticalAlignment=Alignment.Bottom) {
                Text(number(status?.sensor?.temperatureC),style=MaterialTheme.typography.displayMedium,color=readingColor)
                Text(stringResource(R.string.common_unit_celsius),style=MaterialTheme.typography.titleMedium,color=readingColor,modifier=Modifier.padding(bottom=6.dp))
            }
            Row(horizontalArrangement=Arrangement.spacedBy(20.dp)) {
                Reading(R.string.home_humidity_label,number(status?.sensor?.relativeHumidityPct),R.string.common_unit_percent,readingColor)
                Reading(R.string.home_outdoor_label,number(status?.weather?.temperatureC),R.string.common_unit_celsius,readingColor)
            }
        }
        Column(Modifier.fillMaxWidth().clickable(onClick=onTrend).semantics { role=Role.Button },verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                state.settings?.settings?.let {settings->comfortBand(settings,now).let{band->SmallLabel(if(sleepWindow(now,settings.sleep.start,settings.sleep.end)!=null)R.string.home_band_sleep else R.string.home_band_day,number(band.minC),number(band.maxC))}}
                SmallLabel(R.string.home_chart_window_6h)
            }
            val series=state.series?.let {sixHourSeries(it)}
            if(series==null)SmallLabel(R.string.trends_empty)else ClimatePlot(series,state.settings?.settings,state.events,mini=true)
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(3.dp)) {
                SmallLabel(R.string.home_auto_label)
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalAlignment=Alignment.CenterVertically) {
                    val title=when {
                        view.cached && view.expiresAt!=null -> stringResource(R.string.home_auto_as_of,state.updatedAt?.let{chartTime(it)} ?: stringResource(R.string.common_value_unknown))
                        view.expiresAt!=null -> stringResource(view.title,chartTime(view.expiresAt))
                        else -> stringResource(view.title)
                    }
                    Text(title,style=MaterialTheme.typography.titleSmall)
                    view.note?.let{SmallLabel(it)}
                    if(status?.control?.paused==true)SmallLabel(if(status.control.pausedUntil==null)R.string.home_auto_paused_until_resume else R.string.home_auto_paused_until,status.control.pausedUntil?.let{chartTime(it)} ?: "")
                }
                val evidence=status?.presence?.lastEvidence
                if(evidence==null)SmallLabel(R.string.home_presence_unknown) else SmallLabel(when(status.presence.observedState) {
                    CommonPresence.home->R.string.home_presence_home
                    CommonPresence.leaving->R.string.home_presence_leaving
                    CommonPresence.away->R.string.home_presence_away
                    else->R.string.home_presence_unknown
                },chartTime(evidence.observedAt))
            }
            if(view.title!=R.string.home_auto_away) {
                if(status?.control?.paused==true)Button(onPause,enabled=manualEnabled,shape=MaterialTheme.shapes.medium,modifier=Modifier.heightIn(min=48.dp)){Label(R.string.home_action_resume)}
                else FilledTonalButton(onPause,enabled=manualEnabled,shape=MaterialTheme.shapes.medium,modifier=Modifier.heightIn(min=48.dp)){Label(R.string.home_action_pause)}
            }
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(3.dp)) {
                SmallLabel(R.string.home_last_command)
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp),verticalAlignment=Alignment.CenterVertically) {
                    Text(commandText(status?.acKnowledge?.lastCommand),style=MaterialTheme.typography.titleSmall)
                    status?.acKnowledge?.lastCommandAt?.let{Text(chartTime(it),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
                }
                SmallLabel(R.string.home_running_unknown)
            }
            if(view.uncertain)TextButton(onResult,enabled=state.connected&&!state.busy){Label(R.string.common_check_result)}
            else OutlinedButton(onOff,enabled=manualEnabled,shape=MaterialTheme.shapes.medium,modifier=Modifier.heightIn(min=48.dp)){Label(R.string.home_action_off)}
        }
        HorizontalDivider()
        if(!state.connected)SmallLabel(R.string.home_offline_foot)
        if(!healthy || !configured)TextButton(onSettings){Label(R.string.common_open_settings)}
        Column {
            Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
                SmallLabel(R.string.home_recent_title)
                TextButton(onHistory,contentPadding=PaddingValues(0.dp)){Label(R.string.home_recent_all);Glyph(ClimateGlyph.Next,Modifier.size(16.dp))}
            }
            val recent=recentEvents(state.events)
            if(recent.isEmpty())SmallLabel(R.string.home_recent_empty)
            recent.forEach {event->EventRow(event,compact=true,onClick=onHistory);HorizontalDivider()}
        }
    }
}
fun sensorAgeMinutes(fetchedAt: String,now: Instant) = (java.time.Duration.between(Instant.parse(fetchedAt),now).seconds.coerceAtLeast(0)/60).toString()
@Composable fun sensorAgeText(fetchedAt: String?,now: Instant,cached: Boolean): String = when {
    fetchedAt==null -> stringResource(R.string.home_age_never)
    cached -> stringResource(R.string.home_age_at_time,chartTime(fetchedAt))
    sensorAgeMinutes(fetchedAt,now)=="0" -> stringResource(R.string.home_age_just_now)
    else -> stringResource(R.string.home_age_minutes,sensorAgeMinutes(fetchedAt,now))
}
fun sixHourSeries(series: SeriesResponse): SeriesResponse {
    val from=Instant.parse(series.to).minusSeconds(6*3600)
    return series.copy(from=utc(maxOf(Instant.parse(series.from),from)),points=series.points.filter{Instant.parse(it.at)>=from})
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
    HistoryContent(state,{vm.selectedEvent.value=it;vm.open(Screen.Detail)},{vm.events(true)},{vm.reconcile(it)},now)
}
@Composable fun HistoryContent(state: ClimateState,onEvent: (EventsItem)->Unit,onMore: ()->Unit,onResult: (String)->Unit,now: Instant=Instant.now()) {
    var filter by remember{mutableIntStateOf(0)}
    val tabs=listOf(R.string.history_filter_all,R.string.history_filter_commands,R.string.history_filter_holds,R.string.history_filter_notifications)
    val filtered=historyEvents(state.events,filter)
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal=20.dp,vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            tabs.forEachIndexed {i,key->FilterChip(filter==i,{filter=i},label={Label(key)},shape=MaterialTheme.shapes.small)}
        }
        if(filtered.isEmpty())Text(stringResource(R.string.history_empty),Modifier.padding(20.dp))
        LazyColumn {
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
}
fun eventTime(event: EventsItem) = when(event){is EventsItem.Command->event.data.preparedAt;is EventsItem.Decision->event.data.at;is EventsItem.Notification->event.data.createdAt}
@Composable fun eventTitle(event: EventsItem): String = when(event) {
    is EventsItem.Command -> if(event.data.desiredState.power==DesiredAcStatePower.off && event.data.source==CommandRecordSource.manual)stringResource(R.string.command_off_manual)else commandText(event.data.desiredState)
    is EventsItem.Decision -> stringResource(if(event.data.action==EventsDecisionAction.hold)R.string.history_item_hold else R.string.events_decision)
    is EventsItem.Notification -> stringResource(when(event.data.kind){EventsNotificationKind.away_reminder->R.string.history_item_away_hour;EventsNotificationKind.test->R.string.setup_perm_test_notif;else->R.string.notification_connection})
}
@Composable fun eventReason(event: EventsItem): String = when(event) {
    is EventsItem.Command -> stringResource(when {
        event.data.result==CommonCommandResult.outcome_unknown -> R.string.history_reason_outcome_unknown
        event.data.source==CommandRecordSource.manual && event.data.desiredState.power==DesiredAcStatePower.off -> R.string.history_reason_manual_off_home
        event.data.source==CommandRecordSource.manual -> R.string.history_reason_manual_set
        else -> R.string.command_automatic
    })
    is EventsItem.Decision -> stringResource(reasonLabel(event.data.reasonCode.name))
    is EventsItem.Notification -> stringResource(notificationResult(event.data.status,event.data.ackAt))
}
@Composable fun EventRow(event: EventsItem,compact: Boolean=false,onClick: ()->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=if(compact)48.dp else 64.dp).clickable(onClick=onClick).padding(vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=if(compact)Alignment.CenterVertically else Alignment.Top) {
        Text(chartTime(eventTime(event)),Modifier.widthIn(min=40.dp),maxLines=1,softWrap=false,style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(3.dp)) {
            Text(eventTitle(event),style=MaterialTheme.typography.bodyMedium)
            if(!compact)Text(eventReason(event),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val unconfirmed=event is EventsItem.Command && event.data.result==CommonCommandResult.outcome_unknown
        val badge=when(event) {
            is EventsItem.Command -> resultText(event.data.result)
            is EventsItem.Decision -> stringResource(if(event.data.action==EventsDecisionAction.hold)R.string.history_badge_hold else R.string.history_badge_unconfirmed)
            is EventsItem.Notification -> stringResource(when(event.data.status){EventsNotificationStatus.failed->R.string.history_badge_failed;EventsNotificationStatus.acknowledged->if(event.data.ackAt!=null)R.string.history_badge_notified else R.string.history_badge_unconfirmed;else->R.string.history_badge_unconfirmed})
        }
        Text(badge,Modifier.background(if(unconfirmed)MaterialTheme.colorScheme.tertiaryContainer else MaterialTheme.colorScheme.surfaceContainer,MaterialTheme.shapes.extraSmall).padding(horizontal=8.dp,vertical=2.dp),style=MaterialTheme.typography.labelSmall,color=if(unconfirmed)MaterialTheme.colorScheme.onTertiaryContainer else MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
@Composable fun EventSummary(event: EventsItem,showTime: Boolean=true) {
    if(showTime)Text(localTime(eventTime(event)),style=MaterialTheme.typography.bodySmall)
    Text(eventTitle(event),style=MaterialTheme.typography.titleSmall)
    Text(eventReason(event),style=MaterialTheme.typography.bodyMedium)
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
    Column(Modifier.padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(16.dp)) {
        val status=state.status
        val evidence=status?.presence?.lastEvidence
        if(status?.presence?.observedState==CommonPresence.home)Label(R.string.away_detail_returned)
        else if(evidence!=null)SmallLabel(R.string.away_detail_since,chartTime(evidence.observedAt))
        else SmallLabel(R.string.home_presence_unknown)
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
            Row(verticalAlignment=Alignment.Bottom){Text(number(status?.sensor?.temperatureC),style=MaterialTheme.typography.displayMedium);Label(R.string.common_unit_celsius)}
            Reading(R.string.home_humidity_label,number(status?.sensor?.relativeHumidityPct),R.string.common_unit_percent,MaterialTheme.colorScheme.onSurface)
            Reading(R.string.home_outdoor_label,number(status?.weather?.temperatureC),R.string.common_unit_celsius,MaterialTheme.colorScheme.onSurface)
        }
        SmallLabel(R.string.away_detail_chart_title)
        state.series?.let {series->
            val to=Instant.parse(series.to)
            val from=maxOf(Instant.parse(series.from),to.minusSeconds(3600),evidence?.let{Instant.parse(it.observedAt)} ?: Instant.parse(series.from))
            if(from<to)ClimatePlot(series.copy(from=utc(from),points=series.points.filter{Instant.parse(it.at)>=from}),state.settings?.settings,emptyList(),mini=true)
        }
        HorizontalDivider()
        SmallLabel(R.string.home_last_command)
        Text(commandText(status?.acKnowledge?.lastCommand),style=MaterialTheme.typography.titleMedium)
        status?.acKnowledge?.lastCommandAt?.let{if(status.acKnowledge.lastCommand?.power!=DesiredAcStatePower.off)SmallLabel(R.string.away_detail_last_at_no_off,chartTime(it))else Text(chartTime(it),style=MaterialTheme.typography.bodySmall)}
        SmallLabel(R.string.home_running_unknown)
        HorizontalDivider()
        SmallLabel(R.string.away_detail_no_auto_off)
        if(state.command?.result==CommonCommandResult.outcome_unknown || state.unresolvedCommands>0) {
            Label(R.string.error_outcome_unknown)
            Action(R.string.common_check_result,state.connected&&!state.busy,onClick=onResult)
        }else Action(R.string.away_detail_action_off,enabled,filled=true,onClick=onOff)
        if(!state.connected)SmallLabel(R.string.home_offline_foot)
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
        if(!state.connected)SmallLabel(R.string.morning_offline_local)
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
