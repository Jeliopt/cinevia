package app.cinevia.desktop

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Reproductor nativo de Cinevia en Android.
 *
 * El servidor local del torrent ya sirve HTTP con rangos; aquí solo hay que
 * reproducir esa URL con Media3 y colocar la vista encima del webview en el
 * rectángulo que manda la interfaz (el mismo contrato que mpv en escritorio).
 *
 * Todas las órdenes llegan desde Rust (`player/media3.rs`) y se ejecutan en el
 * hilo de UI, que es el único donde ExoPlayer se puede tocar.
 */
@UnstableApi
@TauriPlugin
class CineviaPlayerPlugin(private val activity: Activity) : Plugin(activity) {

    @InvokeArg
    class LoadArgs {
        lateinit var url: String
        var startAt: Double = 0.0
        var headers: Map<String, String>? = null
        var audioLang: String? = null
        var subLang: String? = null
    }

    @InvokeArg
    class PauseArgs {
        var paused: Boolean = false
    }

    @InvokeArg
    class SeekArgs {
        var position: Double = 0.0
    }

    @InvokeArg
    class SetPropertyArgs {
        lateinit var name: String
        var value: Any? = null
    }

    @InvokeArg
    class SetTrackArgs {
        lateinit var kind: String
        var id: Int = 0
    }

    @InvokeArg
    class LayoutArgs {
        var x: Int = 0
        var y: Int = 0
        var width: Int = 0
        var height: Int = 0
    }

    @InvokeArg
    class ShowArgs {
        var visible: Boolean = false
    }

    @InvokeArg
    class KeepAwakeArgs {
        var active: Boolean = false
    }

    @InvokeArg
    class FullscreenArgs {
        var active: Boolean = false
    }

    private data class TrackEntry(
        val id: Int,
        val kind: String,
        val group: Tracks.Group,
        val index: Int
    )

    private var exo: ExoPlayer? = null
    private var playerView: PlayerView? = null
    private var webView: WebView? = null
    private val handler = Handler(Looper.getMainLooper())

    // Rectángulo pedido por la interfaz, en píxeles CSS.
    private var rect = intArrayOf(0, 0, 1, 1)
    private var visible = false

    private var pendingLoad: Invoke? = null
    private var loadTimeout: Runnable? = null

    private var volume = 1f
    private var muted = false

    // Idioma pedido en Ajustes. Se aplica una sola vez por archivo, cuando
    // Media3 ya conoce las pistas reales del contenedor. Después manda el
    // usuario: cambiar de pista a mano no se pisa.
    private var preferredAudio: String? = null
    private var preferredSubs: String? = null
    private var autoSelectPending = false

