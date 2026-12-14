package dev.roomclimate.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.*
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*

@Composable fun KeyValue(key: Int,value: String) {
    Column(Modifier.fillMaxWidth().padding(vertical=4.dp)) {
        Text(stringResource(key),style=MaterialTheme.typography.bodyMedium)
        Text(value,style=MaterialTheme.typography.bodySmall.copy(fontFamily=FontFamily.Monospace))
    }
}
@Composable fun healthText(health: CommonHealth?) = stringResource(when(health){CommonHealth.healthy->R.string.health_healthy;CommonHealth.degraded->R.string.health_degraded;CommonHealth.unavailable->R.string.health_unavailable;else->R.string.health_unknown})
@Composable fun DiagnosticsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val pending by vm.pendingEvents.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle()
    val diagnostics=state.status?.diagnostics
    Section(R.string.diag_group_server) {
        KeyValue(R.string.diag_snapshot_time,stringResource(R.string.diag_as_of,localTime(state.updatedAt)))
        KeyValue(R.string.diag_tick,localTime(diagnostics?.lastTickAt))
        KeyValue(R.string.diag_release,diagnostics?.releaseId ?: stringResource(R.string.value_unknown))
        KeyValue(R.string.diag_revision,state.status?.controlRevision?.toString() ?: stringResource(R.string.value_unknown))
        Action(R.string.diag_recheck){vm.refresh()}
    }
    Section(R.string.diag_group_sensor) {
        KeyValue(R.string.diag_sensor,localTime(diagnostics?.lastSensorFetchAt))
        KeyValue(R.string.diag_weather,localTime(diagnostics?.lastWeatherAt))
        KeyValue(R.string.diag_sensor_quality,diagnostics?.sensorTimestampQuality?.name ?: stringResource(R.string.value_unknown))
    }
    Section(R.string.diag_group_decision) {
        KeyValue(R.string.diag_decision,localTime(diagnostics?.lastDecisionAt))
        KeyValue(R.string.diag_provider,stringResource(R.string.diag_provider_value,healthText(diagnostics?.providerHealth?.openai),healthText(diagnostics?.providerHealth?.workersAi),healthText(diagnostics?.providerHealth?.rules)))
        diagnostics?.dailyAttempts?.let {KeyValue(R.string.diag_attempts,stringResource(R.string.diag_pair,it.openai,it.workersAi));KeyValue(R.string.diag_tokens,stringResource(R.string.diag_pair,it.inputTokens,it.outputTokens))}
        Action(R.string.action_evaluate,state.connected&&!state.busy){vm.evaluate()}
    }
    Section(R.string.diag_group_presence) {
        KeyValue(R.string.diag_contact,localTime(state.status?.presence?.lastDeviceContactAt))
        KeyValue(R.string.diag_pending,pending.toString())
        KeyValue(R.string.diag_permissions,stringResource(if(healthy)R.string.perm_always else R.string.perm_not_granted))
        KeyValue(R.string.diag_permission_until,localTime(state.status?.automationPermission?.expiresAt))
    }
    Section(R.string.diag_group_push) {
        KeyValue(R.string.diag_local_push,stringResource(when{!BuildConfig.FCM_ENABLED->R.string.diag_fcm_disabled;cfg.pushRegistered->R.string.diag_fcm_registered;else->R.string.diag_fcm_pending}))
        KeyValue(R.string.diag_server_push,healthText(diagnostics?.pushHealth))
        Action(R.string.settings_notif_test,BuildConfig.FCM_ENABLED&&state.connected&&!state.busy){vm.testNotification()}
    }
    DebugPanel(vm)
}
@Composable fun LicensesScreen() {
    val context=LocalContext.current
    val text=remember {context.assets.open("licenses.txt").bufferedReader().use{it.readText()}}
    Section(R.string.settings_license){Label(R.string.license_text);Label(R.string.api_message,text)}
}
