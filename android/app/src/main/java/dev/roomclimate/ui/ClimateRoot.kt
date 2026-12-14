@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
package dev.roomclimate.ui

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.StringRes
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.*
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.*
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.*
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*
import java.time.*
import java.time.format.DateTimeFormatter
import java.util.Locale

fun localTime(value: String?): String = value?.let { runCatching { DateTimeFormatter.ofPattern("M/d H:mm",Locale.JAPAN).withZone(ZoneId.of("Asia/Tokyo")).format(Instant.parse(it)) }.getOrNull() } ?: "--"
fun number(value: Double?): String = value?.let { String.format(Locale.JAPAN,"%.1f",it).removeSuffix(".0") } ?: "--"

@Composable fun Label(@StringRes key: Int,vararg args: Any,modifier: Modifier=Modifier) { Text(stringResource(key,*args),modifier) }
@Composable fun Section(@StringRes title: Int,content: @Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Text(stringResource(title),style=MaterialTheme.typography.titleMedium,color=MaterialTheme.colorScheme.onSurface,modifier=Modifier.semantics { heading() })
        content()
    }
}
@Composable fun Action(@StringRes title: Int,enabled: Boolean=true,filled: Boolean=false,onClick: ()->Unit) {
    if(filled) Button(onClick,Modifier.fillMaxWidth().heightIn(min=48.dp),enabled=enabled,shape=MaterialTheme.shapes.medium){Label(title)}
    else OutlinedButton(onClick,Modifier.fillMaxWidth().heightIn(min=48.dp),enabled=enabled,shape=MaterialTheme.shapes.medium,colors=ButtonDefaults.outlinedButtonColors(contentColor=MaterialTheme.colorScheme.onSurface)){Label(title)}
}
@Composable fun Banner(text: String,error: Boolean=false,onClick: (()->Unit)?=null) {
    val colors=MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().background(if(error)colors.tertiaryContainer else colors.surfaceVariant,MaterialTheme.shapes.medium).padding(horizontal=16.dp,vertical=8.dp)
        .semantics { liveRegion=LiveRegionMode.Polite },verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) {
        WarningGlyph(error)
        Text(text,Modifier.weight(1f),style=MaterialTheme.typography.bodyMedium)
        if(onClick!=null) TextButton(onClick,Modifier.heightIn(min=48.dp)){Label(R.string.common_refresh)}
    }
}
@Composable private fun WarningGlyph(error: Boolean) {
    val color=if(error)MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurfaceVariant
    Canvas(Modifier.size(20.dp)) {
        drawCircle(color,style=androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx()))
        drawLine(color,androidx.compose.ui.geometry.Offset(size.width/2,4.dp.toPx()),androidx.compose.ui.geometry.Offset(size.width/2,11.dp.toPx()),2.dp.toPx())
        drawCircle(color,1.dp.toPx(),androidx.compose.ui.geometry.Offset(size.width/2,15.dp.toPx()))
    }
}
@Composable fun navTitle(screen: Screen): String = stringResource(when(screen) {
    Screen.Home->R.string.app_name; Screen.Trend->R.string.nav_trends;Screen.History->R.string.nav_history;Screen.Settings->R.string.nav_settings
    Screen.Setup->R.string.setup_title;Screen.Diagnostics->R.string.settings_diagnostics_label;Screen.Morning->R.string.settings_morning_log_label;Screen.Away->R.string.away_detail_title
    Screen.Detail->R.string.events_detail;Screen.Connection->R.string.setup_connect_heading;Screen.HomeLocation->R.string.setup_home_heading;Screen.Licenses->R.string.settings_licenses
})
@Composable fun ClimateRoot(vm: ClimateViewModel) {
    val confirmed by vm.state.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val feedbackBusy by vm.feedbackBusy.collectAsStateWithLifecycle()
    val state=confirmed.copy(busy=confirmed.busy||refreshing||feedbackBusy)
    val cfg by vm.config.collectAsStateWithLifecycle()
    val screen by vm.screen.collectAsStateWithLifecycle();val localMessage by vm.localMessage.collectAsStateWithLifecycle()
    val healthy by vm.healthy.collectAsStateWithLifecycle()
    val now by vm.now.collectAsStateWithLifecycle()
    val context=LocalContext.current
    var dialog by remember { mutableStateOf<String?>(null) }
    var moreActions by remember { mutableStateOf(false) }
    var setpoint by rememberSaveable { mutableStateOf("22") }
    val main=screen in listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings)
    BackHandler(!main && screen!=Screen.Setup){vm.back()}
    val manualEnabled=canSendManual(state,false,vm.repository.serverNow())
    val onEnabled=canSendManual(state,true,vm.repository.serverNow())
    Scaffold(containerColor=MaterialTheme.colorScheme.background,
        topBar={ Column {
            TopAppBar(title={AppTitle(screen)},colors=TopAppBarDefaults.topAppBarColors(containerColor=MaterialTheme.colorScheme.surface),navigationIcon={if(!main && screen!=Screen.Setup)GlyphButton(R.string.common_back,ClimateGlyph.Back){vm.back()}},
                actions={if(screen==Screen.Home)Box {
                    GlyphButton(R.string.home_action_change_command,ClimateGlyph.More){moreActions=true}
                    DropdownMenu(moreActions,{moreActions=false}) {
                        DropdownMenuItem(text={Label(R.string.home_action_change_command)},enabled=onEnabled,onClick={moreActions=false;setpoint=number(state.status?.acKnowledge?.lastCommand?.setpointC ?: if(state.settings?.settings?.season==CommonSeason.cool)27.0 else 22.0);dialog="set"})
                        DropdownMenuItem(text={Label(R.string.home_sleep_now_action)},enabled=manualEnabled,onClick={moreActions=false;vm.session("sleep")})
                    }
                };if(screen!=Screen.Setup)GlyphButton(R.string.common_refresh,ClimateGlyph.Refresh,!state.busy){vm.refresh()}})
            if(state.busy){val loadingLabel=stringResource(R.string.common_loading);LinearProgressIndicator(Modifier.fillMaxWidth().semantics{contentDescription=loadingLabel})}
        } },bottomBar={if(main)Column {
            NavigationBar(containerColor=MaterialTheme.colorScheme.surfaceContainer,modifier=Modifier.heightIn(min=80.dp)) {
                listOf(Screen.Home,Screen.Trend,Screen.History,Screen.Settings).forEach { destination ->
                    NavigationBarItem(selected=screen==destination,onClick={vm.open(destination)},icon={NavGlyph(destination)},label={Text(if(destination==Screen.Home)stringResource(R.string.nav_home) else navTitle(destination))})
                }
            }
        }}) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            val banner = when {
                localMessage!=null -> stringResource(localMessage!!)
                state.authRequired -> stringResource(R.string.onboarding_token_invalid)
                state.uncertainMutation -> stringResource(R.string.error_outcome_unknown)
                !state.connected && cfg.baseUrl.isNotEmpty() -> stringResource(R.string.strip_offline,localTime(state.updatedAt))
                state.errorCode!=null -> errorText(state.errorCode!!)
                !healthy && cfg.homeConfigured && screen==Screen.Home -> stringResource(R.string.strip_permission_location)
                else -> null
            }
            if(banner!=null)Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)){Banner(banner,state.errorCode!=null || state.authRequired) {vm.localMessage.value=null;vm.refresh()}}
            state.notice?.let { Label(when(it) {Notice.ACKNOWLEDGED->R.string.request_acknowledged;Notice.REQUEST_QUEUED->R.string.request_queued;Notice.FEEDBACK_SAVED->R.string.morning_saved;Notice.FEEDBACK_LOCAL->R.string.morning_saved_local;Notice.HOME_SAVED->R.string.home_saved;Notice.EXPORTED->R.string.export_done},modifier=Modifier.padding(16.dp).semantics { liveRegion=LiveRegionMode.Polite }) }
            if(screen==Screen.History)HistoryScreen(vm,state) else Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).imePadding()) {
                when(screen) {
                    Screen.Home->HomeScreen(vm,state,cfg,now,healthy,{dialog="off"},{if(state.status?.control?.paused==true)vm.session("resume")else dialog="pause"})
                    Screen.Trend->TrendScreen(vm,state)
                    Screen.Settings->SettingsScreen(vm,state,cfg)
                    Screen.Setup->SetupScreen(vm,state,cfg)
                    Screen.Connection->ConnectionForm(vm,state,cfg)
                    Screen.HomeLocation->HomeLocationForm(vm,cfg)
                    Screen.Diagnostics->DiagnosticsScreen(vm,state,cfg)
                    Screen.Morning->MorningScreen(vm,state)
                    Screen.Away->AwayScreen(vm,state,manualEnabled){dialog="off"}
                    Screen.Detail->DetailScreen(vm)
                    Screen.Licenses->LicensesScreen()
                    else->Unit
                }
                Spacer(Modifier.height(12.dp))
            }
        }
    }
    if(dialog=="off") AlertDialog(onDismissRequest={dialog=null},title={Label(R.string.home_off_dialog_title)},text={Label(R.string.home_off_dialog_note)},
        confirmButton={TextButton({dialog=null;vm.command(DesiredAcStatePower.off)}){Label(R.string.home_off_dialog_confirm)}},dismissButton={TextButton({dialog=null}){Label(R.string.common_cancel)}})
    if(dialog=="pause") ModalBottomSheet(onDismissRequest={dialog=null}) {
        Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
            Label(R.string.home_pause_sheet_title);Label(R.string.home_pause_sheet_note)
            Action(R.string.home_pause_1h){dialog=null;vm.session("pause",until=now.plusSeconds(3600))}
            OutlinedButton({dialog=null;vm.session("pause",until=vm.pauseUntilMorning())},Modifier.fillMaxWidth().heightIn(min=48.dp)){Label(R.string.home_pause_until_wake,state.settings?.settings?.sleep?.end ?: stringResource(R.string.common_value_unknown))}
            Action(R.string.home_pause_until_resume){dialog=null;vm.session("pause")}
        }
    }
    if(dialog=="set") AlertDialog(onDismissRequest={dialog=null},title={Label(R.string.manual_set_title)},text={
        Column {Label(R.string.manual_on_body);OutlinedTextField(setpoint,{setpoint=it},label={Label(R.string.manual_setpoint)},keyboardOptions=androidx.compose.foundation.text.KeyboardOptions(keyboardType=KeyboardType.Decimal))}
    },confirmButton={TextButton({val value=setpoint.toDoubleOrNull();if(value!=null && value in 16.0..30.0 && value*2==kotlin.math.floor(value*2)){dialog=null;vm.command(DesiredAcStatePower.on,value)}else vm.localMessage.value=R.string.error_invalid_request},enabled=onEnabled){Label(R.string.manual_send)}},dismissButton={TextButton({dialog=null}){Label(R.string.common_cancel)}})
}

