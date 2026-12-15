package dev.roomclimate

import java.io.File
import org.junit.Assert.*
import org.junit.Test

/** Guards resource and platform wiring that the JVM presentation tests cannot inflate. */
class AndroidSurfaceTest {
    private val root=File(requireNotNull(System.getProperty("contractsDir"))).parentFile!!.resolve("android/app/src/main")
    private fun source(path:String)=root.resolve("java/dev/roomclimate/$path.kt").readText()
    @Test fun roundedResourcesAndAdaptiveLauncher() {
        assertTrue(source("ui/Glyphs").contains("Settings(R.drawable.ic_settings)"))
        assertTrue(root.resolve("res/mipmap-anydpi-v33/ic_launcher.xml").readText().contains("monochrome"))
        assertTrue(root.resolve("res/drawable/launcher_foreground.xml").readText().contains("ic_thermostat"))
        assertEquals(1,Regex("Temp Manage").findAll(root.resolve("res/values/strings.xml").readText()).count())
    }
    @Test fun secretIsMaskedAndNotSavedAcrossRecreation() {
        val form=source("ui/SettingsAndSetup")
        assertTrue(form.contains("KeyboardType.Password"))
        assertTrue(form.contains("clearAndSetSemantics"))
        assertFalse(form.contains("rememberTextFieldState()"))
        assertTrue(form.contains("clearFlags(WindowManager.LayoutParams.FLAG_SECURE)"))
        assertFalse(source("MainActivity").contains("FLAG_SECURE"))
    }
    @Test fun oneNamedSwitchAndSeparateOsNavigation() {
        val settings=source("ui/SettingsAndSetup")
        assertTrue(settings.contains("toggleable("))
        assertTrue(settings.contains("Switch(checked,null"))
        assertFalse(settings.contains("Toggle(R.string.settings_away_notif_label"))
    }
    @Test fun noCoordinateFieldsAndMapRetainsCreditsAndRetry() {
        assertFalse(source("ui/SettingsAndSetup").contains("field_latitude"))
        val map=source("ui/HomeMap")
        assertFalse(map.contains("setup_home_heading"))
        assertTrue(map.substringAfter("PinMap(pin,center").substringBefore("common_retry").contains("Alignment.TopEnd"))
        assertTrue(map.contains("GlyphButton(R.string.setup_home_use_current,ClimateGlyph.Locate,onClick=locate)"))
        assertTrue(source("ui/Glyphs").contains("Locate(R.drawable.ic_my_location)"))
        assertTrue(map.contains("OpenStreetMap"))
        assertTrue(map.contains("TileOperation.Error"))
        assertTrue(map.contains("common_retry"))
    }
    @Test fun setupUsesProductionComponentsAndSegmentedProgress() {
        val preview=root.parentFile!!.resolve("debug/java/dev/roomclimate/ui/CarbonPreviews.kt").readText()
        assertFalse(preview.contains("CarbonComfortPreviewContent"))
        assertTrue(preview.contains("SettingsEditor("))
        assertTrue(source("ui/SettingsAndSetup").contains("repeat(4)"))
    }
    @Test fun editsAreIndependentOfMessageVisibility() {
        val remote=source("ui/Remote")
        assertFalse(remote.contains("remember(last,season,rejection)"))
        assertTrue(remote.contains("remember(last,season,reset"))
    }
    @Test fun detailOffersResultLookupAndReason() {
        val detail=source("ui/HomeAndHistory").substringAfter("fun DetailScreen").substringBefore("fun AwayScreen")
        assertTrue(detail.contains("common_check_result"))
        assertTrue(detail.contains("messageJa"))
        assertTrue(detail.contains("commandResultLabel"))
    }
    @Test fun pauseAndResumeUseTimedRejection() {
        val session=source("ui/ClimateViewModel").substringAfter("fun session(").substringBefore("fun saveSettings")
        assertTrue(session.contains("reject("))
        assertFalse(session.contains("rejection.value="))
    }
    @Test fun sendingKeepsActionLabelAndAnnouncesProgress() {
        val button=source("ui/Remote").substringAfter("Button({send(").substringBefore("if(control")
        assertTrue(button.contains("stateDescription"))
        assertFalse(button.contains("else Text("))
    }
    @Test fun warningAnnouncesChangesPolitely() {
        assertTrue(source("ui/Remote").substringAfter("fun WarningStrip").substringBefore("fun HomeScreen").contains("liveRegion=LiveRegionMode.Polite"))
    }
    @Test fun diagnosticsTranslateCodesAndKeepRawCopy() {
        val diag=source("ui/DiagnosticsScreen")
        assertFalse(diag.contains("lastCommandResult?.name"))
        assertFalse(diag.substringBefore("val payload").contains("reasonCode.name"))
        assertTrue(diag.contains("Status.serializer()"))
        assertTrue(root.resolve("res/values/strings.xml").readText().contains("最後の送信結果"))
    }
}