    private val httpFactory = DefaultHttpDataSource.Factory()
        .setUserAgent("Cinevia/0.2 android")
        .setConnectTimeoutMs(15_000)
        .setReadTimeoutMs(30_000)
        .setAllowCrossProtocolRedirects(true)

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_READY) {
                resolveLoad()
            }
        }

        override fun onTracksChanged(tracks: Tracks) {
            if (autoSelectPending && tracks.groups.isNotEmpty()) {
                autoSelectPending = false
                applyPreferredTracks()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            rejectLoad("No se pudo reproducir: ${error.errorCodeName}")
        }
    }

    // ------------------------------------------------------------ plumbing

    override fun load(webView: WebView) {
        this.webView = webView
    }

    private fun ui(invoke: Invoke, block: () -> Unit) {
        activity.runOnUiThread {
            try {
                block()
            } catch (error: Exception) {
                error.printStackTrace()
                invoke.reject(error.message ?: "error nativo del reproductor")
            }
        }
    }

    private fun ensurePlayer(): ExoPlayer {
        exo?.let { return it }

        val attributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
            .build()

        val created = ExoPlayer.Builder(activity)
            .setMediaSourceFactory(DefaultMediaSourceFactory(httpFactory))
            .setAudioAttributes(attributes, true)
            .build()

        created.setHandleAudioBecomingNoisy(true)
        created.addListener(listener)
        exo = created
        return created
    }

    private fun ensureView(): PlayerView {
        playerView?.let { return it }

        val view = PlayerView(activity).apply {
            useController = false
            setShutterBackgroundColor(Color.BLACK)
            setBackgroundColor(Color.BLACK)
            player = ensurePlayer()
        }

        val root = activity.findViewById<ViewGroup>(android.R.id.content)
        root.addView(view, FrameLayout.LayoutParams(1, 1))
        view.bringToFront()
        playerView = view
        applyRect()
        return view
    }

    /**
     * Coloca la superficie sobre el webview. Las coordenadas llegan en píxeles
     * CSS (los mismos que mide el DOM) y se convierten con la densidad real.
     * La posición del webview dentro del contenedor se suma porque la vista
     * nativa vive en el mismo FrameLayout que él.
     */
    private fun applyRect() {
        val view = playerView ?: return
        val root = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
        val density = activity.resources.displayMetrics.density

        var offsetX = 0
        var offsetY = 0
        val web = webView
        if (web != null) {
            val webLocation = IntArray(2)
            val rootLocation = IntArray(2)
            web.getLocationOnScreen(webLocation)
            root.getLocationOnScreen(rootLocation)
            offsetX = webLocation[0] - rootLocation[0]
            offsetY = webLocation[1] - rootLocation[1]
        }

        val params = view.layoutParams
        val empty = rect[2] <= 0 || rect[3] <= 0
        params.width = max(1, (rect[2] * density).roundToInt())
        params.height = max(1, (rect[3] * density).roundToInt())
        view.layoutParams = params
        view.x = offsetX + rect[0] * density
        view.y = offsetY + rect[1] * density
        view.visibility = if (visible && !empty) View.VISIBLE else View.GONE
    }

    private fun show(value: Boolean) {
        visible = value
        playerView?.visibility = if (value) View.VISIBLE else View.GONE
        if (value) {
            playerView?.bringToFront()
            applyRect()
            ensureViewVisible()
        }
    }

    private fun ensureViewVisible() {
        if (visible) {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun resolveLoad() {
        val invoke = pendingLoad ?: return
        pendingLoad = null
        loadTimeout?.let { handler.removeCallbacks(it) }
        loadTimeout = null
        invoke.resolve()
    }

    private fun rejectLoad(message: String) {
        val invoke = pendingLoad
        pendingLoad = null
        loadTimeout?.let { handler.removeCallbacks(it) }
        loadTimeout = null
        invoke?.reject(message)
    }

    private fun applyLanguages(player: ExoPlayer, audioLang: String?, subLang: String?) {
        val builder = player.trackSelectionParameters.buildUpon()

        if (audioLang != null && audioLang.isNotBlank() && audioLang != "original") {
            builder.setPreferredAudioLanguage(audioLang)
        }

        when (subLang) {
            null, "" -> Unit
            "none" -> builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            else -> {
                builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                builder.setPreferredTextLanguage(subLang)
            }
        }

        player.trackSelectionParameters = builder.build()
    }

    /** "latino" y "es" son el mismo idioma para el contenedor: spa/es/lat. */
    private fun languageMatches(format: androidx.media3.common.Format, wanted: String): Boolean {
        val code = format.language?.lowercase().orEmpty()
        val label = format.label?.lowercase().orEmpty()
        val needles = when (wanted.lowercase()) {
            "es", "latino", "spa" -> listOf("es", "spa", "lat")
            "en", "eng", "ingles", "inglés" -> listOf("en", "eng")
            "original", "" -> return false
            else -> listOf(wanted.lowercase())
        }
        return needles.any { needle -> code.startsWith(needle) || label.contains(needle) }
    }

    private fun firstTrack(type: Int, wanted: String?): Pair<Tracks.Group, Int>? {
        val player = exo ?: return null
        var first: Pair<Tracks.Group, Int>? = null
        for (group in player.currentTracks.groups) {
            if (group.type != type) continue
            for (index in 0 until group.length) {
                if (first == null) first = group to index
                if (wanted != null && languageMatches(group.getTrackFormat(index), wanted)) {
                    return group to index
                }
            }
        }
        return first
    }

    /**
     * Elige audio y subtítulos por idioma cuando el archivo ya está abierto.
     * Si no hay coincidencia, deja la primera pista, igual que hace mpv con
     * `alang`/`slang` en escritorio.
     */
    private fun applyPreferredTracks() {
        val player = exo ?: return
        val builder = player.trackSelectionParameters.buildUpon()

        if (!preferredAudio.isNullOrBlank() && preferredAudio != "original") {
            val audio = firstTrack(C.TRACK_TYPE_AUDIO, preferredAudio)
            if (audio != null) {
                builder.clearOverridesOfType(C.TRACK_TYPE_AUDIO)
                builder.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                builder.addOverride(TrackSelectionOverride(audio.first.mediaTrackGroup, audio.second))
            }
        }

        when (preferredSubs) {
            null, "" -> Unit
            "none" -> builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            else -> {
                val subs = firstTrack(C.TRACK_TYPE_TEXT, preferredSubs)
                if (subs != null) {
                    builder.clearOverridesOfType(C.TRACK_TYPE_TEXT)
                    builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                    builder.addOverride(
                        TrackSelectionOverride(subs.first.mediaTrackGroup, subs.second)
                    )
                }
            }
        }

        player.trackSelectionParameters = builder.build()
    }

    private fun applyVolume() {
        exo?.volume = if (muted) 0f else volume
    }

    // ------------------------------------------------------------- comandos

    @Command
    fun load(invoke: Invoke) {
        val args = invoke.parseArgs(LoadArgs::class.java)
        ui(invoke) {
            val player = ensurePlayer()
            ensureView()

            // Un `load` nuevo invalida el anterior: la interfaz solo espera uno.
            pendingLoad?.reject("reproducción reemplazada")
            pendingLoad = invoke

            val headers = args.headers ?: emptyMap()
            httpFactory.setDefaultRequestProperties(headers)

            preferredAudio = args.audioLang
            preferredSubs = args.subLang
            autoSelectPending = true

            applyLanguages(player, args.audioLang, args.subLang)
            player.setMediaItem(MediaItem.fromUri(args.url))
            player.prepare()
            player.playWhenReady = true
            if (args.startAt > 1.0) {
                player.seekTo((args.startAt * 1000.0).toLong())
            }

            show(true)
            ensureViewVisible()

            val timeout = Runnable {
                if (pendingLoad === invoke) {
                    rejectLoad("El vídeo no arrancó en 20 s. Prueba otra fuente.")
                    player.stop()
                }
            }
            loadTimeout = timeout
            handler.postDelayed(timeout, 20_000)
        }
    }

    @Command
    fun pause(invoke: Invoke) {
        val args = invoke.parseArgs(PauseArgs::class.java)
        ui(invoke) {
            exo?.playWhenReady = !args.paused
            ensureViewVisible()
            invoke.resolve()
        }
    }

    @Command
    fun seek(invoke: Invoke) {
        val args = invoke.parseArgs(SeekArgs::class.java)
        ui(invoke) {
            exo?.seekTo((args.position * 1000.0).toLong().coerceAtLeast(0L))
            invoke.resolve()
        }
    }

    @Command
    fun setProperty(invoke: Invoke) {
        val args = invoke.parseArgs(SetPropertyArgs::class.java)
        ui(invoke) {
            when (args.name) {
                "volume" -> {
                    val value = (args.value as? Number)?.toFloat() ?: 100f
                    volume = (value / 100f).coerceIn(0f, 1f)
                    if (volume > 0f) muted = false
                    applyVolume()
                }
                "mute" -> {
                    muted = args.value as? Boolean ?: false
                    applyVolume()
                }
            }
            invoke.resolve()
        }
    }

    @Command
    fun status(invoke: Invoke) {
        ui(invoke) {
            val payload = JSObject()
            val player = exo

            val durationMs = player?.duration ?: 0L
            val positionMs = player?.currentPosition ?: 0L
            val bufferedMs = player?.bufferedPosition ?: 0L
            val hasDuration = durationMs > 0L && durationMs != C.TIME_UNSET

            payload.put("active", player != null && player.mediaItemCount > 0 &&
                player.playbackState != Player.STATE_IDLE)
            payload.put("position", positionMs / 1000.0)
            payload.put("duration", if (hasDuration) durationMs / 1000.0 else 0.0)
            payload.put("paused", player?.playWhenReady?.not() ?: true)
            payload.put("title", player?.currentMediaItem?.mediaMetadata?.title)
            payload.put("audioTrack", selectedLanguage(player, C.TRACK_TYPE_AUDIO))
            payload.put("subTrack", selectedLanguage(player, C.TRACK_TYPE_TEXT))
            payload.put(
                "bufferSeconds",
                if (hasDuration) max(0.0, (bufferedMs - positionMs) / 1000.0) else 0.0
            )
            invoke.resolve(payload)
        }
    }

    private fun selectedLanguage(player: ExoPlayer?, type: Int): String? {
        val tracks = player?.currentTracks ?: return null
        for (group in tracks.groups) {
            if (group.type != type) continue
            for (index in 0 until group.length) {
                if (group.isTrackSelected(index)) {
                    return group.getTrackFormat(index).language
                }
            }
        }
        return null
    }

    @Command
    fun tracks(invoke: Invoke) {
        ui(invoke) {
            val array = JSArray()
            for (entry in rebuildTracks()) {
                val format = entry.group.getTrackFormat(entry.index)
                val item = JSObject()
                item.put("id", entry.id)
                item.put("kind", entry.kind)
                item.put("lang", format.language)
                item.put("title", format.label)
                item.put("codec", format.sampleMimeType?.substringAfterLast('/'))
                item.put("selected", entry.group.isTrackSelected(entry.index))
                array.put(item)
            }
            invoke.resolveObject(array)
        }
    }

    private fun rebuildTracks(): List<TrackEntry> {
        val player = exo ?: return emptyList()
        val out = ArrayList<TrackEntry>()
        var nextId = 1

        for (group in player.currentTracks.groups) {
            val kind = when (group.type) {
                C.TRACK_TYPE_AUDIO -> "audio"
                C.TRACK_TYPE_TEXT -> "sub"
                else -> continue
            }
            for (index in 0 until group.length) {
                out.add(TrackEntry(nextId, kind, group, index))
                nextId += 1
            }
        }
        return out
    }

    @Command
    fun setTrack(invoke: Invoke) {
        val args = invoke.parseArgs(SetTrackArgs::class.java)
        ui(invoke) {
            val player = exo
            if (player == null) {
                invoke.reject("no hay vídeo abierto")
                return@ui
            }

            val entries = rebuildTracks()
            val type = if (args.kind == "audio") C.TRACK_TYPE_AUDIO else C.TRACK_TYPE_TEXT
            val builder = player.trackSelectionParameters.buildUpon()
            builder.clearOverridesOfType(type)
            builder.setTrackTypeDisabled(type, args.id == 0)

            if (args.id > 0) {
                val entry = entries.firstOrNull { it.id == args.id && it.kind == args.kind }
                if (entry == null) {
                    invoke.reject("esa pista ya no existe")
                    return@ui
                }
                builder.addOverride(
                    TrackSelectionOverride(entry.group.mediaTrackGroup, entry.index)
                )
            }

            player.trackSelectionParameters = builder.build()
            invoke.resolve()
        }
    }

    @Command
    fun layout(invoke: Invoke) {
        val args = invoke.parseArgs(LayoutArgs::class.java)
        ui(invoke) {
            rect = intArrayOf(args.x, args.y, args.width, args.height)
            applyRect()
            invoke.resolve()
        }
    }

    @Command
    fun show(invoke: Invoke) {
        val args = invoke.parseArgs(ShowArgs::class.java)
        ui(invoke) {
            show(args.visible)
            invoke.resolve()
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        ui(invoke) {
            val player = exo
            rejectLoad("reproducción detenida")
            player?.stop()
            player?.clearMediaItems()
            show(false)
            ensureViewVisible()
            invoke.resolve()
        }
    }

    @Command
    fun keepAwake(invoke: Invoke) {
        val args = invoke.parseArgs(KeepAwakeArgs::class.java)
        ui(invoke) {
            val intent = Intent(activity, TorrentService::class.java)
            if (args.active) {
                ContextCompat.startForegroundService(activity, intent)
            } else {
                activity.stopService(intent)
            }
            invoke.resolve()
        }
    }

    @Command
    fun network(invoke: Invoke) {
        ui(invoke) {
            val manager =
                activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val capabilities = manager.getNetworkCapabilities(manager.activeNetwork)
            val online = capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
                capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)

            val payload = JSObject()
            payload.put("online", online)
            payload.put("metered", manager.isActiveNetworkMetered)
            invoke.resolve(payload)
        }
    }

    @Command
    fun insets(invoke: Invoke) {
        ui(invoke) {
            val root = activity.window.decorView
            val windowInsets = ViewCompat.getRootWindowInsets(root)
            val bars = windowInsets?.getInsets(WindowInsetsCompat.Type.systemBars())
            val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)

            val payload = JSObject()
            payload.put("top", (bars?.top ?: 0) / density.toDouble())
            payload.put("bottom", (bars?.bottom ?: 0) / density.toDouble())
            payload.put("left", (bars?.left ?: 0) / density.toDouble())
            payload.put("right", (bars?.right ?: 0) / density.toDouble())
            invoke.resolve(payload)
        }
    }

    @Command
    fun setFullscreen(invoke: Invoke) {
        val args = invoke.parseArgs(FullscreenArgs::class.java)
        ui(invoke) {
            val window = activity.window
            val controller = WindowCompat.getInsetsController(window, window.decorView)

            if (args.active) {
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
                activity.requestedOrientation =
                    ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
                activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
            invoke.resolve()
        }
    }

    override fun onStop(activity: androidx.appcompat.app.AppCompatActivity) {
        // Fuera de pantalla el vídeo se pausa (el audio no sigue sonando en
        // segundo plano). Las descargas siguen por el servicio.
        if (exo?.playWhenReady == true) exo?.pause()
        super.onStop(activity)
    }

    override fun onDestroy(activity: androidx.appcompat.app.AppCompatActivity) {
        handler.removeCallbacksAndMessages(null)
        playerView?.let { view ->
            (view.parent as? ViewGroup)?.removeView(view)
        }
        playerView = null
        exo?.release()
        exo = null
        activity.stopService(Intent(activity, TorrentService::class.java))
        super.onDestroy(activity)
    }
}
