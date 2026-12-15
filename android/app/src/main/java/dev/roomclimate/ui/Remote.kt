package dev.roomclimate.ui

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.data.*
import java.time.Duration
import java.time.Instant

fun staleMinutes(sensor: SensorReading?, now: Instant): Long? = sensor?.let {
    Duration.between(Instant.parse(it.measuredAt ?: it.fetchedAt),now).toMinutes().takeIf { minutes -> minutes>=15 }
}

enum class Warning(val label:Int,val target:Screen) {
    Auth(R.string.auth_required,Screen.Connection),
    Sensor(R.string.check_sensor,Screen.Diagnostics),
    Server(R.string.check_server,Screen.Connection),
    Location(R.string.check_location,Screen.Permissions),
    Notifications(R.string.check_notifications,Screen.Permissions)
}

fun warning(state:ClimateState,now:Instant,locationLost:Boolean,notificationsLost:Boolean) = when {
    state.authRequired -> Warning.Auth
    state.status!=null && state.status.sensor==null && (state.missingSince ?: state.updatedAt)?.let {
        Duration.between(Instant.parse(it),now).toMinutes()>=15
    }==true -> Warning.Sensor
    staleMinutes(state.status?.sensor,now)!=null -> Warning.Sensor
    state.connectionFailures>=2 -> Warning.Server
    locationLost -> Warning.Location
    notificationsLost -> Warning.Notifications
    else -> null
}

@Composable fun WarningStrip(warning: Warning,open:(Screen)->Unit) {
    val colors=MaterialTheme.colorScheme
    Surface(onClick={open(warning.target)},modifier=Modifier.semantics { liveRegion=LiveRegionMode.Polite },color=colors.tertiaryContainer,contentColor=colors.onTertiaryContainer) {
        Row(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=9.dp),verticalAlignment=Alignment.CenterVertically,
            horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            Glyph(ClimateGlyph.Error,Modifier.size(18.dp))
            Text(stringResource(warning.label),Modifier.weight(1f),style=MaterialTheme.typography.bodyMedium)
            Glyph(ClimateGlyph.Next,Modifier.size(18.dp))
        }
    }
}

@Composable fun HomeScreen(vm:ClimateViewModel,state:ClimateState,now:Instant) {
    val reset by vm.remoteFeedback.resetEdits.collectAsStateWithLifecycle()
    val pending by vm.sending.collectAsStateWithLifecycle()
    val rejection by vm.remoteFeedback.rejection.collectAsStateWithLifecycle()
    val serverNow=vm.repository.serverNow()
    HomeContent(state,now,canSendManual(state,false,serverNow),canSendManual(state,true,serverNow),
        pending!=null,rejection,vm::send,vm::adjust,{vm.session(if(it)"resume" else "pause")},{vm.open(Screen.Mode)},reset,pending)
}

