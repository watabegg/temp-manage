package dev.roomclimate.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.*
import kotlinx.serialization.json.*
import okhttp3.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

val Wire = Json { ignoreUnknownKeys = false; explicitNulls = true; encodeDefaults = false }
class ApiException(val status: Int, val error: Error?): IOException("HTTP $status")

fun validatedBackend(value: String): String {
    val url = value.trim().toHttpUrl()
    require(url.scheme == "https" && url.username.isEmpty() && url.password.isEmpty() && url.query == null && url.fragment == null)
    require(url.encodedPath == "/")
    return url.toString()
}

class ClimateApi(
    private val endpoint: suspend () -> String,
    private val bearer: () -> String?,
    private val client: OkHttpClient = OkHttpClient.Builder().callTimeout(12,TimeUnit.SECONDS)
        .connectTimeout(5,TimeUnit.SECONDS).readTimeout(10,TimeUnit.SECONDS)
        .retryOnConnectionFailure(false).followRedirects(false).followSslRedirects(false).build()
) {
    suspend fun raw(method: String, path: String, body: String? = null, key: String? = null,
                    query: Map<String,String> = emptyMap(), onHeaders: (Headers)->Unit = {}): String = withContext(Dispatchers.IO) {
        val token = bearer() ?: throw ApiException(401,null)
        val url = endpoint().toHttpUrl().newBuilder().encodedPath(path).apply { query.forEach { (k,v)->addQueryParameter(k,v) } }.build()
        val request = Request.Builder().url(url).header("Authorization","Bearer $token").apply {
            if(key!=null) header("Idempotency-Key",key)
            method(method,body?.toRequestBody("application/json; charset=utf-8".toMediaType()))
        }.build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string() ?: throw IOException("Empty response")
            if (!response.isSuccessful) throw ApiException(response.code,runCatching { Wire.decodeFromString<Error>(text) }.getOrNull())
            onHeaders(response.headers)
            text
        }
    }
    suspend fun status(onSensorFailure: (String?)->Unit = {}): Status =
        Wire.decodeFromString(raw("GET","/v1/status") { onSensorFailure(it["X-Sensor-Failure"]) })
    suspend fun settings(): SettingsResponse = Wire.decodeFromString(raw("GET","/v1/settings"))
    suspend fun register(body: DeviceRegisterRequest): DeviceRegisterResponse = Wire.decodeFromString(raw("POST","/v1/device/register",Wire.encodeToString(body)))
    suspend fun presence(body: PresenceSyncRequest): PresenceSyncResponse = Wire.decodeFromString(raw("POST","/v1/presence/sync",Wire.encodeToString(body)))
    suspend fun session(body: SessionRequest): SessionResponse = Wire.decodeFromString(raw("POST","/v1/control/session",Wire.encodeToString(body)))
    suspend fun settings(body: SettingsUpdateRequest,weatherConsent:Boolean=false): SettingsResponse =
        Wire.decodeFromString(raw("PUT","/v1/settings",settingsPayload(body,weatherConsent)))
    suspend fun command(body: CommandRequest, key: String): CommandRecord = Wire.decodeFromString(raw("POST","/v1/commands",Wire.encodeToString(body),key))
    suspend fun command(id: String): CommandRecord = Wire.decodeFromString(raw("GET","/v1/commands/$id"))
    suspend fun series(from: String, to: String, resolution: String): SeriesResponse = Wire.decodeFromString(raw("GET","/v1/series",query=mapOf("from" to from,"to" to to,"resolution" to resolution)))
    suspend fun events(cursor: String? = null): EventsResponse = Wire.decodeFromString(raw("GET","/v1/events",query=buildMap { put("limit","50"); if(cursor!=null)put("cursor",cursor) }))
    suspend fun evaluate(): JobsAccepted = Wire.decodeFromString(raw("POST","/v1/evaluate",Wire.encodeToString(JobsEvaluateRequest(newId()))))
    suspend fun receipt(body:JobsReceiptRequest):JobsReceiptResponse = Wire.decodeFromString(raw("POST","/v1/notifications/receipt",Wire.encodeToString(body)))
    suspend fun testNotification(): JobsAccepted = Wire.decodeFromString(raw("POST","/v1/notifications/test",Wire.encodeToString(JobsNotificationTestRequest(newId()))))
    suspend fun feedback(body: FeedbackRequest): FeedbackResponse = Wire.decodeFromString(raw("POST","/v1/feedback",Wire.encodeToString(body)))
    suspend fun export(from: String,to: String,cursor: String? = null): ExportPage = Wire.decodeFromString(raw("GET","/v1/export",query=buildMap {
        put("from",from);put("to",to);put("format","json");put("limit","1000");if(cursor!=null)put("cursor",cursor)
    }))
}
fun newId(): String = java.util.UUID.randomUUID().toString()

/** A lost HTTP response is reconciled with exactly the same identity and payload, at most once. */
suspend fun sendCommandWithRecovery(api: ClimateApi,request: CommandRequest,key: String): CommandRecord =
    try { api.command(request,key) } catch(e: ApiException) { throw e }
    catch(e: IOException) { api.command(request,key) }

suspend fun ClimateApi.writeExport(from:String,to:String,output:java.io.Writer) {
    output.write("[\n")
    var cursor:String?=null
    val seen=mutableSetOf<String>()
    do {
        if(cursor!=null)kotlinx.coroutines.delay(1050)
        val page=try { export(from,to,cursor) } catch(e:ApiException) {
            if(e.status!=429)throw e
            kotlinx.coroutines.delay(1500)
            export(from,to,cursor)
        }
        if(cursor!=null)output.write(",\n")
        output.write(Wire.encodeToString(page))
        cursor=page.nextCursor
        if(cursor!=null)check(seen.add(cursor))
    } while(cursor!=null)
    output.write("\n]")
}

data class TrendEvents(val items:List<EventsItem>,val partial:Boolean)
suspend fun ClimateApi.rangeEvents(from:java.time.Instant):TrendEvents {
    var page=events()
    val items=page.items.toMutableList()
    // The API orders events newest first. Bound the scan and flag an incomplete range.
    val seen=mutableSetOf<String>()
    while(page.nextCursor!=null && seen.size<19 && page.items.none{java.time.Instant.parse(eventTime(it))<from}) {
        val cursor=page.nextCursor
        if(!seen.add(cursor))break
        page=events(cursor)
        items.addAll(page.items)
    }
    return TrendEvents(items.distinct(),page.nextCursor!=null && items.none { java.time.Instant.parse(eventTime(it))<from })
}

private val explicitWeather=Json(Wire){encodeDefaults=true}
// Only the dedicated weather action can send coordinates or an explicit revocation.
fun settingsPayload(body:SettingsUpdateRequest,weatherConsent:Boolean):String =
    if(weatherConsent)explicitWeather.encodeToString(body)
    else Wire.encodeToString(body.copy(settings=body.settings.copy(weatherLocation=null)))

fun LocalConfig.coarseWeather():SettingsValuesWeatherLocation? {
    fun coarse(value:Double)=java.math.BigDecimal.valueOf(value).setScale(2,java.math.RoundingMode.HALF_UP).toDouble()
    return if(homeConfigured)SettingsValuesWeatherLocation(coarse(latitude!!),coarse(longitude!!)) else null
}

fun eventTime(event: EventsItem) = when(event){is EventsItem.Command->event.data.preparedAt;is EventsItem.Decision->event.data.at;is EventsItem.Notification->event.data.createdAt}
