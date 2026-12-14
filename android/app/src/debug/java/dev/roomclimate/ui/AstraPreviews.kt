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
        Scaffold(topBar={TopAppBar(title={AppTitle(screen)},actions={if(screen==Screen.Home)IconButton({}){Glyph(ClimateGlyph.Note)};IconButton({}){Glyph(ClimateGlyph.Refresh)}})},
            bottomBar={Column{if(screen in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings))NavigationBar(containerColor=MaterialTheme.colorScheme.surfaceContainer){
                listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings).forEach{destination->NavigationBarItem(screen==destination,{},icon={NavGlyph(destination)},label={Text(stringResource(if(destination==Screen.Home)R.string.nav_home else when(destination){Screen.Trend->R.string.nav_trends;Screen.History->R.string.nav_history;else->R.string.nav_settings}))})}
            }}}){padding->Column(Modifier.fillMaxSize().padding(padding).then(if(screen==Screen.History)Modifier else Modifier.verticalScroll(rememberScrollState()))){content()}}
    }
}
@Composable private fun PreviewHome(state: ClimateState,dark: Boolean=false) {
    PreviewFrame(dark=dark){
        if(!state.connected)Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Banner(stringResource(R.string.common_offline_banner,localTime(state.updatedAt)))}
        if(state.uncertainMutation)Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Banner(stringResource(R.string.common_outcome_unknown))}
        HomeContent(state,true,true,demoNow,true,state.connected, {},{},{},{},{},{},{},{})}
}
@Preview(name="Home",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraHomePreview(){PreviewHome(sampleState())}
@Preview(name="Home large",widthDp=412,heightDp=915,fontScale=1.5f,locale="ja") @Composable fun AstraLargePreview(){PreviewHome(sampleState())}
@Preview(name="Offline",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraOfflinePreview(){PreviewHome(sampleState().copy(connected=false))}
@Preview(name="Stale",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraStalePreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(sensor=s.status.sensor!!.copy(fetchedAt=utc(demoNow.minusSeconds(720))))))}
@Preview(name="Paused",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraPausedPreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(control=s.status.control.copy(paused=true))))}
@Preview(name="Away",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraAwayPreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(presence=s.status.presence.copy(observedState=CommonPresence.away),automationPermission=PresencePermission(false,null,null,null))))}
@Preview(name="Sleep dark",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraSleepPreview(){val s=sampleState();PreviewHome(s.copy(status=s.status!!.copy(automationPermission=s.status.automationPermission.copy(basis=PresencePermissionBasis.sleep))),dark=true)}
@Preview(name="Unknown",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraUnknownPreview(){PreviewHome(sampleState().copy(uncertainMutation=true,unresolvedCommands=1))}
@Preview(name="Trends",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraTrendPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(s,6){}}}
@Preview(name="Settings",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraSettingsPreview(){val s=sampleState();PreviewFrame(Screen.Settings){SettingsOverview(s,LocalConfig(),{},{},{})}}
@Preview(name="Morning",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraMorningPreview(){val s=sampleRange(sampleState(),24);PreviewFrame(Screen.Morning){MorningContent(s,demoNow,{_,_,_->},{})}}
@Preview(name="Diagnostics",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraDiagnosticsPreview(){val s=sampleState();PreviewFrame(Screen.Diagnostics){DiagnosticsContent(s,LocalConfig(),0,true,true,{},{})}}
@Preview(name="Away detail",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraAwayDetailPreview(){val s=sampleState();PreviewFrame(Screen.Away){AwayContent(s,null,true,{},{},{})}}
@Preview(name="Setup",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraSetupPreview(){PreviewFrame(Screen.Setup){SetupProgress(5);Section(R.string.onboarding_mode_select_title){ModeChoices(CommonMode.monitor){};Label(R.string.onboarding_mode_confirm)};Box(Modifier.padding(20.dp)){Action(R.string.onboarding_done,filled=true){}}}}

@Preview(name="History",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraHistoryPreview(){val s=sampleState();PreviewFrame(Screen.History){HistoryContent(s,{},{},{})}}
@Preview(name="Trends 24h",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraDayPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(sampleRange(s,24),24){}}}
@Preview(name="Trends 7d",widthDp=412,heightDp=915,locale="ja") @Composable fun AstraWeekPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(sampleRange(s,168),168){}}}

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
