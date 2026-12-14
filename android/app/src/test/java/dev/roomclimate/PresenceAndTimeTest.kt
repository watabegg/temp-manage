package dev.roomclimate

import dev.roomclimate.data.*
import dev.roomclimate.presence.*
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

private class FakeClock(var elapsed: Long=1_000_000,var wall: Instant=Instant.parse("2026-12-14T15:03:00Z"),var boot: Int=7): ClimateClock {
    override fun elapsedMs()=elapsed
    override fun wallNow()=wall
    override fun bootId()=boot
}
class PresenceAndTimeTest {
    @Test fun homeRequiresFreshAccurateLocationFullyInsideInnerRadius() {
        val unknown=LocalPresence()
        assertNull(PresenceReducer.location(unknown,20f,20f,120_001,1_000_000))
        assertNull(PresenceReducer.location(unknown,10f,76f,0,1_000_000))
        assertNull(PresenceReducer.location(unknown,140f,20f,0,1_000_000))
        assertNull(PresenceReducer.location(unknown,0f,Float.NaN,0,1_000_000))
        assertEquals(CommonPresence.home,PresenceReducer.location(unknown,100f,50f,120_000,1_000_000)!!.state)
    }
    @Test fun hysteresisNeverRenewsHomeAndDepartureUsesTenMinutesFromFirstExit() {
        val home=LocalPresence(CommonPresence.home)
        assertNull(PresenceReducer.location(home,220f,20f,0,5_000_000))
        val leaving=PresenceReducer.location(home,340f,20f,0,5_000_000)!!
        assertEquals(CommonPresence.leaving,leaving.state)
        assertEquals(leaving,PresenceReducer.location(leaving,340f,20f,0,5_599_999))
        assertEquals(CommonPresence.away,PresenceReducer.advance(leaving,5_600_000).state)
        assertEquals(CommonPresence.home,PresenceReducer.location(leaving,30f,10f,0,5_100_000)!!.state)
    }
    private fun row(seq: Long,state: String,ack: Boolean=false,elapsed: Long=900_000,boot: Int=7) = PresenceRow("event_$seq","epoch",seq,state,"fresh_location","2026-12-14T15:01:20Z",elapsed,boot,0,true,"2026-12-14T15:01:20Z",ack)
    @Test fun offlineAwayRejectsHomeBetweenTwoExits() {
        val clock=FakeClock(100_000)
        val rows=mutableListOf<PresenceRow>()
        fun record(state:LocalPresence,fix:Long?,advanceOnly:Boolean=false) {
            val timing=observationTiming(rows.lastOrNull(),clock.boot,clock.elapsed,fix,state,advanceOnly) ?: return
            rows += row(rows.size+1L,state.state.name,elapsed=clock.elapsed)
                .copy(initialAgeMs=timing.ageMs,leavingSinceMs=state.leavingSinceMs,latestRevocationMs=timing.latestRevocationMs)
        }
        val leaving=PresenceReducer.leave(clock.elapsed)
        record(leaving,clock.elapsed)
        clock.elapsed=690_000
        record(leaving,clock.elapsed)
        clock.elapsed=700_000
        record(PresenceReducer.advance(leaving,clock.elapsed),null,advanceOnly=true)
        record(PresenceReducer.dwell(),680_000)
        val batch=presenceBatch("epoch",rows.last(),rows,rows.size,true,clock)
        assertEquals(CommonPresence.away,batch.snapshot.observation!!.presence)
        assertEquals(600_000L,batch.snapshot.observation!!.observationAgeMs)
        assertEquals(listOf(600_000L,10_000L),batch.history.map{it.observationAgeMs})
        val retained=rows.last().copy(acknowledged=true)
        assertFalse(newerHome(retained,clock.boot,690_000))
        assertTrue(newerHome(retained,clock.boot,690_001))
    }
    @Test fun latestSnapshotPrecedesHistoryAndOnlyRecordedAcksMayDeleteEvents() {
        val clock=FakeClock();val oldHome=row(1,"home");val away=row(2,"away");val newHome=row(3,"home")
        val batch=presenceBatch("epoch",newHome,listOf(oldHome,away,newHome),3,true,clock)
        assertEquals(3L,batch.snapshot.observation!!.sequence)
        assertEquals(listOf(1L,2L),batch.history.map{it.sequence})
        assertEquals(100_000L,batch.snapshot.observation!!.observationAgeMs)
        val heartbeat=presenceBatch("epoch",newHome.copy(acknowledged=true),emptyList(),0,true,clock)
        assertNull(heartbeat.snapshot.observation)
        assertTrue(heartbeat.history.isEmpty())
        assertEquals(listOf(1L,2L),batch.history.map{it.sequence}) // a retry keeps identity and order
    }
    @Test fun oldBootOrWallClockChangesCannotMakeHomeFresh() {
        val clock=FakeClock();val observation=row(1,"home")
        val before=observation.observation(clock)
        clock.wall=clock.wall.minusSeconds(86400);clock.elapsed+=60_000
        val after=observation.observation(clock)
        assertEquals(before.observedAt,after.observedAt)
        assertEquals(before.observationAgeMs+60_000,after.observationAgeMs)
        clock.boot=8;clock.elapsed=100
        assertEquals(31_536_000_000L,observation.observation(clock).observationAgeMs)
    }
    @Test fun longOutboxIsBoundedAndDoesNotReplayOldHomeAsCurrent() {
        val pending=(1L..110).map{row(it,if(it==110L)"away" else "home")}
        val request=presenceBatch("epoch",pending.last(),pending,110,true,FakeClock())
        assertEquals(CommonPresence.away,request.snapshot.observation!!.presence)
        assertEquals(100,request.history.size)
        assertEquals(110L,request.snapshot.pendingHistoryCount)
    }
    @Test fun sleepCatchUpFixesWakeDeadlineAcrossMidnight() {
        val first=Instant.parse("2026-12-14T15:03:00Z") // 00:03 JST
        val window=sleepWindow(first,"00:00","08:00")!!
        assertEquals("2026-12-15",window.nightId)
        assertEquals(Instant.parse("2026-12-15T00:00:00Z"),window.leaseDeadline(first)) // wake +1h =09:00 JST
        val later=first.plusSeconds(4*3600)
        assertEquals(window.leaseDeadline(first),sleepWindow(later,"00:00","08:00")!!.leaseDeadline(later))
        assertNull(sleepWindow(Instant.parse("2026-12-14T23:00:00Z"),"00:00","08:00"))
        val crossing=sleepWindow(first,"23:00","07:30")!!
        assertEquals("2026-12-14",crossing.nightId)
        assertEquals(Instant.parse("2026-12-14T23:30:00Z"),crossing.leaseDeadline(first))
        val long=sleepWindow(first,"20:00","14:00")!!
        assertEquals(first.plusSeconds(12*3600),long.leaseDeadline(first))
    }
    @Test fun morningSummarySelectsTheLastCompletedNight() {
        val now=Instant.parse("2026-12-15T01:00:00Z") // 10:00 JST
        val window=lastCompletedSleep(now,"23:00","07:30")
        assertEquals(Instant.parse("2026-12-14T14:00:00Z"),window.startsAt)
        assertEquals(Instant.parse("2026-12-14T22:30:00Z"),window.wakesAt)
        assertEquals("2026-12-13",lastCompletedSleep(Instant.parse("2026-12-14T17:00:00Z"),"23:00","07:30").nightId)
    }
    @Test fun intentClockUsesMidpointAndElapsedTimeNotWallTime() {
        val server=Instant.parse("2026-12-15T00:00:00Z")
        val anchor=ServerAnchor(server,1100,1200,200)
        assertEquals(server.plusMillis(400),anchor.now(1500))
        assertThrows(IllegalArgumentException::class.java){anchor.now(1000)}
        assertThrows(IllegalArgumentException::class.java){anchor.now(302_000)}
        assertEquals(server.plusMillis(3_600_000-1100),anchor.estimate(3_600_000))
        assertThrows(IllegalArgumentException::class.java){anchor.copy(roundTripMs=10000).now(1500)}
    }
    @Test fun anUnsentCommandCannotBecomeNewDuringOutcomeLookup() {
        val created="2026-12-15T00:00:00Z"
        assertFalse(mayLookupExpiredIntent(created,null))
        assertFalse(mayLookupExpiredIntent(created,"2026-12-15T00:00:30.999Z"))
        assertTrue(mayLookupExpiredIntent(created,"2026-12-15T00:00:31Z"))
        // Device wall time and estimated server clock are deliberately not inputs.
    }
    @Test fun confirmedStateIsRequiredForOfflineControls() {
        val now=Instant.parse("2026-12-15T00:00:00Z")
        assertFalse(canSendManual(ClimateState(),false,now))
        assertTrue(canSendManual(ClimateState(connected=true),false,now)) // OFF is possible away
        assertFalse(canSendManual(ClimateState(connected=true),true,now))
        assertFalse(canSendManual(ClimateState(connected=true,uncertainMutation=true),false,now))
        assertFalse(canSendManual(ClimateState(connected=true,busy=true),false,now))
        assertFalse(canSendManual(ClimateState(connected=true),false,null))
    }
    @Test fun settingsRejectInvalidBandAndFullDaySleep() {
        assertThrows(IllegalArgumentException::class.java){SettingsBand(24.0,20.0)}
        assertThrows(IllegalArgumentException::class.java){defaultSettings().copy(sleep=SettingsValuesSleep("08:00","08:00",true)).validate()}
        defaultSettings().validate()
    }
}
