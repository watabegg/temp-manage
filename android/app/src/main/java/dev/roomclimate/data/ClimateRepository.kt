package dev.roomclimate.data

import androidx.room.withTransaction
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException
import java.time.Instant

/** All screen actions read this confirmed state; transient form edits live separately in Compose. */
data class ClimateState(val status: Status? = null, val settings: SettingsResponse? = null,
    val trend:TrendEvents?=null, val awaySeries:SeriesResponse?=null, val series: SeriesResponse? = null, val events: List<EventsItem> = emptyList(), val nextCursor: String? = null,
    val connectionFailures: Int = 0, val accepted: AcceptedCommand? = null, val missingSince: String? = null,
    val connected: Boolean = false, val busy: Boolean = false, val authRequired: Boolean = false,
    val uncertainMutation: Boolean = false, val errorCode: String? = null, val errorMessage: String? = null, val notice: Notice? = null,
    val updatedAt: String? = null, val seriesUpdatedAt: String? = null, val eventsUpdatedAt: String? = null, val command: CommandRecord? = null, val unresolvedCommands: Int = 0, val sensorFailure: String? = null)
enum class Notice { ACKNOWLEDGED, REQUEST_QUEUED, FEEDBACK_SAVED, FEEDBACK_LOCAL, HOME_SAVED, EXPORTED }
fun canSendManual(state: ClimateState, on: Boolean, serverNow: Instant?): Boolean =
    state.connected && !state.busy && !state.authRequired && !state.uncertainMutation && serverNow != null &&
        (!on || (state.status?.automationPermission?.allowed == true && state.status.automationPermission.expiresAt?.let { Instant.parse(it) > serverNow } == true))

