package dev.roomclimate.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable fun RoomClimateTheme(content: @Composable ()->Unit) {
    val dark=isSystemInDarkTheme()
    val colors=if(dark) darkColorScheme(primary=Color(0xFF86D1DD),onPrimary=Color(0xFF00363D),primaryContainer=Color(0xFF0B4A53),onPrimaryContainer=Color(0xFFCFE6EA),
        background=Color(0xFF101413),surface=Color(0xFF181D1C),surfaceVariant=Color(0xFF252B29),onSurface=Color(0xFFE0E3E1),onSurfaceVariant=Color(0xFFBFC8C4),
        outline=Color(0xFF8A938F),outlineVariant=Color(0xFF3F4946),error=Color(0xFFF2B8B5),errorContainer=Color(0xFF8C1D18),onErrorContainer=Color(0xFFF9DEDC))
    else lightColorScheme(primary=Color(0xFF0B6470),onPrimary=Color.White,primaryContainer=Color(0xFFCFE6EA),onPrimaryContainer=Color(0xFF06272C),
        background=Color(0xFFF7FAF8),surface=Color.White,surfaceVariant=Color(0xFFE9EEEB),onSurface=Color(0xFF191C1B),onSurfaceVariant=Color(0xFF414946),
        outline=Color(0xFF717975),outlineVariant=Color(0xFFC1C9C5),error=Color(0xFFB3261E),errorContainer=Color(0xFFF9DEDC),onErrorContainer=Color(0xFF410E0B))
    MaterialTheme(colorScheme=colors,shapes=Shapes(small=RoundedCornerShape(4.dp),medium=RoundedCornerShape(8.dp),large=RoundedCornerShape(12.dp)),
        typography=Typography(bodyLarge=Typography().bodyLarge.copy(fontSize=16.sp,lineHeight=24.sp),bodyMedium=Typography().bodyMedium.copy(fontSize=14.sp,lineHeight=20.sp)),content=content)
}
