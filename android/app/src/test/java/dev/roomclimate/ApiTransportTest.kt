package dev.roomclimate

import dev.roomclimate.data.*
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.jsonObject
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiTransportTest {
    @Test fun manualOffAndSetRejectionsKeepTheServerReasonVisibleWithoutRetry() = runTest {
        MockWebServer().use { server ->
            server.start()
            val api=ClimateApi({server.url("/").toString()},{"fixture-only"})
            for (power in listOf(DesiredAcStatePower.off,DesiredAcStatePower.on)) {
                val message=if(power==DesiredAcStatePower.off) "指示送信中です。少し待ってください。" else "機器の動作確認が完了していません。"
                val code=if(power==DesiredAcStatePower.off) "command_busy" else "automation_not_allowed"
                server.enqueue(MockResponse().setResponseCode(409).setBody("""{"code":"$code","messageJa":"$message","retryable":false,"requestId":"request"}"""))
                val request=CommandRequest("epoch","2026-12-15T00:00:00Z",DesiredAcState(power,CommonSeason.heat,22.0,DesiredAcStateFan.auto))
                try { sendCommandWithRecovery(api,request,"manual-$power");fail() }
                catch(e: ApiException) {
                    val state=ClimateState(connected=true).withFailure(e,true)
                    assertTrue(state.connected)
                    assertFalse(state.uncertainMutation)
                    assertEquals(code,state.errorCode)
                    assertEquals(message,state.errorMessage)
                    assertTrue(state.errorMessage!!.length<=120)
                }
                assertEquals("POST",server.takeRequest().method)
            }
            assertEquals(2,server.requestCount)
        }
        val disconnected=ClimateState(connected=true).withFailure(IOException("offline"),true)
        assertFalse(disconnected.connected);assertTrue(disconnected.uncertainMutation);assertNull(disconnected.errorMessage)
    }
    @Test fun statusReportsSensorFailureAndClearsItOnRecovery() = runTest {
        MockWebServer().use { server ->
            server.start()
            val api=ClimateApi({server.url("/").toString()},{"fixture-only"})
            val fixture=Wire.parseToJsonElement(java.io.File(System.getProperty("contractsDir"),"fixtures/status-home.json").readText())
            val body=fixture.jsonObject.getValue("response").jsonObject.getValue("body").toString()
            server.enqueue(MockResponse().setBody(body).setHeader("X-Sensor-Failure","timeout"))
            server.enqueue(MockResponse().setBody(body))
            val reasons=mutableListOf<String?>()
            repeat(2) { api.status { reasons.add(it) } }
            assertEquals(listOf("timeout",null),reasons)
        }
    }
    @Test fun retriesPreserveKeyAndExactBodyAndDoNotFollowRedirects() = runTest {
        MockWebServer().use {server->
            server.start()
            val api=ClimateApi({server.url("/").toString()},{"fixture-only"},OkHttpClient.Builder().followRedirects(false).retryOnConnectionFailure(false).build())
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"code":"command_busy","messageJa":"待機","retryable":true,"requestId":"request"}"""))
            val request=CommandRequest("epoch","2026-12-15T00:00:00Z",DesiredAcState(DesiredAcStatePower.off,CommonSeason.heat,22.0,DesiredAcStateFan.auto))
            try {api.command(request,"same-key");fail()}catch(e: ApiException){assertEquals(ErrorCode.command_busy,e.error!!.code)}
            val received=server.takeRequest()
            assertEquals("same-key",received.getHeader("Idempotency-Key"))
            assertEquals(Wire.encodeToString(request),received.body.readUtf8())
            assertEquals("Bearer fixture-only",received.getHeader("Authorization"))
            server.enqueue(MockResponse().setResponseCode(302).setHeader("Location","/secret-target").setBody("{}"))
            try {api.status();fail()}catch(e: ApiException){assertEquals(302,e.status)}
            assertEquals("/v1/status",server.takeRequest().path)
            assertNull(server.takeRequest(100,TimeUnit.MILLISECONDS))
        }
    }
    @Test fun responseLossUsesSameKeyAndPayloadOnlyOnce() = runTest {
        MockWebServer().use {server->
            server.start()
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST))
            val fixture=Wire.parseToJsonElement(java.io.File(System.getProperty("contractsDir"),"fixtures/command-accepted.json").readText())
            val body=fixture.jsonObject.getValue("response").jsonObject.getValue("body").toString()
            server.enqueue(MockResponse().setBody(body))
            val api=ClimateApi({server.url("/").toString()},{"fixture-only"})
            val request=CommandRequest("epoch","2026-12-15T00:00:00Z",DesiredAcState(DesiredAcStatePower.on,CommonSeason.heat,32.0,DesiredAcStateFan.auto))
            val ack=sendCommandWithRecovery(api,request,"stable-key")
            assertEquals(CommonCommandResult.api_accepted,ack.result)
            val first=server.takeRequest();val second=server.takeRequest()
            assertEquals("stable-key",first.getHeader("Idempotency-Key"));assertEquals(first.getHeader("Idempotency-Key"),second.getHeader("Idempotency-Key"))
            assertEquals(first.body.readUtf8(),second.body.readUtf8());assertEquals(2,server.requestCount)
        }
    }
    @Test fun resultLookupIsGetAndDoesNotContainOldIntent() = runTest {
        MockWebServer().use {server->
            server.start();server.enqueue(MockResponse().setResponseCode(404).setBody("""{"code":"not_found","messageJa":"不明","retryable":false,"requestId":"request"}"""))
            val api=ClimateApi({server.url("/").toString()},{"fixture-only"})
            try{api.command("cmd_123");fail()}catch(e: ApiException){assertEquals(404,e.status)}
            val request=server.takeRequest()
            assertEquals("GET",request.method);assertEquals("/v1/commands/cmd_123",request.path);assertEquals(0L,request.body.size)
        }
    }
    @Test fun productionUrlRejectsCleartextCredentialsPathAndQueries() {
        listOf("http://example.com","https://u:p@example.com","https://example.com/v1","https://example.com/?token=x","https://example.com/#fragment").forEach {url->
            assertThrows(IllegalArgumentException::class.java){validatedBackend(url)}
        }
        assertEquals("https://example.com/",validatedBackend("https://example.com"))
    }
}
