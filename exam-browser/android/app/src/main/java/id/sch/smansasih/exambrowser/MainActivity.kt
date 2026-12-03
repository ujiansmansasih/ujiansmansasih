package id.sch.smansasih.exambrowser

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowManager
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
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var errorContainer: LinearLayout
    private lateinit var errorText: TextView

    private val allowedHost: String by lazy {
        normalizeHost(Uri.parse(ExamConfig.EXAM_URL).host)
    }

    private fun normalizeHost(rawHost: String?): String {
        return rawHost.orEmpty().trim().lowercase().removePrefix("www.")
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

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

        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        root.addView(errorContainer)
        setContentView(root)

        configureWebView()
        registerBackHandler()

        if (ExamConfig.ENABLE_SCREEN_PINNING) {
            tryStartLockTask()
        }

        loadExamHome()
    }

    override fun onResume() {
        super.onResume()
        applyImmersiveFullscreen()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyImmersiveFullscreen()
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
            val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                if (am.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_NONE) {
                    startLockTask()
                }
            } else {
                @Suppress("DEPRECATION")
                if (!am.isInLockTaskMode) {
                    startLockTask()
                }
            }
        } catch (_: Exception) {
            // Abaikan jika perangkat menolak pinning otomatis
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

        // Tambahkan token sekolah di User-Agent agar dikenali server SIMUTU
        val defaultUa = settings.userAgentString ?: "Mozilla/5.0"
        settings.userAgentString = "$defaultUa ${ExamConfig.USER_AGENT_TOKEN}/1.0"

        // Nonaktifkan long-press copy / simpan gambar di dalam WebView
        webView.isLongClickable = false
        webView.setOnLongClickListener { true }
        webView.isHapticFeedbackEnabled = false

        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val targetUri = request?.url ?: return true
                val host = normalizeHost(targetUri.host)
                if (allowedHost.isNotEmpty() && host == allowedHost) {
                    // Kembalikan false agar WebView menangani navigasi internal & redirect secara native
                    // (User-Agent sudah membawa token Exam Browser pada semua request).
                    return false
                }
                Toast.makeText(
                    this@MainActivity,
                    "Tautan eksternal diblokir selama ujian.",
                    Toast.LENGTH_SHORT
                ).show()
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                errorContainer.visibility = View.GONE
                webView.visibility = View.VISIBLE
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

    private fun promptExitWithProctorPin() {
        val input = EditText(this).apply {
            hint = "Masukkan PIN Pengawas"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
        }
        AlertDialog.Builder(this)
            .setTitle("Keluar dari Exam Browser?")
            .setMessage("Siswa dilarang keluar selama ujian berlangsung. Masukkan PIN Pengawas untuk menutup aplikasi atau pilih Muat Ulang.")
            .setView(input)
            .setNegativeButton("Lanjutkan Ujian", null)
            .setNeutralButton("Muat Ulang") { _, _ ->
                loadExamHome()
            }
            .setPositiveButton("Keluar") { _, _ ->
                if (input.text.toString().trim() == ExamConfig.EXIT_PIN) {
                    try {
                        stopLockTask()
                    } catch (_: Exception) {
                    }
                    finishAffinity()
                } else {
                    Toast.makeText(this, "PIN Pengawas salah.", Toast.LENGTH_SHORT).show()
                }
            }
            .show()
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
}