@Composable fun HomeContent(state:ClimateState,now:Instant,enabled:Boolean,onEnabled:Boolean,
    sending:Boolean,rejection:String?,send:(DesiredAcState)->Unit,adjust:(DesiredAcState)->Unit,
    automate:(Boolean)->Unit,settings:()->Unit,reset:Int=0,pending:DesiredAcState?=null) {
    val sensor=state.status?.sensor
    val control=state.status?.control
    val last=state.lastAccepted()
    val running=last?.power==DesiredAcStatePower.on
    val season=state.settings?.settings?.season ?: CommonSeason.heat
    val initial=last?.takeIf{it.power==DesiredAcStatePower.on}?.mode ?: season
    var mode by remember(last,season,reset) { mutableStateOf(initial) }
    var temperature by remember(last,season,reset) {
        mutableDoubleStateOf(Math.round(last?.takeIf{it.mode==initial}?.setpointC ?: if(initial==CommonSeason.heat)22.0 else 27.0).toDouble().coerceIn(AC_MIN_C,AC_MAX_C))
    }
    fun desired()=DesiredAcState(DesiredAcStatePower.on,mode,temperature,DesiredAcStateFan.auto)
    val editable=!sending && if(running)onEnabled else !state.busy && state.settings!=null
    val colors=MaterialTheme.colorScheme
    val type=MaterialTheme.typography
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=20.dp),verticalArrangement=Arrangement.spacedBy(20.dp)) {
        Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.SpaceBetween) {
            Column {
                SmallLabel(R.string.trends_indoor_label)
                Text(sensor?.let{number(it.temperatureC)+"℃"} ?: "—",style=type.displayMedium)
                staleMinutes(sensor,now)?.let{SmallLabel(R.string.minutes_ago,it)}
            }
            Column(horizontalAlignment=Alignment.End) {
                SmallLabel(R.string.home_humidity_label)
                Text(sensor?.let{number(it.relativeHumidityPct)+"%"} ?: "—",style=type.headlineLarge,color=humidityColor())
            }
        }
        Surface(shape=MaterialTheme.shapes.large,color=colors.surfaceContainerLowest,border=BorderStroke(1.dp,colors.outlineVariant)) {
            Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(16.dp)) {
                Column(Modifier.semantics { liveRegion=LiveRegionMode.Polite }) {
                    Text(when {
                        last==null -> "—"
                        running -> stringResource(R.string.running,commandText(last))
                        else -> stringResource(R.string.stopped)
                    },style=type.titleMedium,color=if(running)colors.primary else colors.onSurface)
                    rejection?.let { Text(it.substringBefore("。").take(36),color=colors.error,style=type.bodyMedium,maxLines=1,overflow=TextOverflow.Ellipsis) }
                }
                Segments(listOf(R.string.season_heat,R.string.season_cool),if(mode==CommonSeason.heat)0 else 1,enabled=editable) {
                    val next=if(it==0)CommonSeason.heat else CommonSeason.cool
                    if(next!=mode) {
                        mode=next
                        temperature=if(next==CommonSeason.heat)22.0 else 27.0
                        if(running)send(desired())
                    }
                }
                Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.SpaceBetween) {
                    fun step(delta:Double) {
                        temperature=(temperature+delta).coerceIn(AC_MIN_C,AC_MAX_C)
                        if(running)adjust(desired())
                    }
                    StepButton("−",R.string.lower,editable && temperature>AC_MIN_C){step(-AC_STEP_C)}
                    Text(number(temperature)+"℃",style=type.headlineLarge,fontSize=32.sp,lineHeight=40.sp)
                    StepButton("＋",R.string.raise,editable && temperature<AC_MAX_C){step(AC_STEP_C)}
                }
                val progress=stringResource(R.string.history_command_issuing)
                val action=when {
                    pending?.power==DesiredAcStatePower.off || (pending==null && running) -> R.string.stop_ac
                    (pending?.mode ?: mode)==CommonSeason.heat -> R.string.start_heat
                    else -> R.string.start_cool
                }
                Button({send(if(running)desired().copy(power=DesiredAcStatePower.off) else desired())},
                    enabled=!sending && if(running)enabled else onEnabled,
                    modifier=Modifier.fillMaxWidth().heightIn(min=56.dp).semantics {
                        if(sending)stateDescription=progress
                    },shape=MaterialTheme.shapes.medium) {
                    if(sending) {
                        CircularProgressIndicator(Modifier.size(24.dp).clearAndSetSemantics {},strokeWidth=2.dp)
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(stringResource(action),style=type.titleMedium)
                }
            }
        }
        if(control?.mode==CommonMode.auto && control.actuationArmed) {
            Column {
                Toggle(R.string.auto_manage,!control.paused,enabled && !sending,automate)
                state.settings?.settings?.let {
                    val band=comfortBand(it,now)
                    Text(stringResource(if(control.paused)R.string.paused_band else R.string.keep_band,number(band.minC),number(band.maxC)),color=colors.onSurfaceVariant,style=type.bodyMedium)
                }
            }
        } else if(control!=null) SettingsRow(R.string.setup_auto,onClick=settings)
    }
}

@Composable private fun StepButton(symbol:String,label:Int,enabled:Boolean,step:()->Unit) {
    val description=stringResource(label)
    FilledTonalIconButton(step,Modifier.size(56.dp).clearAndSetSemantics {
        contentDescription=description
        role=Role.Button
        if(!enabled)disabled()
        onClick { if(enabled)step();enabled }
    },enabled=enabled) { Text(symbol,fontSize=26.sp) }
}
// The AC accepts whole degrees only (SwitchBot IR setAll); keep in step with the Workers AC_MIN_C/AC_MAX_C/AC_STEP_C.
private const val AC_MIN_C=16.0
private const val AC_MAX_C=32.0
private const val AC_STEP_C=1.0
