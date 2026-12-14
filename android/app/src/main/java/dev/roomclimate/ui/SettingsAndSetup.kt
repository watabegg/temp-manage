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
    Section(R.string.onboarding_connect_title) {
        OutlinedTextField(url,{url=it},label={Label(R.string.onboarding_url)},singleLine=true,modifier=Modifier.fillMaxWidth(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Uri))
        Label(R.string.onboarding_token)
        BasicSecureTextField(state=token,textObfuscationMode=TextObfuscationMode.Hidden,
            modifier=Modifier.fillMaxWidth().heightIn(min=56.dp).border(1.dp,MaterialTheme.colorScheme.outline,MaterialTheme.shapes.small).padding(16.dp).semantics{password()},
            textStyle=MaterialTheme.typography.bodyLarge.copy(color=MaterialTheme.colorScheme.onSurface))
        Label(R.string.setup_check_note)
        Action(R.string.onboarding_connect_action,!state.busy && url.isNotBlank(),filled=true) {
            val secret=token.text.toString()
            vm.connect(url,secret) {
                token.clearText()
                clearTokenClipboard(secret)
            }
        }
        if(state.connected)Label(R.string.onboarding_connect_ok)
    }
}
@Composable fun HomeLocationForm(vm: ClimateViewModel,cfg: LocalConfig,onSaved: ()->Unit = {}) {
    var lat by remember {mutableStateOf(cfg.latitude?.toString() ?: "")};var lon by remember {mutableStateOf(cfg.longitude?.toString() ?: "")}
    var inner by remember {mutableStateOf(cfg.innerM.toInt().toString())};var outer by remember {mutableStateOf(cfg.outerM.toInt().toString())}
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle()
    val fineRequest=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){vm.foreground(context)}
    Section(R.string.settings_home_location) {
        Label(R.string.setup_location_privacy);Label(R.string.home_confirm_position)
        if(!precise)Action(R.string.permission_precise){fineRequest.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))}
        Field(lat,{lat=it},R.string.field_latitude);Field(lon,{lon=it},R.string.field_longitude)
        Action(R.string.home_use_location,precise) {vm.currentLocation {latitude,longitude->lat=latitude.toString();lon=longitude.toString()}}
        Field(inner,{inner=it},R.string.field_inner);Field(outer,{outer=it},R.string.field_outer)
        Label(R.string.setup_inner_sub);Label(R.string.setup_outer_sub)
        Action(R.string.action_save,lat.isNotBlank()&&lon.isNotBlank()) {vm.saveHome(lat,lon,inner,outer,context,onSaved)}
    }
}
@Composable fun Field(value: String,onChange: (String)->Unit,key: Int,keyboard: KeyboardType=KeyboardType.Decimal,enabled: Boolean=true) {
    OutlinedTextField(value,onChange,label={Label(key)},keyboardOptions=KeyboardOptions(keyboardType=keyboard),modifier=Modifier.fillMaxWidth(),singleLine=true,enabled=enabled)
}
@Composable fun Permissions(vm: ClimateViewModel) {
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle();val notifications by vm.notifications.collectAsStateWithLifecycle()
    val observedState by vm.state.collectAsStateWithLifecycle()
    val requestFine=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){vm.foreground(context)}
    val requestBackground=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    val requestNotifications=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    var disclosure by remember {mutableStateOf(false)}
    Section(R.string.onboarding_bg_notify_title) {
        Label(if(precise)R.string.permission_granted else R.string.permission_missing)
        Action(R.string.permission_precise){requestFine.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))}
        Label(if(healthy)R.string.perm_always else R.string.home_presence_background_blocked)
        Action(R.string.permission_background,precise){disclosure=true}
        Label(if(notifications)R.string.permission_granted else R.string.onboarding_notify_denied)
        Action(R.string.permission_notifications){
            if(Build.VERSION.SDK_INT>=33 && !notifications)requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            else context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName))
        }
        Label(R.string.setup_perm_continue_note)
        Action(R.string.onboarding_test_notifications,BuildConfig.FCM_ENABLED && observedState.connected){vm.testNotification()}
    }
    if(disclosure)AlertDialog(onDismissRequest={disclosure=false},title={Label(R.string.permission_background)},text={Label(R.string.permission_background_disclosure)},
        confirmButton={TextButton({disclosure=false;if(Build.VERSION.SDK_INT>=30)context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${context.packageName}"))) else if(Build.VERSION.SDK_INT==29)requestBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)}){Label(R.string.action_open_settings)}},
        dismissButton={TextButton({disclosure=false}){Label(R.string.action_cancel)}})
}

@Composable fun SettingsEditor(vm: ClimateViewModel,state: ClimateState,onSaved: ()->Unit = {},showPresence: Boolean=true) {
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
    Section(R.string.onboarding_schedule_title) {
        Label(R.string.settings_pending_edit)
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
            FilterChip(season==CommonSeason.heat,{season=CommonSeason.heat},label={Label(R.string.season_heat)},modifier=Modifier.heightIn(min=48.dp))
            FilterChip(season==CommonSeason.cool,{season=CommonSeason.cool},label={Label(R.string.season_cool)},modifier=Modifier.heightIn(min=48.dp))
        }
        Label(R.string.settings_band_day)
        if(season==CommonSeason.heat) {Field(heatDayMin,{heatDayMin=it},R.string.band_min,enabled=state.connected&&!state.busy&&!state.uncertainMutation);Field(heatDayMax,{heatDayMax=it},R.string.band_max,enabled=state.connected&&!state.busy&&!state.uncertainMutation)}
        else {Field(coolDayMin,{coolDayMin=it},R.string.band_min,enabled=state.connected&&!state.busy&&!state.uncertainMutation);Field(coolDayMax,{coolDayMax=it},R.string.band_max,enabled=state.connected&&!state.busy&&!state.uncertainMutation)}
        Label(R.string.settings_band_sleep)
        if(season==CommonSeason.heat) {Field(heatSleepMin,{heatSleepMin=it},R.string.band_min,enabled=state.connected&&!state.busy&&!state.uncertainMutation);Field(heatSleepMax,{heatSleepMax=it},R.string.band_max,enabled=state.connected&&!state.busy&&!state.uncertainMutation)}
        else {Field(coolSleepMin,{coolSleepMin=it},R.string.band_min,enabled=state.connected&&!state.busy&&!state.uncertainMutation);Field(coolSleepMax,{coolSleepMax=it},R.string.band_max,enabled=state.connected&&!state.busy&&!state.uncertainMutation)}
        Field(start,{start=it},R.string.sleep_start,KeyboardType.Text,enabled=state.connected&&!state.busy&&!state.uncertainMutation);Field(end,{end=it},R.string.sleep_end,KeyboardType.Text,enabled=state.connected&&!state.busy&&!state.uncertainMutation)
        if(showPresence){Toggle(R.string.settings_sleep_extension,extension,enabled=state.connected&&!state.busy&&!state.uncertainMutation){extension=it};Label(R.string.onboarding_sleep_continue_limit)
        Toggle(R.string.settings_remind_unknown_toggle,reminders,enabled=state.connected&&!state.busy&&!state.uncertainMutation){reminders=it}}
        Action(R.string.action_save,state.connected && !state.busy && !state.uncertainMutation) {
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
@Composable fun Toggle(key: Int,checked: Boolean,enabled: Boolean=true,onChecked: (Boolean)->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=56.dp).clickable(enabled=enabled) {onChecked(!checked)},horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Text(stringResource(key),Modifier.weight(1f));Switch(checked,onChecked,enabled=enabled)
    }
}
@Composable fun PreferenceSection(key: Int,content: @Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=8.dp)) {
        Text(stringResource(key),style=MaterialTheme.typography.labelLarge,color=MaterialTheme.colorScheme.primary,modifier=Modifier.semantics{heading()})
        content()
    }
}
@Composable fun SettingsRow(key: Int,value: String?=null,onClick: ()->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=50.dp).clickable(onClick=onClick).padding(vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Glyph(when(key){R.string.settings_season->ClimateGlyph.Temperature;R.string.settings_night->ClimateGlyph.Sleep;R.string.settings_radius->ClimateGlyph.Location;R.string.settings_mode->ClimateGlyph.Ac;else->ClimateGlyph.Next},color=MaterialTheme.colorScheme.onSurfaceVariant)
        Text(stringResource(key),Modifier.weight(1f),style=MaterialTheme.typography.bodyLarge)
        if(value!=null)Text(value,Modifier.widthIn(max=140.dp),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Glyph(ClimateGlyph.Next)
    }
}
@Composable fun ModeChoices(selected: CommonMode,onSelect: (CommonMode)->Unit) {
    CommonMode.entries.forEach {mode->
        Row(Modifier.fillMaxWidth().heightIn(min=56.dp).selectableMode(selected==mode){onSelect(mode)},verticalAlignment=Alignment.CenterVertically) {
            RadioButton(selected==mode,null)
            Column {Label(modeLabel(mode));SmallLabel(when(mode){CommonMode.monitor->R.string.home_mode_monitor_note;CommonMode.shadow->R.string.home_mode_shadow_note;else->R.string.armed_disclosure})}
        }
    }
}
fun Modifier.selectableMode(selected: Boolean,onClick: ()->Unit) = this.then(Modifier.clickable(onClick=onClick).semantics{this.selected=selected;role=Role.RadioButton})
fun modeLabel(mode: CommonMode?) = when(mode){CommonMode.auto->R.string.home_mode_auto;CommonMode.shadow->R.string.home_mode_shadow;else->R.string.home_mode_monitor}
@Composable fun SettingsOverview(state: ClimateState,cfg: LocalConfig,onEdit: (String)->Unit,onPause: ()->Unit,onToggle: (SettingsValues)->Unit) {
    if(!state.connected)Box(Modifier.padding(horizontal=20.dp)){Banner(stringResource(R.string.settings_save_offline_blocked))}
    val settings=state.settings?.settings
    PreferenceSection(R.string.settings_section_climate) {
        SettingsRow(R.string.settings_mode,stringResource(modeLabel(state.status?.control?.mode))){onEdit("mode")}
        val band=settings?.let{if(it.season==CommonSeason.heat)it.comfortBands.heat.day else it.comfortBands.cool.day}
        SettingsRow(R.string.settings_season,if(band!=null)stringResource(R.string.settings_band_value,stringResource(if(settings.season==CommonSeason.heat)R.string.season_heat else R.string.season_cool),number(band.minC),number(band.maxC))else null){onEdit("climate")}
        SettingsRow(R.string.settings_night,settings?.let{stringResource(R.string.sleep_times,it.sleep.start,it.sleep.end)}){onEdit("climate")}
        TextButton(onPause,Modifier.heightIn(min=48.dp),enabled=state.connected&&!state.busy&&!state.uncertainMutation){Label(if(state.status?.control?.paused==true)R.string.home_action_resume_auto else R.string.home_action_pause_auto)}
    }
    HorizontalDivider(Modifier.padding(horizontal=20.dp))
    PreferenceSection(R.string.settings_section_presence) {
        SettingsRow(R.string.settings_radius,stringResource(R.string.radius_value,cfg.innerM.toInt(),cfg.outerM.toInt())){onEdit("location")}
        if(settings!=null) {
            Toggle(R.string.settings_sleep_extension,settings.sleep.allowPresenceExtension,enabled=state.connected&&!state.busy&&!state.uncertainMutation){onEdit("extension")}
            Toggle(R.string.settings_remind_unknown_toggle,settings.remindWhenUnknown,enabled=state.connected&&!state.busy&&!state.uncertainMutation){onToggle(settings.copy(remindWhenUnknown=it))}
            SmallLabel(R.string.settings_remind_unknown_note)
        }
        SettingsRow(R.string.settings_test){onEdit("permissions")}
    }
    HorizontalDivider(Modifier.padding(horizontal=20.dp))
    PreferenceSection(R.string.settings_export_licenses) {
        SettingsRow(R.string.settings_section_diagnostics){onEdit("diagnostics")}
        SettingsRow(R.string.settings_export){onEdit("export")}
        SettingsRow(R.string.settings_licenses){onEdit("licenses")}
        SettingsRow(R.string.settings_token_reset){onEdit("connection")}
    }
}
@Composable fun SettingsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val context=LocalContext.current
    var edit by rememberSaveable{mutableStateOf<String?>(null)}
    androidx.activity.compose.BackHandler(edit!=null){edit=null}
    val export=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->if(uri!=null)vm.export(context,uri)}
    when(edit) {
        "climate"->{Action(R.string.common_back){edit=null};SettingsEditor(vm,state,onSaved={edit=null})}
        "permissions"->{Action(R.string.common_back){edit=null};Permissions(vm)}
        "mode"->Section(R.string.onboarding_mode_select_title) {
            var selected by remember{mutableStateOf(state.status?.control?.mode ?: CommonMode.monitor)}
            ModeChoices(selected){selected=it}
            Action(R.string.action_save,manualEnabled(state,vm)){vm.session("mode",selected,false);edit=null}
            Label(R.string.armed_disclosure)
            Action(R.string.armed_label,manualEnabled(state,vm)&&state.status?.control?.mode==CommonMode.auto){vm.session("mode",CommonMode.auto,true)}
            Action(R.string.common_back){edit=null}
        }
        "extension"->Section(R.string.onboarding_sleep_continue_title) {
            Label(R.string.onboarding_sleep_continue_note);Label(R.string.onboarding_sleep_continue_limit)
            listOf(true,false).forEach{value->Action(if(value)R.string.onboarding_sleep_continue_enable else R.string.onboarding_sleep_continue_disable,manualEnabled(state,vm)){
                state.settings?.let{vm.saveSettings(it.settings.copy(sleep=it.settings.sleep.copy(allowPresenceExtension=value)),it.version){edit=null}}
            }}
            Action(R.string.common_back){edit=null}
        }
        else->SettingsOverview(state,cfg,{key->when(key){
            "location"->vm.open(Screen.HomeLocation);"diagnostics"->vm.open(Screen.Diagnostics);"licenses"->vm.open(Screen.Licenses)
            "connection"->vm.open(Screen.Connection);"export"->if(state.connected)export.launch("room-climate.json");else->edit=key
        }},{vm.session(if(state.status?.control?.paused==true)"resume" else "pause")},{values->state.settings?.let{vm.saveSettings(values,it.version)}})
    }
}
@Composable fun SetupScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    var step by rememberSaveable{mutableIntStateOf(0)}
    var extensionChoice by rememberSaveable{mutableStateOf<Boolean?>(null)}
    var selectedMode by rememberSaveable{mutableStateOf(CommonMode.monitor)}
    val context=LocalContext.current
    SetupProgress(step)
    when(step) {
        0->ConnectionForm(vm,state,cfg)
        1->HomeLocationForm(vm,cfg)
        2->Permissions(vm)
        3->SettingsEditor(vm,state,onSaved={step=4},showPresence=false)
        4->SleepChoice(extensionChoice){extensionChoice=it}
        5->Section(R.string.onboarding_mode_select_title) {ModeChoices(selectedMode){selectedMode=it};Label(R.string.onboarding_mode_confirm)}
    }
    Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
        if(step==5)Action(R.string.onboarding_done,extensionChoice!=null&&state.connected&&!state.busy,filled=true){vm.completeSetup(context,extensionChoice==true,selectedMode){}}
        else if(step!=3)Action(R.string.common_next,(step!=0 || state.connected)&&(step!=4 || extensionChoice!=null),filled=true){step++}
        if(step==1 || step==2)Action(if(step==1)R.string.onboarding_location_skip else R.string.onboarding_permissions_skip){step++}
        if(step>0)Action(R.string.common_back){step--}
    }
}
@Composable fun SetupProgress(step: Int) {
    Label(R.string.onboarding_step_progress,step+1,modifier=Modifier.padding(20.dp))
    LinearProgressIndicator(progress={(step+1)/6f},modifier=Modifier.fillMaxWidth().padding(horizontal=20.dp))
}
@Composable fun SleepChoice(selected: Boolean?,onSelect: (Boolean)->Unit) {
    Section(R.string.onboarding_sleep_continue_title) {
        Label(R.string.onboarding_sleep_continue_note);Label(R.string.onboarding_sleep_continue_limit)
        listOf(true,false).forEach{value->Row(Modifier.fillMaxWidth().heightIn(min=56.dp).selectableMode(selected==value){onSelect(value)},verticalAlignment=Alignment.CenterVertically){
            RadioButton(selected==value,null);Label(if(value)R.string.onboarding_sleep_continue_enable else R.string.onboarding_sleep_continue_disable)
        }}
    }
}
