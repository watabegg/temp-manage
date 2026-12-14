package dev.roomclimate.ui

import androidx.compose.foundation.layout.size
import androidx.compose.material3.*
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import dev.roomclimate.R

enum class ClimateGlyph(val drawable: Int) {
    Home(R.drawable.ic_home),
    Trend(R.drawable.ic_monitoring),
    History(R.drawable.ic_history),
    Settings(R.drawable.ic_settings),
    More(R.drawable.ic_more_vert),
    Next(R.drawable.ic_chevron_right),
    Back(R.drawable.ic_arrow_back),
    Refresh(R.drawable.ic_refresh),
    Error(R.drawable.ic_error),
    Location(R.drawable.ic_location_on),
    Locate(R.drawable.ic_my_location),
    Temperature(R.drawable.ic_thermostat)
}
@Composable fun Glyph(glyph: ClimateGlyph,modifier: Modifier=Modifier,color: Color=LocalContentColor.current) {
    Icon(painterResource(glyph.drawable),null,modifier.size(24.dp),color)
}
@Composable fun NavGlyph(screen: Screen) = Glyph(when(screen) {
    Screen.Home -> ClimateGlyph.Home
    Screen.Trend -> ClimateGlyph.Trend
    Screen.History -> ClimateGlyph.History
    else -> ClimateGlyph.Settings
})

@Composable fun GlyphButton(key: Int,glyph: ClimateGlyph,enabled: Boolean=true,onClick: ()->Unit) {
    val label=stringResource(key)
    IconButton(onClick,Modifier.semantics{contentDescription=label},enabled=enabled){Glyph(glyph)}
}

@Composable fun AppTitle(screen: Screen) {
    androidx.compose.foundation.layout.Row(verticalAlignment=androidx.compose.ui.Alignment.CenterVertically,horizontalArrangement=androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)) {
        androidx.compose.material3.Text(navTitle(screen),style=androidx.compose.material3.MaterialTheme.typography.headlineSmall)
    }
}
