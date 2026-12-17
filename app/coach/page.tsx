"use client";

import React, { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import StudentApplications from "../components/StudentApplications";
import { isDue, isPaused } from "../lib/staffShared";
import { pauseStudentMonth, resumeStudentMonth } from "../lib/pause";
import BackLogoutGuard from "../components/BackLogoutGuard";
import { getCurrentStaff, ROLE_LABEL, type StaffInfo } from "../lib/staff";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence, LayoutGroup } from "framer-motion";

/* ------------------------------------------------------------------ */
/*  Interfaces & Types                                                */
/* ------------------------------------------------------------------ */
interface Payment {
  id: string;
  month_year: string;
  status: string;
  amount_paid: number;
  payment_method: string | null;
  collected_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

interface Attendance {
  id: string;
  date: string;
  status: "Present" | "Absent";
}

interface Student {
  id: string;
  name: string;
  phone: string;
  dob: string | null;
  email: string | null;
  batch: "Morning Batch" | "Evening Batch";
  created_at: string;
  monthly_fee: number;
  student_payments?: Payment[];
  student_attendance?: Attendance[];
  payment_status?: string;
  amount_paid?: number;
  payment_method?: string | null;
  collected_by?: string | null;
  payment_record_id?: string | null;
}

interface Booking {
  id: string;
  booking_date: string;
  start_time: string;
  duration_minutes: number;
  court_number: string;
  booking_type: string;
}

interface BlockedSlot {
  id: string;
  booking_date: string;
  start_time: string;
  duration_minutes: number;
  court_number: string;
  reason: string;
}

type TabType = "bookings" | "blocks";
type BatchTabType = "Morning Batch" | "Evening Batch";

// 🇮🇳 Month helpers (always IST, so the month rolls over at IST midnight on the 1st)
const COACHING_START_MONTH = "2026-09"; // coaching started in September 2026
const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const monthLabelOf = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};
const istMonthOfTimestamp = (ts?: string) =>
  ts ? new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7) : "";
const fmtAddedOn = (ts?: string) =>
  ts
    ? new Date(ts).toLocaleString("en-GB", {
        timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: true,
      })
    : "-";
const istDayOfTimestamp = (ts?: string | null) =>
  ts ? Number(new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(8, 10)) : 0;
// Students who join on/after this day of the month pay half fee for that first month
const HALF_FEE_FROM_DAY = 13;
const fmtDay = (ts?: string | null) =>
  ts ? new Date(ts).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }) : "-";

/* ------------------------------------------------------------------ */
/*  Motion Presets                                                    */
/* ------------------------------------------------------------------ */
const easeOut = [0.22, 1, 0.36, 1] as const;

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: easeOut } },
};

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
};

const rowItem = {
  hidden: { opacity: 0, x: -12 },
  show: { opacity: 1, x: 0, transition: { duration: 0.35, ease: easeOut } },
};