@Composable fun errorText(code: String) = stringResource(when(code) {
    "invalid_request"->R.string.error_invalid_request;"unauthorized"->R.string.onboarding_token_invalid;"version_conflict"->R.string.settings_version_conflict
    "epoch_mismatch"->R.string.error_epoch_mismatch;"idempotency_conflict"->R.string.error_idempotency_conflict;"command_busy"->R.string.error_command_busy
    "intent_expired"->R.string.error_intent_expired;"presence_required"->R.string.error_presence_required;"rate_limited"->R.string.error_rate_limited
    "dependency_unavailable"->R.string.error_dependency_unavailable;"not_found"->R.string.error_not_found;"automation_not_allowed"->R.string.error_automation_not_allowed
    "push_not_registered"->R.string.error_push_not_registered;else->R.string.connection_failed
})
@Composable fun commandText(command: DesiredAcState?) = if(command==null)stringResource(R.string.home_last_command_none) else when {
    command.power==DesiredAcStatePower.off->stringResource(R.string.command_off)
    command.mode==CommonSeason.heat->stringResource(R.string.command_heat,number(command.setpointC))
    else->stringResource(R.string.command_cool,number(command.setpointC))
}
@Composable fun resultText(result: CommonCommandResult?) = stringResource(when(result){
    CommonCommandResult.api_accepted->R.string.history_badge_sent;CommonCommandResult.outcome_unknown->R.string.history_badge_unconfirmed;CommonCommandResult.failed_definite->R.string.history_badge_failed
    CommonCommandResult.cancelled->R.string.history_command_cancelled;CommonCommandResult.prepared->R.string.history_command_prepared;CommonCommandResult.issuing->R.string.history_command_issuing;null->R.string.common_value_unknown
})
@Composable fun NavGlyph(screen: Screen) {
    val color=LocalContentColor.current
    Canvas(Modifier.size(24.dp)) {
        val stroke=androidx.compose.ui.graphics.drawscope.Stroke(1.8.dp.toPx())
        val w=size.width;val h=size.height
        when(screen) {
            Screen.Home->{val p=androidx.compose.ui.graphics.Path().apply {moveTo(w*.1f,h*.45f);lineTo(w*.5f,h*.1f);lineTo(w*.9f,h*.45f);lineTo(w*.8f,h*.45f);lineTo(w*.8f,h*.9f);lineTo(w*.2f,h*.9f);lineTo(w*.2f,h*.45f);close()};drawPath(p,color,style=stroke)}
            Screen.Trend->{drawLine(color,androidx.compose.ui.geometry.Offset(2f,h-2),androidx.compose.ui.geometry.Offset(w-2,h-2),2f);val p=androidx.compose.ui.graphics.Path().apply{moveTo(3f,h*.7f);lineTo(w*.35f,h*.4f);lineTo(w*.6f,h*.6f);lineTo(w*.9f,h*.15f)};drawPath(p,color,style=stroke)}
            Screen.History->{drawCircle(color,w*.4f,style=stroke);drawLine(color,center,androidx.compose.ui.geometry.Offset(w*.5f,h*.25f),2f);drawLine(color,center,androidx.compose.ui.geometry.Offset(w*.7f,h*.55f),2f)}
            else->{drawCircle(color,w*.35f,style=stroke);drawCircle(color,w*.1f,style=stroke);for(i in 0..7){val a=i*Math.PI/4;drawLine(color,center+androidx.compose.ui.geometry.Offset(kotlin.math.cos(a).toFloat()*w*.35f,kotlin.math.sin(a).toFloat()*h*.35f),center+androidx.compose.ui.geometry.Offset(kotlin.math.cos(a).toFloat()*w*.48f,kotlin.math.sin(a).toFloat()*h*.48f),2f)}}
        }
    }
}
