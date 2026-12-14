package dev.roomclimate.notifications

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.*
import dev.roomclimate.*
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*
import dev.roomclimate.sync.ClimateWork
import kotlinx.coroutines.runBlocking
import androidx.room.withTransaction
import kotlinx.serialization.encodeToString
import java.time.Instant

data class Push(val id:String,val episode:String?,val title:String,val body:String,val expires:Instant)
fun parsePush(data:Map<String,String>,now:Instant):Push? {
    val id=data["notificationId"]?.takeIf{Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,127}").matches(it)} ?: return null
    val expires=runCatching{Instant.parse(data["expiresAt"])}.getOrNull()?.takeIf{it>now} ?: return null
    val episode=when(data["kind"]) {
        "away_reminder" -> data["awayEpisodeId"]?.takeIf{it.isNotBlank()} ?: return null
        "test","dependency_failure" -> null
        else -> return null
    }
    val title=if(data["kind"]=="test")"テスト通知" else data["title"] ?: return null
    return Push(id,episode,title,data["body"] ?: return null,expires)
}

object ClimateNotifications {
    const val CHANNEL="climate_alerts"
    fun createChannel(context: Context) {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL,context.getString(R.string.app_name),NotificationManager.IMPORTANCE_DEFAULT).apply {
                description=context.getString(R.string.notification_channel_description)
                lockscreenVisibility=Notification.VISIBILITY_PRIVATE
            })
    }
    fun register(context: Context) {
        if(!BuildConfig.FCM_ENABLED)return
        if(FirebaseApp.getApps(context).isEmpty())return
        FirebaseMessaging.getInstance().register().addOnFailureListener {
            // Keep observations working when push setup fails. Diagnostics show registration as unavailable.
        }
    }
    fun permitted(context: Context) = (Build.VERSION.SDK_INT<33 || ContextCompat.checkSelfPermission(context,Manifest.permission.POST_NOTIFICATIONS)==PackageManager.PERMISSION_GRANTED) &&
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        context.getSystemService(NotificationManager::class.java).getNotificationChannel(CHANNEL)?.importance!=NotificationManager.IMPORTANCE_NONE
    @android.annotation.SuppressLint("MissingPermission")
    fun display(context: Context,push:Push):Boolean {
        val (notificationId,episodeId,title,body,expiresAt)=push
        val ttl=expiresAt.toEpochMilli()-System.currentTimeMillis()
        if(ttl<=0 || !permitted(context))return false
        val tag=episodeId?.takeIf { it.isNotBlank() } ?: notificationId
        val intent=Intent(context,MainActivity::class.java).putExtra("awayEpisodeId",episodeId).putExtra("notificationId",notificationId)
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending=PendingIntent.getActivity(context,tag.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification=NotificationCompat.Builder(context,CHANNEL).setSmallIcon(R.drawable.ic_thermostat)
            .setContentTitle(title).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(pending)
            .setAutoCancel(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setTimeoutAfter(ttl.coerceAtMost(1_800_000)).build()
        NotificationManagerCompat.from(context).notify(tag,0,notification)
        return true
    }
}
// FID mode uses onRegistered; legacy onNewToken is disabled by the stable SDK opt-in.
@android.annotation.SuppressLint("MissingFirebaseInstanceTokenRefresh")
class ClimateMessagingService: FirebaseMessagingService() {
    override fun onRegistered(installationId: String) {
        val graph=(application as ClimateApp).graph
        runBlocking { graph.config.destination(installationId,true);ClimateWork.sync(applicationContext) }
    }
    override fun onUnregistered(installationId: String) {
        val graph=(application as ClimateApp).graph
        runBlocking { if(graph.config.current().fid==installationId)graph.config.destination(null,false) }
    }
    override fun onMessageReceived(message: RemoteMessage) {
        val push=parsePush(message.data,Instant.now()) ?: return
        val graph=(application as ClimateApp).graph
        // Firebase invokes this on a worker thread. Finish local persistence before returning.
        runBlocking {
            val dao=graph.db.dao()
            val epoch=graph.repository.identity().installEpoch
            graph.db.withTransaction {
                val key="notification:${push.id}"
                if(dao.cache(key)!=null)return@withTransaction
                if(!ClimateNotifications.display(applicationContext,push))return@withTransaction
                val at=utc(Instant.now())
                dao.cache(CacheRow(key,"displayed",at))
                dao.cache(CacheRow("receipt:${push.id}",Wire.encodeToString(JobsReceiptRequest(epoch,push.id)),at))
            }
            ClimateWork.receipts(applicationContext)
        }
    }
}