class ClimateRepository(val db: ClimateDb, val api: ClimateApi, val config: ConfigStore, private val vault: TokenVault, val clock: ClimateClock) {
    private val mutable = MutableStateFlow(ClimateState())
    val state = mutable.asStateFlow()
    private val mutation = Mutex()
    private val refreshLock = Mutex()
    @Volatile private var anchor: ServerAnchor? = null
    fun serverNow(): Instant? = runCatching { anchor?.now(clock.elapsedMs()) }.getOrNull()
    fun estimatedServerNow(): Instant? = runCatching { anchor?.estimate(clock.elapsedMs()) }.getOrNull()
    suspend fun identity(): Identity = db.withTransaction {
        db.dao().identity() ?: Identity(installEpoch=newId(),sequence=0).also { db.dao().identity(it) }
    }
    suspend fun loadCache() {
        if(db.dao().cache("endpoint")?.body != config.current().baseUrl) return
        val status=db.dao().cache("status");val settings=db.dao().cache("settings")
        val accepted=db.dao().cache("accepted")?.let { decodeAccepted(it.body) }
        val missingSince=db.dao().cache("missingSince")?.body?.ifEmpty { null }
        val series=db.dao().cache("series");val events=db.dao().cache("events")
        val unresolved=db.dao().unresolved().size
        mutable.update { it.copy(accepted=accepted,missingSince=missingSince,status=status?.let { row -> runCatching { Wire.decodeFromString<Status>(row.body) }.getOrNull() },
            settings=settings?.let { row -> runCatching { Wire.decodeFromString<SettingsResponse>(row.body) }.getOrNull() },
            series=series?.let { row -> runCatching { Wire.decodeFromString<SeriesResponse>(row.body) }.getOrNull() },
            nextCursor=events?.let { row -> runCatching { Wire.decodeFromString<EventsResponse>(row.body).nextCursor }.getOrNull() },
            events=events?.let { row -> runCatching { Wire.decodeFromString<EventsResponse>(row.body).items }.getOrNull() } ?: emptyList(),
            updatedAt=status?.fetchedAt, seriesUpdatedAt=series?.fetchedAt, eventsUpdatedAt=events?.fetchedAt,
            connected=false,unresolvedCommands=unresolved) }
    }
    suspend fun connect(url: String, token: String) {
        val endpoint = validatedBackend(url)
        if(token.isNotEmpty()) vault.write(token)
        require(vault.read()!=null)
        config.connection(endpoint)
        mutable.update { ClimateState(busy=true) }
        anchor=null
        // Do not leak a prior endpoint's cached observations into a new connection.
        try { refreshOrThrow();registerDevice() } catch(e: Exception) { failure(e,false);throw e }
        finally { mutable.update { it.copy(busy=false) } }
    }
    suspend fun registerDevice(snapshot:LocalConfig?=null) {
        val c=snapshot ?: config.current(); val id=identity()
        val ack=api.register(DeviceRegisterRequest(id.installEpoch,c.fid?.takeIf { c.pushRegistered }?.let {
            DeviceRegisterRequestNotificationDestination(DeviceRegisterRequestNotificationDestinationType.fid,it)
        }))
        require(ack.installEpoch==id.installEpoch)
    }
    suspend fun refresh() {
        try { refreshOrThrow() } catch(e: Exception) {
            failure(e,false)
            if(!e.isConnectionFailure()) return
            kotlinx.coroutines.delay(1500)
            if(!state.value.connected) try { refreshOrThrow() } catch(retry: Exception) { failure(retry,false) }
        }
    }
    private suspend fun refreshOrThrow(recoverHistory: Boolean=true) = refreshLock.withLock {
        var sensorFailure: String? = null
        val sent=clock.elapsedMs()
        val status=api.status { sensorFailure=it }
        val received=clock.elapsedMs()
        val settings=api.settings().also { it.settings.validate() }
        require(settings.version == status.settingsVersion || settings.controlRevision >= status.controlRevision)
        if(status.controlRevision < (mutable.value.status?.controlRevision ?: 0)) return@withLock
        anchor=ServerAnchor(Instant.parse(status.serverTime),(sent+received)/2,received,received-sent)
        val now=utc(clock.wallNow())
        val knowledge=status.acKnowledge
        val missingSince=state.value.nextMissingSince(status)
        val accepted=when {
            knowledge.lastCommand==null -> null
            knowledge.lastCommandResult==CommonCommandResult.api_accepted ->
                newer(state.value.accepted,knowledge.acceptedCommand())
            !recoverHistory -> state.value.latestAccepted()
            else -> findAccepted(state.value.latestAccepted()) { api.events(it) }
        }
        db.dao().cache(CacheRow("endpoint",config.current().baseUrl,now))
        db.dao().cache(CacheRow("status",Wire.encodeToString(status),now))
        db.dao().cache(CacheRow("settings",Wire.encodeToString(settings),now))
        db.dao().cache(CacheRow("missingSince",missingSince.orEmpty(),now))
        db.dao().cache(CacheRow("accepted",Wire.encodeToString(accepted),now))
        val unresolved=db.dao().unresolved().size
        mutable.update { it.copy(accepted=accepted,missingSince=missingSince,connectionFailures=0,status=status,sensorFailure=sensorFailure,settings=settings,connected=true,authRequired=false,
            uncertainMutation=false,errorCode=null,errorMessage=null,updatedAt=now,unresolvedCommands=unresolved) }
    }
    private suspend fun intentTime(): String {
        if(serverNow()==null || !state.value.connected) refreshOrThrow()
        return utc(serverNow() ?: throw IOException("Clock sync unavailable"))
    }
    private suspend fun <T> action(block: suspend ()->T): T? {
        if(!mutation.tryLock()) return null // do not queue a second user's intent behind a network call
        mutable.update { it.copy(busy=true,notice=null,errorCode=null,errorMessage=null) }
        return try { block() } catch(e: Exception) { failure(e,true); null }
        finally { mutable.update { it.copy(busy=false) };mutation.unlock() }
    }
    private fun failure(error: Throwable, mutating: Boolean) {
        if(error is CancellationException) throw error
        mutable.update { it.withFailure(error,mutating) }
    }
    suspend fun session(action: String, mode: CommonMode? = null, armed: Boolean = false, until: Instant? = null) = action {
        refreshOrThrow()
        val id=newId();val time=intentTime()
        val request: SessionRequest = when(action) {
            "pause" -> SessionRequest.Pause(id,time,until?.let(::utc))
            "resume" -> SessionRequest.Resume(id,time)
            "sleep" -> SessionRequest.Sleep(id,time)
            "mode" -> SessionRequest.Mode(id,time,requireNotNull(mode),armed)
            else -> throw IllegalArgumentException()
        }
        val ack=api.session(request)
        require(ack.requestId==id && ack.controlRevision >= (state.value.status?.controlRevision ?: 0))
        mutable.update { current -> current.copy(status=current.status?.copy(control=ack.control,automationPermission=ack.automationPermission,controlRevision=ack.controlRevision),notice=Notice.ACKNOWLEDGED,updatedAt=utc(clock.wallNow())) }
        // The ACK already confirms this request even if a subsequent read fails.
        refresh()
    }
    suspend fun settings(values: SettingsValues,expectedVersion: Long = state.value.settings?.version ?: 0,weatherConsent:Boolean=false) = action {
        values.validate();refreshOrThrow()
        val before=state.value.settings ?: throw IOException()
        val id=newId(); val ack=api.settings(SettingsUpdateRequest(id,intentTime(),expectedVersion,values),weatherConsent)
        require(ack.requestId==id && ack.version>before.version && ack.controlRevision>=before.controlRevision)
        mutable.update { it.copy(settings=ack,notice=Notice.ACKNOWLEDGED) }
        db.dao().cache(CacheRow("settings",Wire.encodeToString(ack),utc(clock.wallNow())))
        refresh()
    }
    suspend fun command(power: DesiredAcStatePower, setpoint: Double? = null, mode: CommonSeason? = null) = action {
        // A manual stop must not wait for event pagination.
        refreshOrThrow(recoverHistory=false)
        val current=state.value
        require(power==DesiredAcStatePower.off || (current.status?.automationPermission?.allowed==true && current.status.automationPermission.expiresAt?.let { Instant.parse(it) > requireNotNull(serverNow()) }==true))
        val season=mode ?: current.settings?.settings?.season ?: CommonSeason.heat
        val last=current.status?.acKnowledge?.lastCommand
        val desired=if(power==DesiredAcStatePower.off && last!=null) last.copy(power=power) else
            DesiredAcState(power,season,setpoint ?: if(season==CommonSeason.heat)22.0 else 27.0,DesiredAcStateFan.auto)
        val request=CommandRequest(identity().installEpoch,intentTime(),desired)
        val key=newId(); val lookup=CommandLookup(key,Wire.encodeToString(request),request.clientCreatedAt)
        db.dao().command(lookup) // store for result lookup, never for delayed dispatch
        val ack=try { sendCommandWithRecovery(api,request,key) } catch(e: ApiException) {
            db.dao().command(lookup.copy(unresolved=false));throw e
        }
        saveCommand(lookup,ack)
        refresh()
        ack
    }
    private suspend fun rememberAccepted(candidate: AcceptedCommand?) {
        if(candidate==null)return
        refreshLock.withLock {
            val accepted=newer(state.value.accepted,candidate)
            db.dao().cache(CacheRow("accepted",Wire.encodeToString(accepted),utc(clock.wallNow())))
            mutable.update { it.copy(accepted=accepted) }
        }
    }
    private suspend fun saveCommand(lookup: CommandLookup, ack: CommandRecord) {
        require(ack.source==CommandRecordSource.manual)
        rememberAccepted(ack.acceptedCommand())
        db.dao().command(lookup.copy(commandId=ack.commandId,unresolved=ack.result in listOf(CommonCommandResult.prepared,CommonCommandResult.issuing)))
        val unresolved=db.dao().unresolved().size
        mutable.update { it.copy(command=ack,unresolvedCommands=unresolved) }
    }
    /** Explicit history lookup: GET only, including terminal outcome_unknown records. */
    suspend fun checkCommandResult(commandId: String) = action {
        val ack=api.command(commandId)
        require(ack.commandId==commandId)
        rememberAccepted(ack.acceptedCommand())
        mutable.update {it.copy(command=ack,events=it.events.map { event ->
            if(event is EventsItem.Command && event.data.commandId==commandId) EventsItem.Command(ack) else event
        })}
        refresh()
    }
    suspend fun reconcileCommands() = action {
        refreshOrThrow()
        for(lookup in db.dao().unresolved()) {
            // If the response was completely lost, the API supplied no commandId. Expired identical POST can only look up a result.
            val ack=if(lookup.commandId!=null) api.command(lookup.commandId) else {
                if(!mayLookupExpiredIntent(lookup.createdAt,state.value.status?.serverTime)) continue
                try { api.command(Wire.decodeFromString(lookup.body),lookup.idempotencyKey) }
                catch(e: ApiException) {
                    if(e.error?.code==ErrorCode.intent_expired || e.status==404) {db.dao().command(lookup.copy(unresolved=false));continue}
                    throw e
                }
            }
            saveCommand(lookup,ack)
        }
    }
    private val seriesLock=Mutex()
    suspend fun loadSeries(hours: Int,trend:Boolean=false) = seriesLock.withLock {
        if(hours==1)mutable.update{it.copy(awaySeries=null)}
        if(trend)mutable.update{it.copy(trend=null)}

        try {
            val now=serverNow() ?: clock.wallNow()
            val step=if(hours>24)3600L else if(hours>6)900L else 60L
            val to=Instant.ofEpochSecond(now.epochSecond/step*step)
            val data=api.series(utc(to.minusSeconds(hours*3600L)),utc(to),if(step==3600L)"1h" else if(step==900L)"15m" else "1m")
            if(hours==1) {
                mutable.update{it.copy(awaySeries=data)}
                return@withLock
            }
            db.dao().cache(CacheRow("series",Wire.encodeToString(data),utc(clock.wallNow())))
            mutable.update { it.copy(series=data,seriesUpdatedAt=utc(clock.wallNow()),trend=null) }
            if(trend) {
                val history=api.rangeEvents(Instant.parse(data.from))
                mutable.update{it.copy(trend=history)}
            }
        } catch(e: Exception) { failure(e,false) }
    }
    suspend fun loadEvents(more: Boolean = false) {
        try {
            val response=api.events(if(more)state.value.nextCursor else null)
            rememberAccepted(response.items.latestAccepted())
            if(!more) db.dao().cache(CacheRow("events",Wire.encodeToString(response),utc(clock.wallNow())))
            mutable.update { it.copy(events=if(more)it.events+response.items else response.items,nextCursor=response.nextCursor,eventsUpdatedAt=utc(clock.wallNow())) }
        } catch(e: Exception) { failure(e,false) }
    }
    fun displayed(ack:JobsReceiptResponse) { mutable.update { it.copy(events=it.events.withReceipt(ack)) } }
    suspend fun testNotification() = action { api.testNotification();mutable.update { it.copy(notice=Notice.REQUEST_QUEUED) } }
    suspend fun evaluate() = action { api.evaluate();mutable.update { it.copy(notice=Notice.REQUEST_QUEUED) } }
    suspend fun feedback(rating: FeedbackRequestRating, observedAt: Instant? = null, note: String? = null) {
        require(note == null || note.length<=500)
        // Feedback is observation only; this outbox never contains control/session/settings requests.
        db.dao().feedback(FeedbackRow(newId(),rating.name,utc(observedAt ?: serverNow() ?: clock.wallNow()),note))
        mutable.update { it.copy(notice=Notice.FEEDBACK_LOCAL) }
    }
    fun clearNotice() { mutable.update { it.copy(notice=null,errorCode=null,errorMessage=null) } }
}

