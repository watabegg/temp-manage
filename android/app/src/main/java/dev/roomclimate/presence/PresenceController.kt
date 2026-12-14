package dev.roomclimate.presence

import android.Manifest
import android.app.PendingIntent
import android.content.*
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.room.withTransaction
import com.google.android.gms.location.*
import com.google.android.gms.tasks.CancellationTokenSource
import dev.roomclimate.data.*
import dev.roomclimate.sync.ClimateWork
import kotlinx.coroutines.*
import kotlinx.coroutines.tasks.await
import java.time.Instant

class PresenceController(private val context: Context, private val db: ClimateDb, private val config: ConfigStore, private val clock: ClimateClock) {
    fun precise() = ContextCompat.checkSelfPermission(context,Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED
    fun healthy(): Boolean = precise() && (Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context,Manifest.permission.ACCESS_BACKGROUND_LOCATION)==PackageManager.PERMISSION_GRANTED) &&
        androidx.core.location.LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))
    private fun local(row: PresenceRow?) = if(row!=null && row.bootId==clock.bootId()) LocalPresence(CommonPresence.valueOf(row.presence),row.leavingSinceMs) else LocalPresence()
    private val pendingIntent: PendingIntent get() = PendingIntent.getBroadcast(context,10,Intent(context,GeofenceReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or if(Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0)

    suspend fun record(value: LocalPresence, source: String, ageMs: Long = 0, observedAt: Instant = clock.wallNow(), permissions: Boolean = healthy()) {
        db.withTransaction {
            val identity=db.dao().identity() ?: Identity(installEpoch=newId(),sequence=0)
            val next=identity.sequence+1
            check(next<=9_007_199_254_740_991L)
            db.dao().identity(identity.copy(sequence=next))
            db.dao().insert(PresenceRow(newId(),identity.installEpoch,next,value.state.name,source,utc(observedAt),clock.elapsedMs(),clock.bootId(),
                ageMs,permissions,utc(clock.wallNow()),leavingSinceMs=value.leavingSinceMs))
        }
        val urgent=value.state!=CommonPresence.home
        ClimateWork.sync(context,urgent)
        if(value.state==CommonPresence.leaving) ClimateWork.departure(context)
    }
    suspend fun permissionCheck() {
        val last=db.dao().latest()
        if(!healthy() && (last==null || last.permissionsHealthy || last.presence!="unknown"))
            record(LocalPresence(),"manual",permissions=false)
        else if(last!=null && last.bootId!=clock.bootId()) record(LocalPresence(),"manual",permissions=healthy())
    }
    @android.annotation.SuppressLint("MissingPermission")
    suspend fun register() {
        permissionCheck()
        val c=config.current()
        val client=LocationServices.getGeofencingClient(context)
        if(!healthy() || !c.homeConfigured) { runCatching { client.removeGeofences(pendingIntent).await() }; return }
        val inner=Geofence.Builder().setRequestId("home-inner").setCircularRegion(c.latitude!!,c.longitude!!,c.innerM)
            .setExpirationDuration(Geofence.NEVER_EXPIRE).setLoiteringDelay(PresenceReducer.DWELL_MS.toInt())
            .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_DWELL).build()
        val outer=Geofence.Builder().setRequestId("home-outer").setCircularRegion(c.latitude,c.longitude,c.outerM)
            .setExpirationDuration(Geofence.NEVER_EXPIRE).setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT).build()
        client.addGeofences(GeofencingRequest.Builder().setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_DWELL or GeofencingRequest.INITIAL_TRIGGER_EXIT)
            .addGeofences(listOf(inner,outer)).build(),pendingIntent).await()
    }
    @android.annotation.SuppressLint("MissingPermission")
    suspend fun freshLocation(): Location? {
        if(!precise()) return null
        val token=CancellationTokenSource()
        return try {
            withTimeoutOrNull(20_000) {
                LocationServices.getFusedLocationProviderClient(context).getCurrentLocation(
                    CurrentLocationRequest.Builder().setPriority(Priority.PRIORITY_HIGH_ACCURACY)
                        .setMaxUpdateAgeMillis(0).setDurationMillis(15_000).build(),token.token).await()
            }
        } catch(e: SecurityException) { null } catch(e: Exception) { if(e is CancellationException)throw e;null }
        finally { token.cancel() }
    }
    suspend fun observeFresh() {
        permissionCheck(); advanceDeparture()
        if(!healthy()) return
        val c=config.current(); if(!c.homeConfigured)return
        val location=freshLocation() ?: return
        val age=(clock.elapsedMs()-location.elapsedRealtimeNanos/1_000_000)
        val results=FloatArray(1)
        Location.distanceBetween(c.latitude!!,c.longitude!!,location.latitude,location.longitude,results)
        val previous=local(db.dao().latest())
        val next=PresenceReducer.location(previous,results[0],location.accuracy,age,clock.elapsedMs(),c.innerM,c.outerM) ?: return
        // Repeated outside fixes may confirm AWAY; they must never reset the original departure time.
        record(next,"fresh_location",age,clock.wallNow().minusMillis(age.coerceAtLeast(0)))
    }
    suspend fun fence(transition: Int, ids: List<String>, location: Location?) {
        if(!healthy()) { permissionCheck();return }
        val previous=local(db.dao().latest())
        if(transition==Geofence.GEOFENCE_TRANSITION_EXIT && "home-outer" in ids) {
            if(previous.state !in listOf(CommonPresence.leaving,CommonPresence.away)) record(PresenceReducer.leave(clock.elapsedMs()),"geofence")
        } else if(transition==Geofence.GEOFENCE_TRANSITION_DWELL && "home-inner" in ids) {
            // Do not turn a delayed/stale dwell callback into new HOME evidence.
            val age=location?.let { clock.elapsedMs()-it.elapsedRealtimeNanos/1_000_000 } ?: return
            if(age in 0..PresenceReducer.MAX_LOCATION_AGE_MS)
                record(PresenceReducer.dwell(),"geofence",age,clock.wallNow().minusMillis(age))
        }
    }
    suspend fun advanceDeparture() {
        val previous=local(db.dao().latest()); val next=PresenceReducer.advance(previous,clock.elapsedMs())
        if(next!=previous) record(next,"geofence",(clock.elapsedMs() - requireNotNull(next.leavingSinceMs)).coerceAtLeast(0),clock.wallNow().minusMillis((clock.elapsedMs() - requireNotNull(next.leavingSinceMs)).coerceAtLeast(0)))
    }
    suspend fun resetAfterBoot() { record(LocalPresence(),"manual",permissions=healthy());register() }
}
