package dev.roomclimate.ui

import androidx.compose.runtime.*
import dev.roomclimate.R
import dev.roomclimate.data.*
import dev.roomclimate.presence.*
import kotlinx.coroutines.launch

@Composable fun DebugPanel(vm: ClimateViewModel) {
    var confirm by remember{mutableStateOf<CommonPresence?>(null)}
    Section(R.string.debug_title) {
        CommonPresence.entries.forEach {presence->Action(when(presence){CommonPresence.home->R.string.debug_home;CommonPresence.leaving->R.string.debug_leaving;CommonPresence.away->R.string.debug_away;CommonPresence.unknown->R.string.debug_unknown}){confirm=presence}}
    }
    if(confirm!=null)androidx.compose.material3.AlertDialog(onDismissRequest={confirm=null},title={Label(R.string.debug_title)},text={Label(R.string.debug_warning)},confirmButton={
        androidx.compose.material3.TextButton({val presence=confirm!!;confirm=null;vm.graph.scope.launch{vm.graph.presence.record(if(presence==CommonPresence.leaving)PresenceReducer.leave(vm.graph.clock.elapsedMs()) else LocalPresence(presence),"manual")}}){Label(R.string.debug_inject)}
    },dismissButton={androidx.compose.material3.TextButton({confirm=null}){Label(R.string.common_cancel)}})
}
