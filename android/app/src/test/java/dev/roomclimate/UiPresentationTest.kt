package dev.roomclimate

import dev.roomclimate.data.*
import dev.roomclimate.ui.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant

class UiPresentationTest {
    private val now=Instant.parse("2026-12-15T00:00:00Z")
    private val fixture=Wire.decodeFromJsonElement<Status>(Wire.parseToJsonElement(File(System.getProperty("contractsDir"),"fixtures/status-home.json").readText()).jsonObject.getValue("response").jsonObject.getValue("body"))
    private val normal=ClimateState(status=fixture.copy(control=SessionState(CommonMode.auto,true,false,null)),settings=SettingsResponse("settings_ui",1,2,defaultSettings()),connected=true)
    private fun present(state: ClimateState=normal,at: Instant=now,healthy: Boolean=true) = homePresentation(state,true,healthy,at)
    @Test fun normalSeparatesObservedPresenceFromPermissionExpiry() {
        val ui=present()
        assertEquals(R.string.home_presence_home_normal,ui.title)
        assertEquals(normal.status!!.automationPermission.expiresAt,ui.expiresAt)
        assertFalse(ui.cached);assertFalse(ui.staleSensor);assertFalse(ui.uncertain)
    }
    @Test fun offlineIsExplicitlyCachedAndBlocksBothManualControls() {
        val state=normal.copy(connected=false)
        assertTrue(present(state).cached)
        assertFalse(canSendManual(state,false,now));assertFalse(canSendManual(state,true,now))
        assertEquals(R.string.home_presence_home_normal,present(state).title)
    }
    @Test fun staleOrInvalidSensorHoldsAutoButDoesNotPreventExplicitOff() {
        val stale=normal.copy(status=normal.status!!.copy(sensor=fixture.sensor!!.copy(fetchedAt=utc(now.minusSeconds(301)))))
        assertEquals(R.string.home_auto_hold_sensor_title,present(stale).title)
        assertTrue(present(stale).staleSensor);assertTrue(canSendManual(stale,false,now))
        val invalid=normal.copy(status=normal.status.copy(sensor=fixture.sensor.copy(quality=CommonSensorQuality.invalid)))
        assertTrue(present(invalid).staleSensor)
        assertEquals(R.string.home_auto_hold_sensor_note,present(invalid).note)
    }
    @Test fun pauseTakesPriorityAndDoesNotTurnIntoAnOffCommand() {
        val paused=normal.copy(status=normal.status!!.copy(control=normal.status.control.copy(paused=true)))
        assertEquals(R.string.home_auto_paused,present(paused).title)
        assertEquals(R.string.home_auto_paused_note,present(paused).note)
        assertEquals(normal.status.acKnowledge,paused.status!!.acKnowledge)
    }
    @Test fun awayAndLeavingPermitExplicitOffWithoutGrantingOn() {
        for(presence in listOf(CommonPresence.away,CommonPresence.leaving)) {
            val state=normal.copy(status=normal.status!!.copy(presence=fixture.presence.copy(observedState=presence),automationPermission=PresencePermission(false,null,null,null)))
            assertEquals(if(presence==CommonPresence.away)R.string.home_presence_leaving_or_away else R.string.home_presence_leaving,present(state).title)
            assertTrue(canSendManual(state,false,now));assertFalse(canSendManual(state,true,now))
        }
    }
    @Test fun sleepPermissionUsesItsFixedExpiryWithoutRenewingObservation() {
        val status=normal.status!!.copy(automationPermission=normal.status.automationPermission.copy(basis=PresencePermissionBasis.sleep))
        val ui=present(normal.copy(status=status))
        assertEquals(R.string.home_presence_sleep_active,ui.title)
        assertEquals(status.automationPermission.expiresAt,ui.expiresAt)
        assertEquals(fixture.presence.lastEvidence,status.presence.lastEvidence)
        assertEquals(R.string.home_presence_unknown,present(normal.copy(status=status),Instant.parse(status.automationPermission.expiresAt)).title)
    }
    @Test fun outcomeUnknownShowsQueryAndDoesNotOptimisticallyChangeControl() {
        val state=normal.copy(uncertainMutation=true,unresolvedCommands=1)
        assertEquals(R.string.home_auto_pause_unconfirmed,present(state).title)
        assertTrue(present(state).uncertain)
        assertFalse(canSendManual(state,false,now))
        assertEquals(normal.status,state.status)
    }
    @Test fun missingPermissionAndMonitorHaveDedicatedJapaneseLabels() {
        assertEquals(R.string.home_presence_background_blocked,present(healthy=false).title)
        assertEquals(R.string.home_mode_monitor,present(normal.copy(status=fixture.copy(control=fixture.control.copy(mode=CommonMode.monitor)))).title)
        assertEquals(R.string.reason_stable,reasonLabel("within_band"))
        assertEquals(R.string.history_hold_away,reasonLabel("away_block"))
        CommonReasonCode.entries.forEach{assertTrue(reasonLabel(it.name)!=0)}
    }
    @Test fun optionalMorningTimeUsesTheCompletedNightAndRejectsDaytime() {
        val at=Instant.parse("2026-12-15T01:00:00Z")
        val settings=defaultSettings().copy(sleep=SettingsValuesSleep("23:00","07:30",true))
        assertEquals(Instant.parse("2026-12-14T20:30:00Z"),feedbackTime("05:30",at,settings))
        assertEquals(Instant.parse("2026-12-14T14:30:00Z"),feedbackTime("23:30",at,settings))
        assertNull(feedbackTime("12:00",at,settings));assertNull(feedbackTime("25:00",at,settings));assertNull(feedbackTime("",at,settings))
    }
    @Test fun notificationAcceptanceIsSeparateFromDeviceDisplayEvidence() {
        assertEquals(R.string.history_notify_delivered_unknown,notificationResult(EventsNotificationStatus.accepted))
        assertEquals(R.string.history_notify_delivered_unknown,notificationResult(EventsNotificationStatus.acknowledged))
        assertEquals(R.string.history_notify_shown_confirmed,notificationResult(EventsNotificationStatus.acknowledged,"2026-12-15T00:00:00Z"))
    }
    @Test fun feedbackOutboxPreservesOptionalTimeAndNoteInTheWireRequest() {
        val row=FeedbackRow("feedback_ui", "cold", "2026-12-14T20:30:00Z", "明け方に寒かった")
        val request=FeedbackRequest(row.requestId,FeedbackRequestRating.valueOf(row.rating),row.observedAt,row.note)
        val decoded=Wire.decodeFromString<FeedbackRequest>(Wire.encodeToString(FeedbackRequest.serializer(),request))
        assertEquals(row.note,decoded.note);assertEquals(row.observedAt,decoded.observedAt)
    }

    @Test fun missingBucketsKeepTheirTimeAndAreNeverFilledWithZero() {
        val fixture=Wire.decodeFromJsonElement<SeriesResponse>(Wire.parseToJsonElement(File(System.getProperty("contractsDir"),"fixtures/series-ok.json").readText()).jsonObject.getValue("response").jsonObject.getValue("body"))
        val first=fixture.points.single()
        val sparse=fixture.copy(resolution=SeriesResponseResolution.`15m`,points=listOf(first,first.copy(at="2026-12-15T00:45:00Z")))
        val buckets=plotBuckets(sparse)
        assertEquals(4,buckets.size)
        assertEquals("2026-12-15T00:15:00Z",buckets[1].at)
        assertTrue(buckets[1].temperatureC.gap);assertNull(buckets[1].temperatureC.avg)
        assertEquals(0L,buckets[1].temperatureC.count)
        assertEquals(first.temperatureC,buckets[3].temperatureC)
    }

}