fun List<EventsItem>.withReceipt(ack:JobsReceiptResponse)=map {
    if(it is EventsItem.Notification && it.data.notificationId==ack.notificationId)
        it.copy(data=it.data.copy(status=EventsNotificationStatus.acknowledged,ackAt=ack.ackAt))
    else it
}

/** An HTTP rejection confirms the request outcome and keeps the server's short reason visible. */
fun ClimateState.withFailure(error: Throwable, mutating: Boolean): ClimateState {
    val apiError=error as? ApiException
    return copy(connected=if(apiError?.status==401 || error.isConnectionFailure()) false else connected,
        connectionFailures=if(error.isConnectionFailure()) connectionFailures+1 else 0,
        authRequired=apiError?.status==401 || authRequired,
        uncertainMutation=mutating && apiError==null,
        errorCode=apiError?.error?.code?.name ?: if(error is IllegalArgumentException) "invalid_request" else "connection_failed",
        errorMessage=apiError?.error?.messageJa?.replace(Regex("[\\r\\n]+")," ")?.trim()?.take(120)?.takeIf { it.isNotEmpty() })
}

private fun Throwable.isConnectionFailure() = this is IOException && (this !is ApiException || status>=500)

fun ClimateState.nextMissingSince(next: Status): String? =
    if(next.sensor!=null) null else missingSince ?: next.serverTime

