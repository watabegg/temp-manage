package dev.roomclimate.presence

import android.content.*
import com.google.android.gms.location.GeofencingEvent
import dev.roomclimate.ClimateApp
import dev.roomclimate.data.*
import dev.roomclimate.sync.ClimateWork
import kotlinx.coroutines.*

class GeofenceReceiver: BroadcastReceiver() {
    override fun onReceive(context: Context,intent: Intent) {
        val event=GeofencingEvent.fromIntent(intent) ?: return
        val pending=goAsync()
        val graph=(context.applicationContext as ClimateApp).graph
        graph.scope.launch {
            try { withTimeout(8_000) {
                if(event.hasError()) graph.presence.record(LocalPresence(),"geofence",permissions=false)
                else graph.presence.fence(event.geofenceTransition,event.triggeringGeofences?.map { it.requestId } ?: emptyList(),event.triggeringLocation)
            } } finally { pending.finish() }
        }
    }
}
class RestoreReceiver: BroadcastReceiver() {
    override fun onReceive(context: Context,intent: Intent) {
        if(intent.action !in setOf(Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_MY_PACKAGE_REPLACED,Intent.ACTION_USER_UNLOCKED,
                Intent.ACTION_TIME_CHANGED,Intent.ACTION_TIMEZONE_CHANGED,"android.location.MODE_CHANGED")) return
        ClimateWork.reconcile(context,intent.action==Intent.ACTION_BOOT_COMPLETED)
    }
}
