package dev.roomclimate

import android.app.Application
import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import dev.roomclimate.data.*
import dev.roomclimate.notifications.ClimateNotifications
import dev.roomclimate.presence.PresenceController
import dev.roomclimate.sync.ClimateWork
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import java.time.Instant

class AndroidClimateClock(private val context: Context): ClimateClock {
    override fun elapsedMs() = SystemClock.elapsedRealtime()
    override fun wallNow(): Instant = Instant.now()
    override fun bootId() = Settings.Global.getInt(context.contentResolver,Settings.Global.BOOT_COUNT,-1)
}
class ClimateGraph(val context: Context) {
    val scope=CoroutineScope(SupervisorJob()+Dispatchers.IO)
    val clock=AndroidClimateClock(context)
    val vault=TokenVault(context)
    val config=ConfigStore(context)
    val db=ClimateDb.open(context)
    val api=ClimateApi({ config.current().baseUrl },{ vault.read() })
    val repository=ClimateRepository(db,api,config,vault,clock)
    val presence=PresenceController(context,db,config,clock)
    val syncLock=Mutex()
}
class ClimateApp: Application() {
    lateinit var graph: ClimateGraph
        private set
    override fun onCreate() {
        super.onCreate()
        graph=ClimateGraph(this)
        ClimateNotifications.createChannel(this)
        ClimateWork.schedule(this)
    }
}
