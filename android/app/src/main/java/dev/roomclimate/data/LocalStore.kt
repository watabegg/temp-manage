package dev.roomclimate.data

import android.content.Context
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStoreFile
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.room.*
import kotlinx.coroutines.flow.*
import java.io.File

// Every item, including coordinates, epoch, FID and outbox, lives in noBackupFilesDir.
data class LocalConfig(val baseUrl: String = "", val latitude: Double? = null, val longitude: Double? = null,
                       val innerM: Float = 150f, val outerM: Float = 300f, val setupComplete: Boolean = false,
                       val fid: String? = null, val pushRegistered: Boolean = false, val registrationGeneration:Long=0,
                       val hadLocation:Boolean=false, val hadNotifications:Boolean=false) {
    val homeConfigured get() = latitude != null && longitude != null
}
class ConfigStore(context: Context) {
    private val store = PreferenceDataStoreFactory.create { File(context.noBackupFilesDir,"climate.preferences_pb") }
    private val url = stringPreferencesKey("url"); private val lat = doublePreferencesKey("lat"); private val lon = doublePreferencesKey("lon")
    private val inner = floatPreferencesKey("inner"); private val outer = floatPreferencesKey("outer")
    private val generation=longPreferencesKey("registration_generation")
    private val setup = booleanPreferencesKey("setup"); private val fid = stringPreferencesKey("fid"); private val registered = booleanPreferencesKey("push_registered")
    private val locationGranted=booleanPreferencesKey("location_granted")
    private val notificationsGranted=booleanPreferencesKey("notifications_granted")
    suspend fun rememberPermissions(location:Boolean, notifications:Boolean) {
        store.edit {
            if(location)it[locationGranted]=true
            if(notifications)it[notificationsGranted]=true
        }
    }
    val flow: Flow<LocalConfig> = store.data.catch { emit(emptyPreferences()) }.map { p ->
        LocalConfig(p[url] ?: "", p[lat], p[lon], p[inner] ?: 150f, p[outer] ?: 300f, p[setup] ?: false, p[fid], p[registered] ?: false,p[generation] ?: 0,p[locationGranted]==true,p[notificationsGranted]==true)
    }
    suspend fun current() = flow.first()
    suspend fun connection(value: String) { store.edit { it[url] = value; it[registered] = false } }
    suspend fun home(latitude: Double, longitude: Double, innerM: Float, outerM: Float) {
        require(latitude.isFinite() && latitude in -90.0..90.0 && longitude.isFinite() && longitude in -180.0..180.0)
        require(innerM >= 100 && outerM > innerM && outerM <= 2000)
        store.edit { it[lat]=latitude; it[lon]=longitude; it[inner]=innerM; it[outer]=outerM }
    }
    suspend fun completed(value: Boolean) { store.edit { it[setup]=value } }
    suspend fun destination(value: String?, isRegistered: Boolean) { store.edit { if(value==null) it.remove(fid) else it[fid]=value; it[registered]=isRegistered; it[generation]=(it[generation] ?: 0)+1 } }
}
@Entity(tableName = "identity")
data class Identity(@PrimaryKey val singleton: Int = 1, val installEpoch: String, val sequence: Long)
@Entity(tableName = "presence_events", indices = [Index(value=["sequence"], unique=true)])
data class PresenceRow(@PrimaryKey val eventId: String, val installEpoch: String, val sequence: Long,
    val presence: String, val source: String, val observedAt: String, val elapsedMs: Long, val bootId: Int,
    val initialAgeMs: Long, val permissionsHealthy: Boolean, val committedAt: String, val acknowledged: Boolean = false,
    val leavingSinceMs: Long? = null, val latestRevocationMs: Long? = null)
@Entity(tableName = "cache")
data class CacheRow(@PrimaryKey val key: String, val body: String, val fetchedAt: String)
/** Outcome reconciliation only. A saved intent is never automatically POSTed on restart. */
@Entity(tableName = "command_lookups")
data class CommandLookup(@PrimaryKey val idempotencyKey: String, val body: String, val createdAt: String,
                         val commandId: String? = null, val unresolved: Boolean = true)
@Entity(tableName = "feedback_outbox")
data class FeedbackRow(@PrimaryKey val requestId: String, val rating: String, val observedAt: String, val note: String? = null)
@Dao interface ClimateDao {
    @Query("SELECT * FROM identity WHERE singleton=1") suspend fun identity(): Identity?
    @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun identity(value: Identity)
    @Insert suspend fun insert(value: PresenceRow)
    @Query("SELECT * FROM presence_events ORDER BY sequence DESC LIMIT 1") suspend fun latest(): PresenceRow?
    @Query("SELECT * FROM presence_events WHERE acknowledged=0 ORDER BY sequence ASC LIMIT 101") suspend fun pending(): List<PresenceRow>
    @Query("SELECT count(*) FROM presence_events WHERE acknowledged=0") suspend fun pendingCount(): Int
    @Query("UPDATE presence_events SET acknowledged=1 WHERE eventId IN (:ids)") suspend fun ack(ids: List<String>)
    @Query("DELETE FROM presence_events WHERE acknowledged=1 AND sequence < (SELECT MAX(sequence) FROM presence_events)") suspend fun prune()
    @Query("SELECT * FROM cache WHERE `key`=:key") suspend fun cache(key: String): CacheRow?
    @Query("SELECT * FROM cache WHERE `key` LIKE 'receipt:%' LIMIT 50") suspend fun receipts(): List<CacheRow>
    @Query("DELETE FROM cache WHERE `key`=:key") suspend fun remove(key:String)
    @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun cache(value: CacheRow)
    @Insert(onConflict=OnConflictStrategy.REPLACE) suspend fun command(value: CommandLookup)
    @Query("SELECT * FROM command_lookups WHERE unresolved=1") suspend fun unresolved(): List<CommandLookup>
    @Insert suspend fun feedback(value: FeedbackRow)
    @Query("SELECT * FROM feedback_outbox ORDER BY observedAt LIMIT 100") suspend fun pendingFeedback(): List<FeedbackRow>
    @Query("DELETE FROM feedback_outbox WHERE requestId=:id") suspend fun ackFeedback(id: String)
}
@Database(entities=[Identity::class,PresenceRow::class,CacheRow::class,CommandLookup::class,FeedbackRow::class],version=3,exportSchema=true,autoMigrations=[AutoMigration(from=1,to=2),AutoMigration(from=2,to=3)])
abstract class ClimateDb: RoomDatabase() {
    abstract fun dao(): ClimateDao
    companion object {
        fun open(context: Context) = Room.databaseBuilder(context, ClimateDb::class.java,
            File(context.noBackupFilesDir,"climate.db").absolutePath).build()
    }
}
