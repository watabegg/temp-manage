package dev.roomclimate

import dev.roomclimate.data.*
import dev.roomclimate.notifications.parsePush
import dev.roomclimate.presence.*
import dev.roomclimate.sync.*
import dev.roomclimate.ui.*
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.*
import okhttp3.mockwebserver.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.io.StringWriter
import java.time.Instant
import kotlin.math.*

class AndroidRegressionTest {
    private val now=Instant.parse("2026-12-15T12:00:00Z")
    private val contracts=File(requireNotNull(System.getProperty("contractsDir")))
    private fun body(name:String,side:String="response")=Wire.parseToJsonElement(contracts.resolve("fixtures/$name.json").readText()).jsonObject.getValue(side).jsonObject.getValue("body")
    private val demo=contracts.parentFile!!.resolve("android/app/src/debug/assets")
    private val status=Wire.decodeFromString<Status>(demo.resolve("preview-status.json").readText())
    private val events=Wire.decodeFromString<EventsResponse>(demo.resolve("preview-events.json").readText())
    private fun MockWebServer.api()=ClimateApi({url("/").toString()},{"local-fixture"})

    @Test fun geodesicRingTracksRadiusAtDifferentLatitudes() {
        for(lat in listOf(0.0,35.68,65.0))for(radius in listOf(150f,300f,1750f)) {
            val center=HomePin(lat,139.76)
            val ring=center.ring(radius)
            assertEquals(ring.first(),ring.last())
            for(point in ring) {
                val a=Math.toRadians(point.latitude())
                val b=Math.toRadians(lat)
                val d=Math.toRadians(point.longitude()-center.lon)
                val distance=6371008.8*acos(sin(a)*sin(b)+cos(a)*cos(b)*cos(d))
                assertEquals(radius.toDouble(),distance,.01)
            }
        }
    }
    @Test fun weatherRequiresConsentAndNeverSendsExactHome() {
        val rounded=LocalConfig(latitude=35.676543,longitude=-139.764321).coarseWeather()
        assertEquals(SettingsValuesWeatherLocation(35.68,-139.76),rounded)
        assertNull(LocalConfig().coarseWeather())
        val request=SettingsUpdateRequest("id",utc(now),1,defaultSettings().copy(weatherLocation=rounded))
        fun settings(req:SettingsUpdateRequest,consent:Boolean)=Wire.parseToJsonElement(settingsPayload(req,consent)).jsonObject.getValue("settings").jsonObject
        assertFalse("weatherLocation" in settings(request,false))
        assertEquals(Wire.encodeToJsonElement(rounded),settings(request,true)["weatherLocation"])
        assertEquals(JsonNull,settings(request.copy(settings=defaultSettings()),true)["weatherLocation"])
        assertThrows(IllegalArgumentException::class.java){SettingsValuesWeatherLocation(35.12345,139.76)}
    }
    @Test fun lateDwellOrFreshLocationCannotSupersedeOfflineExit() {
        val row=PresenceRow("exit","epoch",1,"leaving","geofence",utc(now),5000,1,100,true,utc(now))
        assertFalse(newerHome(row,1,4800))
        assertFalse(newerHome(row,1,4900))
        assertTrue(newerHome(row,1,5001))
        assertTrue(newerHome(row,2,100))
        assertNotEquals(deliveryName(true),deliveryName(false))
    }
    @Test fun sameDestinationGetsAnotherRegistrationGeneration() {
        val cfg=LocalConfig(fid="same",pushRegistered=true,registrationGeneration=4)
        assertNotEquals(cfg.registrationKey("epoch"),cfg.copy(registrationGeneration=5).registrationKey("epoch"))
        assertEquals("…1234",maskedFid("unexposed1234"))
        assertFalse(maskedFid("tiny")!!.contains("tiny"))
    }
    @Test fun duplicatePresenceAckDoesNotReapplyHome()=runTest {
        MockWebServer().use { server ->
            val request=Wire.decodeFromJsonElement<PresenceSyncRequest>(body("presence-lost-ack-retry","request"))
            server.enqueue(MockResponse().setBody(body("presence-lost-ack-retry").toString()))
            val ack=server.api().presence(request)
            assertNull(ack.appliedSnapshotEventId)
            assertTrue(request.snapshot.observation!!.eventId in ack.recordedEventIds)
            assertEquals(1000L,request.snapshot.observation.observationAgeMs-ack.presence.lastEvidence!!.observationAgeMs)
        }
    }
    @Test fun onlyLiveAwayNotificationsOpenAnEpisode() {
        val data=mapOf("notificationId" to "n","kind" to "test","title" to "wrong","body" to "確認","expiresAt" to utc(now.plusSeconds(60)),"awayEpisodeId" to "")
        val test=parsePush(data,now)!!
        assertNull(test.episode)
        assertEquals(Screen.Diagnostics,notificationScreen(test.episode))
        assertEquals(Screen.Diagnostics,notificationScreen(""))
        assertEquals(Screen.Away,notificationScreen("away_1"))
        assertEquals("テスト通知",test.title)
        assertNull(parsePush(data,now.plusSeconds(60)))
        val away=data+("kind" to "away_reminder")
        assertNull(parsePush(away,now))
        assertEquals("one",parsePush(away+("awayEpisodeId" to "one"),now)!!.episode)
    }
    @Test fun displayedReceiptIsAuthenticatedAndOnlyUpdatesMatchingHistory()=runTest {
        MockWebServer().use { server ->
            val sent=Wire.decodeFromJsonElement<JobsReceiptRequest>(body("receipt-ok","request"))
            server.enqueue(MockResponse().setBody(body("receipt-ok").toString()))
            val ack=server.api().receipt(sent)
            val received=server.takeRequest()
            assertEquals("/v1/notifications/receipt",received.path)
            assertEquals("Bearer local-fixture",received.getHeader("Authorization"))
            assertEquals(Wire.encodeToString(sent),received.body.readUtf8())
            val old=events.items.filterIsInstance<EventsItem.Notification>().single()
            val test=old.copy(data=old.data.copy(notificationId=sent.notificationId,kind=EventsNotificationKind.test,awayEpisodeId=null))
            val items=listOf(test,old).withReceipt(ack)
            assertEquals(old,items[1])
            val posted=(items.first() as EventsItem.Notification).data
            assertEquals(EventsNotificationStatus.acknowledged,posted.status)
            assertEquals(ack.ackAt,posted.ackAt)
        }
    }
    @Test fun sourceAndFetchIndependentlyExpireWeather() {
        val weather=status.weather!!
        assertTrue(weather.fresh(now))
        val stale=utc(now.minusSeconds(3600))
        assertFalse(weather.copy(sourceTime=stale).fresh(now))
        assertFalse(weather.copy(fetchedAt=stale).fresh(now))
        assertEquals(R.string.measurement_unknown,measurementLabel(status.sensor!!.measuredAt))
        assertEquals(R.string.measurement_at,measurementLabel(utc(now)))
    }
    @Test fun staleTapCannotUseAnotherEpisodesStart() {
        val episode=PresenceStateAwayEpisode("one",utc(now.minusSeconds(3600)))
        val state=ClimateState(status=status.copy(presence=status.presence.copy(awayEpisode=episode,observedState=CommonPresence.away)),connected=true)
        assertNull(state.activeEpisode("old"))
        assertNull(state.copy(connected=false).activeEpisode("one"))
        assertEquals(episode,state.activeEpisode("one"))
    }
    @Test fun detailsUseLinkedDecisionAndCancellationOverridesProposal() {
        val d=events.items.filterIsInstance<EventsItem.Decision>().single()
        val original=events.items.filterIsInstance<EventsItem.Command>().single()
        val command=original.copy(data=original.data.copy(decisionId=d.data.decisionId))
        assertEquals(d.data,command.decision(events.items))
        assertNull(original.decision(events.items))
        assertEquals(R.string.decision_cancelled,d.data.copy(gate=EventsDecisionGate.cancelled).gateReason())
    }
    @Test fun weekReadsCommandsBeyondFirstFiftyAndFlagsTruncation()=runTest {
        MockWebServer().use { server ->
            val cmd=events.items.filterIsInstance<EventsItem.Command>().single()
            val first=events.copy(items=List(50){cmd.copy(data=cmd.data.copy(commandId="cmd_a$it"))})
            server.enqueue(MockResponse().setBody(Wire.encodeToString(first)))
            server.enqueue(MockResponse().setBody(Wire.encodeToString(events.copy(nextCursor=null))))
            val api=server.api()
            val result=api.rangeEvents(now.minusSeconds(7*86400))
            assertFalse(result.partial)
            assertEquals(51,result.items.filterIsInstance<EventsItem.Command>().size)
            server.takeRequest()
            assertTrue(server.takeRequest().path!!.contains("cursor=cursor_page2"))
            repeat(2){server.enqueue(MockResponse().setBody(Wire.encodeToString(first)))}
            assertTrue(api.rangeEvents(now.minusSeconds(7*86400)).partial)
        }
    }
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test fun exportResumesSameCursorAfterRateLimitAndProducesValidJson()=runTest {
        val page=Wire.decodeFromJsonElement<ExportPage>(body("export-json-ok"))
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody(Wire.encodeToString(page.copy(records=List(1000){page.records.first()},nextCursor="next"))))
            server.enqueue(MockResponse().setResponseCode(429).setBody("{}"))
            server.enqueue(MockResponse().setBody(Wire.encodeToString(page.copy(records=page.records.take(1),nextCursor=null))))
            val writer=StringWriter()
            server.api().writeExport(page.from,page.to,writer)
            assertEquals(1001,Wire.decodeFromString<List<ExportPage>>(writer.toString()).sumOf{it.records.size})
            server.takeRequest()
            val cursor=server.takeRequest().path!!
            assertTrue(cursor.contains("cursor=next"))
            assertEquals(cursor,server.takeRequest().path)
            assertTrue(testScheduler.currentTime>=2500)
        }
    }
}
