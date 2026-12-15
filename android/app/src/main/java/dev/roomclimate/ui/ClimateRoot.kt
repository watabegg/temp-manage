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
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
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
val tabs=listOf(Screen.Home,Screen.History,Screen.Settings)

@Composable fun BottomTabs(screen:Screen,open:(Screen)->Unit) {
    NavigationBar(containerColor=MaterialTheme.colorScheme.surfaceContainer) {
        tabs.forEach { destination ->
            NavigationBarItem(selected=screen==destination,onClick={open(destination)},icon={NavGlyph(destination)},
                label={Text(if(destination==Screen.Home)stringResource(R.string.nav_home) else navTitle(destination))})
        }
    }
}
@Composable fun navTitle(screen: Screen): String = stringResource(when(screen) {
    Screen.Home->R.string.app_name; Screen.History->R.string.nav_records;Screen.Settings->R.string.nav_settings
    Screen.Permissions->R.string.setup_perm_heading;Screen.Mode->R.string.settings_mode_label;Screen.Data->R.string.settings_export_license_label
    Screen.Comfort->R.string.settings_day_band_label;Screen.Sleep->R.string.settings_sleep_band_label;Screen.Weather->R.string.weather_location
    Screen.Setup->R.string.app_name;Screen.Diagnostics->R.string.settings_diagnostics_label;Screen.Morning->R.string.settings_morning_log_label;Screen.Away->R.string.away_detail_title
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
    val notifications by vm.notifications.collectAsStateWithLifecycle()
    var dialog by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(localMessage,state.notice) {
        if(localMessage!=null || state.notice!=null) {
            kotlinx.coroutines.delay(3200)
            vm.localMessage.value=null
            vm.repository.clearNotice()
        }
    }
    val owner=LocalLifecycleOwner.current
    LaunchedEffect(owner,screen,cfg.setupComplete) {
        if(screen==Screen.Home && cfg.setupComplete)owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while(true) {
                kotlinx.coroutines.delay(120_000)
                if(!vm.state.value.busy)vm.repository.refresh()
            }
        }
    }
    val main=screen in tabs
    var step by rememberSaveable { mutableIntStateOf(0) }
    BackHandler(screen==Screen.Setup && step>0){step--}
    BackHandler(!main && screen!=Screen.Setup){vm.back()}
    val manualEnabled=canSendManual(state,false,vm.repository.serverNow())
    val strip=warning(state,now,cfg.hadLocation && !healthy,cfg.hadNotifications && !notifications)
    Scaffold(containerColor=MaterialTheme.colorScheme.background,
        topBar={
            if(screen!=Screen.Home)TopAppBar(title={AppTitle(screen)},navigationIcon={
                if(screen==Screen.Setup && step>0)GlyphButton(R.string.common_back,ClimateGlyph.Back){step--}
                else if(!main && screen!=Screen.Setup)GlyphButton(R.string.common_back,ClimateGlyph.Back){vm.back()}
            },actions={if(screen==Screen.Setup)Label(R.string.setup_step_meta,step+1,4,modifier=Modifier.padding(end=20.dp))})
        },bottomBar={if(main)BottomTabs(screen,vm::open)}) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if(main && cfg.setupComplete && strip!=null)WarningStrip(strip,vm::open)
            if(!main) {
                val message=localMessage?.let{stringResource(it)} ?: state.errorCode?.takeIf{it!="connection_failed"}?.let{state.errorMessage ?: errorText(it)}
                if(message!=null)Text(message,Modifier.padding(horizontal=20.dp,vertical=8.dp))
            }
            if(screen!=Screen.Home)state.notice?.let { Label(when(it) {Notice.ACKNOWLEDGED->R.string.request_acknowledged;Notice.REQUEST_QUEUED->R.string.request_queued;Notice.FEEDBACK_SAVED->R.string.morning_saved;Notice.FEEDBACK_LOCAL->R.string.morning_saved_local;Notice.HOME_SAVED->R.string.home_saved;Notice.EXPORTED->R.string.export_done},modifier=Modifier.padding(16.dp).semantics { liveRegion=LiveRegionMode.Polite }) }
            key(screen) {
                val body:@Composable ()->Unit={
                    if(screen==Screen.History)HistoryScreen(vm,state)
                    else if(screen==Screen.Setup)SetupScreen(vm,state,cfg,step){step=it}
                    else Column(Modifier.fillMaxSize().imePadding().then(if(screen==Screen.Diagnostics || screen==Screen.Away)Modifier else Modifier.verticalScroll(rememberScrollState()))) {
                        when(screen) {
                            Screen.Home->HomeScreen(vm,state,now)
                            Screen.Settings,Screen.Permissions,Screen.Mode,Screen.Sleep,Screen.Comfort,Screen.Data,Screen.Weather->SettingsScreen(vm,state,cfg,screen)
                            Screen.Connection->ConnectionForm(vm,state,cfg)
                            Screen.HomeLocation->HomeLocationForm(vm,cfg)
                            Screen.Diagnostics->DiagnosticsScreen(vm,state,cfg)
                            Screen.Morning->MorningScreen(vm,state)
                            Screen.Away->AwayScreen(vm,state,manualEnabled){dialog="off"}
                            Screen.Detail->DetailScreen(vm)
                            Screen.Licenses->LicensesScreen()
                            else->Unit
                        }
                    }
                }
                if(main || screen==Screen.Away)PullToRefreshBox(refreshing,vm::refresh,Modifier.fillMaxSize()){body()}
                else body()
            }
        }
    }
    if(dialog=="off") AlertDialog(onDismissRequest={dialog=null},title={Label(R.string.home_off_dialog_title)},
        confirmButton={TextButton({dialog=null;vm.stop()}){Label(R.string.home_off_dialog_confirm)}},dismissButton={TextButton({dialog=null}){Label(R.string.common_cancel)}})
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
