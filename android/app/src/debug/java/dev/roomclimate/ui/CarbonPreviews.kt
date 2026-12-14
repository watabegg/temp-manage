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
            events=events.items,trend=TrendEvents(events.items,false),updatedAt=utc(demoNow),seriesUpdatedAt=utc(demoNow),series=SeriesResponse("preview_series",utc(demoNow.minusSeconds(21600)),utc(demoNow),SeriesResponseResolution.`1m`,points))
    }
}
@Composable private fun PreviewFrame(screen: Screen=Screen.Home,dark: Boolean=false,step:Int=0,content: @Composable ()->Unit) {
    RoomClimateTheme(dark=dark) {
        Scaffold(topBar={TopAppBar(title={AppTitle(screen)},navigationIcon={
                if(screen !in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings) && (screen!=Screen.Setup || step>0))
                    GlyphButton(R.string.common_back,ClimateGlyph.Back){}
            },actions={if(screen==Screen.Setup)Label(R.string.setup_step_meta,step+1,4,modifier=Modifier.padding(end=20.dp));if(screen==Screen.Home)IconButton({}){Glyph(ClimateGlyph.More)};if(screen in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Away))IconButton({}){Glyph(ClimateGlyph.Refresh)}})},
            bottomBar={Column{if(screen in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings))NavigationBar(containerColor=MaterialTheme.colorScheme.surfaceContainer){
                listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings).forEach{destination->NavigationBarItem(screen==destination,{},icon={NavGlyph(destination)},label={Text(stringResource(if(destination==Screen.Home)R.string.nav_home else when(destination){Screen.Trend->R.string.nav_trends;Screen.History->R.string.nav_history;else->R.string.nav_settings}))})}
            }}}){padding->Column(Modifier.fillMaxSize().padding(padding).then(if(screen in listOf(Screen.History,Screen.Setup,Screen.Diagnostics,Screen.Away))Modifier else Modifier.verticalScroll(rememberScrollState()))){content()}}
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
@Preview(name="Sleep dark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSleepPreview(){SleepExample(true)}
@Composable private fun SleepExample(dark:Boolean){
    val at=Instant.parse("2026-12-14T16:20:00Z")
    val s=sampleState();val shift=java.time.Duration.between(demoNow,at)
    fun shifted(value: String)=utc(Instant.parse(value).plus(shift))
    val status=s.status!!
    val permission=status.automationPermission.copy(basis=PresencePermissionBasis.sleep,expiresAt=utc(sleepWindow(at,"00:00","08:00")!!.wakesAt.plusSeconds(3600)))
    val series=s.series!!.copy(from=shifted(s.series.from),to=shifted(s.series.to),points=s.series.points.map{it.copy(at=shifted(it.at))})
    PreviewHome(s.copy(status=status.copy(sensor=status.sensor!!.copy(fetchedAt=utc(at.minusSeconds(60))),automationPermission=permission,presence=status.presence.copy(lastEvidence=status.presence.lastEvidence!!.copy(observedAt="2026-12-14T14:40:00Z"))),series=series),dark=dark,at=at)
}
@Preview(name="Unknown",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonUnknownPreview(){PreviewHome(sampleState().copy(uncertainMutation=true,unresolvedCommands=1))}
@Preview(name="Trends",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonTrendPreview(){val s=sampleState();PreviewFrame(Screen.Trend){TrendContent(s,6){}}}
@Preview(name="Settings",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSettingsPreview(){val s=sampleState();PreviewFrame(Screen.Settings){SettingsOverview(s,LocalConfig(latitude=36.0,longitude=138.0),true,true,{})}}
@Preview(name="Morning",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonMorningPreview(){val s=sampleRange(sampleState(),24);PreviewFrame(Screen.Morning){MorningContent(s,demoNow,{_,_,_->},{})}}
@Preview(name="Diagnostics",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonDiagnosticsPreview(){val s=sampleState();PreviewFrame(Screen.Diagnostics){DiagnosticsContent(s,LocalConfig(),0,true,true,{})}}
@Preview(name="Away detail",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonAwayDetailPreview(){val s=sampleState();val away=s.copy(status=s.status!!.copy(presence=s.status.presence.copy(observedState=CommonPresence.away,awayEpisode=PresenceStateAwayEpisode("away_1",utc(demoNow.minusSeconds(3600))),lastEvidence=s.status.presence.lastEvidence!!.copy(presence=CommonPresence.away,observedAt=utc(demoNow.minusSeconds(3600)))),automationPermission=PresencePermission(false,null,null,null)));PreviewFrame(Screen.Away){AwayContent(away.copy(awaySeries=away.series),"away_1",demoNow,true,{},{},{})}}
@Preview(name="Setup",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSetupPreview(){PreviewFrame(Screen.Setup,step=3){SettingsEditor(sampleState(),Screen.Setup,{}){_,_->}}}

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

@Preview(name="Connection",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonConnectionPreview(){PreviewFrame(Screen.Setup){SetupStage(0,false,{}){ConnectionContent(ClimateState(),LocalConfig()){_,_,_->}}}}
@Preview(name="MapRetry",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonMapRetryPreview(){PreviewFrame(Screen.Setup,step=1){SetupStage(1,false,{}){HomeMapEditor(LocalConfig(),null,{}){_,_,_->}}}}
@Preview(name="Permissions",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonPermissionsPreview(){PreviewFrame(Screen.Setup,step=2){SetupStage(2,false,{}){PermissionContent(true,false,false,true,{},{},{},{})}}}
@Preview(name="Comfort",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonComfortPreview(){PreviewFrame(Screen.Comfort){SettingsEditor(sampleState(),Screen.Comfort,{}){_,_->}}}
@Preview(name="SleepEdit",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSleepEditPreview(){PreviewFrame(Screen.Sleep){SettingsEditor(sampleState(),Screen.Sleep,{}){_,_->}}}
@Preview(name="Mode",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonModePreview(){PreviewFrame(Screen.Mode){ModeEditor(sampleState(),true){_,_->}}}
@Preview(name="Weather",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonWeatherPreview(){PreviewFrame(Screen.Weather){WeatherEditor(LocalConfig(latitude=36.0,longitude=138.0),sampleState()){} }}
@Preview(name="Data",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonDataPreview(){PreviewFrame(Screen.Data){DataEditor(true,{},{})}}
@Preview(name="HomeDark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonHomeDarkPreview(){PreviewHome(sampleState(),true)}
@Preview(name="SleepLight",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSleepLightPreview(){SleepExample(false)}
@Preview(name="SettingsDark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonSettingsDarkPreview(){PreviewFrame(Screen.Settings,true){SettingsOverview(sampleState(),LocalConfig(),false,false,{})}}
@Preview(name="TrendsDark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonTrendsDarkPreview(){PreviewFrame(Screen.Trend,true){TrendContent(sampleState(),6){}}}
@Preview(name="HistoryDark",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonHistoryDarkPreview(){PreviewFrame(Screen.History,true){HistoryContent(sampleState(),{},{},{},demoNow)}}
@Preview(name="Small",widthDp=320,heightDp=640,locale="ja") @Composable fun CarbonSmallPreview(){PreviewHome(sampleState())}
@Preview(name="Missing",widthDp=412,heightDp=915,locale="ja") @Composable fun CarbonMissingPreview(){PreviewFrame{HomeContent(sampleState(),false,true,demoNow,true,{},{},{},{},{},{})}}
