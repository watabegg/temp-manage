package dev.roomclimate.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import java.time.Instant
import kotlinx.serialization.json.*

@Composable fun KeyValue(key: Int,value: String) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical=4.dp),horizontalArrangement=Arrangement.SpaceBetween) {
        Text(stringResource(key),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value,style=MaterialTheme.typography.bodyMedium)
    }
}
@Composable fun healthText(health: CommonHealth?) = stringResource(when(health){CommonHealth.healthy->R.string.settings_diagnostics_ok;CommonHealth.degraded->R.string.health_degraded;CommonHealth.unavailable->R.string.health_unavailable;else->R.string.health_unknown})
@Composable fun DiagnosticsScreen(vm: ClimateViewModel,state: ClimateState,cfg: LocalConfig) {
    val pending by vm.pendingEvents.collectAsStateWithLifecycle();val healthy by vm.healthy.collectAsStateWithLifecycle()
    val notifications by vm.notifications.collectAsStateWithLifecycle()
    DiagnosticsContent(state,cfg,pending,healthy,notifications,{vm.refresh()}){DebugPanel(vm)}

}
@Composable private fun DiagnosticSection(key: Int,content: @Composable ColumnScope.()->Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal=20.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(2.dp)) {
        Text(stringResource(key),style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.primary,modifier=Modifier.padding(bottom=4.dp))
        content()
    }
}
@Composable private fun DiagnosticValue(key: Int,value: String) {
    FlowRow(Modifier.fillMaxWidth().padding(vertical=3.dp),horizontalArrangement=Arrangement.SpaceBetween) {
        Text(stringResource(key),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value,style=MaterialTheme.typography.bodySmall)
    }
}
@Composable fun DiagnosticsContent(state: ClimateState,cfg: LocalConfig,pending: Int,healthy: Boolean,notifications: Boolean,onRefresh: ()->Unit,extra:@Composable ()->Unit={}) {
    val status=state.status;val diag=status?.diagnostics
    val context=LocalContext.current
    var copied by remember{mutableStateOf(false)}
    val unknown=stringResource(R.string.common_value_unknown)
    val diagnosticTitle=stringResource(R.string.diag_title)
    Column(Modifier.fillMaxSize()) {
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
    if(diag==null)DiagnosticSection(R.string.diag_title){Label(R.string.diag_empty)}
    DiagnosticSection(R.string.diag_group_server) {
        DiagnosticValue(R.string.diag_key_release_id,diag?.releaseId ?: unknown)
        DiagnosticValue(R.string.diag_key_last_tick,localTime(diag?.lastTickAt))
        DiagnosticValue(R.string.diag_key_control_revision,status?.controlRevision?.toString() ?: unknown)
        DiagnosticValue(R.string.diag_key_mode_armed,status?.control?.let {
            stringResource(modeLabel(it.mode))+" / "+stringResource(if(it.actuationArmed)R.string.armed_on else R.string.armed_off)
        } ?: unknown)
    }
    HorizontalDivider(Modifier.padding(horizontal=20.dp))
    DiagnosticSection(R.string.diag_group_sensor) {
        state.sensorFailure?.let { DiagnosticValue(R.string.diag_key_sensor_failure,stringResource(when(it) {
            "gateway_unconfigured" -> R.string.sensor_unconfigured
            "gateway_rejected" -> R.string.sensor_rejected
            "timeout" -> R.string.sensor_timeout
            "invalid_sensor" -> R.string.sensor_invalid
            else -> R.string.connection_failed
        })) }
        DiagnosticValue(R.string.diag_key_last_sensor_fetch,localTime(diag?.lastSensorFetchAt))
        DiagnosticValue(R.string.diag_key_sensor_ts_quality,status?.sensor?.measuredAt?.let(::localTime) ?: stringResource(R.string.measurement_unknown))
        DiagnosticValue(R.string.diag_key_last_weather,localTime(diag?.lastWeatherAt))
    }
    HorizontalDivider(Modifier.padding(horizontal=20.dp))
    DiagnosticSection(R.string.diag_group_decision) {
        DiagnosticValue(R.string.diag_key_last_decision,localTime(diag?.lastDecisionAt))
        DiagnosticValue(R.string.diag_key_provider,when(diag?.lastDecisionProvider) {
            StatusDiagnosticsLastDecisionProvider.openai -> "OpenAI"
            StatusDiagnosticsLastDecisionProvider.workers_ai -> "Workers AI"
            StatusDiagnosticsLastDecisionProvider.rules -> "ルール"
            null -> unknown
        })
        diag?.providerHealth?.let {
            DiagnosticValue(R.string.diag_key_provider_health,"OpenAI ${healthText(it.openai)} · Workers AI ${healthText(it.workersAi)} · ルール ${healthText(it.rules)}")
        }
        diag?.dailyAttempts?.let{
            DiagnosticValue(R.string.diag_key_daily_attempts,"${it.decisionCycles} / 100")
            DiagnosticValue(R.string.diag_attempts,"OpenAI ${it.openai} · Workers AI ${it.workersAi}")
            DiagnosticValue(R.string.diag_key_tokens_today,"入力 ${it.inputTokens} · 出力 ${it.outputTokens}")
        }
        DiagnosticValue(R.string.diag_key_last_command_result,diag?.lastCommandResult?.let { stringResource(commandResultLabel(it)) } ?: unknown)
        DiagnosticValue(R.string.diag_key_outcome_unknown_24h,if(state.nextCursor!=null)unknown else state.events.filterIsInstance<EventsItem.Command>().count{it.data.result==CommonCommandResult.outcome_unknown && state.updatedAt?.let {at->Instant.parse(it.data.preparedAt)>=Instant.parse(at).minusSeconds(86400)}==true}.toString())
        state.events.filterIsInstance<EventsItem.Decision>().firstOrNull()?.let {DiagnosticValue(R.string.reason_code,it.data.reasonJa)}
    }
    HorizontalDivider(Modifier.padding(horizontal=20.dp))
    DiagnosticSection(R.string.diag_group_presence) {
        DiagnosticValue(R.string.diag_key_last_presence_evidence,localTime(status?.presence?.lastPresenceEvidenceAt))
        DiagnosticValue(R.string.diag_key_last_device_contact,localTime(status?.presence?.lastDeviceContactAt))
        DiagnosticValue(R.string.diag_key_sleep_lease,listOfNotNull(status?.automationPermission?.basis?.let {
            stringResource(if(it==PresencePermissionBasis.sleep) R.string.basis_sleep else R.string.basis_normal)
        },status?.automationPermission?.expiresAt?.let{chartTime(it)}).joinToString(" / ").ifEmpty { unknown })
        DiagnosticValue(R.string.diag_key_epoch_seq,status?.presence?.lastEvidence?.let{it.installEpoch+" / "+it.sequence} ?: unknown)
        DiagnosticValue(R.string.diag_key_push_health,listOfNotNull(healthText(diag?.pushHealth),maskedFid(cfg.fid)).joinToString(" / "))
        DiagnosticValue(R.string.diag_local_push,stringResource(when{!BuildConfig.FCM_ENABLED->R.string.diag_fcm_disabled;cfg.pushRegistered->R.string.diag_fcm_registered;else->R.string.diag_fcm_pending}))
        DiagnosticValue(R.string.diag_permissions,stringResource(if(notifications&&healthy)R.string.setup_perm_granted else R.string.setup_perm_not_granted))
        DiagnosticValue(R.string.diag_pending,pending.toString())
    }
    extra()
    }
    FlowRow(Modifier.padding(horizontal=20.dp),horizontalArrangement=Arrangement.spacedBy(12.dp)) {
        OutlinedButton({
            val payload=diagnosticPayload(state)
            context.getSystemService(android.content.ClipboardManager::class.java).setPrimaryClip(android.content.ClipData.newPlainText(diagnosticTitle,payload))
            copied=true
        },enabled=status!=null){Label(R.string.diag_action_copy)}
        TextButton(onRefresh,enabled=!state.busy){Label(R.string.diag_action_refresh)}
    }
    if(copied)Label(R.string.diag_copied,modifier=Modifier.padding(horizontal=20.dp))
    }
}
internal fun diagnosticPayload(state: ClimateState): String = buildJsonObject {
    state.status?.let { status ->
        Wire.encodeToJsonElement(Status.serializer(),status).jsonObject.forEach { (key,value) -> put(key,value) }
    }
    state.sensorFailure?.let { put("sensorFailure",it) }
    state.events.filterIsInstance<EventsItem.Decision>().firstOrNull()?.let {
        put("reasonCode",it.data.reasonCode.name)
    }
}.toString()

fun maskedFid(fid:String?)=fid?.let { "…"+if(it.length>4)it.takeLast(4) else "" }
@Composable fun LicensesScreen() {
    val context=LocalContext.current
    val text=remember{context.assets.open("licenses.txt").bufferedReader().use{it.readText()}}
    Section(R.string.settings_licenses){Label(R.string.license_open_meteo);Text(text)}
}