@kotlinx.serialization.Serializable
data class AcceptedCommand(val desired: DesiredAcState, val at: String?, val id: String? = null)

fun decodeAccepted(body: String): AcceptedCommand? = runCatching {
    Wire.decodeFromString<AcceptedCommand?>(body)
}.recoverCatching {
    // Legacy rows have no timestamp and lose to any dated observation.
    AcceptedCommand(Wire.decodeFromString<DesiredAcState>(body),null)
}.getOrNull()

private fun CommandRecord.acceptedCommand() = if(result==CommonCommandResult.api_accepted)
    AcceptedCommand(desiredState,dispatchedAt ?: preparedAt,commandId) else null

private fun StatusAcKnowledge.acceptedCommand() =
    if(lastCommandResult==CommonCommandResult.api_accepted && lastCommand!=null)
        AcceptedCommand(lastCommand,lastCommandAt) else null

private fun newer(a: AcceptedCommand?, b: AcceptedCommand?): AcceptedCommand? = when {
    a==null -> b
    b==null -> a
    a.at==null -> b
    b.at==null -> a
    Instant.parse(b.at)>Instant.parse(a.at) -> b
    b.at==a.at && a.id==null -> b
    else -> a
}

private fun List<EventsItem>.latestAccepted() = asSequence().filterIsInstance<EventsItem.Command>()
    .mapNotNull { it.data.acceptedCommand() }.maxByOrNull { Instant.parse(it.at) }

// Events are newest first. Keep this lookup independent of the user's history cursor.
internal suspend fun findAccepted(cached: AcceptedCommand?, page: suspend (String?)->EventsResponse): AcceptedCommand? {
    var cursor:String?=null
    do {
        val response=page(cursor)
        response.items.latestAccepted()?.let { return newer(cached,it) }
        if(cached?.at!=null && response.items.lastOrNull()?.let { Instant.parse(eventTime(it))<Instant.parse(cached.at) }==true) break
        cursor=response.nextCursor
    } while(cursor!=null)
    return cached
}

fun ClimateState.latestAccepted() = newer(newer(accepted,status?.acKnowledge?.acceptedCommand()),events.latestAccepted())
fun ClimateState.lastAccepted() = latestAccepted()?.desired