/* ------------------------------------------------------------------ */
/*  Component                                                         */
/* ------------------------------------------------------------------ */
export default function CoachPage() {
  const router = useRouter();

  // 👤 Who is logged in
  const [staff, setStaff] = useState<StaffInfo | null>(null);
  useEffect(() => {
    getCurrentStaff().then((s) => {
      if (!s) return;
      if (s.role !== "coach") {
        supabase.auth.signOut({ scope: "local" }).then(() => router.replace("/staff"));
        return;
      }
      setStaff(s);
    });
  }, [router]);

  // State
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [blockedSlots, setBlockedSlots] = useState<BlockedSlot[]>([]);
  const [students, setStudents] = useState<Student[]>([]);

  // Registration Form States
  const [newStudentName, setNewStudentName] = useState("");
  const [newStudentPhone, setNewStudentPhone] = useState("");
  const [newStudentDOB, setNewStudentDOB] = useState("");
  const [newStudentEmail, setNewStudentEmail] = useState("");
  const [newStudentBatch, setNewStudentBatch] = useState<BatchTabType>("Morning Batch");
  const [newStudentStartNext, setNewStudentStartNext] = useState(false); // joins now, pays from next month

  // UI state
  const [tab, setTab] = useState<TabType>("bookings");
  const [rosterTab, setRosterTab] = useState<BatchTabType>("Morning Batch");
  const [historyStudentId, setHistoryStudentId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [isSendingEmails, setIsSendingEmails] = useState(false);

  // Constants
  const FIXED_COACHING_FEE = 2500;
  const HALF_COACHING_FEE = Math.round(FIXED_COACHING_FEE / 2);
  const currentMonthYear = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7); // YYYY-MM (IST)
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  // Fee actually payable for the current month: half for a student who joined this month on/after the 13th
  const isHalfFeeStudent = (s: Student) =>
    istMonthOfTimestamp(s.created_at) === currentMonthYear && istDayOfTimestamp(s.created_at) >= HALF_FEE_FROM_DAY;
  const feeDueFor = (s: Student) => (isHalfFeeStudent(s) ? HALF_COACHING_FEE : (s.monthly_fee || FIXED_COACHING_FEE));
  const currentMonthLabel = new Date().toLocaleString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

  /* -------- 1. SECURE ROUTE GUARD (SUPABASE AUTH) -------- */
  useEffect(() => {
    const checkAuth = async () => {
      const { data: { session }, error } = await supabase.auth.getSession();
      
      if (error || !session) {
        router.replace("/staff");
      } else {
        setIsAuthorized(true);
      }
    };
    
    checkAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session) {
        router.replace("/staff");
      }
    });

    return () => subscription.unsubscribe();
  }, [router]);

  /* -------- 2. INACTIVITY AUTO-LOGOUT TIMER -------- */
  useEffect(() => {
    if (!isAuthorized) return;

    let timeout: NodeJS.Timeout;
    const INACTIVITY_LIMIT = 15 * 60 * 1000;

    const resetTimer = () => {
      clearTimeout(timeout);
      timeout = setTimeout(async () => {
        await supabase.auth.signOut(); 
        alert("⚠️ Session expired due to inactivity. Please log in again.");
        router.push("/staff");
      }, INACTIVITY_LIMIT);
    };

    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((event) => window.addEventListener(event, resetTimer, { passive: true }));
    
    resetTimer();

    return () => {
      clearTimeout(timeout);
      events.forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [isAuthorized, router]);

  /* -------- 3. REALTIME SYNCHRONIZATION -------- */
  useEffect(() => {
    if (!isAuthorized) return;

    loadCoachData();

    const bookingsChannel = supabase.channel("coach-b-sync").on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => loadCoachData()).subscribe();
    const blockedChannel = supabase.channel("coach-bl-sync").on("postgres_changes", { event: "*", schema: "public", table: "blocked_slots" }, () => loadCoachData()).subscribe();
    const studentsChannel = supabase.channel("coach-st-sync").on("postgres_changes", { event: "*", schema: "public", table: "students" }, () => loadCoachData()).subscribe();
    const paymentsChannel = supabase.channel("coach-p-sync").on("postgres_changes", { event: "*", schema: "public", table: "student_payments" }, () => loadCoachData()).subscribe();
    const attendanceChannel = supabase.channel("coach-att-sync").on("postgres_changes", { event: "*", schema: "public", table: "student_attendance" }, () => loadCoachData()).subscribe();

    return () => {
      supabase.removeChannel(bookingsChannel);
      supabase.removeChannel(blockedChannel);
      supabase.removeChannel(studentsChannel);
      supabase.removeChannel(paymentsChannel);
      supabase.removeChannel(attendanceChannel);
    };
  }, [isAuthorized]);

  const loadCoachData = async () => {
    const localTodayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

    const { data: bData } = await supabase.from("bookings").select("*").gte("booking_date", localTodayStr).order("booking_date", { ascending: true }).order("start_time", { ascending: true });
    if (bData) setBookings(bData as Booking[]);

    const { data: blData } = await supabase.from("blocked_slots").select("*").gte("booking_date", localTodayStr).order("booking_date", { ascending: true }).order("start_time", { ascending: true });
    if (blData) setBlockedSlots(blData as BlockedSlot[]);

    // Active students only (students the admin removed are hidden here too)
    let { data: stData, error: stErr } = await supabase
      .from("students")
      .select(`*, student_payments(*), student_attendance(*)`)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    // Safety net: if the SQL setup hasn't been run yet, fall back to the old query
    if (stErr) {
      const retry = await supabase.from("students").select(`*, student_payments(*), student_attendance(*)`).order("name", { ascending: true });
      stData = retry.data;
    }

    if (stData) {
      const processedStudents = stData.map((student: Student) => {
        const currentMonthRecord = student.student_payments?.find((p: Payment) => p.month_year === currentMonthYear);
        return {
          ...student,
          payment_status: currentMonthRecord ? currentMonthRecord.status : "pending",
          amount_paid: currentMonthRecord ? currentMonthRecord.amount_paid : 0,
          payment_method: currentMonthRecord ? currentMonthRecord.payment_method : "-",
          collected_by: currentMonthRecord ? currentMonthRecord.collected_by ?? null : null,
          payment_record_id: currentMonthRecord ? currentMonthRecord.id : null,
        };
      });
      setStudents(processedStudents);
    }
  };

  /* -------- INSTANT OPTIMISTIC ATTENDANCE LOGIC -------- */
  const markAttendance = async (studentId: string, status: "Present" | "Absent") => {
    // 1. INSTANT UI UPDATE: Update local state immediately so it feels instantaneous
    setStudents((prevStudents) =>
      prevStudents.map((student) => {
        if (student.id !== studentId) return student;
        
        // Filter out today's old attendance and add the new one locally
        const filteredAtt = (student.student_attendance || []).filter(a => a.date !== todayStr);
        return {
          ...student,
          student_attendance: [...filteredAtt, { id: "temp-id", date: todayStr, status }]
        };
      })
    );

    // 2. BACKGROUND DATABASE SYNC: Run delete and insert in the background
    await supabase
      .from("student_attendance")
      .delete()
      .match({ student_id: studentId, date: todayStr });

    const { error } = await supabase
      .from("student_attendance")
      .insert([{ student_id: studentId, date: todayStr, status }]);

    if (error) {
      alert("Failed to sync attendance with database.");
      console.error(error);
      loadCoachData(); // Revert back if it failed
    }
  };

  const registerNewStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStudentName || !newStudentPhone) {
      alert("Please complete name and phone fields");
      return;
    }
    if (newStudentPhone.length !== 10) {
      alert("⚠️ Input Error: Mobile number must be exactly 10 digits long.");
      return;
    }

    const { data: student, error: stError } = await supabase
      .from("students")
      .insert([{
        name: newStudentName,
        phone: newStudentPhone,
        dob: newStudentDOB || null,
        email: newStudentEmail || null,
        batch: newStudentBatch,
        monthly_fee: FIXED_COACHING_FEE,
      }])
      .select()
      .single();

    if (stError || !student) {
      alert(stError?.message || "Registration failed. Node mismatch.");
      return;
    }

    const { error: pmError } = await supabase.from("student_payments").insert([{
      student_id: student.id,
      month_year: currentMonthYear,
      status: newStudentStartNext ? "not_enrolled" : "pending",
      amount_paid: 0,
      payment_method: null,
    }]);

    if (pmError) { 
      alert(pmError.message); 
      return; 
    }

    alert(newStudentStartNext
      ? `✅ ${newStudentName} Enrolled in ${newStudentBatch}. No fee this month — starts from ${monthLabelOf(shiftMonth(currentMonthYear, 1))}.`
      : `✅ ${newStudentName} Enrolled in ${newStudentBatch}!`);
    setNewStudentStartNext(false);
    setNewStudentName(""); 
    setNewStudentPhone(""); 
    setNewStudentDOB(""); 
    setNewStudentEmail("");
    setNewStudentBatch("Morning Batch");
    loadCoachData();
  };

  /* -------- DYNAMIC EXCEL EXPORT (UPDATED STRUCTURE & WIDTHS) -------- */
  const exportCoachExcel = async () => {
    const XLSX = await import("xlsx");
    const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

    // 1. Sort students alphabetically and split by batch
    const morningStudents = [...students]
      .filter(s => s.batch === "Morning Batch")
      .sort((a, b) => a.name.localeCompare(b.name));
      
    const eveningStudents = [...students]
      .filter(s => s.batch === "Evening Batch")
      .sort((a, b) => a.name.localeCompare(b.name));

    let serialCounter = 1;
    const rosterData: any[] = [];
    const attendanceData: any[] = [];

    // Helper function to process a batch and populate arrays
    const processBatch = (batchStudents: Student[]) => {
      batchStudents.forEach((s) => {
        const isNew = istMonthOfTimestamp(s.created_at) === currentMonthYear;

        // Build Roster Row
        const rRow: any = {
          "ID": serialCounter,
          "Student Name": s.name + (isNew ? " (NEW)" : ""),
          "Batch": s.batch || "Unassigned",
          "Phone Number": s.phone,
          "Date of Birth": s.dob ? new Date(s.dob).toLocaleDateString("en-GB") : "-",
          "Email ID": s.email || "-",
          "Joined On": fmtDay(s.created_at),
          "Monthly Fee (₹)": s.monthly_fee || FIXED_COACHING_FEE,
          "Fee Due This Month (₹)": feeDueFor(s),
          "Type": isNew ? "NEW STUDENT" : "EXISTING",
        };

        if (s.student_payments && s.student_payments.length > 0) {
          s.student_payments.forEach((payment) => {
            let formattedMonth = payment.month_year;
            if (payment.month_year.includes("-")) {
              const [yearStr, monthStr] = payment.month_year.split("-");
              const monthName = monthNames[parseInt(monthStr, 10) - 1];
              formattedMonth = `${monthName} ${yearStr}`;
            }
            rRow[`Fee Status ${formattedMonth}`] = payment.status === "settled" ? "✅ SETTLED" : isPaused(payment) ? "⏸️ PAUSED" : payment.status === "not_enrolled" ? "-" : "❌ PENDING";
            rRow[`Amount Paid ${formattedMonth} (₹)`] = payment.status === "settled" ? Number(payment.amount_paid || 0) : 0;
            rRow[`Method ${formattedMonth}`] = payment.payment_method || "-";
            rRow[`Collected By ${formattedMonth}`] = payment.collected_by || "-";
          });
        }
        rosterData.push(rRow);

        // Build Attendance Row
        const aRow: any = {
          "ID": serialCounter,
          "Student Name": s.name,
          "Batch": s.batch || "Unassigned",
        };

        if (s.student_attendance && s.student_attendance.length > 0) {
          const sortedAtt = [...s.student_attendance].sort((a, b) => a.date.localeCompare(b.date));
          sortedAtt.forEach((att) => {
            aRow[att.date] = att.status;
          });
        }
        attendanceData.push(aRow);

        serialCounter++;
      });
    };

    // Process Morning Batch
    processBatch(morningStudents);

    // Insert an empty row separator if both batches have students
    if (morningStudents.length > 0 && eveningStudents.length > 0) {
      rosterData.push({});
      attendanceData.push({});
    }

    // Process Evening Batch
    processBatch(eveningStudents);

    // Convert to Worksheets
    const rosterWorksheet = XLSX.utils.json_to_sheet(rosterData);
    const attendanceWorksheet = XLSX.utils.json_to_sheet(attendanceData);

    // Apply strict column widths so manual resizing is not needed
    const rosterCols = [
      { wch: 5 },   // ID
      { wch: 25 },  // Name
      { wch: 15 },  // Batch
      { wch: 15 },  // Phone
      { wch: 15 },  // DOB
      { wch: 30 },  // Email
      { wch: 14 },  // Joined On
      { wch: 15 },  // Monthly Fee
      { wch: 22 },  // Fee Due This Month
      { wch: 15 },  // Type
    ];
    // Add extra wide columns for dynamic payment statuses
    for (let i = 0; i < 48; i++) rosterCols.push({ wch: 22 });
    rosterWorksheet["!cols"] = rosterCols;

    const attCols = [
      { wch: 5 },   // ID
      { wch: 25 },  // Name
      { wch: 15 },  // Batch
    ];
    // Add extra width for dynamic attendance dates
    for (let i = 0; i < 31; i++) attCols.push({ wch: 12 });
    attendanceWorksheet["!cols"] = attCols;

    // Build Workbook
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, rosterWorksheet, "Coaching Roster");
    XLSX.utils.book_append_sheet(workbook, attendanceWorksheet, "Attendance Record");

    // Download
    XLSX.writeFile(workbook, `Coach_Report_Detailed_${currentMonthYear}.xlsx`);
  };

  const sendEmailReminders = async () => {
    const pendingStudents = students.filter(s => isDue(s) && s.email);
    const noEmailStudents = students.filter(s => isDue(s) && !s.email);

    if (pendingStudents.length === 0) {
      alert(noEmailStudents.length > 0
        ? `⚠️ No pending students with valid email addresses. (${noEmailStudents.length} pending students are missing emails).`
        : "✅ All students have paid! No reminders needed.");
      return;
    }

    const confirmed = confirm(`Are you sure you want to send official email reminders to ${pendingStudents.length} student(s) for the month of ${currentMonthLabel}?`);
    if (!confirmed) return;

    setIsSendingEmails(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const response = await fetch("/api/send-reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          // only what the email needs (no phone / DOB / payment history leaves the browser)
          students: pendingStudents.map((s) => ({ name: s.name, email: s.email, fee: feeDueFor(s) })),
          month: currentMonthLabel,
          fee: FIXED_COACHING_FEE,
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "Failed to send emails");
      const failed: number = result?.failed ?? 0;
      alert(
        failed > 0
          ? `⚠️ Sent ${result.sent} reminder(s), ${failed} failed: ${(result.failedEmails || []).join(", ")}`
          : `✅ Successfully dispatched ${result.sent ?? pendingStudents.length} email reminders!`
      );
    } catch (error) {
      console.error(error);
      alert(`❌ ${error instanceof Error ? error.message : "Failed to send emails."}`);
    } finally {
      setIsSendingEmails(false);
    }
  };

  const getTimeRangeLabel = (startTimeStr: string, durationMins: number) => {
    if (!startTimeStr) return "";
    const [h, m] = startTimeStr.split(":");
    const startTotal = Number(h) * 60 + Number(m);
    const endTotal = startTotal + Number(durationMins);
    const formatString = (t: number) => {
      const hours24 = Math.floor(t / 60) % 24;
      const mins = t % 60;
      return `${hours24 % 12 === 0 ? 12 : hours24 % 12}:${String(mins).padStart(2, "0")} ${hours24 >= 12 ? "pm" : "am"}`;
    };
    return `${formatString(startTotal)} to ${formatString(endTotal)}`;
  };

  const stats = useMemo(() => {
    const total = students.length;
    const paid = students.filter((s) => s.payment_status === "settled").length;
    const pending = students.filter(isDue).length;
    const newThisMonth = students.filter((s) => istMonthOfTimestamp(s.created_at) === currentMonthYear).length;
    return { total, paid, pending, newThisMonth };
  }, [students, currentMonthYear]);

  const filteredStudents = useMemo(() => {
    let activeStudents = students.filter(s => s.batch === rosterTab);
    
    if (!search.trim()) return activeStudents;
    const q = search.toLowerCase();
    
    return activeStudents.filter(
      (s) =>
        s.name?.toLowerCase().includes(q) ||
        s.phone?.includes(q) ||
        s.email?.toLowerCase().includes(q)
    );
  }, [students, search, rosterTab]);

  /* -------- STUDENT HISTORY (read-only) -------- */
  const historyStudent = historyStudentId ? students.find((st) => st.id === historyStudentId) : null;
  const historyRows: { ym: string; rec?: Payment }[] = (() => {
    if (!historyStudent) return [];
    const payments: Payment[] = historyStudent.student_payments || [];
    const joinYm = istMonthOfTimestamp(historyStudent.created_at) || currentMonthYear;
    const rawEarliest = [joinYm, ...payments.map((p) => p.month_year)].filter(Boolean).sort()[0];
    const earliest = rawEarliest < COACHING_START_MONTH ? COACHING_START_MONTH : rawEarliest;
    const rows: { ym: string; rec?: Payment }[] = [];
    for (let ym = currentMonthYear; ym >= earliest && rows.length < 60; ym = shiftMonth(ym, -1)) {
      rows.push({ ym, rec: payments.find((p) => p.month_year === ym) });
    }
    return rows;
  })();
  const historyPaidCount = historyRows.filter((r) => r.rec && r.rec.status === "settled").length;
  const historyDueCount = historyRows.filter((r) => r.rec?.status !== "settled" && r.rec?.status !== "not_enrolled").length;
  const historyTotalPaid = historyRows.reduce(
    (sum, r) => sum + (r.rec && r.rec.status === "settled" ? Number(r.rec.amount_paid || 0) : 0), 0
  );
  const historyAtt = (historyStudent?.student_attendance || []).filter((a) => a.date?.slice(0, 7) === currentMonthYear);
  const historyPresent = historyAtt.filter((a) => a.status === "Present").length;
  const historyAbsent = historyAtt.filter((a) => a.status === "Absent").length;

  /* -------- 4. SECURE LOADER INTERCEPTOR -------- */
  if (!isAuthorized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-950 text-neutral-400">
        <div className="text-center space-y-3">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-lime-400 border-t-transparent mx-auto"></div>
          <p className="text-xs font-mono tracking-widest uppercase text-neutral-500">// Syncing Coach Credentials</p>
        </div>
      </div>
    );
  }

  /* ================================================================ */
  /*  RENDER                                                          */
  /* ================================================================ */
  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 font-sans tracking-tight antialiased relative w-full overflow-x-hidden">
      <BackLogoutGuard
        onLogout={async () => {
          await supabase.auth.signOut();
          router.replace("/staff");
        }}
      />
      <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
        <div className="absolute top-0 inset-x-0 h-[520px] bg-gradient-to-b from-lime-500/10 via-transparent to-transparent" />
        <motion.div
          animate={{ x: [0, 40, 0], y: [0, 30, 0] }}
          transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-[-5%] left-[-10%] w-[55%] h-[40%] bg-emerald-500/10 rounded-full blur-[120px]"
        />
        <motion.div
          animate={{ x: [0, -50, 0], y: [0, 40, 0] }}
          transition={{ duration: 22, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-[10%] right-[-10%] w-[50%] h-[50%] bg-lime-500/10 rounded-full blur-[120px]"
        />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.5) 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto p-4 sm:p-6 md:p-10">
        <motion.div
          variants={stagger}
          initial="hidden"
          animate="show"
          className="flex flex-col md:flex-row items-start md:items-end justify-between gap-4 pb-6 mb-8 border-b border-neutral-900"
        >
          <motion.div variants={fadeUp}>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-900/80 backdrop-blur border border-neutral-800 text-[10px] font-mono uppercase tracking-widest text-lime-400 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-pulse" />
              // Football Academy Terminal
            </div>
            <h1 className="text-3xl sm:text-5xl font-black uppercase tracking-tighter text-white leading-none">
              <span className="bg-clip-text text-transparent bg-gradient-to-b from-white via-white to-neutral-400">
                Coach Portal
              </span>
            </h1>
            <p className="text-neutral-400 text-sm mt-2 font-mono">
              Live roster · Real-time sync · <span className="text-lime-400">{currentMonthLabel}</span>
            </p>
            {staff && (
              <p className="text-[11px] font-mono text-neutral-500 mt-1">
                👤 Signed in as <span className="text-white font-bold">{staff.name}</span> · {ROLE_LABEL[staff.role]}
              </p>
            )}
          </motion.div>

          <div className="flex items-center gap-3 flex-wrap justify-end">
            <motion.button
              variants={fadeUp}
              whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(239,68,68,0.35)" }}
              whileTap={{ scale: 0.97 }}
              onClick={sendEmailReminders}
              disabled={isSendingEmails}
              className={`bg-neutral-900 border border-neutral-800 text-red-400 hover:bg-red-950 hover:border-red-900 hover:text-white font-mono text-[10px] sm:text-xs uppercase tracking-widest px-5 py-4 font-black transition-colors flex items-center gap-2 ${isSendingEmails ? "opacity-50 cursor-not-allowed" : ""}`}
            >
              {isSendingEmails ? "⏳ Dispatching..." : "📧 Email Due Reminders"}
            </motion.button>
            <motion.button
              variants={fadeUp}
              whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.35)" }}
              whileTap={{ scale: 0.97 }}
              onClick={exportCoachExcel}
              className="bg-lime-400 hover:bg-lime-300 text-black font-mono text-[10px] sm:text-xs uppercase tracking-widest px-5 py-4 font-black transition-colors flex items-center gap-2"
            >
              📊 Download Roster
            </motion.button>
            <button 
              onClick={async () => { 
                await supabase.auth.signOut();
                router.replace("/staff"); 
              }}
              className="bg-neutral-900 border border-neutral-800 text-neutral-400 text-[10px] sm:text-xs font-mono py-4 px-4 hover:text-white transition-colors uppercase tracking-wider"
            >
              Exit Terminal
            </button>
          </div>
        </motion.div>

        <motion.div
          variants={stagger}
          initial="hidden"
          animate="show"
          className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-10"
        >
          {[
            { label: "Total Students", value: stats.total, accent: "text-white", tag: "01" },
            { label: "Paid This Month", value: stats.paid, accent: "text-lime-400", tag: "02" },
            { label: "Pending Fees", value: stats.pending, accent: "text-red-400", tag: "03" },
            { label: "New This Month", value: stats.newThisMonth, accent: "text-emerald-400", tag: "04" },
          ].map((s) => (
            <motion.div
              key={s.label}
              variants={fadeUp}
              whileHover={{ y: -3, borderColor: "rgba(163,230,53,0.4)" }}
              className="border border-neutral-900 bg-neutral-900/30 backdrop-blur p-4 sm:p-5 transition-colors"
            >
              <span className="text-[10px] font-mono text-neutral-600 block mb-2">{s.tag} //</span>
              <p className="text-[10px] font-mono uppercase tracking-widest text-neutral-400">
                {s.label}
              </p>
              <AnimatePresence mode="wait">
                <motion.div
                  key={s.value}
                  initial={{ opacity: 0, y: -6, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.9 }}
                  transition={{ duration: 0.25, ease: easeOut }}
                  className={`text-2xl sm:text-3xl font-black mt-1 ${s.accent}`}
                >
                  {s.value}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          ))}
        </motion.div>

        {/* New student requests (from the public registration link) */}
        <StudentApplications role="coach" onAccepted={loadCoachData} />

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8">
          <div className="lg:col-span-2 space-y-6 lg:space-y-8">
            
            {/* Enrollment Section */}
            <motion.section
              variants={fadeUp}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.2 }}
              className="border border-neutral-900 bg-neutral-900/40 backdrop-blur p-5 sm:p-6 space-y-5"
            >
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block mb-1">
                  01 — Enrollment
                </span>
                <h2 className="text-lg sm:text-xl font-black uppercase text-white">
                  Enroll New Student
                </h2>
                <p className="text-xs text-neutral-400 mt-1">
                  Add player details to the ledger. Fee collection is handled at the main desk counter.
                </p>
              </div>

              <form onSubmit={registerNewStudent} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Student Name</label>
                  <input
                    type="text"
                    required
                    placeholder="Enter player name"
                    value={newStudentName}
                    onChange={(e) => setNewStudentName(e.target.value)}
                    className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Phone (10 Digits)</label>
                  <input
                    type="text"
                    required
                    pattern="\d*"
                    placeholder="10-digit number"
                    value={newStudentPhone}
                    onChange={(e) => {
                      const numericValue = e.target.value.replace(/\D/g, "");
                      if (numericValue.length <= 10) setNewStudentPhone(numericValue);
                    }}
                    maxLength={10}
                    className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium font-mono transition-colors text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Date of Birth</label>
                  <input
                    type="date"
                    value={newStudentDOB}
                    onChange={(e) => setNewStudentDOB(e.target.value)}
                    className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors text-white"
                    style={{ colorScheme: "dark" }}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Email ID</label>
                  <input
                    type="email"
                    placeholder="example@email.com"
                    value={newStudentEmail}
                    onChange={(e) => setNewStudentEmail(e.target.value)}
                    className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors text-white"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Assign Batch</label>
                  <select
                    value={newStudentBatch}
                    onChange={(e) => setNewStudentBatch(e.target.value as BatchTabType)}
                    className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors text-white appearance-none"
                  >
                    <option value="Morning Batch">Morning Batch</option>
                    <option value="Evening Batch">Evening Batch</option>
                  </select>
                </div>

                <label className="sm:col-span-2 flex items-start gap-3 p-3 bg-sky-500/10 border border-sky-500/30 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newStudentStartNext}
                    onChange={(e) => setNewStudentStartNext(e.target.checked)}
                    className="mt-0.5 w-5 h-5 accent-sky-400"
                  />
                  <span className="text-[11px] font-mono text-sky-200 leading-relaxed">
                    ⏭️ Start from next month ({monthLabelOf(shiftMonth(currentMonthYear, 1))}) — joins now, no fee this month.
                  </span>
                </label>

                <motion.button
                  whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.3)" }}
                  whileTap={{ scale: 0.97 }}
                  type="submit"
                  className="sm:col-span-2 bg-lime-400 hover:bg-lime-300 text-black font-mono font-black py-4 text-xs uppercase tracking-widest transition-colors mt-2"
                >
                  Submit Enrollment
                </motion.button>
              </form>
            </motion.section>

            {/* Roster Section */}
            <motion.section
              variants={fadeUp}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, amount: 0.15 }}
              className="border border-neutral-900 bg-neutral-900/30 backdrop-blur overflow-hidden"
            >
              <div className="p-4 sm:p-5 border-b border-neutral-900">
                <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between mb-5">
                  <div>
                    <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block">
                      02 — Roster
                    </span>
                    <h2 className="text-base sm:text-lg font-black uppercase text-white mt-0.5">
                      Academy Roster · <span className="text-lime-400">{currentMonthLabel}</span>
                    </h2>
                  </div>
                  <input
                    type="text"
                    placeholder="Search active batch..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full sm:w-64 p-2.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors text-white"
                  />
                </div>

                {/* Animated Batch Tabs */}
                <LayoutGroup id="roster-tabs">
                  <div className="grid grid-cols-2 gap-2 p-1.5 border border-neutral-900 bg-neutral-900/50 backdrop-blur w-full sm:w-80">
                    {[
                      { id: "Morning Batch", label: "Morning Batch" },
                      { id: "Evening Batch", label: "Evening Batch" },
                    ].map((t) => (
                      <motion.button
                        key={t.id}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => setRosterTab(t.id as BatchTabType)}
                        className={`relative py-2.5 text-[10px] font-mono uppercase tracking-widest transition-colors ${
                          rosterTab === t.id
                            ? "text-black font-black"
                            : "text-neutral-500 hover:text-white"
                        }`}
                      >
                        {rosterTab === t.id && (
                          <motion.span
                            layoutId="roster-tab-highlight"
                            className="absolute inset-0 bg-lime-400 -z-0"
                            transition={{ type: "spring", stiffness: 350, damping: 30 }}
                          />
                        )}
                        <span className="relative z-10">{t.label}</span>
                      </motion.button>
                    ))}
                  </div>
                </LayoutGroup>
              </div>

              <div className="w-full">
                <table className="w-full text-left border-collapse">
                  <thead className="hidden md:table-header-group">
                    <tr className="border-b border-neutral-900 text-[10px] font-mono uppercase tracking-widest text-neutral-500 bg-neutral-950/40">
                      <th className="p-4">Student Info</th>
                      <th className="p-4">Contact Details</th>
                      <th className="p-4">Fee / Status</th>
                      <th className="p-4 text-center">Attendance (Today)</th>
                    </tr>
                  </thead>
                  
                  <motion.tbody
                    variants={stagger}
                    initial="hidden"
                    animate="show"
                    className="md:divide-y md:divide-neutral-900 text-sm font-medium block md:table-row-group"
                  >
                    <AnimatePresence>
                      {filteredStudents.length === 0 ? (
                        <motion.tr
                          key="empty"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="block md:table-row"
                        >
                          <td colSpan={4} className="p-8 text-center text-xs font-mono text-neutral-600 block md:table-cell">
                            No students found in {rosterTab}.
                          </td>
                        </motion.tr>
                      ) : (
                        filteredStudents.map((student) => {
                          const isNew = istMonthOfTimestamp(student.created_at) === currentMonthYear;
                          const isUnpaid = isDue(student);
                          const noFee = student.payment_status === "not_enrolled";

                          // Attendance logic for today
                          const todayAtt = student.student_attendance?.find(a => a.date === todayStr);
                          const isPresent = todayAtt?.status === "Present";
                          const isAbsent = todayAtt?.status === "Absent";

                          return (
                            <motion.tr
                              key={student.id}
                              variants={rowItem}
                              layout
                              // Highlight row based strictly on fee payment status
                              className={`grid grid-cols-[1fr_auto] md:table-row items-center p-4 md:p-0 border-b border-neutral-800 md:border-none transition-colors gap-x-2 gap-y-1.5 ${
                                isUnpaid
                                  ? "bg-red-500/[0.05] hover:bg-red-500/[0.10]"
                                  : "bg-lime-400/[0.05] hover:bg-lime-400/[0.10]"
                              }`}
                            >
                              <td className="block md:table-cell order-1 md:order-none py-1 md:p-4">
                                <div className={`font-bold flex items-center gap-2 ${
                                  isUnpaid ? "text-red-300" : "text-white"
                                }`}>
                                  {student.name}
                                  {isNew && (
                                    <motion.span
                                      initial={{ scale: 0 }}
                                      animate={{ scale: 1 }}
                                      className="px-2 py-0.5 text-[9px] bg-lime-400/15 border border-lime-400/30 text-lime-400 tracking-wider font-black uppercase"
                                    >
                                      New
                                    </motion.span>
                                  )}
                                </div>
                                <div className="text-[10px] text-neutral-500 font-mono mt-0.5">
                                  DOB: {student.dob ? new Date(student.dob).toLocaleDateString("en-GB") : "-"}
                                </div>
                                <div className="text-[10px] text-lime-400/80 font-mono mt-0.5">
                                  🗓️ Joined {fmtDay(student.created_at)}
                                </div>
                              </td>
                              
                              <td className="block md:table-cell order-3 md:order-none py-1 md:p-4 space-y-0.5">
                                <div className="font-mono text-neutral-300 text-[11px] md:text-xs">
                                  {student.phone}
                                </div>
                                <div className="text-[11px] md:text-xs text-neutral-500 truncate max-w-[150px] md:max-w-[200px]">
                                  {student.email || "-"}
                                </div>
                              </td>
                              
                              <td className="block md:table-cell order-4 md:order-none py-1 md:p-4 space-y-1">
                                <div className="font-mono text-white text-xs md:text-sm flex items-center gap-1.5">
                                  ₹{feeDueFor(student).toLocaleString("en-IN")}
                                  {isHalfFeeStudent(student) && (
                                    <span className="px-1.5 py-0.5 text-[8px] bg-amber-400/10 border border-amber-400/30 text-amber-300 tracking-wider font-black uppercase">Half fee</span>
                                  )}
                                </div>
                                <div>
                                  {student.payment_status === "settled" ? (
                                    <span className="px-2 py-0.5 text-[9px] font-mono uppercase bg-lime-400/10 border border-lime-400/30 text-lime-400 whitespace-nowrap inline-flex items-center justify-center">
                                      ✅ Paid
                                    </span>
                                  ) : noFee ? (
                                    <span className="px-2 py-0.5 text-[9px] font-mono uppercase border border-amber-500/40 text-amber-300 whitespace-nowrap">
                                      {student.payment_method === "Paused" ? "⏸️ Paused" : "No fee"}
                                    </span>
                                  ) : (
                                    <motion.span
                                      animate={{ opacity: [1, 0.5, 1] }}
                                      transition={{ duration: 2, repeat: Infinity }}
                                      className="px-2 py-0.5 text-[9px] font-mono uppercase bg-red-500/15 border border-red-500/40 text-red-400 font-black whitespace-nowrap inline-flex items-center justify-center"
                                    >
                                      ⚠️ Unpaid
                                    </motion.span>
                                  )}
                                </div>
                                {student.payment_status === "settled" && (
                                  <div className="text-[10px] font-mono text-neutral-400">
                                    ₹{Number(student.amount_paid || 0).toLocaleString("en-IN")} · {student.payment_method || "-"}{student.collected_by ? ` · by ${student.collected_by}` : ""}
                                  </div>
                                )}
                                {student.payment_status === "settled" && Number(student.amount_paid || 0) < feeDueFor(student) && (
                                  <div className="text-[10px] font-mono text-amber-300">
                                    ⚠️ Short by ₹{(feeDueFor(student) - Number(student.amount_paid || 0)).toLocaleString("en-IN")}
                                  </div>
                                )}
{(isUnpaid || student.payment_method === "Paused") && (
<button
type="button"
onClick={() => (student.payment_method === "Paused" ? resumeStudentMonth : pauseStudentMonth)(student, currentMonthYear, loadCoachData)}
className="mr-1.5 px-2 py-1 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
{student.payment_method === "Paused" ? "▶️ Resume" : "⏸️ Pause"}
</button>
)}
                                <button
                                  type="button"
                                  onClick={() => setHistoryStudentId(student.id)}
                                  className="px-2 py-1 text-[10px] font-mono uppercase tracking-widest border border-neutral-700 text-neutral-300 hover:text-white hover:border-lime-400 transition-colors"
                                >
                                  🧾 History
                                </button>
                              </td>
                              
                              <td className="flex justify-end md:justify-center items-center md:table-cell order-2 md:order-none py-1 md:p-4">
                                <div className="flex items-center gap-2">
                                  <button 
                                    onClick={() => markAttendance(student.id, "Present")}
                                    className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                      isPresent 
                                        ? 'bg-lime-500 text-black border-lime-500 shadow-[0_0_15px_rgba(132,204,22,0.5)] scale-110' 
                                        : 'bg-lime-500/10 text-lime-500 border-lime-500/30 hover:bg-lime-500/30'
                                    }`}
                                  >
                                    P
                                  </button>
                                  <button 
                                    onClick={() => markAttendance(student.id, "Absent")}
                                    className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                      isAbsent 
                                        ? 'bg-red-600 text-white border-red-600 shadow-[0_0_15px_rgba(220,38,38,0.6)] scale-110' 
                                        : 'bg-red-500/10 text-red-500 border-red-500/30 hover:bg-red-500/30'
                                    }`}
                                  >
                                    A
                                  </button>
                                </div>
                              </td>
                            </motion.tr>
                          );
                        })
                      )}
                    </AnimatePresence>
                  </motion.tbody>
                </table>
              </div>
            </motion.section>
          </div>

          <div className="space-y-6 lg:space-y-8 lg:col-span-1">
            <LayoutGroup id="sidebar-tabs">
              <div className="grid grid-cols-2 gap-2 p-1.5 border border-neutral-900 bg-neutral-900/30 backdrop-blur">
                {[
                  { id: "bookings", label: "Live Bookings" },
                  { id: "blocks", label: "Field Blocks" },
                ].map((t) => (
                  <motion.button
                    key={t.id}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => setTab(t.id as TabType)}
                    className={`relative py-2.5 text-[10px] font-mono uppercase tracking-widest transition-colors ${
                      tab === t.id
                        ? "text-black font-black"
                        : "text-neutral-500 hover:text-white"
                    }`}
                  >
                    {tab === t.id && (
                      <motion.span
                        layoutId="sidebar-tab-highlight"
                        className="absolute inset-0 bg-lime-400 -z-0"
                        transition={{ type: "spring", stiffness: 350, damping: 30 }}
                      />
                    )}
                    <span className="relative z-10">{t.label}</span>
                  </motion.button>
                ))}
              </div>
            </LayoutGroup>

            <AnimatePresence mode="wait">
              {tab === "bookings" ? (
                <motion.section
                  key="bookings"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.3, ease: easeOut }}
                  className="border border-neutral-900 bg-neutral-900/30 backdrop-blur overflow-hidden"
                >
                  <div className="p-4 border-b border-neutral-900">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">
                      Feed // Read-only
                    </span>
                    <h2 className="text-sm font-black uppercase text-white mt-0.5">
                      📅 Active Turf Bookings
                    </h2>
                  </div>
                  <motion.div
                    variants={stagger}
                    initial="hidden"
                    animate="show"
                    className="max-h-[420px] overflow-y-auto p-3 space-y-2"
                  >
                    {bookings.length === 0 ? (
                      <p className="text-xs text-neutral-600 p-4 font-mono text-center">
                        No live match bookings.
                      </p>
                    ) : (
                      bookings.map((b) => (
                        <motion.div
                          key={b.id}
                          variants={rowItem}
                          whileHover={{ x: 4, borderColor: "rgba(163,230,53,0.4)" }}
                          className="p-3 bg-neutral-950/60 border border-neutral-900 font-mono text-xs transition-colors"
                        >
                          <div className="font-bold text-neutral-200">
                            {new Date(b.booking_date?.split("T")[0]).toLocaleDateString("en-GB")}
                          </div>
                          <div className="text-lime-400 font-black mt-1">
                            {getTimeRangeLabel(b.start_time, b.duration_minutes || 60)}
                          </div>
                          <div className="text-neutral-500 text-[10px] mt-0.5">
                            {b.court_number} • {b.booking_type}
                          </div>
                        </motion.div>
                      ))
                    )}
                  </motion.div>
                </motion.section>
              ) : (
                <motion.section
                  key="blocks"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.3, ease: easeOut }}
                  className="border border-neutral-900 bg-neutral-900/30 backdrop-blur overflow-hidden"
                >
                  <div className="p-4 border-b border-neutral-900">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">
                      Feed // Read-only
                    </span>
                    <h2 className="text-sm font-black uppercase text-white mt-0.5">
                      🚫 Excluded Field Blocks
                    </h2>
                  </div>
                  <motion.div
                    variants={stagger}
                    initial="hidden"
                    animate="show"
                    className="max-h-[420px] overflow-y-auto p-3 space-y-2"
                  >
                    {blockedSlots.length === 0 ? (
                      <p className="text-xs text-neutral-600 p-4 font-mono text-center">
                        No field block restrictions.
                      </p>
                    ) : (
                      blockedSlots.map((s) => (
                        <motion.div
                          key={s.id}
                          variants={rowItem}
                          whileHover={{ x: 4, borderColor: "rgba(239,68,68,0.4)" }}
                          className="p-3 bg-neutral-950/60 border border-red-500/10 font-mono text-xs transition-colors"
                        >
                          <div className="font-bold text-neutral-400">
                            {new Date(s.booking_date?.split("T")[0]).toLocaleDateString("en-GB")}
                          </div>
                          <div className="text-red-400 font-black mt-1">
                            {getTimeRangeLabel(s.start_time, s.duration_minutes || 60)}
                          </div>
                          <div className="text-neutral-500 text-[10px] mt-0.5 uppercase">
                            {s.reason} • {s.court_number}
                          </div>
                        </motion.div>
                      ))
                    )}
                  </motion.div>
                </motion.section>
              )}
            </AnimatePresence>

            <motion.div
              initial={{ opacity: 0 }}
              whileInView={{ opacity: 1 }}
              viewport={{ once: true }}
              className="text-[10px] font-mono text-neutral-600 uppercase tracking-widest text-center pt-2"
            >
              // SMES Sports Academy · Live Sync Enabled
            </motion.div>
          </div>
        </div>
      </div>
      {/* ---------- 🧾 STUDENT HISTORY SHEET (read-only) ---------- */}
      <AnimatePresence>
        {historyStudent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[9990] flex items-end sm:items-center justify-center"
            onClick={() => setHistoryStudentId(null)}
          >
            <motion.div
              initial={{ y: 60, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 60, opacity: 0 }}
              transition={{ duration: 0.3, ease: easeOut }}
              onClick={(e) => e.stopPropagation()}
              className="bg-neutral-950 border border-neutral-800 w-full sm:max-w-md max-h-[88vh] flex flex-col relative overflow-hidden"
            >
              <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-lime-400 to-emerald-500" />
              <div className="p-4 pt-5 border-b border-neutral-900 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">Student History</span>
                    <h3 className="text-lg font-black text-white truncate">{historyStudent.name}</h3>
                    <p className="text-[11px] font-mono text-neutral-400">{historyStudent.batch} · {historyStudent.phone}</p>
                    <p className="text-[11px] font-mono text-lime-400 mt-0.5">🗓️ Joined on {fmtAddedOn(historyStudent.created_at)}</p>
                    <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                      This month: {historyPresent} present · {historyAbsent} absent
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setHistoryStudentId(null)}
                    className="w-10 h-10 shrink-0 flex items-center justify-center border border-neutral-800 bg-neutral-900 text-neutral-400 text-sm"
                  >
                    ✕
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 bg-neutral-900 border border-neutral-800">
                    <span className="block text-lg font-black text-lime-400 leading-none">{historyPaidCount}</span>
                    <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Months Paid</span>
                  </div>
                  <div className="p-2 bg-neutral-900 border border-neutral-800">
                    <span className="block text-lg font-black text-white leading-none">₹{historyTotalPaid.toLocaleString("en-IN")}</span>
                    <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Total Paid</span>
                  </div>
                  <div className="p-2 bg-neutral-900 border border-neutral-800">
                    <span className={`block text-lg font-black leading-none ${historyDueCount > 0 ? "text-red-400" : "text-neutral-500"}`}>
                      {historyDueCount}
                    </span>
                    <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Months Due</span>
                  </div>
                </div>
              </div>

              <div className="overflow-y-auto p-3 space-y-2">
{(() => {
const next = shiftMonth(currentMonthYear, 1);
const rec = historyStudent.student_payments?.find((p) => p.month_year === next);
const paused = isPaused(rec);
if (rec && !paused) return null;
return (
<button
type="button"
onClick={() => (paused ? resumeStudentMonth : pauseStudentMonth)(historyStudent, next, loadCoachData)}
className="w-full h-10 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
{paused ? "▶️ Resume" : "⏸️ Pause"} next month · {monthLabelOf(next)}
</button>
);
})()}
                {historyRows.map(({ ym, rec }) => {
                  const paid = !!rec && rec.status === "settled";
                  const when = rec ? (rec.updated_at || rec.created_at) : null;
                  return (
                    <div
                      key={ym}
                      className={`p-3 border space-y-1.5 ${paid ? "bg-lime-400/[0.04] border-lime-400/20" : "bg-red-500/[0.05] border-red-500/25"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-white">{monthLabelOf(ym)}</span>
                        {paid ? (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-lime-400/10 border border-lime-400/30 text-lime-400 font-black">
                            ✅ Paid ₹{Number(rec!.amount_paid || 0).toLocaleString("en-IN")}{Number(rec!.amount_paid || 0) < FIXED_COACHING_FEE ? " (half)" : ""}
                          </span>
                        ) : isPaused(rec) ? (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-amber-500/10 border border-amber-500/40 text-amber-300 font-black whitespace-nowrap">⏸️ Paused</span>
                        ) : rec?.status === "not_enrolled" ? (
                          <span className="text-[10px] font-mono uppercase text-neutral-400">No fee</span>
                        ) : (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-red-500/15 border border-red-500/40 text-red-400 font-black">
                            ⚠️ Due ₹{FIXED_COACHING_FEE.toLocaleString("en-IN")}
                          </span>
                        )}
                      </div>
                      {(isPaused(rec) || (!paid && rec?.status !== "not_enrolled")) && (
<button
type="button"
onClick={() => (isPaused(rec) ? resumeStudentMonth : pauseStudentMonth)(historyStudent, ym, loadCoachData)}
className="w-full h-10 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
{isPaused(rec) ? "▶️ Resume" : "⏸️ Pause"} this month
</button>
)}
                      {paid && (
                        <span className="block text-[10px] font-mono text-neutral-400">
                          {rec!.payment_method || "-"}{rec!.collected_by ? ` · by ${rec!.collected_by}` : ""}{when ? ` · paid on ${fmtDay(when)}` : ""}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}