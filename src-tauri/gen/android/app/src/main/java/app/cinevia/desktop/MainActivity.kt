package app.cinevia.desktop

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.view.WindowCompat

class MainActivity : TauriActivity() {
  // El router de Cinevia usa el hash: el botón Atrás del teléfono tiene que
  // recorrerlo antes de cerrar la app.
  override val handleBackNavigation: Boolean = true

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // La interfaz es siempre oscura, también con el sistema en modo claro.
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = false
    controller.isAppearanceLightNavigationBars = false

    requestNotificationPermission()
  }

  /**
   * El servicio en primer plano muestra una notificación. Sin este permiso el
   * servicio sigue corriendo, pero el aviso no aparece en la cortina.
   */
  private fun requestNotificationPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val granted = ActivityCompat.checkSelfPermission(
      this,
      Manifest.permission.POST_NOTIFICATIONS
    ) == PackageManager.PERMISSION_GRANTED
    if (!granted) {
      ActivityCompat.requestPermissions(
        this,
        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
        NOTIFICATION_REQUEST
      )
    }
  }

  private companion object {
    const val NOTIFICATION_REQUEST = 7001
  }
}
