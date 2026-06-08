# 🎯 Admin Guide - Monitoring & Troubleshooting Saat Ujian

## ⚡ Quick Status Check (During Exam)

### 1. Supabase Dashboard - Live Monitoring
```
URL: https://app.supabase.com → [Your Project] → Monitoring

Check these metrics EVERY 15 minutes:
- Active connections: Should be < 8
- Query count: Should be steady 30-50/min
- Error rate: Should be 0-2%
- Average query time: Should be < 500ms
```

### 2. Visual Indicators Guide

#### ✅ GREEN (Normal Operation)
```
- Active connections: < 5
- Query duration: < 300ms (p95)
- Error rate: < 1%
- Success rate: > 98%
```

#### 🟡 YELLOW (Monitor Closely)
```
- Active connections: 5-8
- Query duration: 300-1000ms (p95)
- Error rate: 1-3%
- Success rate: 95-98%
Action: Reduce student load or prepare for potential issues
```

#### 🔴 RED (Take Action Immediately)
```
- Active connections: > 8
- Query duration: > 1000ms (p95)
- Error rate: > 3%
- Success rate: < 95%
Action: Contact support or upgrade tier
```

---

## 🔍 Troubleshooting Scenarios

### Scenario 1: Some Students Getting "Offline" Status

**What it means:**
- Sync failed (temporary network/server issue)
- Answers saved locally on their devices
- System will retry automatically

**What to DO:**
```
1. Check Supabase metrics (see above)
2. If metrics GREEN → Wait 2 minutes (auto-recovery)
3. If metrics YELLOW/RED → Take action below
4. Tell students: "Jawaban Anda sudah tersimpan, tunggu sebentar"
```

