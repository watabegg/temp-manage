package dev.roomclimate.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.IconButton
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

enum class ClimateGlyph(val path: String) {
    Temperature("M9 13.1V5a3 3 0 1 1 6 0v8.1a5 5 0 1 1-6 0M12 9v8M18 6h2m-2 4h2"),
    Humidity("M12 2C9.5 6.6 4.7 10.3 4.7 14.4a7.3 7.3 0 1 0 14.6 0C19.3 10.3 14.5 6.6 12 2Z"),
    Cloud("M6 19a5 5 0 0 1-.6-9.96 7 7 0 0 1 13.48 1.61A4.2 4.2 0 0 1 18 19Z"),
    Next("m9 6 6 6-6 6"),Back("m11 5-7 7 7 7M4 12h16"),
    Refresh("M20 5v5h-5M4 19v-5h5M20 10a8.3 8.3 0 0 0-15-3M4 14a8.3 8.3 0 0 0 15 3"),
    Note("M5 3h11a2 2 0 0 1 2 2v4M5 3a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h5M8 8h6m-6 4h3m1 9 3.1-.7 6.7-6.7-2.7-2.7-6.6 6.7Z"),
    Location("M19.5 9.5C19.5 15 12 22 12 22S4.5 15 4.5 9.5a7.5 7.5 0 0 1 15 0ZM15 9.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0"),
    Sleep("M21 13.3A9.2 9.2 0 1 1 10.7 3a7.8 7.8 0 0 0 10.3 10.3Z"),
    Check("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0m-15 0 3.5 3.5L17 9"),
    Ac("M4 4h16q2 0 2 2v6q0 2-2 2H4q-2 0-2-2V6q0-2 2-2Zm2 10v-4h12v4m-1-7h1M7 17l-1 3m6-3v4m5-4 1 3"),
    Power("M12 2v10M6 5.4a9 9 0 1 0 12 0"),Pause("M7 5h3v14H7zm7 0h3v14h-3Z")
}
@Composable fun Glyph(glyph: ClimateGlyph,modifier: Modifier=Modifier,color: Color=LocalContentColor.current) {
    val path=PathParser().parsePathString(glyph.path).toPath()
    Canvas(modifier.size(24.dp)) {scale(size.width/24f,size.height/24f,pivot=androidx.compose.ui.geometry.Offset.Zero){drawPath(path,color,style=Stroke(1.8f))}}
}

@Composable fun GlyphButton(key: Int,glyph: ClimateGlyph,enabled: Boolean=true,onClick: ()->Unit) {
    val label=stringResource(key)
    IconButton(onClick,Modifier.semantics{contentDescription=label},enabled=enabled){Glyph(glyph)}
}

@Composable fun ClimateLogo() {
    val main=androidx.compose.material3.MaterialTheme.colorScheme.primary
    val sun=androidx.compose.material3.MaterialTheme.colorScheme.tertiary
    val path=PathParser().parsePathString("M3 17h18a5 5 0 1 0-1-9.9M5 22h19a4 4 0 0 1-1 7.9M9 27h7").toPath()
    Canvas(Modifier.size(28.dp)) {scale(size.width/32f,size.height/32f,pivot=androidx.compose.ui.geometry.Offset.Zero){
        drawArc(sun,180f,180f,true,androidx.compose.ui.geometry.Offset(4f,6f),androidx.compose.ui.geometry.Size(14f,14f))
        drawPath(path,main,style=Stroke(3.1f,cap=androidx.compose.ui.graphics.StrokeCap.Round))
    }}
}
@Composable fun AppTitle(screen: Screen) {
    androidx.compose.foundation.layout.Row(verticalAlignment=androidx.compose.ui.Alignment.CenterVertically,horizontalArrangement=androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp)) {
        if(screen==Screen.Home)ClimateLogo()
        androidx.compose.material3.Text(navTitle(screen),style=androidx.compose.material3.MaterialTheme.typography.headlineSmall)
    }
}
