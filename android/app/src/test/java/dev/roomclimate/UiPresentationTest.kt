package dev.roomclimate

import dev.roomclimate.data.*
import dev.roomclimate.ui.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant

class UiPresentationTest {
    @Test fun missingHomeIsIndependentOfPermission() {
        for (healthy in listOf(false,true)) assertNotEquals(R.string.home_auto_permission_missing,homePresentation(normal,false,healthy,now).title)
    }
    private val now=Instant.parse("2026-12-15T00:00:00Z")
    private val fixture=Wire.decodeFromJsonElement<Status>(Wire.parseToJsonElement(File(System.getProperty("contractsDir"),"fixtures/status-home.json").readText()).jsonObject.getValue("response").jsonObject.getValue("body"))
    private val normal=ClimateState(status=fixture.copy(control=SessionState(CommonMode.auto,true,false,null)),settings=SettingsResponse("settings_ui",1,2,defaultSettings()),connected=true)
    private fun present(state: ClimateState=normal,at: Instant=now,healthy: Boolean=true) = homePresentation(state,true,healthy,at)
    @Test fun normalSeparatesObservedPresenceFromPermissionExpiry() {
        val ui=present()
        assertEquals(R.string.home_auto_active_until,ui.title)
        assertEquals(normal.status!!.automationPermission.expiresAt,ui.expiresAt)
        assertFalse(ui.cached);assertFalse(ui.staleSensor);assertFalse(ui.uncertain)
    }
    @Test fun offlineIsExplicitlyCachedAndBlocksBothManualControls() {
        val state=normal.copy(connected=false)
        assertTrue(present(state).cached)
        assertFalse(canSendManual(state,false,now));assertFalse(canSendManual(state,true,now))
        assertEquals(R.string.home_auto_active_until,present(state).title)
    }
    @Test fun staleOrInvalidSensorHoldsAutoButDoesNotPreventExplicitOff() {
        val stale=normal.copy(status=normal.status!!.copy(sensor=fixture.sensor!!.copy(fetchedAt=utc(now.minusSeconds(301)))))
        assertEquals(R.string.home_auto_hold,present(stale).title)
        assertTrue(present(stale).staleSensor);assertTrue(canSendManual(stale,false,now))
        val invalid=normal.copy(status=normal.status.copy(sensor=fixture.sensor.copy(quality=CommonSensorQuality.invalid)))
        assertTrue(present(invalid).staleSensor)
        assertNull(present(invalid).note)
    }
    @Test fun pauseTakesPriorityAndDoesNotTurnIntoAnOffCommand() {
        val paused=normal.copy(status=normal.status!!.copy(control=normal.status.control.copy(paused=true)))
        assertEquals(R.string.home_auto_paused,present(paused).title)
        assertNull(present(paused).note)
        assertEquals(normal.status.acKnowledge,paused.status!!.acKnowledge)
    }
    @Test fun awayAndLeavingPermitExplicitOffWithoutGrantingOn() {
        for(presence in listOf(CommonPresence.away,CommonPresence.leaving)) {
            val state=normal.copy(status=normal.status!!.copy(presence=fixture.presence.copy(observedState=presence),automationPermission=PresencePermission(false,null,null,null)))
            assertEquals(R.string.home_auto_away,present(state).title)
            assertTrue(canSendManual(state,false,now));assertFalse(canSendManual(state,true,now))
        }
    }
    @Test fun sleepPermissionUsesItsFixedExpiryWithoutRenewingObservation() {
        val status=normal.status!!.copy(automationPermission=normal.status.automationPermission.copy(basis=PresencePermissionBasis.sleep,expiresAt="2026-12-15T00:00:00Z"))
        val ui=present(normal.copy(status=status),now.minusSeconds(3600))
        assertEquals(R.string.home_auto_active_until,ui.title)
        assertEquals(status.automationPermission.expiresAt,ui.expiresAt)
        assertEquals(R.string.home_auto_note_sleep,ui.note)
        assertEquals("9:00",chartTime(ui.expiresAt!!))
        assertEquals(fixture.presence.lastEvidence,status.presence.lastEvidence)
        assertEquals(R.string.home_auto_unknown_presence,present(normal.copy(status=status),Instant.parse(status.automationPermission.expiresAt)).title)
    }
    @Test fun outcomeUnknownShowsQueryAndDoesNotOptimisticallyChangeControl() {
        val state=normal.copy(uncertainMutation=true,unresolvedCommands=1)
        assertEquals(R.string.home_auto_active_until,present(state).title)
        assertTrue(present(state).uncertain)
        assertFalse(canSendManual(state,false,now))
        assertEquals(normal.status,state.status)
    }
    @Test fun missingPermissionAndMonitorHaveDedicatedJapaneseLabels() {
        assertEquals(R.string.home_auto_permission_missing,present(healthy=false).title)
        assertEquals(R.string.home_auto_mode_monitor,present(normal.copy(status=fixture.copy(control=fixture.control.copy(mode=CommonMode.monitor)))).title)
        assertEquals(R.string.reason_stable,reasonLabel("within_band"))
        assertEquals(R.string.history_reason_away,reasonLabel("away_block"))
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
        assertEquals(R.string.history_reason_away_notif_queued,notificationResult(EventsNotificationStatus.accepted))
        assertEquals(R.string.history_reason_away_notif_queued,notificationResult(EventsNotificationStatus.acknowledged))
        assertEquals(R.string.history_reason_away_notif,notificationResult(EventsNotificationStatus.acknowledged,"2026-12-15T00:00:00Z"))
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

    @Test fun carbonPriorityKeepsPermissionPauseAndAwayAheadOfSensorAndMode() {
        val blocked=normal.copy(status=normal.status!!.copy(
            control=normal.status.control.copy(paused=true,mode=CommonMode.monitor),
            presence=fixture.presence.copy(observedState=CommonPresence.away),
            sensor=fixture.sensor!!.copy(fetchedAt=utc(now.minusSeconds(600)))))
        assertEquals(R.string.home_auto_permission_missing,present(blocked,healthy=false).title)
        assertEquals(R.string.home_auto_paused,present(blocked).title)
        val away=blocked.copy(status=blocked.status!!.copy(control=blocked.status.control.copy(paused=false)))
        assertEquals(R.string.home_auto_away,present(away).title)
    }
    @Test fun recentHistoryFiltersUndeliveredNotificationsBeforeTakingThree() {
        val at=now.toString()
        val events=EventsNotificationStatus.entries.map { status ->
            EventsItem.Notification(EventsNotification(status.name,null,EventsNotificationKind.dependency_failure,
                status,"温湿度計に接続できません",at,null,null,at))
        }
        val delivered=events.filter { it.data.status in listOf(EventsNotificationStatus.accepted,EventsNotificationStatus.acknowledged) }
        assertEquals(delivered+delivered.first(),recentEvents(events+events))
        assertEquals(events,historyEvents(events,3))
    }
    @Test fun carbonRecentHistoryUsesTheLatestThreeAndFiltersHolds() {
        val project=File(requireNotNull(System.getProperty("contractsDir"))).parentFile
        val events=Wire.decodeFromString<EventsResponse>(File(project,"android/app/src/debug/assets/preview-events.json").readText()).items
        val recent=recentEvents(events+events)
        assertEquals(3,recent.size)
        assertEquals(recent.sortedByDescending{Instant.parse(eventTime(it))},recent)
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
