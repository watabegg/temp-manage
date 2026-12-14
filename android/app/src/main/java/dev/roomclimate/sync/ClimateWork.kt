package dev.roomclimate.sync

import android.content.Context
import androidx.room.withTransaction
import androidx.work.*
import dev.roomclimate.ClimateApp
import dev.roomclimate.data.*
import dev.roomclimate.presence.*
import kotlinx.coroutines.CancellationException
import java.util.concurrent.TimeUnit

fun deliveryName(urgent:Boolean)=if(urgent)"presence-revocation" else "presence-delivery"
fun LocalConfig.registrationKey(epoch:String)=listOf(epoch,fid.takeIf{pushRegistered},registrationGeneration).joinToString(":")

object ClimateWork {
    private fun network() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    fun schedule(context: Context) {
        // Location observation must run even offline. Network-constrained delivery is separate work.
        WorkManager.getInstance(context).enqueueUniquePeriodicWork("presence-refresh",ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<PresenceRefreshWorker>(15,TimeUnit.MINUTES).build())
    }
    fun sync(context: Context,urgent: Boolean = false) {
        val request=OneTimeWorkRequestBuilder<PresenceSyncWorker>().setConstraints(network())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL,30,TimeUnit.SECONDS).apply {
                if(urgent) setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
            }.build()
        WorkManager.getInstance(context).enqueueUniqueWork(deliveryName(urgent),if(urgent)ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.APPEND_OR_REPLACE,request)
    }
    fun receipts(context:Context) {
        WorkManager.getInstance(context).enqueueUniqueWork("receipt-delivery",ExistingWorkPolicy.APPEND_OR_REPLACE,
            OneTimeWorkRequestBuilder<ReceiptWorker>().setConstraints(network()).build())
    }
    fun feedback(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork("feedback-delivery",ExistingWorkPolicy.APPEND_OR_REPLACE,
            OneTimeWorkRequestBuilder<FeedbackSyncWorker>().setConstraints(network()).build())
    }
    fun departure(context: Context) {
        WorkManager.getInstance(context).enqueueUniqueWork("departure-confirmation",ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<DepartureWorker>().setInitialDelay(10,TimeUnit.MINUTES).build())
    }
    fun reconcile(context: Context,boot: Boolean = false) {
        schedule(context)
        WorkManager.getInstance(context).enqueueUniqueWork("presence-restore",ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<RestoreWorker>().setInputData(workDataOf("boot" to boot)).build())
    }
}
class PresenceRefreshWorker(context: Context,params: WorkerParameters): CoroutineWorker(context,params) {
    override suspend fun doWork(): Result {
        val graph=(applicationContext as ClimateApp).graph
        try { graph.presence.observeFresh() } catch(e: Exception) { if(e is CancellationException) throw e }
        ClimateWork.sync(applicationContext)
        ClimateWork.feedback(applicationContext)
        ClimateWork.receipts(applicationContext)
        return Result.success()
    }
}
class DepartureWorker(context: Context,params: WorkerParameters): CoroutineWorker(context,params) {
    override suspend fun doWork(): Result {
        (applicationContext as ClimateApp).graph.presence.advanceDeparture()
        return Result.success()
    }
}
class RestoreWorker(context: Context,params: WorkerParameters): CoroutineWorker(context,params) {
    override suspend fun doWork(): Result {
        val graph=(applicationContext as ClimateApp).graph
        try {
            if(inputData.getBoolean("boot",false))graph.presence.resetAfterBoot() else graph.presence.register()
            graph.presence.observeFresh()
        } catch(e: Exception) { if(e is CancellationException) throw e }
        ClimateWork.sync(applicationContext,true)
        return Result.success()
    }
}
class PresenceSyncWorker(context: Context,params: WorkerParameters): CoroutineWorker(context,params) {
    override suspend fun getForegroundInfo(): ForegroundInfo {
        val context=applicationContext
        context.getSystemService(android.app.NotificationManager::class.java).createNotificationChannel(
            android.app.NotificationChannel("presence_sync",context.getString(dev.roomclimate.R.string.presence_sync_channel),android.app.NotificationManager.IMPORTANCE_LOW))
        val notification=androidx.core.app.NotificationCompat.Builder(context,"presence_sync")
            .setSmallIcon(dev.roomclimate.R.drawable.ic_thermostat).setContentTitle(context.getString(dev.roomclimate.R.string.presence_sync_title))
            .setContentText(context.getString(dev.roomclimate.R.string.presence_sync_body)).setOngoing(true).build()
        return ForegroundInfo(41,notification)
    }
    override suspend fun doWork(): Result {
        val graph=(applicationContext as ClimateApp).graph
        val config=graph.config.current()
        if(config.baseUrl.isEmpty() || graph.vault.read()==null) return Result.success()
        return try {
            graph.syncLock.lock()
            try {
                graph.presence.permissionCheck()
                val current=graph.config.current()
                val fingerprint=current.registrationKey(graph.repository.identity().installEpoch)
                if(graph.db.dao().cache("registration")?.body!=fingerprint) {
                    graph.repository.registerDevice(current)
                    graph.db.dao().cache(CacheRow("registration",fingerprint,utc(graph.clock.wallNow())))
                }
                repeat(10) { // bounded drain; next periodic wake covers a larger backlog
                    val request=graph.db.withTransaction {
                        presenceBatch(graph.repository.identity().installEpoch,graph.db.dao().latest(),graph.db.dao().pending(),graph.db.dao().pendingCount(),graph.presence.healthy(),graph.clock)
                    }
                    val ack=graph.api.presence(request)
                    graph.db.withTransaction { graph.db.dao().ack(ack.recordedEventIds);graph.db.dao().prune() }
                    if(graph.db.dao().pendingCount()==0) return Result.success()
                }
                Result.retry()
            } finally { graph.syncLock.unlock() }
        } catch(e: ApiException) {
            // Old epochs and revoked credentials need explicit reconnection, never silently replace a newer install.
            if(e.status in listOf(400,401,409)) Result.failure() else Result.retry()
        } catch(e: Exception) { if(e is CancellationException)throw e;Result.retry() }
    }
}

