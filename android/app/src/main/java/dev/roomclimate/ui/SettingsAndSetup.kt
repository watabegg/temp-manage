@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class, androidx.compose.material3.ExperimentalMaterial3Api::class)
package dev.roomclimate.ui

import android.Manifest
import android.content.*
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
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

@Composable fun ConnectionForm(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    ConnectionContent(state,cfg) { url,token,done -> vm.connect(url,token,done) }
}
@Composable fun ConnectionContent(state:ClimateState,cfg:LocalConfig,connect:(String,String,()->Unit)->Unit) {
    var url by rememberSaveable(cfg.baseUrl) {mutableStateOf(cfg.baseUrl)}
    // Do not put the token in saved instance state.
    val token=remember { TextFieldState() }
    val focus=remember { FocusRequester() }
    val tokenLabel=stringResource(R.string.setup_token_label)
    var confirming by remember { mutableStateOf(false) }
    val context=LocalContext.current
    fun clearTokenClipboard(value: String) {
        if(value.isEmpty())return
        val clipboard=context.getSystemService(ClipboardManager::class.java)
        if(clipboard.primaryClip?.getItemAt(0)?.text?.toString()==value) {
            if(Build.VERSION.SDK_INT>=28)clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("",""))
        }
    }
    LaunchedEffect(token.text) { clearTokenClipboard(token.text.toString()) }
    val window=androidx.activity.compose.LocalActivity.current?.window
    DisposableEffect(window) {
        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        onDispose {clearTokenClipboard(token.text.toString());token.clearText();window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)}
    }
    fun submit() {
        val secret=token.text.toString()
        connect(url,secret) {
            clearTokenClipboard(secret)
            token.clearText()
        }
    }
    if(confirming)Confirm(R.string.settings_token_reset,{confirming=false}){confirming=false;submit()}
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
            keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password,autoCorrectEnabled=false),
            modifier=Modifier.focusRequester(focus).fillMaxWidth().heightIn(min=56.dp).border(1.dp,MaterialTheme.colorScheme.outline,MaterialTheme.shapes.small).padding(16.dp).clearAndSetSemantics {
                password()
                contentDescription=tokenLabel
                onClick { focus.requestFocus();true }
            },
            textStyle=MaterialTheme.typography.bodyLarge.copy(color=MaterialTheme.colorScheme.onSurface))
        Action(R.string.setup_connect_check,!state.busy && url.isNotBlank(),filled=true) {
            if(cfg.setupComplete && token.text.isNotEmpty())confirming=true else submit()
        }
        if(state.connected) {
            KeyValue(R.string.setup_check_server,stringResource(R.string.setup_check_server_ok))
            state.status?.sensor?.let {KeyValue(R.string.setup_check_sensor,stringResource(R.string.setup_check_sensor_val,number(it.temperatureC),sensorAgeText(it.fetchedAt,java.time.Instant.parse(state.status.serverTime),false)))}
        }
    }
}
@Composable fun Permissions(vm: ClimateViewModel) {
    val context=LocalContext.current
    val precise by vm.precise.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle();val notifications by vm.notifications.collectAsStateWithLifecycle()
    val observedState by vm.state.collectAsStateWithLifecycle()
    val requestFine=rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()){vm.foreground(context)}
    val requestBackground=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    val requestNotifications=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()){vm.foreground(context)}
    var disclosure by remember {mutableStateOf(false)}
    var askedNotifications by rememberSaveable { mutableStateOf(false) }
    PermissionContent(precise,healthy,notifications,observedState.connected,
        {requestFine.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION))},
        {disclosure=true},{
            if(Build.VERSION.SDK_INT>=33 && !notifications && !askedNotifications &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED) {
                askedNotifications=true
                requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
            else context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,context.packageName))
        },{vm.testNotification()})

    if(disclosure)AlertDialog(onDismissRequest={disclosure=false},title={Label(R.string.permission_background)},text={Label(R.string.permission_background_disclosure)},
        confirmButton={TextButton({disclosure=false;if(Build.VERSION.SDK_INT>=30)context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:${context.packageName}"))) else if(Build.VERSION.SDK_INT==29)requestBackground.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)}){Label(R.string.common_open_settings)}},
        dismissButton={TextButton({disclosure=false}){Label(R.string.common_cancel)}})
}

@Composable fun PermissionContent(precise:Boolean,healthy:Boolean,notifications:Boolean,connected:Boolean,
                                  fine:()->Unit,background:()->Unit,notification:()->Unit,test:()->Unit) {
    PreferenceSection(R.string.setup_perm_heading) {
        if(!precise)SettingsRow(R.string.permission_precise,onClick=fine)
        else SettingsRow(R.string.setup_perm_location_always,permissionLabel(healthy),background)
        SettingsRow(R.string.setup_perm_notification,permissionLabel(notifications),notification)
        TextButton(test,enabled=BuildConfig.FCM_ENABLED && connected && notifications){Label(R.string.setup_perm_test_notif)}
    }
}
@Composable private fun permissionLabel(enabled:Boolean)=stringResource(if(enabled)R.string.setup_perm_granted else R.string.setup_perm_not_granted)

@Composable fun SettingsEditor(state:ClimateState,screen:Screen,invalid:()->Unit,save:(SettingsValues,Long)->Unit) {
    val setup=screen==Screen.Setup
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
    val editable=state.connected&&!state.busy&&!state.uncertainMutation
    if(setup)SetupProgress(3)
    Column(if(setup)Modifier.fillMaxSize().imePadding() else Modifier.fillMaxWidth()) {
    Column(if(setup)Modifier.weight(1f).verticalScroll(rememberScrollState()) else Modifier) {
    Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        if(setup)Text(stringResource(R.string.setup_comfort_heading),style=MaterialTheme.typography.titleMedium)
        if(screen!=Screen.Sleep) {
        Segments(listOf(R.string.season_heat,R.string.season_cool),if(season==CommonSeason.heat)0 else 1){season=if(it==0)CommonSeason.heat else CommonSeason.cool}

        }
        if(season==CommonSeason.heat) {
            if(screen!=Screen.Sleep)BandControl(R.string.setup_band_day_label,heatDayMin,heatDayMax,editable){lo,hi->heatDayMin=lo;heatDayMax=hi}
            if(screen!=Screen.Comfort)BandControl(R.string.setup_band_sleep_label,heatSleepMin,heatSleepMax,editable){lo,hi->heatSleepMin=lo;heatSleepMax=hi}
        }else {
            if(screen!=Screen.Sleep)BandControl(R.string.setup_band_day_label,coolDayMin,coolDayMax,editable){lo,hi->coolDayMin=lo;coolDayMax=hi}
            if(screen!=Screen.Comfort)BandControl(R.string.setup_band_sleep_label,coolSleepMin,coolSleepMax,editable){lo,hi->coolSleepMin=lo;coolSleepMax=hi}
        }
        if(screen!=Screen.Comfort) {
        Row(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
            OutlinedTextField(start,{start=it},label={Label(R.string.setup_bedtime_label)},singleLine=true,modifier=Modifier.weight(1f),enabled=editable)
            OutlinedTextField(end,{end=it},label={Label(R.string.setup_waketime_label)},singleLine=true,modifier=Modifier.weight(1f),enabled=editable)
        }
        Toggle(R.string.settings_sleep_extend_label,extension,enabled=editable){extension=it}
        }
        if(setup)KeyValue(R.string.setup_initial_mode_label,stringResource(R.string.settings_mode_monitor))
    }
    }
    Box(Modifier.padding(horizontal=20.dp,vertical=8.dp)) {
        Action(if(setup)R.string.setup_start_monitor else R.string.common_save,editable,filled=setup) {
            try {
                val settings=SettingsValues(season,SettingsValuesComfortBands(
                    SettingsValuesComfortBandsHeat(SettingsBand(heatDayMin.toDouble(),heatDayMax.toDouble()),SettingsBand(heatSleepMin.toDouble(),heatSleepMax.toDouble())),
                    SettingsValuesComfortBandsCool(SettingsBand(coolDayMin.toDouble(),coolDayMax.toDouble()),SettingsBand(coolSleepMin.toDouble(),coolSleepMax.toDouble()))),
                    SettingsValuesSleep(start,end,extension),confirmed.remindWhenUnknown)
                settings.validate();save(settings,state.settings.version)
            } catch(e: IllegalArgumentException){invalid()}
        }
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
    Row(Modifier.fillMaxWidth().heightIn(min=56.dp).toggleable(checked,enabled,role=Role.Switch,onValueChange=onChecked),horizontalArrangement=Arrangement.spacedBy(12.dp),verticalAlignment=Alignment.CenterVertically) {
        Text(stringResource(key),Modifier.weight(1f));Switch(checked,null,enabled=enabled)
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
@Composable fun SettingsOverview(state:ClimateState,cfg:LocalConfig,notifications:Boolean,healthy:Boolean,open:(Screen)->Unit) {
    val settings=state.settings?.settings
    val band=settings?.let { if(it.season==CommonSeason.heat)it.comfortBands.heat.day else it.comfortBands.cool.day }
    PreferenceSection(R.string.settings_group_climate) {
        SettingsRow(R.string.settings_home_radius_label,if(cfg.homeConfigured)stringResource(R.string.settings_home_radius_value,cfg.innerM.toInt(),cfg.outerM.toInt()) else stringResource(R.string.settings_home_not_set)){open(Screen.HomeLocation)}
        SettingsRow(R.string.settings_day_band_label,band?.let{stringResource(R.string.settings_day_band_value,stringResource(if(settings.season==CommonSeason.heat)R.string.season_heat else R.string.season_cool),number(it.minC),number(it.maxC))}){open(Screen.Comfort)}
        SettingsRow(R.string.settings_sleep_band_label,settings?.sleep?.let{"${it.start}–${it.end}"}){open(Screen.Sleep)}
        SettingsRow(R.string.settings_mode_label,state.status?.control?.let{stringResource(if(it.mode==CommonMode.auto&&!it.actuationArmed)R.string.auto_not_armed else modeLabel(it.mode))}){open(Screen.Mode)}
    }
    HorizontalDivider()
    PreferenceSection(R.string.settings_group_presence) {
        SettingsRow(R.string.location_permission,permissionLabel(healthy)){open(Screen.Permissions)}
        SettingsRow(R.string.notifications,permissionLabel(notifications)){open(Screen.Permissions)}
        SettingsRow(R.string.weather_location,stringResource(if(settings?.weatherLocation==null)R.string.settings_home_not_set else R.string.configured)){open(Screen.Weather)}
    }
    HorizontalDivider()
    PreferenceSection(R.string.settings_group_data) {
        SettingsRow(R.string.connection,stringResource(when { state.authRequired -> R.string.auth_required; state.connected -> R.string.setup_check_server_ok; else -> R.string.disconnected })){open(Screen.Connection)}
        SettingsRow(R.string.settings_diagnostics_label,stringResource(if(state.status?.diagnostics?.providerHealth?.rules==CommonHealth.healthy)R.string.settings_diagnostics_ok else R.string.settings_diagnostics_warn)){open(Screen.Diagnostics)}
        SettingsRow(R.string.settings_morning_log_label){open(Screen.Morning)}
        SettingsRow(R.string.settings_export_license_label){open(Screen.Data)}
    }
}

@Composable fun Confirm(title:Int,dismiss:()->Unit,confirm:()->Unit) {
    AlertDialog(onDismissRequest=dismiss,title={Label(title)},
        confirmButton={TextButton(confirm){Label(if(title==R.string.start_auto)R.string.armed_label else R.string.confirm)}},
        dismissButton={TextButton(dismiss){Label(R.string.common_cancel)}})
}
@Composable fun ModeEditor(state:ClimateState,enabled:Boolean,save:(CommonMode,Boolean)->Unit) {
    var selected by remember(state.status?.control){mutableStateOf(state.status?.control?.mode ?: CommonMode.monitor)}
    var confirm by remember { mutableStateOf(false) }
    Column(Modifier.padding(20.dp)) {
        ModeChoices(selected){selected=it}
        val auto=selected==CommonMode.auto
        if(auto && state.status?.control?.actuationArmed==true) {
            Action(R.string.disarm,enabled){save(selected,false)}
        } else Action(if(auto)R.string.armed_label else R.string.common_save,enabled,filled=true){
            if(auto)confirm=true else save(selected,false)
        }
    }
    if(confirm)Confirm(R.string.start_auto,{confirm=false}){confirm=false;save(CommonMode.auto,true)}
}

@Composable fun WeatherEditor(cfg:LocalConfig,state:ClimateState,save:(SettingsValuesWeatherLocation?)->Unit) {
    val pending=cfg.coarseWeather()
    val enabled=state.connected && state.settings!=null && !state.busy && !state.uncertainMutation
    Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        if(pending==null)Label(R.string.home_missing)
        else {
            Label(R.string.weather_consent)
            Action(R.string.weather_send,enabled,filled=true){save(pending)}
        }
        if(state.settings?.settings?.weatherLocation!=null)Action(R.string.weather_remove,enabled){save(null)}
    }
}
@Composable fun DataEditor(enabled:Boolean,export:()->Unit,licenses:()->Unit) {
    PreferenceSection(R.string.settings_group_data) {
        TextButton(export,enabled=enabled){Label(R.string.export_action_json)}
        SettingsRow(R.string.settings_licenses,onClick=licenses)
    }
}
@Composable fun SettingsScreen(vm:ClimateViewModel,state:ClimateState,cfg:LocalConfig,screen:Screen) {
    val context=LocalContext.current
    val notifications by vm.notifications.collectAsStateWithLifecycle()
    val healthy by vm.healthy.collectAsStateWithLifecycle()
    val export=rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")){uri->if(uri!=null)vm.export(context,uri)}
    when(screen) {
        Screen.Comfort,Screen.Sleep->{
            SettingsEditor(state,screen,{vm.localMessage.value=R.string.error_invalid_request}){values,version->vm.saveSettings(values,version){vm.back()}}
            if(screen==Screen.Sleep && state.settings?.settings?.sleep?.allowPresenceExtension==true)
                Box(Modifier.padding(horizontal=20.dp)) {
                    Action(R.string.home_sleep_now_action,manualEnabled(state,vm)){vm.session("sleep")}
                }
        }
        Screen.Permissions->{
            Permissions(vm)
            val confirmed=state.settings
            if(confirmed!=null)Box(Modifier.padding(horizontal=20.dp)){
                Toggle(R.string.settings_unknown_notif_label,confirmed.settings.remindWhenUnknown,state.connected&&!state.busy&&!state.uncertainMutation){
                    vm.saveSettings(confirmed.settings.copy(remindWhenUnknown=it),confirmed.version)
                }
            }
        }
        Screen.Mode->ModeEditor(state,manualEnabled(state,vm)){mode,armed->vm.session("mode",mode,armed)}
        Screen.Data->DataEditor(state.connected,{export.launch("temp-manage.json")},{vm.open(Screen.Licenses)})
        Screen.Weather->WeatherEditor(cfg,state,vm::weather)
        else->SettingsOverview(state,cfg,notifications,healthy,vm::open)
    }
}
@Composable fun SetupScreen(vm:ClimateViewModel,state:ClimateState,cfg:LocalConfig,step:Int,change:(Int)->Unit) {
    val context=LocalContext.current
    if(step==3) {
        SettingsEditor(state,Screen.Setup,{vm.localMessage.value=R.string.error_invalid_request}) { values,version ->
            vm.saveSettings(values,version){vm.completeSetup(context)}
        }
        return
    }
    SetupStage(step,state.connected,change) {
        when(step) {
            0->ConnectionForm(vm,state,cfg)
            1->HomeLocationForm(vm,cfg){change(2)}
            2->Permissions(vm)
        }
    }
}
@Composable fun SetupStage(step:Int,connected:Boolean,change:(Int)->Unit,content:@Composable ()->Unit) {
    SetupProgress(step)
    Column(Modifier.fillMaxSize().imePadding()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            if(step==1)Text(stringResource(R.string.setup_home_heading),Modifier.padding(horizontal=20.dp,vertical=8.dp),style=MaterialTheme.typography.titleMedium)
            content()
        }
        Column(Modifier.padding(horizontal=20.dp,vertical=8.dp)) {
            if(step!=1)Action(R.string.setup_next,step!=0 || connected,filled=true){change(step+1)}
            if(step==1)TextButton({change(2)}){Label(R.string.setup_skip_for_now)}
        }
    }
}
@Composable fun SetupProgress(step:Int) {
    Row(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=8.dp),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
        repeat(4) { i ->
            Box(Modifier.weight(1f).height(4.dp).background(if(i<=step)MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant))
        }
    }
}
