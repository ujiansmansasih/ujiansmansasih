package id.sch.smansasih.exambrowser

import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioManager
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var errorContainer: LinearLayout
    private lateinit var errorText: TextView
    private lateinit var lockOverlay: LinearLayout
    private lateinit var prefs: SharedPreferences
    private var latestVisitedUrl: String = ""
    private var latestNativeLocation: Location? = null

    private val allowedHost: String by lazy {
        normalizeHost(Uri.parse(ExamConfig.EXAM_URL).host)
    }

    private fun normalizeHost(rawHost: String?): String {
        return rawHost.orEmpty().trim().lowercase().removePrefix("www.")
    }

    private fun isExamPageActive(): Boolean {
        val currentUrl = webView.url ?: latestVisitedUrl
        if (currentUrl.isBlank()) return false
        val path = Uri.parse(currentUrl).path.orEmpty().lowercase()
        return path == "/exam" || path == "/exam/"
    }

    private fun isLockTaskActive(): Boolean {
        return try {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
            } else {
                @Suppress("DEPRECATION")
                am.isInLockTaskMode
            }
        } catch (_: Exception) {
            false
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        prefs = getSharedPreferences("simutu_exam_prefs", Context.MODE_PRIVATE)

        // 1. Blokir screenshot, screen recording, dan tampilan pratinjau di Recent Apps
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        applyImmersiveFullscreen()

        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#020617"))

        webView = WebView(this)
        errorContainer = buildErrorView()
        lockOverlay = buildProctorLockOverlay()

        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(errorContainer)
        root.addView(lockOverlay)
        setContentView(root)

        configureWebView()
        registerBackHandler()
        requestLocationPermissionIfNeeded()

        if (ExamConfig.ENABLE_SCREEN_PINNING) {
            tryStartLockTask()
        }

        if (prefs.getBoolean(KEY_LOCKED_BY_LEAVE, false)) {
            showProctorLockOverlay()
        }

        loadExamHome()
    }

    override fun onResume() {
        super.onResume()
        applyImmersiveFullscreen()
        if (prefs.getBoolean(KEY_LOCKED_BY_LEAVE, false)) {
            showProctorLockOverlay()
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyImmersiveFullscreen()
        }
    }

    /**
     * Terpanggil seketika saat siswa menekan tombol Home, menggeser ke atas 2x (Recent Apps),
     * atau berpindah aplikasi selama halaman ujian (/exam) aktif.
     */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        handleExamExitAttempt()
    }

    override fun onStop() {
        super.onStop()
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val screenOn = pm?.isInteractive ?: true
        if (screenOn && !isChangingConfigurations && !isFinishing) {
            handleExamExitAttempt()
        }
    }

    private fun handleExamExitAttempt() {
        if (!isExamPageActive()) return
        if (prefs.getBoolean(KEY_LOCKED_BY_LEAVE, false)) return

        prefs.edit().putBoolean(KEY_LOCKED_BY_LEAVE, true).apply()
        playWarningBeep()
        try {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('simutu-native-leave'));",
                null
            )
        } catch (_: Exception) {
        }
        showProctorLockOverlay()
    }

    private fun playWarningBeep() {
        try {
            val tg = ToneGenerator(AudioManager.STREAM_ALARM, 90)
            tg.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600)
        } catch (_: Exception) {
        }
    }

    private fun applyImmersiveFullscreen() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    private fun tryStartLockTask() {
        try {
            if (!isLockTaskActive()) {
                startLockTask()
            }
        } catch (_: Exception) {
            // Abaikan jika perangkat menolak pinning otomatis (misal App Pinning belum aktif di Setelan HP)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.cacheMode = WebSettings.LOAD_DEFAULT
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.mediaPlaybackRequiresUserGesture = false
        settings.setGeolocationEnabled(true)

        // Tambahkan token sekolah di User-Agent agar dikenali server SIMUTU
        val defaultUa = settings.userAgentString ?: "Mozilla/5.0"
        settings.userAgentString = "$defaultUa ${ExamConfig.USER_AGENT_TOKEN}/1.0"

        // Bridge native untuk info merk/type HP asli & deteksi Fake GPS (Mock Location)
        webView.addJavascriptInterface(SimutuNativeBridge(), "SimutuNativeBridge")

        // Nonaktifkan long-press copy / simpan gambar di dalam WebView
        webView.isLongClickable = false
        webView.setOnLongClickListener { true }
        webView.isHapticFeedbackEnabled = false

        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                callback?.invoke(origin, true, false)
            }
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val targetUri = request?.url ?: return true
                val host = normalizeHost(targetUri.host)
                if (allowedHost.isNotEmpty() && host == allowedHost) {
                    return false
                }
                Toast.makeText(
                    this@MainActivity,
                    "Tautan eksternal diblokir selama ujian.",
                    Toast.LENGTH_SHORT
                ).show()
                return true
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (!url.isNullOrBlank()) {
                    latestVisitedUrl = url
                }
                if (ExamConfig.ENABLE_SCREEN_PINNING && isExamPageActive() && !isLockTaskActive()) {
                    tryStartLockTask()
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!url.isNullOrBlank()) {
                    latestVisitedUrl = url
                }
                errorContainer.visibility = View.GONE
                webView.visibility = View.VISIBLE
                if (ExamConfig.ENABLE_SCREEN_PINNING && isExamPageActive() && !isLockTaskActive()) {
                    tryStartLockTask()
                }
            }

            override fun onReceivedError(
                view: WebView?,
                errorCode: Int,
                description: String?,
                failingUrl: String?
            ) {
                super.onReceivedError(view, errorCode, description, failingUrl)
                errorText.text = "Koneksi ke server ujian terganggu.\n(${description ?: errorCode})"
                errorContainer.visibility = View.VISIBLE
            }
        }
    }

    private fun loadExamHome() {
        errorContainer.visibility = View.GONE
        val headers = mapOf(ExamConfig.EXAM_BROWSER_HEADER to ExamConfig.USER_AGENT_TOKEN)
        webView.loadUrl(ExamConfig.EXAM_URL, headers)
    }

    private fun registerBackHandler() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                promptExitWithProctorPin()
            }
        })
    }

    private fun showProctorLockOverlay() {
        lockOverlay.visibility = View.VISIBLE
    }

    private fun promptExitWithProctorPin() {
        val input = EditText(this).apply {
            hint = "Masukkan PIN Pengawas"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Keluar dari Exam Browser?")
            .setMessage(
                "Siswa dilarang keluar selama ujian berlangsung.\n\n" +
                    "Tips: Aktifkan 'Sematkan Aplikasi / App Pinning' di Setelan Keamanan HP agar tombol geser atas/Home ikut terkunci."
            )
            .setView(input)
            .setNegativeButton("Lanjutkan Ujian", null)
            .setNeutralButton("Muat Ulang") { _, _ ->
                loadExamHome()
            }
            .setPositiveButton("Keluar") { _, _ ->
                if (input.text.toString().trim() == ExamConfig.EXIT_PIN) {
                    prefs.edit().putBoolean(KEY_LOCKED_BY_LEAVE, false).apply()
                    try {
                        stopLockTask()
                    } catch (_: Exception) {
                    }
                    finishAffinity()
                } else {
                    Toast.makeText(this, "PIN Pengawas salah.", Toast.LENGTH_SHORT).show()
                }
            }
            .create()
        dialog.show()
    }

    private fun buildProctorLockOverlay(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#7F1D1D"))
            setPadding(56, 56, 56, 56)
            visibility = View.GONE
            isClickable = true
            isFocusable = true
        }

        val title = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 20f
            gravity = Gravity.CENTER
            text = "PERINGATAN: KELUAR DARI EXAM BROWSER"
        }

        val desc = TextView(this).apply {
            setTextColor(Color.parseColor("#FECACA"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 20, 0, 32)
            text = "Aplikasi mendeteksi Anda menggeser keluar / menutup paksa Exam Browser saat ujian berlangsung. Pelanggaran telah dicatat ke pengawas.\n\nMasukkan PIN Pengawas untuk membuka kembali layar ujian."
        }

        val pinInput = EditText(this).apply {
            hint = "PIN Pengawas"
            setHintTextColor(Color.parseColor("#FCA5A5"))
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#450A0A"))
            setPadding(32, 24, 32, 24)
            gravity = Gravity.CENTER
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }

        val unlockBtn = Button(this).apply {
            text = "Buka Kunci Ujian"
            setOnClickListener {
                if (pinInput.text.toString().trim() == ExamConfig.EXIT_PIN) {
                    pinInput.setText("")
                    prefs.edit().putBoolean(KEY_LOCKED_BY_LEAVE, false).apply()
                    lockOverlay.visibility = View.GONE
                    if (ExamConfig.ENABLE_SCREEN_PINNING) {
                        tryStartLockTask()
                    }
                } else {
                    playWarningBeep()
                    Toast.makeText(this@MainActivity, "PIN Pengawas salah!", Toast.LENGTH_SHORT).show()
                }
            }
        }

        val pinSettingsBtn = Button(this).apply {
            text = "Aktifkan Sematkan Aplikasi (Setelan HP)"
            setOnClickListener {
                try {
                    startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
                } catch (_: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "Buka Setelan → Keamanan → Sematkan Aplikasi secara manual.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        }

        layout.addView(title)
        layout.addView(desc)
        layout.addView(pinInput)
        layout.addView(unlockBtn)
        layout.addView(pinSettingsBtn)
        return layout
    }

    private fun buildErrorView(): LinearLayout {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(48, 48, 48, 48)
            visibility = View.GONE
        }
        errorText = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 15f
            gravity = Gravity.CENTER
            text = "Gagal memuat halaman ujian."
        }
        val retryBtn = Button(this).apply {
            text = "Coba Muat Ulang"
            setOnClickListener { loadExamHome() }
        }
        val exitBtn = Button(this).apply {
            text = "Keluar (PIN Pengawas)"
            setOnClickListener { promptExitWithProctorPin() }
        }
        layout.addView(errorText)
        layout.addView(retryBtn)
        layout.addView(exitBtn)
        return layout
    }

    private fun requestLocationPermissionIfNeeded() {
        val fineGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarseGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!fineGranted && !coarseGranted) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                ),
                REQ_LOCATION_PERMISSION
            )
        } else {
            requestFreshNativeLocation()
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOCATION_PERMISSION) {
            val granted = grantResults.any { it == PackageManager.PERMISSION_GRANTED }
            if (granted) {
                requestFreshNativeLocation()
                notifyWebViewTelemetryRefresh()
            }
        }
    }

    private fun notifyWebViewTelemetryRefresh() {
        webView.post {
            try {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('simutu-refresh-telemetry'));",
                    null
                )
            } catch (_: Exception) {
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun requestFreshNativeLocation() {
        try {
            val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
            val providers = listOfNotNull(
                if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) LocationManager.GPS_PROVIDER else null,
                if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) LocationManager.NETWORK_PROVIDER else null
            )
            for (provider in providers) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    lm.getCurrentLocation(provider, null, mainExecutor) { loc ->
                        if (loc != null) {
                            latestNativeLocation = loc
                            notifyWebViewTelemetryRefresh()
                        }
                    }
                } else {
                    @Suppress("DEPRECATION")
                    lm.requestSingleUpdate(
                        provider,
                        object : LocationListener {
                            override fun onLocationChanged(location: Location) {
                                latestNativeLocation = location
                                notifyWebViewTelemetryRefresh()
                            }
                            @Deprecated("Deprecated in Java")
                            override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
                            override fun onProviderEnabled(p: String) {}
                            override fun onProviderDisabled(p: String) {}
                        },
                        Looper.getMainLooper()
                    )
                }
            }
        } catch (_: Exception) {
        }
    }

    @SuppressLint("MissingPermission")
    private fun getBestNativeLocation(): Location? {
        val fineGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarseGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        if (!fineGranted && !coarseGranted) return null

        return try {
            val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return latestNativeLocation
            val providers = listOfNotNull(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) LocationManager.FUSED_PROVIDER else null
            )
            var best: Location? = latestNativeLocation
            for (provider in providers) {
                val loc = try {
                    lm.getLastKnownLocation(provider)
                } catch (_: Exception) {
                    null
                } ?: continue
                if (best == null || loc.time > best.time) {
                    best = loc
                }
            }
            best
        } catch (_: Exception) {
            latestNativeLocation
        }
    }

    private fun isLocationMocked(loc: Location?): Boolean {
        if (loc == null) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                loc.isMock
            } else {
                @Suppress("DEPRECATION")
                loc.isFromMockProvider
            }
        } catch (_: Exception) {
            false
        }
    }

    inner class SimutuNativeBridge {
        @JavascriptInterface
        fun getDeviceInfoJson(): String {
            val loc = getBestNativeLocation()
            val mocked = isLocationMocked(loc)
            val json = JSONObject()
            json.put("brand", Build.MANUFACTURER ?: "")
            json.put("model", Build.MODEL ?: "")
            json.put("osVersion", Build.VERSION.RELEASE ?: "")
            json.put("isMockLocation", mocked)
            if (loc != null) {
                json.put("latitude", loc.latitude)
                json.put("longitude", loc.longitude)
                json.put("accuracyMeters", loc.accuracy.toDouble())
            }
            return json.toString()
        }
    }

    companion object {
        private const val KEY_LOCKED_BY_LEAVE = "locked_by_leave"
        private const val REQ_LOCATION_PERMISSION = 1001
    }
}