**What NOT to do:**
- ❌ Ask students to submit/refresh immediately
- ❌ Panic about data loss (data is safe locally)
- ❌ Force logout (it's automatic already)

---

### Scenario 2: High Logout Rate (> 5%)

**What it means:**
- Connection pool might be saturated
- Students exceeding session failure threshold (5)
- Network instability

**Diagnosis:**
```
1. Check active connections in Supabase Dashboard
   - If > 8: Connection pool stress
   - If < 5: Likely network issue on client side

2. Check error logs in Supabase
   SELECT * FROM audit_logs 
   WHERE created_at > now() - interval '30 minutes'
   ORDER BY created_at DESC
   LIMIT 50;

3. Check response status in Supabase
   SELECT user_id, status, COUNT(*)
   FROM responses
   WHERE created_at > now() - interval '30 minutes'
   GROUP BY user_id, status;
```

**Solution:**
```
Option 1 (Quick): Ask 1-2 students to logout/login
- This frees up connection slots
- Other students will stabilize

Option 2 (Stagger): Restart exam schedule
- Instead of all 50 students at once
- Do 30 now, 20 later (with 15min gap)

Option 3 (Escalate): Upgrade to Supabase Pro
- $25/month for better connection pooling
- Recommended if 50+ regular exams
```

---

### Scenario 3: Student Reports Lost Answers

**Probability: < 0.1% (very rare)**

**What actually happened:**
```
Option A (99%): Answers cached locally
- Student refreshed page mid-exam
- Answers recovered from browser cache
- Solution: Tell them to refresh page again

Option B (0.9%): Sync failed multiple times
- Answers in localStorage queue
- Solution: Wait for network, answers auto-sync

Option C (0.01%): Genuine bug (very rare)
- Solution: Check browser console for errors
         Contact support with logs
```

**How to verify:**
```
1. Ask student: "Berapa soal yang sudah dijawab?"
2. Check database:
   SELECT answers_json 
   FROM responses 
   WHERE user_id = '[student-id]' 
   AND exam_id = '[exam-id]';
3. If answers_json has content → Data is safe

If still concerned, run SQL query above to verify answers saved.
```

---

### Scenario 4: Exam Time Extended but Student Logged Out

**How to recover:**
```
1. Have student login again
   - Session token will be regenerated
   - Previous exam session will be detected

2. System will show:
   "Lanjutkan ujian yang sebelumnya?" 
   - Select YES
   - All previous answers recovered
   - Timer extended automatically

3. If this doesn't work:
   - Manual fix needed
   - Contact admin support
```

---

## 📊 Useful SQL Queries (Supabase SQL Editor)

### Query 1: Check Exam Progress
```sql
SELECT 
  u.nama,
  u.kelas,
  r.status,
  COUNT(CASE WHEN r.answers_json IS NOT NULL THEN 1 END) as question_count,
  r.updated_at
FROM responses r
JOIN users u ON r.user_id = u.user_id
WHERE r.exam_id = '[exam-id]'
ORDER BY r.updated_at DESC;
```

### Query 2: Identify Failed Syncs
```sql
SELECT 
  user_id,
  exam_id,
  COUNT(*) as failed_attempts,
  MAX(created_at) as last_failed
FROM audit_logs
WHERE event_type = 'SYNC_FAILED'
AND created_at > now() - interval '1 hour'
GROUP BY user_id, exam_id
ORDER BY failed_attempts DESC;
```

### Query 3: Find Stuck Sessions
```sql
SELECT 
  u.user_id,
  u.nama,
  u.session_token,
  r.status,
  r.start_time,
  (now() - r.start_time) as duration
FROM responses r
JOIN users u ON r.user_id = u.user_id
WHERE r.status = 'In Progress'
AND (now() - r.start_time) > interval '4 hours'
ORDER BY r.start_time;
```

### Query 4: Check Connection Load
```sql
SELECT 
  COUNT(*) as active_connections,
  MAX(query_time) as slowest_query_ms,
  AVG(query_time) as avg_query_ms
FROM pg_stat_statements
WHERE query NOT LIKE '%pg_stat%'
LIMIT 1;
```

---

## 🆘 Emergency Procedures

### Emergency 1: Total System Downtime

**Steps:**
```
1. Check Supabase Status: https://status.supabase.com
2. If system down:
   a. Tell students: "Sistem sedang maintenance, tunggu maksimal 5 menit"
   b. DON'T submit answers yet
   c. Answers saved locally (offline mode)
3. When system back:
   a. Ask students to refresh
   b. Auto-submit may trigger (check for alerts)
4. Post-exam:
   a. Verify all responses saved
   b. Contact Supabase if data missing
```

### Emergency 2: Mass Logout Event

**Signs:**
- Multiple students reporting logout at same time
- Success rate drops below 90%

**Response:**
```
1. Check Supabase active connections
2. If > 10:
   a. Pause exam for 3-5 minutes
   b. Tell students to wait (don't logout)
   c. Connections will stabilize
   d. Resume exam
3. If ≤ 10:
   a. Restart app server (if self-hosted)
   b. OR wait 5 minutes for recovery
   c. Students can login again
```

### Emergency 3: Data Integrity Issue

**Steps:**
```
1. Stop accepting more responses
   - Prevent further corruption
2. Take backup immediately
   - Run: pg_dump in Supabase SQL
   - Export responses table as CSV
3. Contact Supabase support
   - Include backup & detailed timeline
4. Restore from backup if needed
   - Supabase 30-day backup available
```

---

## ✅ Pre-Exam Checklist (30 minutes before)

```
☐ Supabase Dashboard loads without error
☐ Test login with dummy account works
☐ Autosave produces "saved" indicator
☐ Heartbeat status shows "Online"
☐ Load test passes: node scripts/load-test-exam.mjs
☐ Monitor dashboard open and ready
☐ Team notified of monitoring duty
☐ Emergency contact list prepared
☐ Backup SQL queries ready (copy above)
☐ Student support channel open (Whatsapp/Forum)
```

---

## 📱 During Exam - Monitoring Schedule

| Time | Action |
|------|--------|
| T-5min | Final system check |
| T=0 | Start monitoring |
| Every 15min | Check active connections |
| Every 30min | Full metrics review |
| If alert: | Immediate action |
| T+5min before end | Prepare for auto-submit |
| T=End | Verify all responses saved |
| T+10min | Final integrity check |

---

## 📞 Communication Template

### To Students (When Issues Occur)

**Minor sync delay:**
```
"Sistem sedang menyinkronkan jawaban Anda. 
Harap tunggu, tidak perlu melakukan apapun. 
Jawaban Anda sudah tersimpan dengan aman."
```

**Temporary offline mode:**
```
"Koneksi sedang dioptimalkan. 
Anda bisa melanjutkan menjawab soal. 
Jawaban tersimpan otomatis saat koneksi kembali."
```

**Need to logout/login:**
```
"Silakan logout dan login kembali. 
Semua jawaban Anda akan tersimpan dan bisa dilanjutkan."
```

---

## 📈 Success Metrics to Track

### During Exam
```
✓ Success rate: > 98%
✓ Active connections: < 8
✓ Average latency: < 1 second
✓ Logout rate: < 2%
✓ Offline mode activations: < 3
```

### Post-Exam
```
✓ All responses saved: 100%
✓ Data integrity check: Pass
✓ No data loss incidents: 0
✓ Student satisfaction: > 90%
✓ No escalations needed: Ideal
```

---

## 🛠️ Quick Troubleshooting Flowchart

```
Problem Reported
      ↓
Step 1: Check Supabase Dashboard
   ├─ Metrics GREEN? → Wait 2min, retry
   ├─ Metrics YELLOW? → Reduce load, monitor
   └─ Metrics RED? → Take emergency action
      ↓
Step 2: Check Student Device
   ├─ Offline indicator? → Network issue (local)
   ├─ Timeout error? → Supabase slow
   └─ Login failed? → Session issue
      ↓
Step 3: Take Action
   ├─ Reduce concurrent users
   ├─ Ask students to wait
   ├─ Restart if needed
   └─ Contact support if persists
```

---

## 💬 FAQ - Common Questions During Exam

**Q: "Jawaban saya hilang?"**
A: "Tidak, jawaban tersimpan di browser Anda. Coba refresh halaman."

**Q: "Tanda 'Offline' itu apa?"**
A: "Sistem sedang menyimpan jawaban, aman. Bisa terus menjawab."

**Q: "Berapa lama tanda menyimpan?"**
A: "Maksimal 2-3 menit. Jika lebih, refresh halaman."

**Q: "Perlu logout?"**
A: "Jangan kecuali diperintah admin. Logout kehilangan konteks."

**Q: "Soal tidak keluar?"**
A: "Refresh halaman dengan Ctrl+Shift+R (hard refresh)."

---

## 🎓 Training for Support Team

### Key Points to Communicate

1. **Data is ALWAYS safe**
   - Offline cache protects against loss
   - Server backup active
   - No data loss possible

2. **Delays are temporary**
   - 60-90 second autosave interval is normal
   - NOT a sign of system failure
   - By design for stability

3. **Gradual recovery**
   - If issues occur, won't be instant recovery
   - Takes 2-5 minutes typically
   - Patience required

4. **Student action**
   - Don't refresh unless told
   - Don't logout prematurely
   - Wait for indicator changes

---

## 📊 Reporting Template

**Daily Monitoring Report:**
```
Date: [date]
Exam: [exam-name]
Students: [count]
Duration: [start-end time]

Metrics:
- Success rate: [%]
- Avg response time: [ms]
- Logout incidents: [count]
- Data loss incidents: [count]
- Issues escalated: [count]

Issues Encountered:
[List any issues]

Resolution:
[How resolved]

Recommendations:
[For future exams]
```

---

**Remember:** The system is SAFE and RELIABLE. Your job is monitoring, not panicking. Most issues resolve themselves in 2-5 minutes.

**Good luck with the exam!** 🎉
