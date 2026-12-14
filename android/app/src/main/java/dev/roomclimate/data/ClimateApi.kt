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
                    query: Map<String,String> = emptyMap()): String = withContext(Dispatchers.IO) {
        val token = bearer() ?: throw ApiException(401,null)
        val url = endpoint().toHttpUrl().newBuilder().encodedPath(path).apply { query.forEach { (k,v)->addQueryParameter(k,v) } }.build()
        val request = Request.Builder().url(url).header("Authorization","Bearer $token").apply {
            if(key!=null) header("Idempotency-Key",key)
            method(method,body?.toRequestBody("application/json; charset=utf-8".toMediaType()))
        }.build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string() ?: throw IOException("Empty response")
            if (!response.isSuccessful) throw ApiException(response.code,runCatching { Wire.decodeFromString<Error>(text) }.getOrNull())
            text
        }
    }
    suspend fun status(): Status = Wire.decodeFromString(raw("GET","/v1/status"))
    suspend fun settings(): SettingsResponse = Wire.decodeFromString(raw("GET","/v1/settings"))
    suspend fun register(body: DeviceRegisterRequest): DeviceRegisterResponse = Wire.decodeFromString(raw("POST","/v1/device/register",Wire.encodeToString(body)))
    suspend fun presence(body: PresenceSyncRequest): PresenceSyncResponse = Wire.decodeFromString(raw("POST","/v1/presence/sync",Wire.encodeToString(body)))
    suspend fun session(body: SessionRequest): SessionResponse = Wire.decodeFromString(raw("POST","/v1/control/session",Wire.encodeToString(body)))
    suspend fun settings(body: SettingsUpdateRequest): SettingsResponse = Wire.decodeFromString(raw("PUT","/v1/settings",Wire.encodeToString(body)))
    suspend fun command(body: CommandRequest, key: String): CommandRecord = Wire.decodeFromString(raw("POST","/v1/commands",Wire.encodeToString(body),key))
    suspend fun command(id: String): CommandRecord = Wire.decodeFromString(raw("GET","/v1/commands/$id"))
    suspend fun series(from: String, to: String, resolution: String): SeriesResponse = Wire.decodeFromString(raw("GET","/v1/series",query=mapOf("from" to from,"to" to to,"resolution" to resolution)))
    suspend fun events(cursor: String? = null): EventsResponse = Wire.decodeFromString(raw("GET","/v1/events",query=buildMap { put("limit","50"); if(cursor!=null)put("cursor",cursor) }))
    suspend fun evaluate(): JobsAccepted = Wire.decodeFromString(raw("POST","/v1/evaluate",Wire.encodeToString(JobsEvaluateRequest(newId()))))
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
