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
import kotlinx.coroutines.launch
import java.time.Instant

object ClimateNotifications {
    const val CHANNEL="climate_alerts"
    fun createChannel(context: Context) {
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL,context.getString(R.string.notif_channel_name),NotificationManager.IMPORTANCE_DEFAULT).apply {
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
        NotificationManagerCompat.from(context).areNotificationsEnabled()
    @android.annotation.SuppressLint("MissingPermission")
    fun display(context: Context,notificationId: String,episodeId: String?,expiresAt: Instant,body: String) {
        val ttl=expiresAt.toEpochMilli()-System.currentTimeMillis()
        if(ttl<=0 || !permitted(context))return
        val tag=episodeId?.takeIf { it.isNotBlank() } ?: notificationId
        val intent=Intent(context,MainActivity::class.java).putExtra("awayEpisodeId",episodeId).putExtra("notificationId",notificationId)
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending=PendingIntent.getActivity(context,tag.hashCode(),intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification=NotificationCompat.Builder(context,CHANNEL).setSmallIcon(R.drawable.ic_climate)
            .setContentTitle(context.getString(if(episodeId!=null)R.string.notif_away_title else R.string.notification_title)).setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(pending)
            .setAutoCancel(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setTimeoutAfter(ttl.coerceAtMost(1_800_000)).build()
        NotificationManagerCompat.from(context).notify(tag,0,notification)
    }
}
// FID mode uses onRegistered; legacy onNewToken is disabled by the stable SDK opt-in.
@android.annotation.SuppressLint("MissingFirebaseInstanceTokenRefresh")
class ClimateMessagingService: FirebaseMessagingService() {
    override fun onRegistered(installationId: String) {
        val graph=(application as ClimateApp).graph
        graph.scope.launch { graph.config.destination(installationId,true);ClimateWork.sync(applicationContext) }
    }
    override fun onUnregistered(installationId: String) {
        val graph=(application as ClimateApp).graph
        graph.scope.launch { if(graph.config.current().fid==installationId)graph.config.destination(null,false) }
    }
    override fun onMessageReceived(message: RemoteMessage) {
        val id=message.data["notificationId"] ?: message.messageId ?: return
        if(!Regex("[A-Za-z0-9_-]{1,128}").matches(id))return
        val expires=message.data["expiresAt"]?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return
        val graph=(application as ClimateApp).graph
        graph.scope.launch {
            if(graph.db.dao().cache("notification:$id")!=null)return@launch
            if(expires<=Instant.now())return@launch
            if(ClimateNotifications.permitted(applicationContext)) {
                ClimateNotifications.display(applicationContext,id,message.data["awayEpisodeId"],expires,
                    message.notification?.body ?: getString(R.string.notif_away_body_no_cmd))
                graph.db.dao().cache(CacheRow("notification:$id","displayed",utc(Instant.now())))
            }
        }
    }
}
