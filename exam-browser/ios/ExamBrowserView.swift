import SwiftUI
import WebKit

struct ExamBrowserApp: App {
    var body: some Scene {
        WindowGroup {
            ExamBrowserView()
                .statusBarHidden(true)
        }
    }
}

struct ExamBrowserView: View {
    @State private var isScreenCaptured = UIScreen.main.isCaptured
    @State private var isInactive = false
    @State private var screenshotDetected = false

    var body: some View {
        ZStack {
            ExamWebView(url: ExamConfig.examURL)
                .ignoresSafeArea()
                .disabled(isScreenCaptured || isInactive)

            // Privacy shield saat pindah aplikasi / App Switcher atau screen recording aktif
            if isScreenCaptured || isInactive {
                Color.black
                    .ignoresSafeArea()
                    .overlay(
                        VStack(spacing: 12) {
                            Image(systemName: "lock.shield.fill")
                                .font(.system(size: 44))
                                .foregroundColor(.red)
                            Text(isScreenCaptured
                                 ? "Rekam Layar / Screen Mirroring Terdeteksi"
                                 : "Layar Ujian Dikunci")
                                .font(.headline)
                                .foregroundColor(.white)
                            Text("Matikan perekaman layar atau kembali ke aplikasi untuk melanjutkan ujian.")
                                .font(.subheadline)
                                .foregroundColor(.gray)
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 24)
                        }
                    )
            }
        }
        .alert("Peringatan Screenshot", isPresented: $screenshotDetected) {
            Button("Saya Mengerti", role: .cancel) {}
        } message: {
            Text("Pengambilan screenshot terdeteksi dan dilarang selama ujian berlangsung.")
        }
        .onReceive(NotificationCenter.default.publisher(for: UIScreen.capturedDidChangeNotification)) { _ in
            isScreenCaptured = UIScreen.main.isCaptured
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in
            isInactive = true
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            isInactive = false
            isScreenCaptured = UIScreen.main.isCaptured
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.userDidTakeScreenshotNotification)) { _ in
            screenshotDetected = true
        }
    }
}

struct ExamWebView: UIViewRepresentable {
    let url: URL

    func makeCoordinator() -> Coordinator {
        let rawHost = url.host?.lowercased() ?? ""
        let normalized = rawHost.hasPrefix("www.") ? String(rawHost.dropFirst(4)) : rawHost
        return Coordinator(allowedHost: normalized)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.allowsLinkPreview = false
        webView.allowsBackForwardNavigationGestures = false
        webView.scrollView.bounces = false
        webView.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 \(ExamConfig.userAgentToken)/1.0"

        var request = URLRequest(url: url)
        request.setValue(ExamConfig.userAgentToken, forHTTPHeaderField: ExamConfig.examBrowserHeader)
        webView.load(request)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    class Coordinator: NSObject, WKNavigationDelegate {
        let allowedHost: String

        init(allowedHost: String) {
            self.allowedHost = allowedHost
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            if let rawHost = navigationAction.request.url?.host?.lowercased() {
                let host = rawHost.hasPrefix("www.") ? String(rawHost.dropFirst(4)) : rawHost
                if !allowedHost.isEmpty && host != allowedHost {
                    decisionHandler(.cancel)
                    return
                }
            }
            decisionHandler(.allow)
        }
    }
}
