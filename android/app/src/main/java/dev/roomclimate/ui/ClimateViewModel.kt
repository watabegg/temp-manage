package dev.roomclimate.ui

import android.content.Context
import android.net.Uri
import androidx.lifecycle.*
import dev.roomclimate.*
import dev.roomclimate.R
import dev.roomclimate.BuildConfig
import dev.roomclimate.data.*
import dev.roomclimate.notifications.ClimateNotifications
import dev.roomclimate.sync.ClimateWork
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import java.time.*

@Suppress("EnumEntryName")
enum class Screen { Home, History, Settings, Setup, Diagnostics, Morning, Away, Detail, Connection, HomeLocation, Licenses, Permissions, Comfort, Sleep, Mode, Weather, Data }
class ClimateViewModel(val graph: ClimateGraph): ViewModel() {
    val repository=graph.repository
    val state=repository.state
    val config=graph.config.flow.stateIn(viewModelScope,SharingStarted.Eagerly,LocalConfig())
    val screen=MutableStateFlow(Screen.Home)
    val precise=MutableStateFlow(false)
    val healthy=MutableStateFlow(false)
    val notifications=MutableStateFlow(false)
    val pendingEvents=MutableStateFlow(0)
    val selectedEvent=MutableStateFlow<EventsItem?>(null)
    val notificationEpisode=MutableStateFlow<String?>(null)
    val localMessage=MutableStateFlow<Int?>(null)
    val refreshing=MutableStateFlow(false)
    val feedbackBusy=MutableStateFlow(false)
    private var refreshJob: Job?=null
    @Volatile private var refreshGeneration=0
    val rangeHours=MutableStateFlow(6)
    val now=MutableStateFlow(graph.clock.wallNow())
    private var observedSetup=false
    private val cacheLoaded=viewModelScope.launch(Dispatchers.IO) {
        repository.loadCache()
        val c=graph.config.current()
        if(!c.setupComplete && !observedSetup)screen.value=Screen.Setup
    }
    init {
        viewModelScope.launch { while(true) { now.value=repository.estimatedServerNow() ?: graph.clock.wallNow();delay(30_000) } }
    }
    fun open(value: Screen) {
        repository.clearNotice()
        remoteFeedback.reject(null)
        localMessage.value=null
        observedSetup=true
        screen.value=value
        if(value==Screen.History) { series(rangeHours.value);events() }
        if(value==Screen.Diagnostics)events()
        if(value==Screen.Morning)viewModelScope.launch(Dispatchers.IO){repository.loadSeries(24)}
    }
    fun notification(episode: String?) {
        notificationEpisode.value=episode
        open(notificationScreen(episode))
        refreshJob?.cancel()
        refresh()
    }
    fun back() { open(if(screen.value in listOf(Screen.Diagnostics,Screen.Connection,Screen.HomeLocation,Screen.Licenses,Screen.Permissions,Screen.Comfort,Screen.Sleep,Screen.Mode,Screen.Weather,Screen.Data))Screen.Settings else if(screen.value==Screen.Detail)Screen.History else Screen.Home) }
    fun foreground(context: Context) {
        precise.value=graph.presence.precise();healthy.value=graph.presence.healthy();notifications.value=ClimateNotifications.permitted(context)
        viewModelScope.launch(Dispatchers.IO) {
            cacheLoaded.join()
            graph.config.rememberPermissions(healthy.value,notifications.value)
            ClimateWork.reconcile(context)
            if(graph.config.current().baseUrl.isNotEmpty()) {
                repository.refresh()
            }
            pendingEvents.value=graph.db.dao().pendingCount()
        }
        ClimateNotifications.register(context)
    }
    fun refresh() {
        if(refreshJob?.isActive==true)return
        val generation=++refreshGeneration
        refreshing.value=true
        refreshJob=viewModelScope.launch(Dispatchers.IO) {
            try {
                repository.refresh()
                when(screen.value) {
                    Screen.Away->repository.loadSeries(1)
                    Screen.Morning->repository.loadSeries(24)
                    Screen.History->repository.loadSeries(rangeHours.value,true)
                    else->Unit
                }
                if(screen.value in listOf(Screen.History,Screen.Away,Screen.Diagnostics))repository.loadEvents()
            } finally {if(generation==refreshGeneration)refreshing.value=false}
        }
    }
    fun connect(url: String,token: String,done: ()->Unit = {}) {
        viewModelScope.launch(Dispatchers.IO) {
            try { repository.connect(url,token);withContext(Dispatchers.Main){done()} }
            catch(e: Exception) { if(e is CancellationException)throw e;localMessage.value=if(e is IllegalArgumentException)R.string.error_invalid_request else R.string.connection_failed }
        }
    }
    fun session(action: String,mode: CommonMode?=null,armed: Boolean=false,until: Instant?=null) {
        remoteFeedback.reject(null)
        viewModelScope.launch {
            val result=withContext(Dispatchers.IO) { repository.session(action,mode,armed,until) }
            if(result==null && action in listOf("pause","resume"))
                remoteFeedback.reject(state.value.errorMessage ?: graph.context.getString(R.string.error_send_failed))
        }
    }
    fun saveSettings(values: SettingsValues,expectedVersion: Long,done: ()->Unit = {}) {
        viewModelScope.launch(Dispatchers.IO) { if(repository.settings(values,expectedVersion)!=null) withContext(Dispatchers.Main){done()} }
    }
    fun weather(location:SettingsValuesWeatherLocation?) {
        val settings=state.value.settings ?: return
        viewModelScope.launch(Dispatchers.IO) {
            if(repository.settings(settings.settings.copy(weatherLocation=location),settings.version,true)!=null)
                withContext(Dispatchers.Main){back()}
        }
    }
    internal val remoteFeedback=RemoteFeedback(viewModelScope)
    val sending=MutableStateFlow<DesiredAcState?>(null)
    private val adjustment=TemperatureAdjustment(viewModelScope)
    fun adjust(desired: DesiredAcState) {
        remoteFeedback.reject(null)
        adjustment.cancel()
        val before=state.value.lastAccepted()
        if(before?.power!=DesiredAcStatePower.on || desired.setpointC==before.setpointC)return
        adjustment.schedule {
            if(state.value.lastAccepted()==before) send(desired)
        }
    }
    fun send(desired: DesiredAcState) {
        adjustment.cancel()
        if(sending.value!=null)return
        sending.value=desired
        remoteFeedback.reject(null)
        viewModelScope.launch {
            try {
                val ack=withContext(Dispatchers.IO) { repository.command(desired.power,desired.setpointC,desired.mode) }
                remoteFeedback.reject(when(ack?.result) {
                    CommonCommandResult.api_accepted -> null
                    null -> state.value.errorMessage ?: graph.context.getString(R.string.error_send_failed)
                    else -> ack.messageJa
                },manual=true)
            } finally { sending.value=null }
        }
    }
    fun stop() {
        send((state.value.lastAccepted() ?: DesiredAcState(DesiredAcStatePower.off,CommonSeason.heat,22.0,DesiredAcStateFan.auto)).copy(power=DesiredAcStatePower.off))
    }
    fun reconcile(commandId: String?=null) {viewModelScope.launch(Dispatchers.IO){
        val target=commandId ?: state.value.command?.takeIf{it.result==CommonCommandResult.outcome_unknown}?.commandId
        if(target!=null)repository.checkCommandResult(target)else repository.reconcileCommands()
        repository.loadEvents()
    }}
    fun events(more: Boolean=false) {viewModelScope.launch(Dispatchers.IO){repository.loadEvents(more)}}
    fun series(hours: Int) {rangeHours.value=hours;viewModelScope.launch(Dispatchers.IO){repository.loadSeries(hours,true)}}
    fun testNotification() {viewModelScope.launch(Dispatchers.IO){repository.testNotification()}}
    fun evaluate() {viewModelScope.launch(Dispatchers.IO){repository.evaluate()}}
    fun feedback(rating: FeedbackRequestRating, observedAt: Instant?, note: String?) {
        if(feedbackBusy.value)return
        feedbackBusy.value=true
        viewModelScope.launch(Dispatchers.IO) {
            try {repository.feedback(rating,observedAt,note);ClimateWork.feedback(graph.context)}
            catch(e: Exception){if(e is CancellationException)throw e;localMessage.value=R.string.morning_log_save_failed}
            finally {feedbackBusy.value=false}
        }
    }
    fun currentLocation(done: (Double,Double)->Unit) {
        viewModelScope.launch(Dispatchers.IO) {
            val location=graph.presence.freshLocation()
            if(location==null || graph.clock.elapsedMs()-location.elapsedRealtimeNanos/1_000_000 !in 0..120_000)
                localMessage.value=R.string.location_unavailable
            else withContext(Dispatchers.Main){done(location.latitude,location.longitude)}
        }
    }
    fun saveHome(pin:HomePin,inner:Float,outer:Float,context: Context,done: ()->Unit) {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                graph.config.home(pin.lat,pin.lon,inner,outer)
                graph.presence.record(dev.roomclimate.presence.LocalPresence(),"manual")
                ClimateWork.reconcile(context)
                localMessage.value=R.string.home_saved
                withContext(Dispatchers.Main){done()}
            } catch(e: Exception) {if(e is CancellationException)throw e;localMessage.value=R.string.error_invalid_request}
        }
    }
    fun completeSetup(context: Context) {
        viewModelScope.launch(Dispatchers.IO) {
            if(repository.session("mode",CommonMode.monitor,false)==null)return@launch
            graph.config.completed(true);ClimateWork.reconcile(context)
            withContext(Dispatchers.Main){open(Screen.Home)}
        }
    }
    fun export(context: Context,uri: Uri) {
        viewModelScope.launch(Dispatchers.IO) {
            try {
                val to=repository.serverNow() ?: graph.clock.wallNow();val from=to.minusSeconds(7*86400)
                requireNotNull(context.contentResolver.openOutputStream(uri,"wt")).bufferedWriter().use { output ->
                    graph.api.writeExport(utc(from),utc(to),output)
                }
                localMessage.value=R.string.export_done
            } catch(e: Exception){if(e is CancellationException)throw e;localMessage.value=R.string.export_failed}
        }
    }
}

internal class RemoteFeedback(private val scope: CoroutineScope) {
    val resetEdits=MutableStateFlow(0)
    val rejection=MutableStateFlow<String?>(null)
    private var timer: Job?=null

    fun reject(message: String?,manual: Boolean=false) {
        timer?.cancel()
        rejection.value=message
        if(message==null)return
        if(manual)resetEdits.value++
        timer=scope.launch {
            delay(5000)
            rejection.value=null
        }
    }
}

internal class TemperatureAdjustment(private val scope: CoroutineScope) {
    private var pending: Job?=null
    fun cancel() { pending?.cancel() }
    fun schedule(send:()->Unit) {
        cancel()
        pending=scope.launch {
            delay(1500)
            pending=null
            send()
        }
    }
}
