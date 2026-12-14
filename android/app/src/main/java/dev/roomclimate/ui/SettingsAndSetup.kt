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
    Section(R.string.setup_connect_heading) {
        OutlinedTextField(url,{url=it},label={Label(R.string.setup_url_label)},singleLine=true,modifier=Modifier.fillMaxWidth(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Uri))
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically) {
            Label(R.string.setup_token_label)
            TextButton({
                val value=context.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.text?.toString() ?: ""
                token.edit { replace(0,length,value) }
            }){Label(R.string.setup_token_paste)}
        }
        BasicSecureTextField(state=token,textObfuscationMode=TextObfuscationMode.Hidden,
            modifier=Modifier.fillMaxWidth().heightIn(min=56.dp).border(1.dp,MaterialTheme.colorScheme.outline,MaterialTheme.shapes.small).padding(16.dp).semantics{password()},
            textStyle=MaterialTheme.typography.bodyLarge.copy(color=MaterialTheme.colorScheme.onSurface))
        Action(R.string.setup_connect_check,!state.busy && url.isNotBlank(),filled=true) {
            val secret=token.text.toString()
            vm.connect(url,secret) {
                token.clearText()
                clearTokenClipboard(secret)
            }
        }
        if(state.connected) {
            KeyValue(R.string.setup_check_server,stringResource(R.string.setup_check_server_ok))
            state.status?.sensor?.let {KeyValue(R.string.setup_check_sensor,stringResource(R.string.setup_check_sensor_val,number(it.temperatureC),sensorAgeText(it.fetchedAt,java.time.Instant.parse(state.status.serverTime),false)))}
        }
    }
}
@Composable fun HomeLocationForm(vm: ClimateViewModel,cfg: LocalConfig,onSaved: ()->Unit = {}) {
    var lat by remember {mutableStateOf(cfg.latitude?.toString() ?: "")};var lon by remember {mutableStateOf(cfg.longitude?.toString() ?: "")}
    var inner by remember {mutableStateOf(cfg.innerM.toInt().toString())};var outer by remember {mutableStateOf(cfg.outerM.toInt().toString())}
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle()
    val fineRequest=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){vm.foreground(context)}
    Section(R.string.setup_home_heading) {
        Label(R.string.setup_home_privacy_note)
        if(!precise)Action(R.string.permission_precise){fineRequest.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))}
        Field(lat,{lat=it},R.string.field_latitude);Field(lon,{lon=it},R.string.field_longitude)
        Action(R.string.setup_home_use_current,precise) {vm.currentLocation {latitude,longitude->lat=latitude.toString();lon=longitude.toString()}}
        Field(inner,{inner=it},R.string.field_inner);Field(outer,{outer=it},R.string.field_outer)
        Action(R.string.common_save,lat.isNotBlank()&&lon.isNotBlank()) {vm.saveHome(lat,lon,inner,outer,context,onSaved)}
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
    Section(R.string.setup_perm_heading) {
        KeyValue(R.string.setup_perm_location_always,stringResource(if(healthy)R.string.setup_perm_granted else R.string.setup_perm_not_granted))
        if(!precise)Action(R.string.permission_precise){requestFine.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))}
        Action(R.string.setup_perm_location_always,precise){disclosure=true}
        KeyValue(R.string.setup_perm_notification,stringResource(if(notifications)R.string.setup_perm_granted else R.string.setup_perm_not_granted))
        Action(R.string.setup_perm_notification){
            if(Build.VERSION.SDK_INT>=33 && !notifications)requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            else context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName))
        }
        Action(R.string.setup_perm_test_notif,BuildConfig.FCM_ENABLED && observedState.connected){vm.testNotification()}
    }
    if(disclosure)AlertDialog(onDismissRequest={disclosure=false},title={Label(R.string.permission_background)},text={Label(R.string.permission_background_disclosure)},
        confirmButton={TextButton({disclosure=false;if(Build.VERSION.SDK_INT>=30)context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${context.packageName}"))) else if(Build.VERSION.SDK_INT==29)requestBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)}){Label(R.string.common_open_settings)}},
        dismissButton={TextButton({disclosure=false}){Label(R.string.common_cancel)}})
}

@Composable fun SettingsEditor(vm: ClimateViewModel,state: ClimateState,onSaved: ()->Unit = {},showPresence: Boolean=true,setup: Boolean=false) {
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
    Section(R.string.setup_comfort_heading) {
        Segments(listOf(R.string.season_heat,R.string.season_cool),if(season==CommonSeason.heat)0 else 1){season=if(it==0)CommonSeason.heat else CommonSeason.cool}
        val editable=state.connected&&!state.busy&&!state.uncertainMutation
        if(season==CommonSeason.heat) {
            BandControl(R.string.setup_band_day_label,heatDayMin,heatDayMax,editable){lo,hi->heatDayMin=lo;heatDayMax=hi}
            BandControl(R.string.setup_band_sleep_label,heatSleepMin,heatSleepMax,editable){lo,hi->heatSleepMin=lo;heatSleepMax=hi}
        }else {
            BandControl(R.string.setup_band_day_label,coolDayMin,coolDayMax,editable){lo,hi->coolDayMin=lo;coolDayMax=hi}
            BandControl(R.string.setup_band_sleep_label,coolSleepMin,coolSleepMax,editable){lo,hi->coolSleepMin=lo;coolSleepMax=hi}
        }
        Row(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(start,{start=it},label={Label(R.string.setup_bedtime_label)},singleLine=true,modifier=Modifier.weight(1f),enabled=editable)
            OutlinedTextField(end,{end=it},label={Label(R.string.setup_waketime_label)},singleLine=true,modifier=Modifier.weight(1f),enabled=editable)
        }
        Toggle(R.string.settings_sleep_extend_label,extension,enabled=editable){extension=it}
        SmallLabel(R.string.settings_sleep_extend_sub)
        if(showPresence && !setup)Toggle(R.string.settings_unknown_notif_label,reminders,enabled=editable){reminders=it}
        if(setup)KeyValue(R.string.setup_initial_mode_label,stringResource(R.string.settings_mode_monitor))
        Action(if(setup)R.string.setup_start_monitor else R.string.common_save,state.connected && !state.busy && !state.uncertainMutation,filled=setup) {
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
@Composable fun BandControl(key: Int,lower: String,upper: String,enabled: Boolean,onChange: (String,String)->Unit) {
    val range=(lower.toFloatOrNull() ?: 20f)..(upper.toFloatOrNull() ?: 24f)
    Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Label(key);Label(R.string.setup_band_range_value,lower,upper)}
    RangeSlider(range,{
        val lo=kotlin.math.round(it.start*2)/2;val hi=kotlin.math.round(it.endInclusive*2)/2
        if(hi-lo>=.5f)onChange(number(lo.toDouble()),number(hi.toDouble()))
    },valueRange=10f..35f,enabled=enabled,
        startThumb={Box(Modifier.size(16.dp).background(MaterialTheme.colorScheme.primary,androidx.compose.foundation.shape.CircleShape).border(2.dp,MaterialTheme.colorScheme.surface,androidx.compose.foundation.shape.CircleShape))},
        endThumb={Box(Modifier.size(16.dp).background(MaterialTheme.colorScheme.primary,androidx.compose.foundation.shape.CircleShape).border(2.dp,MaterialTheme.colorScheme.surface,androidx.compose.foundation.shape.CircleShape))},
        track={SliderDefaults.Track(it,Modifier.height(4.dp))})
}
@Composable fun Toggle(key: Int,checked: Boolean,enabled: Boolean=true,onChecked: (Boolean)->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=56.dp).clickable(enabled=enabled) {onChecked(!checked)},horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Text(stringResource(key),Modifier.weight(1f));Switch(checked,onChecked,enabled=enabled)
    }
}
@Composable fun PreferenceSection(key: Int,content: @Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=8.dp)) {
        Text(stringResource(key),style=MaterialTheme.typography.labelLarge,color=MaterialTheme.colorScheme.primary,modifier=Modifier.padding(top=12.dp,bottom=4.dp).semantics{heading()})
        content()
    }
}
@Composable fun SettingsRow(key: Int,value: String?=null,onClick: ()->Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min=50.dp).clickable(onClick=onClick).padding(vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Text(stringResource(key),Modifier.weight(1f),style=MaterialTheme.typography.bodyMedium)
        if(value!=null)Text(value,Modifier.widthIn(max=210.dp),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Glyph(ClimateGlyph.Next)
    }
}
@Composable fun ModeChoices(selected: CommonMode,onSelect: (CommonMode)->Unit) {
    CommonMode.entries.forEach {mode->
        Row(Modifier.fillMaxWidth().heightIn(min=56.dp).selectableMode(selected==mode){onSelect(mode)},verticalAlignment=Alignment.CenterVertically) {
            RadioButton(selected==mode,null)
            Label(modeLabel(mode))
        }
    }
}
fun Modifier.selectableMode(selected: Boolean,onClick: ()->Unit) = this.then(Modifier.clickable(onClick=onClick).semantics{this.selected=selected;role=Role.RadioButton})
fun modeLabel(mode: CommonMode?) = when(mode){CommonMode.auto->R.string.settings_mode_auto;CommonMode.shadow->R.string.home_auto_mode_shadow;else->R.string.settings_mode_monitor}
@Composable fun SettingsOverview(state: ClimateState,cfg: LocalConfig,onEdit: (String)->Unit,onPause: ()->Unit,onToggle: (SettingsValues)->Unit,notifications: Boolean=false) {
    if(!state.connected)Box(Modifier.padding(horizontal=20.dp)){Banner(stringResource(R.string.settings_offline_blocked))}
    val settings=state.settings?.settings
    PreferenceSection(R.string.settings_group_climate) {
        SettingsRow(R.string.settings_mode_label,stringResource(modeLabel(state.status?.control?.mode))){onEdit("mode")}
        HorizontalDivider()
        val band=settings?.let{if(it.season==CommonSeason.heat)it.comfortBands.heat.day else it.comfortBands.cool.day}
        SettingsRow(R.string.settings_day_band_label,if(band!=null)stringResource(R.string.settings_day_band_value,stringResource(if(settings.season==CommonSeason.heat)R.string.season_heat else R.string.season_cool),number(band.minC),number(band.maxC))else null){onEdit("climate")}
        HorizontalDivider()
        val night=settings?.let{if(it.season==CommonSeason.heat)it.comfortBands.heat.sleep else it.comfortBands.cool.sleep}
        SettingsRow(R.string.settings_sleep_band_label,if(night!=null)stringResource(R.string.settings_sleep_band_value,settings.sleep.start,settings.sleep.end,number(night.minC),number(night.maxC))else null){onEdit("climate")}
    }
    PreferenceSection(R.string.settings_group_presence) {
        SettingsRow(R.string.settings_home_radius_label,if(cfg.homeConfigured)stringResource(R.string.settings_home_radius_value,cfg.innerM.toInt(),cfg.outerM.toInt())else stringResource(R.string.settings_home_not_set)){onEdit("location")}
        HorizontalDivider()
        if(settings!=null) {
            Toggle(R.string.settings_sleep_extend_label,settings.sleep.allowPresenceExtension,enabled=state.connected&&!state.busy&&!state.uncertainMutation){onToggle(settings.copy(sleep=settings.sleep.copy(allowPresenceExtension=it)))}
            SmallLabel(R.string.settings_sleep_extend_sub)
            HorizontalDivider()
            Toggle(R.string.settings_away_notif_label,notifications){onEdit("permissions")}
            HorizontalDivider()
            Toggle(R.string.settings_unknown_notif_label,settings.remindWhenUnknown,enabled=state.connected&&!state.busy&&!state.uncertainMutation){onToggle(settings.copy(remindWhenUnknown=it))}
        }
    }
    PreferenceSection(R.string.settings_group_data) {
        SettingsRow(R.string.settings_morning_log_label,stringResource(R.string.settings_morning_log_value)){onEdit("morning")}
        HorizontalDivider()
        SettingsRow(R.string.settings_diagnostics_label,stringResource(if(state.status?.diagnostics?.providerHealth?.rules==CommonHealth.healthy)R.string.settings_diagnostics_ok else R.string.settings_diagnostics_warn)){onEdit("diagnostics")}
        HorizontalDivider()
        SettingsRow(R.string.settings_export_license_label,stringResource(R.string.settings_export_license_value)){onEdit("data")}
    }
}
@Composable fun SettingsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val context=LocalContext.current
    val notifications by vm.notifications.collectAsStateWithLifecycle()
    var edit by rememberSaveable{mutableStateOf<String?>(null)}
    androidx.activity.compose.BackHandler(edit!=null){edit=null}
    val export=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->if(uri!=null)vm.export(context,uri)}
    when(edit) {
        "climate"->{Action(R.string.common_back){edit=null};SettingsEditor(vm,state,onSaved={edit=null})}
        "permissions"->{Action(R.string.common_back){edit=null};Permissions(vm)}
        "mode"->Section(R.string.setup_initial_mode_label) {
            var selected by remember{mutableStateOf(state.status?.control?.mode ?: CommonMode.monitor)}
            ModeChoices(selected){selected=it}
            Action(R.string.common_save,manualEnabled(state,vm)){vm.session("mode",selected,false);edit=null}
            Label(R.string.armed_disclosure)
            Action(R.string.armed_label,manualEnabled(state,vm)&&state.status?.control?.mode==CommonMode.auto){vm.session("mode",CommonMode.auto,true)}
            Action(R.string.common_back){edit=null}
        }
        "data"->Section(R.string.settings_export_license_label) {
            Action(R.string.export_action_json,state.connected){export.launch("room-climate.json")}
            Action(R.string.settings_licenses){vm.open(Screen.Licenses)}
            Action(R.string.settings_token_reset){vm.open(Screen.Connection)}
            Action(R.string.common_back){edit=null}
        }
        else->SettingsOverview(state,cfg,{key->when(key){
            "morning"->vm.open(Screen.Morning);"location"->vm.open(Screen.HomeLocation);"diagnostics"->vm.open(Screen.Diagnostics);"licenses"->vm.open(Screen.Licenses)
            "connection"->vm.open(Screen.Connection);"export"->if(state.connected)export.launch("room-climate.json");else->edit=key
        }},{vm.session(if(state.status?.control?.paused==true)"resume" else "pause")},{values->state.settings?.let{vm.saveSettings(values,it.version)}},notifications)
    }
}
@Composable fun SetupScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    var step by rememberSaveable{mutableIntStateOf(0)}
    val context=LocalContext.current
    SetupProgress(step)
    when(step) {
        0->ConnectionForm(vm,state,cfg)
        1->HomeLocationForm(vm,cfg)
        2->Permissions(vm)
        3->SettingsEditor(vm,state,onSaved={vm.completeSetup(context,vm.state.value.settings?.settings?.sleep?.allowPresenceExtension==true,CommonMode.monitor){}},setup=true)
    }
    Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
        if(step<3)Action(R.string.setup_next,step!=0 || state.connected,filled=true){step++}
        if(step==1 || step==2)TextButton({step++}){Label(R.string.setup_skip_for_now)}
        if(step>0)TextButton({step--}){Label(R.string.common_back)}
    }
}
@Composable fun SetupProgress(step: Int) {
    Label(R.string.setup_step_meta,(step+1).toString(),"4",modifier=Modifier.padding(20.dp))
    LinearProgressIndicator(progress={(step+1)/4f},modifier=Modifier.fillMaxWidth().padding(horizontal=20.dp))
}
