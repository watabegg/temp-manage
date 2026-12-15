package dev.roomclimate

import dev.roomclimate.data.*
import dev.roomclimate.ui.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import kotlinx.coroutines.test.*
import org.junit.Test
import java.io.File
import java.time.Instant

class UiPresentationTest {
    private val now=Instant.parse("2026-12-15T00:00:00Z")
    private val fixture=Wire.decodeFromJsonElement<Status>(Wire.parseToJsonElement(File(System.getProperty("contractsDir"),"fixtures/status-home.json").readText()).jsonObject.getValue("response").jsonObject.getValue("body"))
    private val normal=ClimateState(status=fixture.copy(control=SessionState(CommonMode.auto,true,false,null)),settings=SettingsResponse("settings_ui",1,2,defaultSettings()),connected=true)
    @Test fun warningsRequireEvidenceAndShowOnlyTheHighestPriority() {
        assertNull(warning(ClimateState(),now,false,false))
        val failed=ClimateState().withFailure(java.io.IOException(),false)
        assertNull(warning(failed,now,false,false))
        val offline=failed.withFailure(java.io.IOException(),false)
        assertEquals(Warning.Server,warning(offline,now,true,true))
        assertEquals(Warning.Location,warning(ClimateState(),now,true,true))
        assertEquals(Warning.Notifications,warning(ClimateState(),now,false,true))
        val sensor=fixture.sensor!!.copy(fetchedAt=utc(now.minusSeconds(899)),measuredAt=null)
        assertNull(staleMinutes(sensor,now))
        assertEquals(15L,staleMinutes(sensor,now.plusSeconds(1)))
        val stale=offline.copy(status=fixture.copy(sensor=sensor))
        assertEquals(Warning.Sensor,warning(stale,now.plusSeconds(1),true,true))
    }
    @Test fun rejectedCommandKeepsAcceptedStateAndMissingCommandIsBlank() {
        val previous=DesiredAcState(DesiredAcStatePower.on,CommonSeason.heat,22.0,DesiredAcStateFan.auto)
        val status=fixture.copy(acKnowledge=fixture.acKnowledge.copy(lastCommand=previous.copy(power=DesiredAcStatePower.off),lastCommandResult=CommonCommandResult.failed_definite))
        assertNull(ClimateState(status=status).lastAccepted())
        assertEquals(previous,ClimateState(status=status,accepted=previous).lastAccepted())
        assertEquals(DesiredAcStatePower.off,ClimateState(status=status.copy(acKnowledge=status.acKnowledge.copy(lastCommandResult=CommonCommandResult.api_accepted))).lastAccepted()?.power)
    }
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test fun onlySendAfterLastStepAndCancelOnStop()=runTest {
        val sent=mutableListOf<Int>()
        val adjustment=TemperatureAdjustment(this)
        adjustment.schedule{sent.add(22)}
        advanceTimeBy(1400)
        adjustment.schedule{sent.add(23)}
        advanceTimeBy(1499)
        assertTrue(sent.isEmpty())
        advanceTimeBy(1)
        runCurrent()
        assertEquals(listOf(23),sent)
        adjustment.schedule{sent.add(24)}
        adjustment.cancel()
        advanceUntilIdle()
        assertEquals(listOf(23),sent)
    }
    @Test fun manualControlsRequireConnectionAndStartingAlsoRequiresLivePermission() {
        for (state in listOf(normal.copy(connected=false),normal.copy(uncertainMutation=true))) {
            assertFalse(canSendManual(state,false,now))
            assertFalse(canSendManual(state,true,now))
        }
        val away=normal.copy(status=fixture.copy(automationPermission=PresencePermission(false,null,null,null)))
        assertTrue(canSendManual(away,false,now))
        assertFalse(canSendManual(away,true,now))
        assertFalse(canSendManual(normal,true,Instant.parse(fixture.automationPermission.expiresAt)))
    }
    @Test fun comfortBandUsesTokyoSleepHours() {
        val settings=defaultSettings()
        assertEquals(settings.comfortBands.heat.day,comfortBand(settings,now))
        assertEquals(settings.comfortBands.heat.sleep,comfortBand(settings,Instant.parse("2026-12-14T15:00:00Z")))
    }
    @Test fun optionalMorningTimeUsesTheCompletedNightAndRejectsDaytime() {
        val at=Instant.parse("2026-12-15T01:00:00Z")
        val settings=defaultSettings().copy(sleep=SettingsValuesSleep("23:00","07:30",true))
        assertEquals(Instant.parse("2026-12-14T20:30:00Z"),feedbackTime("05:30",at,settings))
        assertEquals(Instant.parse("2026-12-14T14:30:00Z"),feedbackTime("23:30",at,settings))
        assertNull(feedbackTime("12:00",at,settings));assertNull(feedbackTime("25:00",at,settings));assertNull(feedbackTime("",at,settings))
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

    @Test fun recordsFilterCommandsHoldsAndNotifications() {
        val project=File(requireNotNull(System.getProperty("contractsDir"))).parentFile
        val events=Wire.decodeFromString<EventsResponse>(File(project,"android/app/src/debug/assets/preview-events.json").readText()).items
        assertEquals(events.size,historyEvents(events,0).size)
        assertTrue(historyEvents(events,1).all{it is EventsItem.Command})
        assertTrue(historyEvents(events,2).all{it is EventsItem.Decision && it.data.action==EventsDecisionAction.hold})
        assertTrue(historyEvents(events,3).all{it is EventsItem.Notification})
    }
    @Test fun carbonDefaultSleepEndsAtEightAndLeaseAtNine() {
        val settings=defaultSettings()
        assertEquals("00:00",settings.sleep.start);assertEquals("08:00",settings.sleep.end)
        val issued=Instant.parse("2026-12-14T16:00:00Z")
        val sleep=sleepWindow(issued,settings.sleep.start,settings.sleep.end)!!
        assertEquals("9:00",chartTime(utc(sleep.leaseDeadline(issued))))
    }
}
