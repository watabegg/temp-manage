@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.roomclimate.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Instant
import kotlin.math.sin

private val demoNow=Instant.parse("2026-12-15T12:00:00Z")
@Composable private fun sampleState(): ClimateState {
    val context=LocalContext.current
    return remember {
        val events=context.assets.open("preview-events.json").bufferedReader().use{Wire.decodeFromString<EventsResponse>(it.readText())}
        val status=context.assets.open("preview-status.json").bufferedReader().use{Wire.decodeFromString<Status>(it.readText())}
        val points=(0 until 360).map {i->
            val t=21.3+sin((i-359)*.03)*1.2+i/359.0*1.1;val gap=i in 75..99
            SeriesBucket(utc(demoNow.minusSeconds((360-i)*60L)),
                SeriesTemperatureAggregate(if(gap)null else t-.1,if(gap)null else t+.1,if(gap)null else t,if(gap)0 else 1,gap),
                SeriesHumidityAggregate(if(gap)null else 44.0,if(gap)null else 50.0,if(gap)null else 48.0,if(gap)0 else 1,gap),
                SeriesOutdoorAggregate(7.0,8.0,7.5,1,false))
        }
        ClimateState(status=status,settings=SettingsResponse("preview_settings",1,2,defaultSettings()),connected=true,
            events=events.items,updatedAt=utc(demoNow),seriesUpdatedAt=utc(demoNow),series=SeriesResponse("preview_series",utc(demoNow.minusSeconds(21600)),utc(demoNow),SeriesResponseResolution.`1m`,points))
    }
}
@Composable private fun PreviewFrame(screen: Screen=Screen.Home,dark: Boolean=false,content: @Composable ()->Unit) {
    RoomClimateTheme(dark=dark) {
        Scaffold(topBar={TopAppBar(title={AppTitle(screen)},actions={if(screen==Screen.Home)IconButton({}){Glyph(ClimateGlyph.More)};if(screen!=Screen.Setup)IconButton({}){Glyph(ClimateGlyph.Refresh)}})},
            bottomBar={Column{if(screen in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings))NavigationBar(containerColor=MaterialTheme.colorScheme.surfaceContainer){
                listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings).forEach{destination->NavigationBarItem(screen==destination,{},icon={NavGlyph(destination)},label={Text(stringResource(if(destination==Screen.Home)R.string.nav_home else when(destination){Screen.Trend->R.string.nav_trends;Screen.History->R.string.nav_history;else->R.string.nav_settings}))})}
            }}}){padding->Column(Modifier.fillMaxSize().padding(padding).then(if(screen==Screen.History)Modifier else Modifier.verticalScroll(rememberScrollState()))){content()}}
    }
}
@Composable private fun PreviewHome(state: ClimateState,dark: Boolean=false,at: Instant=demoNow) {
    PreviewFrame(dark=dark){
        if(!state.connected)Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Banner(stringResource(R.string.strip_offline,localTime(state.updatedAt)))}
        if(state.uncertainMutation)Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Banner(stringResource(R.string.error_outcome_unknown))}
        HomeContent(state,true,true,at,state.connected, {},{},{},{},{},{})}
}
@Preview(name="Home",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonHomePreview(){PreviewHome(sampleState())}
@Preview(name="Home large",widthDp=412,heightDp=915,fontScale=1.5f,locale="ja") @Composable fun CarbonLargePreview(){PreviewHome(sampleState())}
@Preview(name="Offline",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonOfflinePreview(){PreviewHome(sampleState().copy(connected=false))}
@Preview(name="Stale",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonStalePreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(sensor=s.status.sensor!!.copy(fetchedAt=utc(demoNow.minusSeconds(720))))))}
@Preview(name="Paused",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonPausedPreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(control=s.status.control.copy(paused=true))))}
@Preview(name="Away",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonAwayPreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(presence=s.status.presence.copy(observedState=CommonPresence.away),automationPermission=PresencePermission(false,null,null,null))))}
@Preview(name="Sleep dark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSleepPreview(){
    val at=Instant.parse("2026-12-14T16:20:00Z")
    val s=sampleState();val shift=java.time.Duration.between(demoNow,at)
    fun shifted(value: String)=utc(Instant.parse(value).plus(shift))
    val status=s.status!!
    val permission=status.automationPermission.copy(basis=PresencePermissionBasis.sleep,expiresAt=utc(sleepWindow(at,"00:00","08:00")!!.wakesAt.plusSeconds(3600)))
    val series=s.series!!.copy(from=shifted(s.series.from),to=shifted(s.series.to),points=s.series.points.map{it.copy(at=shifted(it.at))})
    PreviewHome(s.copy(status=status.copy(sensor=status.sensor!!.copy(fetchedAt=utc(at.minusSeconds(60))),automationPermission=permission,presence=status.presence.copy(lastEvidence=status.presence.lastEvidence!!.copy(observedAt="2026-12-14T14:40:00Z"))),series=series),dark=true,at=at)
}
@Preview(name="Unknown",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonUnknownPreview(){PreviewHome(sampleState().copy(uncertainMutation=true,unresolvedCommands=1))}
@Preview(name="Trends",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonTrendPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(s,6){}}}
@Preview(name="Settings",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSettingsPreview(){val s=sampleState();PreviewFrame(Screen.Settings){SettingsOverview(s,LocalConfig(latitude=36.0,longitude=138.0),{},{},{},true)}}
@Preview(name="Morning",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonMorningPreview(){val s=sampleRange(sampleState(),24);PreviewFrame(Screen.Morning){MorningContent(s,demoNow,{_,_,_->},{})}}
@Preview(name="Diagnostics",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonDiagnosticsPreview(){val s=sampleState();PreviewFrame(Screen.Diagnostics){DiagnosticsContent(s,LocalConfig(),0,true,true,{},{})}}
@Preview(name="Away detail",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonAwayDetailPreview(){val s=sampleState();val away=s.copy(status=s.status!!.copy(presence=s.status.presence.copy(observedState=CommonPresence.away,lastEvidence=s.status.presence.lastEvidence!!.copy(presence=CommonPresence.away,observedAt=utc(demoNow.minusSeconds(3600)))),automationPermission=PresencePermission(false,null,null,null)));PreviewFrame(Screen.Away){AwayContent(away,null,true,{},{},{})}}
@Preview(name="Setup",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSetupPreview(){PreviewFrame(Screen.Setup){SetupProgress(3);CarbonComfortPreviewContent()}}

@Preview(name="History",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonHistoryPreview(){val s=sampleState();PreviewFrame(Screen.History){HistoryContent(s,{},{},{},demoNow)}}
@Preview(name="Trends 24h",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonDayPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(sampleRange(s,24),24){}}}
@Preview(name="Trends 7d",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonWeekPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(sampleRange(s,168),168){}}}

private fun sampleRange(state: ClimateState,hours: Int): ClimateState {
    val minutes=if(hours>24)60 else 15
    val count=hours*60/minutes
    val points=(0 until count).map{i->
        val t=21.5+sin(i*.3);val gap=i in count/3..count/3+2
        SeriesBucket(utc(demoNow.minusSeconds((count-i)*minutes*60L)),
            SeriesTemperatureAggregate(if(gap)null else t-.8,if(gap)null else t+.8,if(gap)null else t,if(gap)0 else minutes.toLong(),gap),
            SeriesHumidityAggregate(if(gap)null else 44.0,if(gap)null else 55.0,if(gap)null else 49.0,if(gap)0 else minutes.toLong(),gap),
            SeriesOutdoorAggregate(4.0,10.0,7.0,1,false))
    }
    return state.copy(series=SeriesResponse("preview_range",utc(demoNow.minusSeconds(hours*3600L)),utc(demoNow),if(hours>24)SeriesResponseResolution.`1h` else SeriesResponseResolution.`15m`,points))
}

@Composable private fun CarbonComfortPreviewContent(){
    Section(R.string.setup_comfort_heading){
        Segments(listOf(R.string.season_heat,R.string.season_cool),0){}
        BandControl(R.string.setup_band_day_label,"20","24",true){_,_->}
        BandControl(R.string.setup_band_sleep_label,"20","23",true){_,_->}
        Row(horizontalArrangement=Arrangement.spacedBy(12.dp)){
            OutlinedTextField("00:00",{},label={Label(R.string.setup_bedtime_label)},modifier=Modifier.weight(1f))
            OutlinedTextField("08:00",{},label={Label(R.string.setup_waketime_label)},modifier=Modifier.weight(1f))
        }
        Toggle(R.string.settings_sleep_extend_label,true){}
        SmallLabel(R.string.settings_sleep_extend_sub)
        KeyValue(R.string.setup_initial_mode_label,stringResource(R.string.settings_mode_monitor))
        Action(R.string.setup_start_monitor,filled=true){}
    }
}
