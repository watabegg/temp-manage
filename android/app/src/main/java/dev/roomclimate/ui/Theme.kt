package dev.roomclimate.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Roboto with the platform Noto Sans JP fallback; tabular figures at every size.
private fun type(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(
    fontFamily = FontFamily.SansSerif, fontSize = size.sp, lineHeight = line.sp,
    fontWeight = weight, fontFeatureSettings = "tnum")

@Composable fun RoomClimateTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (dark) darkColorScheme(
        onBackground=Color(0xFFE3E7E5), secondary=Color(0xFF7AD0CF), onSecondary=Color(0xFF003637), secondaryContainer=Color(0xFF154748), onSecondaryContainer=Color(0xFF7AD0CF), surfaceTint=Color(0xFF7AD0CF),
        primary=Color(0xFF7AD0CF), onPrimary=Color(0xFF003637), primaryContainer=Color(0xFF154748), onPrimaryContainer=Color(0xFFE3E7E5),
        background=Color(0xFF111413), surface=Color(0xFF111413), surfaceContainer=Color(0xFF252C2A),surfaceContainerLowest=Color(0xFF111413),surfaceContainerLow=Color(0xFF1A201E),surfaceContainerHigh=Color(0xFF252C2A),surfaceContainerHighest=Color(0xFF252C2A), surfaceVariant=Color(0xFF252C2A),
        onSurface=Color(0xFFE3E7E5), onSurfaceVariant=Color(0xFF9DA8A4), tertiary=Color(0xFFF4CA8E),
        tertiaryContainer=Color(0xFF39270F), onTertiaryContainer=Color(0xFFF4CA8E), outline=Color(0xFF5E6865), outlineVariant=Color(0xFF272E2C),
        error=Color(0xFFFFB4AC), errorContainer=Color(0xFF442324), onErrorContainer=Color(0xFFFFB4AC))
    else lightColorScheme(
        onBackground=Color(0xFF171C1A), secondary=Color(0xFF0E6668), onSecondary=Color.White, secondaryContainer=Color(0xFFD7ECEB), onSecondaryContainer=Color(0xFF0E6668), surfaceTint=Color(0xFF0E6668),
        primary=Color(0xFF0E6668), onPrimary=Color.White, primaryContainer=Color(0xFFD7ECEB), onPrimaryContainer=Color(0xFF171C1A),
        background=Color(0xFFF8F9F8), surface=Color(0xFFF8F9F8), surfaceContainer=Color(0xFFEFF2F0),surfaceContainerLowest=Color.White,surfaceContainerLow=Color(0xFFF8F9F8),surfaceContainerHigh=Color(0xFFEFF2F0),surfaceContainerHighest=Color(0xFFEFF2F0), surfaceVariant=Color(0xFFEFF2F0),
        onSurface=Color(0xFF171C1A), onSurfaceVariant=Color(0xFF525C59), tertiary=Color(0xFF5E3600),
        tertiaryContainer=Color(0xFFF9EEDB), onTertiaryContainer=Color(0xFF5E3600), outline=Color(0xFF858F8C), outlineVariant=Color(0xFFDFE4E2),
        error=Color(0xFFA53129), errorContainer=Color(0xFFFFEBE7), onErrorContainer=Color(0xFFA53129))
    MaterialTheme(colorScheme=colors,
        shapes=Shapes(extraSmall=RoundedCornerShape(8.dp), small=RoundedCornerShape(12.dp), medium=RoundedCornerShape(12.dp), large=RoundedCornerShape(12.dp), extraLarge=RoundedCornerShape(12.dp)),
        typography=Typography(displayMedium=type(56,64), headlineLarge=type(22,30),
            headlineSmall=type(20,28,FontWeight.Medium), titleLarge=type(20,28,FontWeight.Medium), titleMedium=type(18,26,FontWeight.Medium),
            titleSmall=type(16,24,FontWeight.Medium), bodyLarge=type(16,24), bodyMedium=type(14,21), bodySmall=type(12,18),
            labelLarge=type(14,21,FontWeight.SemiBold), labelMedium=type(12,18,FontWeight.Medium), labelSmall=type(12,18)),content=content)
}

@Composable fun humidityColor() = if (MaterialTheme.colorScheme.surface.red < .2f) Color(0xFF93B9EB) else Color(0xFF3A6498)
