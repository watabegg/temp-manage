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
        onBackground=Color(0xFFE6F1F2), secondary=Color(0xFF79DBD5), onSecondary=Color(0xFF003738), secondaryContainer=Color(0xFF153E40), onSecondaryContainer=Color(0xFF79DBD5), surfaceTint=Color(0xFF79DBD5),
        primary=Color(0xFF79DBD5), onPrimary=Color(0xFF003738), primaryContainer=Color(0xFF153E40), onPrimaryContainer=Color(0xFFE6F1F2),
        background=Color(0xFF101D22), surface=Color(0xFF101D22), surfaceContainer=Color(0xFF192C32),surfaceContainerLowest=Color(0xFF101D22),surfaceContainerLow=Color(0xFF17272D),surfaceContainerHigh=Color(0xFF192C32),surfaceContainerHighest=Color(0xFF192C32), surfaceVariant=Color(0xFF192C32),
        onSurface=Color(0xFFE6F1F2), onSurfaceVariant=Color(0xFFB4C9CF), tertiary=Color(0xFFFFB589),
        tertiaryContainer=Color(0xFF482F20), onTertiaryContainer=Color(0xFFFFB589), outline=Color(0xFF88A3AB), outlineVariant=Color(0xFF344C53),
        error=Color(0xFFFFB4AC), errorContainer=Color(0xFF442324), onErrorContainer=Color(0xFFFFB4AC))
    else lightColorScheme(
        onBackground=Color(0xFF152D36), secondary=Color(0xFF006B6D), onSecondary=Color.White, secondaryContainer=Color(0xFFD6F3EE), onSecondaryContainer=Color(0xFF006B6D), surfaceTint=Color(0xFF006B6D),
        primary=Color(0xFF006B6D), onPrimary=Color.White, primaryContainer=Color(0xFFD6F3EE), onPrimaryContainer=Color(0xFF152D36),
        background=Color(0xFFF8FBFB), surface=Color(0xFFF8FBFB), surfaceContainer=Color(0xFFEDF3F4),surfaceContainerLowest=Color.White,surfaceContainerLow=Color(0xFFF8FBFB),surfaceContainerHigh=Color(0xFFEDF3F4),surfaceContainerHighest=Color(0xFFEDF3F4), surfaceVariant=Color(0xFFEDF3F4),
        onSurface=Color(0xFF152D36), onSurfaceVariant=Color(0xFF485F68), tertiary=Color(0xFFA84716),
        tertiaryContainer=Color(0xFFFFEBDA), onTertiaryContainer=Color(0xFFA84716), outline=Color(0xFF72888F), outlineVariant=Color(0xFFCDDCDE),
        error=Color(0xFFA53129), errorContainer=Color(0xFFFFEBE7), onErrorContainer=Color(0xFFA53129))
    MaterialTheme(colorScheme=colors,
        shapes=Shapes(extraSmall=RoundedCornerShape(8.dp), small=RoundedCornerShape(12.dp), medium=RoundedCornerShape(12.dp), large=RoundedCornerShape(16.dp), extraLarge=RoundedCornerShape(16.dp)),
        typography=Typography(displayMedium=type(44,48,FontWeight.Medium), headlineLarge=type(32,40,FontWeight.Medium),
            headlineSmall=type(24,32,FontWeight.SemiBold), titleLarge=type(24,32,FontWeight.SemiBold), titleMedium=type(18,26,FontWeight.SemiBold),
            titleSmall=type(16,24,FontWeight.SemiBold), bodyLarge=type(16,24), bodyMedium=type(14,21), bodySmall=type(12,18),
            labelLarge=type(14,21,FontWeight.SemiBold), labelMedium=type(12,18,FontWeight.Medium), labelSmall=type(12,18)),content=content)
}

@Composable fun humidityColor() = if (MaterialTheme.colorScheme.surface.red < .2f) Color(0xFFA9C5FF) else Color(0xFF395EAF)
