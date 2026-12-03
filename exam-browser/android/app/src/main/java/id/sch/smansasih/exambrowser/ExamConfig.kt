package id.sch.smansasih.exambrowser

/**
 * Konfigurasi aplikasi Exam Browser khusus milik sekolah.
 * Sesuaikan EXAM_URL dengan domain aplikasi ujian Anda dan pastikan
 * USER_AGENT_TOKEN cocok dengan pengaturan "Token / User-Agent Exam Browser"
 * di Dashboard Super Admin -> Pengaturan Aplikasi.
 */
object ExamConfig {
    const val EXAM_URL = "https://ujian.sekolah-anda.sch.id/login"
    const val USER_AGENT_TOKEN = "SIMUTU-ExamBrowser"
    const val EXAM_BROWSER_HEADER = "x-simutu-exam-browser"
    const val EXIT_PIN = "123456"
    const val ENABLE_SCREEN_PINNING = true
}
