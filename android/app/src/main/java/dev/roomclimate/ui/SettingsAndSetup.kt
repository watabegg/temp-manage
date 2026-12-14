@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.roomclimate.ui

import android.Manifest
import android.app.Activity
import android.content.*
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.*
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*
import java.time.LocalTime

@Composable fun ConnectionForm(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    var url by rememberSaveable(cfg.baseUrl) {mutableStateOf(cfg.baseUrl)}
    val token=rememberTextFieldState()
    val context=LocalContext.current
    fun clearTokenClipboard(value: String) {
        if(value.isEmpty())return
        val clipboard=context.getSystemService(ClipboardManager::class.java)
        if(clipboard.primaryClip?.getItemAt(0)?.text?.toString()==value) {
            if(Build.VERSION.SDK_INT>=28)clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("",""))
        }
    }
    LaunchedEffect(token.text) { clearTokenClipboard(token.text.toString()) }
    DisposableEffect(Unit) {
        val window=(context as? Activity)?.window
        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose {clearTokenClipboard(token.text.toString());token.clearText();window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)}
    }
    Section(R.string.setup_1_title) {
        OutlinedTextField(url,{url=it},label={Label(R.string.setup_url_label)},singleLine=true,modifier=Modifier.fillMaxWidth(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Uri))
        Label(R.string.setup_token_label)
        BasicSecureTextField(state=token,textObfuscationMode=TextObfuscationMode.Hidden,
            modifier=Modifier.fillMaxWidth().heightIn(min=56.dp).border(1.dp,MaterialTheme.colorScheme.outline,MaterialTheme.shapes.small).padding(16.dp).semantics{password()},
            textStyle=MaterialTheme.typography.bodyLarge.copy(color=MaterialTheme.colorScheme.onSurface))
        Label(R.string.setup_check_note)
        Action(R.string.setup_check,!state.busy && url.isNotBlank(),filled=true) {
            val secret=token.text.toString()
            vm.connect(url,secret) {
                token.clearText()
                clearTokenClipboard(secret)
            }
        }
        if(state.connected)Label(R.string.setup_check_ok_server)
    }
}
@Composable fun HomeLocationForm(vm: ClimateViewModel,cfg: LocalConfig,onSaved: ()->Unit = {}) {
    var lat by remember {mutableStateOf(cfg.latitude?.toString() ?: "")};var lon by remember {mutableStateOf(cfg.longitude?.toString() ?: "")}
    var inner by remember {mutableStateOf(cfg.innerM.toInt().toString())};var outer by remember {mutableStateOf(cfg.outerM.toInt().toString())}
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle()
    Section(R.string.settings_home_location) {
        Label(R.string.setup_location_privacy);Label(R.string.home_confirm_position)
        Field(lat,{lat=it},R.string.field_latitude);Field(lon,{lon=it},R.string.field_longitude)
        Action(R.string.home_use_location,precise) {vm.currentLocation {latitude,longitude->lat=latitude.toString();lon=longitude.toString()}}
        Field(inner,{inner=it},R.string.field_inner);Field(outer,{outer=it},R.string.field_outer)
        Label(R.string.setup_inner_sub);Label(R.string.setup_outer_sub)
        Action(R.string.action_save,lat.isNotBlank()&&lon.isNotBlank()) {vm.saveHome(lat,lon,inner,outer,context,onSaved)}
    }
}
@Composable fun Field(value: String,onChange: (String)->Unit,key: Int,keyboard: KeyboardType=KeyboardType.Decimal) {
    OutlinedTextField(value,onChange,label={Label(key)},keyboardOptions=KeyboardOptions(keyboardType=keyboard),modifier=Modifier.fillMaxWidth(),singleLine=true)
}
@Composable fun Permissions(vm: ClimateViewModel) {
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle();val notifications by vm.notifications.collectAsStateWithLifecycle()
    val observedState by vm.state.collectAsStateWithLifecycle()
    val requestFine=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){vm.foreground(context)}
    val requestBackground=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    val requestNotifications=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    var disclosure by remember {mutableStateOf(false)}
    Section(R.string.setup_3_title) {
        Label(if(precise)R.string.permission_granted else R.string.permission_missing)
        Action(R.string.permission_precise){requestFine.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))}
        Label(if(healthy)R.string.perm_always else R.string.setup_perm_bg_missing)
        Action(R.string.permission_background,precise){disclosure=true}
        Label(if(notifications)R.string.permission_granted else R.string.setup_perm_notif_missing)
        Action(R.string.permission_notifications){
            if(Build.VERSION.SDK_INT>=33 && !notifications)requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            else context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName))
        }
        Label(R.string.setup_perm_continue_note)
        Action(R.string.setup_notif_test_send,BuildConfig.FCM_ENABLED && observedState.connected){vm.testNotification()}
    }
    if(disclosure)AlertDialog(onDismissRequest={disclosure=false},title={Label(R.string.permission_background)},text={Label(R.string.permission_background_disclosure)},
        confirmButton={TextButton({disclosure=false;if(Build.VERSION.SDK_INT>=30)context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${context.packageName}"))) else if(Build.VERSION.SDK_INT==29)requestBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)}){Label(R.string.action_open_settings)}},
        dismissButton={TextButton({disclosure=false}){Label(R.string.action_cancel)}})
}

@Composable fun SettingsEditor(vm: ClimateViewModel,state: ClimateState,onSaved: ()->Unit = {}) {
    val confirmed=state.settings?.settings ?: return
    var season by remember(confirmed){mutableStateOf(confirmed.season)}
    var heatDayMin by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.heat.day.minC))}
    var heatDayMax by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.heat.day.maxC))}
    var heatSleepMin by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.heat.sleep.minC))}
    var heatSleepMax by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.heat.sleep.maxC))}
    var coolDayMin by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.cool.day.minC))}
    var coolDayMax by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.cool.day.maxC))}
    var coolSleepMin by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.cool.sleep.minC))}
    var coolSleepMax by remember(confirmed){mutableStateOf(number(confirmed.comfortBands.cool.sleep.maxC))}
    var start by remember(confirmed){mutableStateOf(confirmed.sleep.start)};var end by remember(confirmed){mutableStateOf(confirmed.sleep.end)}
    var extension by remember(confirmed){mutableStateOf(confirmed.sleep.allowPresenceExtension)}
    var reminders by remember(confirmed){mutableStateOf(confirmed.remindWhenUnknown)}
    Section(R.string.settings_group_hvac) {
        Label(R.string.settings_pending_edit)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            FilterChip(season==CommonSeason.heat,{season=CommonSeason.heat},label={Label(R.string.season_heat)},modifier=Modifier.heightIn(min=48.dp))
            FilterChip(season==CommonSeason.cool,{season=CommonSeason.cool},label={Label(R.string.season_cool)},modifier=Modifier.heightIn(min=48.dp))
        }
        Label(R.string.settings_band_day)
        if(season==CommonSeason.heat) {Field(heatDayMin,{heatDayMin=it},R.string.band_min);Field(heatDayMax,{heatDayMax=it},R.string.band_max)}
        else {Field(coolDayMin,{coolDayMin=it},R.string.band_min);Field(coolDayMax,{coolDayMax=it},R.string.band_max)}
        Label(R.string.settings_band_sleep)
        if(season==CommonSeason.heat) {Field(heatSleepMin,{heatSleepMin=it},R.string.band_min);Field(heatSleepMax,{heatSleepMax=it},R.string.band_max)}
        else {Field(coolSleepMin,{coolSleepMin=it},R.string.band_min);Field(coolSleepMax,{coolSleepMax=it},R.string.band_max)}
        Field(start,{start=it},R.string.sleep_start,KeyboardType.Text);Field(end,{end=it},R.string.sleep_end,KeyboardType.Text)
        Toggle(R.string.settings_sleep_lease,extension){extension=it};Label(R.string.setup_sleep_limit)
        Toggle(R.string.settings_notif_unknown,reminders){reminders=it}
        Action(R.string.action_save,state.connected && !state.busy) {
            try {
                val settings=SettingsValues(season,SettingsValuesComfortBands(
                    SettingsValuesComfortBandsHeat(SettingsBand(heatDayMin.toDouble(),heatDayMax.toDouble()),SettingsBand(heatSleepMin.toDouble(),heatSleepMax.toDouble())),
                    SettingsValuesComfortBandsCool(SettingsBand(coolDayMin.toDouble(),coolDayMax.toDouble()),SettingsBand(coolSleepMin.toDouble(),coolSleepMax.toDouble()))),
                    SettingsValuesSleep(start,end,extension),reminders)
                settings.validate();vm.saveSettings(settings,state.settings.version,onSaved)
            } catch(e: IllegalArgumentException){vm.localMessage.value=R.string.error_invalid_request}
        }
    }
}
@Composable fun Toggle(key: Int,checked: Boolean,onChecked: (Boolean)->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=56.dp).clickable {onChecked(!checked)},horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Text(stringResource(key),Modifier.weight(1f));Switch(checked,onChecked)
    }
}
@Composable fun SettingsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val context=LocalContext.current
    val export=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->if(uri!=null)vm.export(context,uri)}
    SettingsEditor(vm,state)
    Section(R.string.settings_group_auto) {
        CommonMode.entries.forEach { mode->Action(when(mode){CommonMode.monitor->R.string.mode_monitor;CommonMode.shadow->R.string.mode_shadow;CommonMode.auto->R.string.mode_auto},manualEnabled(state,vm)){
            vm.session("mode",mode,false)
        } }
        Label(R.string.armed_disclosure)
        Action(R.string.armed_label,manualEnabled(state,vm) && state.status?.control?.mode==CommonMode.auto){vm.session("mode",CommonMode.auto,true)}
        Action(R.string.home_action_pause,manualEnabled(state,vm)){vm.session("pause")}
    }
    Permissions(vm)
    Section(R.string.settings_group_presence) {
        Label(if(cfg.homeConfigured)R.string.home_set else R.string.home_not_set)
        Action(R.string.settings_home_location){vm.open(Screen.HomeLocation)}
    }
    Section(R.string.settings_group_connection) {
        Action(R.string.settings_token_reset){vm.open(Screen.Connection)}
        Action(R.string.settings_diag){vm.open(Screen.Diagnostics)}
    }
    Section(R.string.settings_group_data) {
        Action(R.string.settings_morning){vm.open(Screen.Morning)}
        Label(R.string.export_period)
        Action(R.string.export_title,state.connected){export.launch("room-climate.json")}
    }
    Section(R.string.settings_group_about) {
        Label(R.string.api_message,BuildConfig.VERSION_NAME)
        Action(R.string.settings_license){vm.open(Screen.Licenses)}
    }
    DebugPanel(vm)
}
@Composable fun SetupScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    var step by rememberSaveable {mutableIntStateOf(0)}
    var extensionChoice by rememberSaveable {mutableStateOf<Boolean?>(null)}
    val context=LocalContext.current
    Label(R.string.setup_step_generic,step+1,modifier=Modifier.padding(16.dp))
    LinearProgressIndicator(progress={(step+1)/5f},modifier=Modifier.fillMaxWidth().padding(horizontal=16.dp))
    when(step) {
        0->ConnectionForm(vm,state,cfg)
        1->HomeLocationForm(vm,cfg)
        2->Permissions(vm)
        3->SettingsEditor(vm,state){step=4}
        4->Section(R.string.setup_5_title) {
            Label(R.string.setup_lease_why);Label(R.string.setup_sleep_limit);Label(R.string.setup_weather_privacy)
            Action(R.string.choice_enable){extensionChoice=true}
            Action(R.string.choice_disable){extensionChoice=false}
            if(extensionChoice!=null)Label(if(extensionChoice==true)R.string.choice_enable else R.string.choice_disable)
            Label(R.string.setup_initial_mode_sub)
        }
    }
    Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
        if(step==4)Action(R.string.setup_completed_monitor,extensionChoice!=null && state.connected && !state.busy,filled=true){vm.completeSetup(context,extensionChoice==true){}}
        else if(step!=3)Action(R.string.setup_next,step!=0 || state.connected,filled=true){step++}
        if(step>0)Action(R.string.setup_back){step--}
    }
}
