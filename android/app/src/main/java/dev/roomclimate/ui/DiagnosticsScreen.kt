package dev.roomclimate.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*

@Composable fun KeyValue(key: Int,value: String) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical=4.dp),horizontalArrangement=Arrangement.SpaceBetween) {
        Text(stringResource(key),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value,style=MaterialTheme.typography.bodyMedium)
    }
}
@Composable fun healthText(health: CommonHealth?) = stringResource(when(health){CommonHealth.healthy->R.string.health_healthy;CommonHealth.degraded->R.string.health_degraded;CommonHealth.unavailable->R.string.health_unavailable;else->R.string.health_unknown})
@Composable fun DiagnosticsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val pending by vm.pendingEvents.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle()
    val notifications by vm.notifications.collectAsStateWithLifecycle()
    DiagnosticsContent(state,cfg,pending,healthy,notifications,{vm.refresh()},{vm.testNotification()})
    DebugPanel(vm)
}
@Composable fun DiagnosticsContent(state: ClimateState,cfg: LocalConfig,pending: Int,healthy: Boolean,notifications: Boolean,onRefresh: ()->Unit,onTest: ()->Unit) {
    val status=state.status;val diag=status?.diagnostics
    if(diag==null)Section(R.string.settings_section_diagnostics){Label(R.string.diag_empty)}
    Section(R.string.diag_group_sensor) {
        KeyValue(R.string.diag_sensor_fetch,stringResource(R.string.pair_values,localTime(diag?.lastTickAt),localTime(diag?.lastSensorFetchAt)))
        KeyValue(R.string.diag_sensor_time,status?.sensor?.measuredAt?.let{localTime(it)} ?: stringResource(R.string.measurement_unknown))
        KeyValue(R.string.diag_weather_time,stringResource(R.string.pair_values,localTime(status?.weather?.fetchedAt),localTime(status?.weather?.sourceTime)))
        KeyValue(R.string.diag_last_command,stringResource(R.string.pair_values,diag?.lastCommandResult?.name ?: stringResource(R.string.value_unknown),localTime(status?.acKnowledge?.lastCommandAt)))
    }
    Section(R.string.diag_group_presence) {
        Text(stringResource(R.string.diag_contact_vs_presence,localTime(status?.presence?.lastDeviceContactAt),localTime(status?.presence?.lastPresenceEvidenceAt)),style=MaterialTheme.typography.bodyMedium)
        Text(stringResource(R.string.diag_sleep_lease,status?.automationPermission?.basis?.name ?: stringResource(R.string.value_unknown),localTime(status?.automationPermission?.expiresAt)),style=MaterialTheme.typography.bodyMedium)
        Text(stringResource(R.string.diag_location_outbox,stringResource(if(healthy)R.string.perm_always else R.string.perm_not_granted),pending),style=MaterialTheme.typography.bodyMedium)
        KeyValue(R.string.diag_version,status?.controlRevision?.toString() ?: stringResource(R.string.value_unknown))
        KeyValue(R.string.diag_raw_state,listOfNotNull(status?.presence?.observedState?.name,status?.control?.mode?.name,status?.control?.actuationArmed?.toString(),diag?.sensorTimestampQuality?.name).joinToString(" / "))
    }
    Section(R.string.diag_group_decision) {
        KeyValue(R.string.diag_decision,localTime(diag?.lastDecisionAt))
        KeyValue(R.string.diag_provider,stringResource(R.string.diag_provider_value,healthText(diag?.providerHealth?.openai),healthText(diag?.providerHealth?.workersAi),healthText(diag?.providerHealth?.rules)))
        diag?.dailyAttempts?.let{Text(stringResource(R.string.diag_today_tokens,it.inputTokens.toString(),it.outputTokens.toString()),style=MaterialTheme.typography.bodyMedium)}
        state.events.filterIsInstance<EventsItem.Decision>().take(5).forEach {KeyValue(R.string.reason_code,it.data.reasonCode.name)}
        status?.acKnowledge?.estimateEvidence?.forEach{KeyValue(R.string.diag_raw_state,it)}
    }
    Section(R.string.diag_group_push) {
        KeyValue(R.string.diag_local_push,stringResource(when{!BuildConfig.FCM_ENABLED->R.string.diag_fcm_disabled;cfg.pushRegistered->R.string.diag_fcm_registered;else->R.string.diag_fcm_pending}))
        KeyValue(R.string.diag_permissions,stringResource(if(notifications)R.string.permission_granted else R.string.permission_missing))
        KeyValue(R.string.diag_server_push,healthText(diag?.pushHealth))
        KeyValue(R.string.diag_release_label,diag?.releaseId ?: stringResource(R.string.value_unknown))
        Action(R.string.common_retry_fetch,!state.busy,onClick=onRefresh)
        Action(R.string.onboarding_test_notifications,BuildConfig.FCM_ENABLED&&state.connected&&!state.busy,onClick=onTest)
    }
}
@Composable fun LicensesScreen() {
    val context=LocalContext.current
    val text=remember{context.assets.open("licenses.txt").bufferedReader().use{it.readText()}}
    Section(R.string.settings_licenses){Label(R.string.license_text);Label(R.string.api_message,text)}
}
