package dev.roomclimate

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import dev.roomclimate.ui.*

class MainActivity: ComponentActivity() {
    private val model: ClimateViewModel by lazy {
        ViewModelProvider(this,object: ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T: ViewModel> create(modelClass: Class<T>): T = ClimateViewModel((application as ClimateApp).graph) as T
        })[ClimateViewModel::class.java]
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent { RoomClimateTheme { ClimateRoot(model) } }
        handleNotification(intent)
    }
    override fun onResume() {super.onResume();model.foreground(this)}
    override fun onNewIntent(intent: Intent) {super.onNewIntent(intent);setIntent(intent);handleNotification(intent)}
    private fun handleNotification(intent: Intent) {
        if(intent.hasExtra("notificationId") || intent.hasExtra("awayEpisodeId")) {
            model.notification(intent.getStringExtra("awayEpisodeId")?.takeIf { it.isNotBlank() })
            intent.removeExtra("notificationId");intent.removeExtra("awayEpisodeId")
        }
    }
}