class FeedbackSyncWorker(context: Context,params: WorkerParameters): CoroutineWorker(context,params) {
    override suspend fun doWork(): Result {
        val graph=(applicationContext as ClimateApp).graph
        if(graph.config.current().baseUrl.isEmpty() || graph.vault.read()==null)return Result.success()
        return try {
            for(row in graph.db.dao().pendingFeedback()) {
                val ack=graph.api.feedback(FeedbackRequest(row.requestId,FeedbackRequestRating.valueOf(row.rating),row.observedAt,row.note))
                if(ack.requestId==row.requestId)graph.db.dao().ackFeedback(row.requestId)
            }
            Result.success()
        } catch(e: ApiException) {if(e.status==401)Result.failure()else Result.retry()}
          catch(e: Exception) {if(e is CancellationException)throw e;Result.retry()}
    }
}

class ReceiptWorker(context:Context,params:WorkerParameters):CoroutineWorker(context,params) {
    override suspend fun doWork():Result {
        val graph=(applicationContext as ClimateApp).graph
        val dao=graph.db.dao()
        for(row in dao.receipts()) {
            val request=Wire.decodeFromString<JobsReceiptRequest>(row.body)
            try {
                val response=graph.api.receipt(request)
                if(response.notificationId!=request.notificationId)return Result.retry()
                dao.remove(row.key)
                graph.repository.displayed(response)
            } catch(e:ApiException) {
                when(e.status) {
                    404,409 -> dao.remove(row.key)
                    400,401 -> return Result.failure()
                    else -> return Result.retry()
                }
            } catch(e:java.io.IOException) { return Result.retry() }
        }
        return if(dao.receipts().isEmpty())Result.success() else Result.retry()
    }
}
