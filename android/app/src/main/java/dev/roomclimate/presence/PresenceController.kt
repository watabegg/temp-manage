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

class PresenceController(private val context: Context, private val db: ClimateDb, private val config: ConfigStore, private val clock: ClimateClock) {
    fun precise() = ContextCompat.checkSelfPermission(context,Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED
    fun healthy(): Boolean = precise() && (Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context,Manifest.permission.ACCESS_BACKGROUND_LOCATION)==PackageManager.PERMISSION_GRANTED) &&
        androidx.core.location.LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))
    private fun local(row: PresenceRow?) = if(row!=null && row.bootId==clock.bootId()) LocalPresence(CommonPresence.valueOf(row.presence),row.leavingSinceMs) else LocalPresence()
    private val pendingIntent: PendingIntent get() = PendingIntent.getBroadcast(context,10,Intent(context,GeofenceReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or if(Build.VERSION.SDK_INT>=31) PendingIntent.FLAG_MUTABLE else 0)

    suspend fun record(value: LocalPresence,source:String,permissions:Boolean=healthy()) =
        transition(source,permissions=permissions) { _,_,_ -> value }

    private suspend fun transition(source:String, fixMs:Long?=null, permissions:Boolean=healthy(),
                                   reduce:(LocalPresence,Long,Long)->LocalPresence?) {
        val value=db.withTransaction {
            val last=db.dao().latest()
            val now=clock.elapsedMs()
            val boot=clock.bootId()
            val observed=fixMs ?: now
            val nextState=reduce(local(last),now,now-observed) ?: return@withTransaction null
            if(nextState.state==CommonPresence.home && (!healthy() || !newerHome(last,boot,observed))) return@withTransaction null
            // A second delayed EXIT must not move the comparison time backwards.
            if(last!=null && last.bootId==boot && last.presence in listOf("leaving","away") &&
                fixMs!=null && fixMs<=last.elapsedMs-last.initialAgeMs)return@withTransaction null
            val evidence=if(nextState.state==CommonPresence.away && fixMs==null) nextState.leavingSinceMs ?: observed else observed
            val age=(now-evidence).coerceAtLeast(0)
            val identity=db.dao().identity() ?: Identity(installEpoch=newId(),sequence=0)
            val next=identity.sequence+1
            check(next<=9_007_199_254_740_991L)
            db.dao().identity(identity.copy(sequence=next))
            val wall=clock.wallNow()
            db.dao().insert(PresenceRow(newId(),identity.installEpoch,next,nextState.state.name,source,utc(wall.minusMillis(age)),
                now,boot,age,permissions,utc(wall),leavingSinceMs=nextState.leavingSinceMs))
            nextState
        } ?: return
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

        val results=FloatArray(1)
        Location.distanceBetween(c.latitude!!,c.longitude!!,location.latitude,location.longitude,results)
        transition("fresh_location",location.elapsedRealtimeNanos/1_000_000) { previous,now,age ->
            PresenceReducer.location(previous,results[0],location.accuracy,age,now,c.innerM,c.outerM)
        }
    }
    suspend fun fence(transition: Int, ids: List<String>, location: Location?) {
        if(!healthy()) { permissionCheck();return }
        if(transition==Geofence.GEOFENCE_TRANSITION_EXIT && "home-outer" in ids) {
            // Missing triggering location is a revocation at receipt, never positive evidence.
            val fix=location?.let{it.elapsedRealtimeNanos/1_000_000}?.takeIf{it in 1..clock.elapsedMs()}
            transition("geofence",fix) { previous,now,_ ->
                if(previous.state in listOf(CommonPresence.leaving,CommonPresence.away)) previous
                else PresenceReducer.leave(fix ?: now)
            }
        } else if(transition==Geofence.GEOFENCE_TRANSITION_DWELL && "home-inner" in ids && location!=null) {
            transition("geofence",location.elapsedRealtimeNanos/1_000_000) { _,_,age ->
                PresenceReducer.dwell().takeIf{age in 0..PresenceReducer.MAX_LOCATION_AGE_MS}
            }
        }
    }
    suspend fun advanceDeparture() {
        transition("geofence") { previous,now,_ -> PresenceReducer.advance(previous,now).takeUnless{it==previous} }
    }
    suspend fun resetAfterBoot() { record(LocalPresence(),"manual",permissions=healthy());register() }
}
