"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "../lib/supabase";
import { authHeaders } from "../lib/authFetch";
import BackLogoutGuard from "../components/BackLogoutGuard";
import StudentApplications from "../components/StudentApplications";
import { getCurrentStaff, requireStaff, logPayment, ROLE_LABEL, type StaffInfo } from "../lib/staff";
import { downloadMasterReport } from "../lib/excelReport";
import { logAudit } from "../lib/audit";
import UpiQr from "../components/UpiQr";
import { motion, AnimatePresence, LayoutGroup } from "framer-motion";
import { easeOut, fadeUp, stagger, rowItem, getTodayStr, getTomorrowStr, shiftMonth, monthLabelOf, istMonthOfTimestamp, istDayOfTimestamp, fmtAddedOn, isDue, COACHING_START_MONTH, HALF_FEE_FROM_DAY, nextMonthLabel, PAUSED_METHOD, isPaused, type BatchTabType } from "../lib/staffShared";
import { pauseStudentMonth, resumeStudentMonth } from "../lib/pause";

/* ------------------------------------------------------------------ */
/* Motion Presets                                                     */
/* ------------------------------------------------------------------ */

export default function SubAdminPage() {
  const router = useRouter();



  // 👤 Who is logged in (shown on every payment they collect)
  const [staff, setStaff] = useState<StaffInfo | null>(null);
  useEffect(() => {
    getCurrentStaff().then((s) => {
      if (!s) return;
      if (s.role !== "subadmin") {
        supabase.auth.signOut({ scope: "local" }).then(() => router.replace("/staff"));
        return;
      }
      setStaff(s);
    });
  }, [router]);

  const [bookings, setBookings] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterDate, setFilterDate] = useState<string>(""); 
  const [blockedSlots, setBlockedSlots] = useState<any[]>([]);
  const [showManageSlots, setShowManageSlots] = useState(false);
  const [activeDate, setActiveDate] = useState(getTodayStr());

  // 🏆 Academy Coaching Toggled State Parameters
  const [showCoachingPanel, setShowCoachingPanel] = useState(false);
  const [academyStudents, setAcademyStudents] = useState<any[]>([]);
  const [academyTab, setAcademyTab] = useState<"new" | "existing">("existing");
  const [rosterTab, setRosterTab] = useState<BatchTabType>("Morning Batch");
  // Football Academy (batches + roster) stays collapsed until the sub-admin taps it
  const [showAcademyRoster, setShowAcademyRoster] = useState(false);
  const [academySearch, setAcademySearch] = useState("");
  const [adminNewStudentName, setAdminNewStudentName] = useState("");
  const [adminNewStudentPhone, setAdminNewStudentPhone] = useState("");
  const [adminNewStudentDOB, setAdminNewStudentDOB] = useState("");
  const [adminNewStudentEmail, setAdminNewStudentEmail] = useState("");
  const [adminNewStudentBatch, setAdminNewStudentBatch] = useState<BatchTabType>("Morning Batch");
  const [adminNewStudentMethod, setAdminNewStudentMethod] = useState("UPI");
  const [adminNewStudentStartNext, setAdminNewStudentStartNext] = useState(false); // joins now, pays from next month
  const [adminSelectedStudentId, setAdminSelectedStudentId] = useState("");
  const [adminExistingMethod, setAdminExistingMethod] = useState("UPI");
  const [isSendingEmails, setIsSendingEmails] = useState(false);

  // ⚙️️ Manage Booking Pop-Up States
  const [showManageModal, setShowManageModal] = useState(false);
  const [selectedManageBooking, setSelectedManageBooking] = useState<any>(null);
  const [manageMode, setManageMode] = useState<"options" | "reschedule" | "extend" | "upgrade">("options");
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [rescheduleDuration, setRescheduleDuration] = useState(60);
  const [rescheduleCourt, setRescheduleCourt] = useState("Full Court");
  const [availableRescheduleSlots, setAvailableRescheduleSlots] = useState<string[]>([]);
  const [extendMinutes, setExtendMinutes] = useState(30);
  const [extendCourtSize, setExtendCourtSize] = useState(false);

  // 🔄 Half → Full Court upgrade while the customer is playing
  const [upgradeAfterMins, setUpgradeAfterMins] = useState(30);      // minutes played on Half Court before switching
  const [upgradeExtraMins, setUpgradeExtraMins] = useState(0);       // extra Full Court minutes after the current end
  const [upgradeAmountInput, setUpgradeAmountInput] = useState(""); // "" = use the calculated amount
  const [livePricing, setLivePricing] = useState({ full_hour: 2200, half_hour: 1100 });

  useEffect(() => {
    supabase.from("site_settings").select("key,value").then(({ data }) => {
      const row = (data || []).find((r: any) => r.key === "pricing");
      if (row?.value) {
        setLivePricing((p) => ({
          full_hour: Number(row.value.full_hour) || p.full_hour,
          half_hour: Number(row.value.half_hour) || p.half_hour,
        }));
      }
    });
  }, []);
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);

  // 🔒 Security OTP States (Sub-Admin Restricted)
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpInput, setOtpInput] = useState("");
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [pendingAction, setPendingAction] = useState<"reschedule" | "extend" | "upgrade_full" | "cancel_refund" | "cancel_no_refund" | null>(null);

  const FIXED_COACHING_FEE = 2500;
  const HALF_COACHING_FEE = Math.round(FIXED_COACHING_FEE / 2);
  const currentMonthYear = getTodayStr().slice(0, 7); // IST month
  const currentMonthLabel = monthLabelOf(currentMonthYear);

  // 📅 Fee month being viewed / settled (defaults to the current IST month)
  const [feeMonth, setFeeMonth] = useState(getTodayStr().slice(0, 7));
  const feeMonthRef = useRef(feeMonth);
  feeMonthRef.current = feeMonth;
  const feeMonthInit = useRef(true);
  const feeMonthLabel = monthLabelOf(feeMonth);
  const feeMonthOptions = (() => {
    const list = Array.from({ length: 36 }, (_, i) => shiftMonth(currentMonthYear, -i)).filter((ym) => ym >= COACHING_START_MONTH);
    return list.length > 0 ? list : [currentMonthYear];
  })();

  // 🧾 Read-only payment history sheet + full/half fee choices
  const [historyStudentId, setHistoryStudentId] = useState<string | null>(null);
  const [adminNewStudentFeeType, setAdminNewStudentFeeType] = useState<"full" | "half">("full");
  const [adminExistingFeeType, setAdminExistingFeeType] = useState<"full" | "half">("full");
  const [historyFeeChoice, setHistoryFeeChoice] = useState<Record<string, "full" | "half">>({});
  // Half fee for a NEW student is offered when joining on/after the 13th (IST date)
  const isHalfFeeEligible = Number(getTodayStr().slice(8, 10)) >= HALF_FEE_FROM_DAY;
  const enrollFee = isHalfFeeEligible && adminNewStudentFeeType === "half" ? HALF_COACHING_FEE : FIXED_COACHING_FEE;
  // Half fee can be offered for a student's joining month if they were added on/after the 13th
  const halfFeeAllowed = (student: any, ym: string) =>
    !!student?.created_at &&
    istMonthOfTimestamp(student.created_at) === ym &&
    istDayOfTimestamp(student.created_at) >= HALF_FEE_FROM_DAY;

  const convertToMins = (t: string) => {
    if (!t) return 0;
    const [timePart, ampm] = t.split(" ");
    let [h, m] = timePart.split(":").map(Number);
    if (ampm?.toUpperCase() === "PM" && h !== 12) h += 12;
    if (ampm?.toUpperCase() === "AM" && h === 12) h = 0;
    return h * 60 + m;
  };

  const getTimeRangeLabel = (startTimeStr: string, durationMins: number) => {
    if (!startTimeStr) return "";
    const [h, m] = startTimeStr.split(":");
    const startTotal = Number(h) * 60 + Number(m);
    const endTotal = startTotal + Number(durationMins);
    const formatString = (totalMins: number) => {
      const hours24 = Math.floor(totalMins / 60) % 24;
      const mins = totalMins % 60;
      const ampm = hours24 >= 12 ? "pm" : "am";
      const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
      return `${hours12}:${String(mins).padStart(2, "0")} ${ampm}`;
    };
    return `${formatString(startTotal)} to ${formatString(endTotal)}`;
  };

  const formatDurationLabel = (mins: number | string) => {
    const m = Number(mins);
    if (m === 60) return "60 Mins (1 Hour)";
    if (m === 90) return "90 Mins (1.5 Hours)";
    if (m === 120) return "120 Mins (2 Hours)";
    if (m === 150) return "150 Mins (2.5 Hours)";
    if (m === 180) return "180 Mins (3 Hours)";
    return `${m} Mins`;
  };

  // Strictly 05:00 AM to 11:00 PM Grid
  const adminTimeSlots = useMemo(() => {
    const slots = [];
    for (let i = 10; i <= 46; i++) { 
      const h = Math.floor(i / 2);
      const m = i % 2 === 0 ? "00" : "30";
      const ampm = h >= 12 ? "PM" : "AM";
      const displayH = h % 12 === 0 ? 12 : h % 12;
      slots.push(`${String(displayH).padStart(2, "0")}:${m} ${ampm}`);
    }
    return slots;
  }, []);

  const [slotDate, setSlotDate] = useState("");
  const [slotReason, setSlotReason] = useState("OFFLINE BOOKING");
  const [slotTime, setSlotTime] = useState("");
  const [slotDuration, setSlotDuration] = useState(60);
  const [slotEndTime, setSlotEndTime] = useState("");
  const [slotCourt, setSlotCourt] = useState("Full Court");

  // ⚡ Updated Offline/Maintenance Booking State Variables
  const [offlineName, setOfflineName] = useState("");
  const [offlinePhone, setOfflinePhone] = useState("");
  const [offlineEmail, setOfflineEmail] = useState("");
  const [offlineAmount, setOfflineAmount] = useState("");
  const [offlineAdvanceAmount, setOfflineAdvanceAmount] = useState("");
  const [offlinePaymentMethod, setOfflinePaymentMethod] = useState("Cash");
  const [offlineCashAmount, setOfflineCashAmount] = useState("");
  const [offlineUpiAmount, setOfflineUpiAmount] = useState("");

  const [availableAdminSlots, setAvailableAdminSlots] = useState<string[]>([]);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState<any>(null);
  const [paymentType, setPaymentType] = useState("Full Cash");
  const [cashAmount, setCashAmount] = useState("");
  const [upiAmount, setUpiAmount] = useState("");

  /* -------- Security Auth & Realtime Loader -------- */
  useEffect(() => {
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        router.push("/staff");
      } else {
        loadBookings();
        loadAcademyData();
      }
    });

    const bookingsChannel = supabase
      .channel("bookings-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => { loadBookings(); })
      .subscribe();

    const blockedChannel = supabase
      .channel("blocked-slots-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "blocked_slots" }, () => { loadBookings(); })
      .subscribe();

    const studentsChannel = supabase
      .channel("students-realtime-admin")
      .on("postgres_changes", { event: "*", schema: "public", table: "students" }, () => loadAcademyData())
      .subscribe();

    const paymentsChannel = supabase
      .channel("payments-realtime-admin")
      .on("postgres_changes", { event: "*", schema: "public", table: "student_payments" }, () => loadAcademyData())
      .subscribe();

    const attendanceChannel = supabase
      .channel("attendance-realtime-admin")
      .on("postgres_changes", { event: "*", schema: "public", table: "student_attendance" }, () => loadAcademyData())
      .subscribe();

    return () => {
      authListener.subscription.unsubscribe();
      supabase.removeChannel(bookingsChannel);
      supabase.removeChannel(blockedChannel);
      supabase.removeChannel(studentsChannel);
      supabase.removeChannel(paymentsChannel);
      supabase.removeChannel(attendanceChannel);
    };
  }, [router]);

  useEffect(() => {
    loadBookings();
  }, [filterDate]);

  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const msUntilMidnight = midnight.getTime() - now.getTime();

    const timer = setTimeout(() => {
      setActiveDate(getTodayStr());
      loadBookings(); 
    }, msUntilMidnight + 1000);

    return () => clearTimeout(timer);
  }, [activeDate]);

  useEffect(() => {
    let timeout: NodeJS.Timeout;
    const INACTIVITY_LIMIT = 15 * 60 * 1000;

    const resetTimer = () => {
      clearTimeout(timeout);
      timeout = setTimeout(async () => {
        await supabase.auth.signOut({ scope: "local" });
        alert("⚠️ Session expired due to inactivity. Please log in again.");
        router.push("/staff");
      }, INACTIVITY_LIMIT);
    };

    const events = ["mousemove", "keydown", "click", "scroll", "touchstart"];
    events.forEach((event) => window.addEventListener(event, resetTimer));
    
    resetTimer();

    return () => {
      clearTimeout(timeout);
      events.forEach((event) => window.removeEventListener(event, resetTimer));
    };
  }, [router]);

  /* -------- DYNAMIC FILTERING FOR MANAGE SLOTS -------- */
  useEffect(() => {
    const fetchAvailableTimes = async () => {
      if (!showManageSlots || !slotDate) {
        setAvailableAdminSlots([]);
        return;
      }

      const { data: bData } = await supabase.from("bookings").select("start_time,duration_minutes,booking_type,court_number").eq("booking_date", slotDate);
      const { data: blData } = await supabase.from("blocked_slots").select("start_time,duration_minutes,court_number").eq("booking_date", slotDate);

      const allBusyItems = [...(bData || []), ...(blData || [])];
      const freeTimes: string[] = [];

      adminTimeSlots.forEach((slot) => {
        const slotStart = convertToMins(slot);
        const slotEnd = slotStart + slotDuration;

        // Strictly enforce 11 PM Closing Rule
        if (slotEnd > 23 * 60) return;

        const isOverlapping = allBusyItems.some((item: any) => {
          const itemStart = convertToMins(item.start_time);
          const itemEnd = itemStart + (item.duration_minutes || 60);

          const overlaps = slotStart < itemEnd && slotEnd > itemStart;
          if (!overlaps) return false;

          const targetIsFull = slotCourt === "Full Court" || slotCourt === "Both Courts";
          const itemIsFull = item.booking_type === "Full Court" || item.court_number === "Full Court" || item.court_number === "Both Courts";

          if (targetIsFull || itemIsFull) return true;
          return item.court_number === slotCourt;
        });

        if (!isOverlapping) freeTimes.push(slot);
      });

      setAvailableAdminSlots(freeTimes);
    };

    fetchAvailableTimes();
  }, [slotDate, slotDuration, slotCourt, showManageSlots, adminTimeSlots]);

  // Safely auto-reset selected time if it becomes invalid due to duration/court changes
  useEffect(() => {
    if (slotTime && availableAdminSlots.length > 0 && !availableAdminSlots.includes(slotTime)) {
      setSlotTime("");
    }
  }, [availableAdminSlots, slotTime]);

  // 💬 WhatsApp fee reminder for students who haven't paid (meant for use after the 5th)
  const FEE_DUE_DAY = 5;
  const [isSendingFeeWA, setIsSendingFeeWA] = useState(false);
  const sendWhatsAppFeeReminders = async () => {
    const dueStudents = academyStudents.filter((s: any) => isDue(s) && s.phone);
    const noPhone = academyStudents.filter((s: any) => isDue(s) && !s.phone);

    if (dueStudents.length === 0) {
      alert(noPhone.length > 0
        ? `⚠️ No unpaid students have a phone number. (${noPhone.length} unpaid students are missing phones).`
        : "✅ All students have paid! No reminders needed.");
      return;
    }

    const todayDay = Number(getTodayStr().slice(8, 10));
    if (feeMonth === currentMonthYear && todayDay < FEE_DUE_DAY) {
      if (!confirm(`Reminders start from the ${FEE_DUE_DAY}th; it is earlier than that. Send reminders anyway?`)) return;
    }

    if (!confirm(`Send WhatsApp fee reminders to ${dueStudents.length} unpaid student(s) for ${feeMonthLabel}?`)) return;

    setIsSendingFeeWA(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch("/api/whatsapp-fee-reminder", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
        body: JSON.stringify({
          students: dueStudents.map((s: any) => ({ name: s.name, phone: s.phone })),
          month: feeMonthLabel,
          fee: FIXED_COACHING_FEE,
          dueDay: FEE_DUE_DAY,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "Failed to send WhatsApp reminders");

      alert(
        `✅ WhatsApp reminders sent: ${result.sent}` +
        (result.failed?.length ? `\n❌ Failed (${result.failed.length}): ${result.failed.join(", ")}` : "") +
        (result.reasons?.length ? `\n🔎 Reason: ${result.reasons.join(" | ")}` : "") +
        (noPhone.length ? `\n⚠️ Skipped (no phone): ${noPhone.map((s: any) => s.name).join(", ")}` : "")
      );
    } catch (error) {
      console.error(error);
      alert(`❌ Failed to send WhatsApp reminders: ${(error as Error).message}`);
    } finally {
      setIsSendingFeeWA(false);
    }
  };

  const sendEmailReminders = async () => {
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const dueStudents = academyStudents.filter(s => isDue(s));
    const hasEmail = (s: any) => typeof s.email === "string" && s.email.trim() !== "";
    const pendingStudents = dueStudents
      .filter((s: any) => hasEmail(s) && EMAIL_RE.test(s.email.trim()))
      .map((s: any) => ({ ...s, email: s.email.trim() }));
    const noEmailStudents = dueStudents.filter((s: any) => !hasEmail(s));
    const invalidEmailStudents = dueStudents.filter((s: any) => hasEmail(s) && !EMAIL_RE.test(s.email.trim()));

    const skippedNote =
      (noEmailStudents.length ? `\n\n⚠️ No email on file (${noEmailStudents.length}): ${noEmailStudents.map((s: any) => s.name).join(", ")}` : "") +
      (invalidEmailStudents.length ? `\n\n⚠️ Invalid email (${invalidEmailStudents.length}): ${invalidEmailStudents.map((s: any) => `${s.name} (${s.email})`).join(", ")}` : "");

    if (dueStudents.length === 0) {
      alert("✅ All students have paid! No reminders needed.");
      return;
    }
    if (pendingStudents.length === 0) {
      alert(`⚠️ None of the ${dueStudents.length} due students has a valid email address.${skippedNote}`);
      return;
    }

    const confirmed = confirm(
      `${dueStudents.length} student(s) have dues for ${feeMonthLabel}.\n` +
      `Email reminder will be sent to ${pendingStudents.length} of them.` + skippedNote +
      `\n\nSend now?`
    );
    if (!confirmed) return;

    setIsSendingEmails(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch("/api/send-reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token || ""}` },
        body: JSON.stringify({
          students: pendingStudents,
          month: feeMonthLabel,
          fee: FIXED_COACHING_FEE
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.error || "Failed to send emails");

      alert(
        `✅ Emails sent: ${result.sent ?? pendingStudents.length}` +
        (result.failedEmails?.length ? `\n❌ Failed (${result.failedEmails.length}): ${result.failedEmails.join(", ")}` : "") +
        skippedNote.replace(/\n\n/g, "\n")
      );
    } catch (error) {
      console.error(error);
      alert(`❌ Failed to send emails: ${(error as Error).message}`);
    } finally {
      setIsSendingEmails(false);
    }
  };

  const loadAcademyData = async () => {
    const ym = feeMonthRef.current;
    const selectCols = `*, student_payments(*), student_attendance(*)`;

    // Active students only (students the admin removed are hidden here too)
    let { data: stData, error: stErr } = await supabase
      .from("students")
      .select(selectCols)
      .is("deleted_at", null)
      .order("name", { ascending: true });

    // Safety net: if the SQL setup hasn't been run yet, fall back to the old query
    if (stErr) {
      const retry = await supabase.from("students").select(selectCols).order("name", { ascending: true });
      stData = retry.data;
    }

    if (stData) {
      setAcademyStudents(stData.map((student: any) => {
        const rec = student.student_payments?.find((p: any) => p.month_year === ym);
        const joinedLater = !rec && istMonthOfTimestamp(student.created_at) > ym;
        return {
          ...student,
          payment_status: rec ? rec.status : joinedLater ? "not_enrolled" : "pending",
          amount_paid: rec ? rec.amount_paid : 0,
          payment_method: rec ? rec.payment_method : "-",
          collected_by: rec ? rec.collected_by ?? null : null,
          payment_record_id: rec ? rec.id : null,
        };
      }));
    }
  };

  // Reload fees when the month changes (skip the very first run; the auth effect loads it)
  useEffect(() => {
    if (feeMonthInit.current) { feeMonthInit.current = false; return; }
    loadAcademyData();
  }, [feeMonth]);

  const markAttendance = async (studentId: string, status: "Present" | "Absent") => {
    const today = getTodayStr();
    const { error: deleteError } = await supabase
      .from("student_attendance")
      .delete()
      .match({ student_id: studentId, date: today });

    if (deleteError) {
      alert(`Database Error: ${deleteError.message}\nEnsure 'student_attendance' table RLS is disabled.`);
      return;
    }

    const { error: insertError } = await supabase
      .from("student_attendance")
      .insert([{ student_id: studentId, date: today, status }]);

    if (insertError) {
      alert(`Database Insert Error: ${insertError.message}`);
      console.error(insertError);
    } else {
      loadAcademyData();
    }
  };

  const handleAdminEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminNewStudentName || !adminNewStudentPhone) { alert("Please complete name and phone fields"); return; }
    if (adminNewStudentPhone.length !== 10) { alert("Phone number must be exactly 10 digits"); return; }
    const who = await requireStaff();
    if (!who) return;

    const { data: student, error: stError } = await supabase
      .from("students")
      .insert([{ 
        name: adminNewStudentName, 
        phone: adminNewStudentPhone, 
        dob: adminNewStudentDOB || null, 
        email: adminNewStudentEmail || null, 
        batch: adminNewStudentBatch,
        monthly_fee: FIXED_COACHING_FEE 
      }])
      .select().single();

    if (stError || !student) { alert(stError?.message || "Enrollment failure"); return; }

    if (adminNewStudentStartNext) {
      // Joins now but starts from next month: nothing is due for the current month
      const { error: nmError } = await supabase.from("student_payments").insert([{
        student_id: student.id,
        month_year: currentMonthYear,
        status: "not_enrolled",
        amount_paid: 0,
        payment_method: null,
      }]);
      if (nmError) { alert(nmError.message); return; }
      await logAudit(who, { action: "student_enrolled_next_month", entityType: "student", entityId: String(student.id), summary: `Enrolled ${adminNewStudentName} — starts from ${nextMonthLabel(currentMonthYear)}` });
      alert(`✅ ${adminNewStudentName} enrolled in ${adminNewStudentBatch}. No fee this month — starts from ${nextMonthLabel(currentMonthYear)}.`);
      setAdminNewStudentName(""); setAdminNewStudentPhone(""); setAdminNewStudentDOB(""); setAdminNewStudentEmail(""); setAdminNewStudentBatch("Morning Batch");
      setAdminNewStudentFeeType("full"); setAdminNewStudentStartNext(false);
      loadAcademyData();
      return;
    }

    const { error: pmError } = await supabase
      .from("student_payments")
      .insert([{
        student_id: student.id,
        month_year: currentMonthYear,
        status: "settled",
        amount_paid: enrollFee,
        payment_method: adminNewStudentMethod,
        collected_by: who.name, collected_by_role: who.role, collected_at: new Date().toISOString()
      }]);

    if (pmError) { alert(pmError.message); return; }
    await logPayment({ staff: who, kind: "student_fee", amount: enrollFee, method: adminNewStudentMethod, studentId: String(student.id), monthYear: currentMonthYear, note: `Enrolled ${adminNewStudentName}` });

    alert(`✅ ${adminNewStudentName} Enrolled in ${adminNewStudentBatch} & Marked as Paid via ${adminNewStudentMethod} — ₹${enrollFee.toLocaleString("en-IN")}${enrollFee < FIXED_COACHING_FEE ? " (half fee for this month)" : ""}`);
    setAdminNewStudentName(""); setAdminNewStudentPhone(""); setAdminNewStudentDOB(""); setAdminNewStudentEmail(""); setAdminNewStudentBatch("Morning Batch");
    setAdminNewStudentFeeType("full");
    loadAcademyData();
  };

  // 💸 Add-only: records a payment for one month. A month that is already paid can never be changed here.
  const settleStudentMonth = async (studentId: string, ym: string, method: string, amount: number = FIXED_COACHING_FEE) => {
    const { data: existing } = await supabase
      .from("student_payments")
      .select("id,status")
      .eq("student_id", studentId)
      .eq("month_year", ym)
      .limit(1);

    if (existing && existing.length > 0 && existing[0].status === "settled") {
      alert("This month is already marked as paid. Only the admin can change a recorded payment.");
      loadAcademyData();
      return false;
    }

    const who = await requireStaff();
    if (!who) return false;
    const payload = { status: "settled", amount_paid: amount, payment_method: method, collected_by: who.name, collected_by_role: who.role, collected_at: new Date().toISOString() };
    const { error } =
      existing && existing.length > 0
        ? await supabase.from("student_payments").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", existing[0].id)
        : await supabase.from("student_payments").insert([{ student_id: studentId, month_year: ym, ...payload }]);

    if (error) {
      alert(`Database Error: ${error.message}`);
      return false;
    }
    await logPayment({ staff: who, kind: "student_fee", amount, method, studentId: studentId, monthYear: ym });
    return true;
  };

  const handleAdminOldPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminSelectedStudentId) { alert("Please select a student name first"); return; }
    const target = academyStudents.find(s => s.id === adminSelectedStudentId);
    if (!target) return;

    const ym = feeMonth;
    const amount = halfFeeAllowed(target, ym) && adminExistingFeeType === "half" ? HALF_COACHING_FEE : FIXED_COACHING_FEE;
    const ok = await settleStudentMonth(target.id, ym, adminExistingMethod, amount);
    if (!ok) return;

    alert(`💸 ${target.name}: ${monthLabelOf(ym)} marked paid · ₹${amount.toLocaleString("en-IN")}${amount < FIXED_COACHING_FEE ? " (half)" : ""}`);
    setAdminSelectedStudentId("");
    setAdminExistingFeeType("full");
    loadAcademyData();
  };

  const loadBookings = async () => {
    const todayStr = getTodayStr();

    let query = supabase.from("bookings").select("*");

    if (filterDate) {
      query = query.eq("booking_date", filterDate);
    } else {
      query = query.or(`booking_date.gte.${todayStr},balance_amount.gt.0,payment_date.eq.${todayStr}`);
    }

    const { data, error } = await query
      .order("booking_date", { ascending: true })
      .order("start_time", { ascending: true });

    if (error) { console.error(error); return; }

    setBookings(data || []);

    let blocksQuery = supabase.from("blocked_slots").select("*");
    if (filterDate) blocksQuery = blocksQuery.eq("booking_date", filterDate);
    else blocksQuery = blocksQuery.gte("booking_date", todayStr);

    const { data: blockedData } = await blocksQuery
      .order("booking_date", { ascending: true })
      .order("start_time", { ascending: true });

    setBlockedSlots(blockedData || []);
  };

  /* -------- ⚡ MATH ENGINE FOR DASHBOARD STAT CARDS -------- */
  const dashboardStats = useMemo(() => {
    const targetDateStr = filterDate || getTodayStr();
    let dSlots = 0;
    let dAdvance = 0;
    let dBalance = 0;
    let dCash = 0;
    let dUpi = 0;
    let tomSlots = 0;

    const tomorrowStr = getTomorrowStr();

    bookings.forEach((booking) => {
      const bDate = booking.booking_date?.split("T")[0];
      const cDate = booking.created_at?.split("T")[0];
      const pDate = booking.payment_date;
      
      const advance = Number(booking.advance_amount || 0);
      const totalPaid = Number(booking.total_amount || 0) - Number(booking.balance_amount || 0);
      const cashTotal = Number(booking.cash_received || 0);
      const upiTotal = Math.max(0, totalPaid - cashTotal);

      // 1. Match Schedule Logic (How many matches playing today?)
      if (bDate === targetDateStr) {
        dSlots += 1;
        dBalance += Number(booking.balance_amount || 0);
      }
      if (bDate === tomorrowStr) {
        tomSlots += 1;
      }

      // 2. Exact Cash Flow Logic (Money collected ON the Target Date)
      if (cDate === targetDateStr) {
         dAdvance += advance; 
         
         if (booking.customer_name === "Offline Booking") {
             if (pDate === targetDateStr) {
                 dCash += cashTotal;
                 dUpi += upiTotal;
             }
         } else {
             // Online booking advance is ALWAYS UPI
             dUpi += advance;
             
             // Did they ALSO pay the balance today? 
             if (pDate === targetDateStr && booking.balance_amount === 0 && booking.total_amount > advance) {
                 dCash += cashTotal;
                 dUpi += Math.max(0, upiTotal - advance); 
             }
         }
      } 
      // If the match was booked previously, but the balance was collected TODAY
      else if (pDate === targetDateStr && booking.balance_amount === 0) {
         dCash += cashTotal;
         dUpi += Math.max(0, upiTotal - advance); // Extract the advance, add only new UPI collected
      }
    });

    return [
      { label: "Total Active", value: bookings.length, accent: "text-white", tag: "01" },
      { label: filterDate ? "Selected Matches" : "Today's Matches", value: dSlots, accent: "text-lime-400", tag: "02" },
      { label: "Pending Due", value: `₹${dBalance}`, accent: "text-red-400", tag: "03" },
      { label: filterDate ? "Selected Adv" : "Today's Advance", value: `₹${dAdvance}`, accent: "text-emerald-400", tag: "04" },
      { label: "Cash Vault", value: `₹${dCash}`, accent: "text-amber-400", tag: "05" },
      { label: "UPI Nodes", value: `₹${dUpi}`, accent: "text-cyan-400", tag: "06" },
      { label: "Total Collected", value: `₹${dCash + dUpi}`, accent: "text-fuchsia-400", tag: "07" },
      { label: "Tomorrow Matches", value: tomSlots, accent: "text-neutral-300", tag: "08" },
    ];
  }, [bookings, filterDate]);

  const loadRescheduleAvailableSlots = async (
    date: string,
    duration: number = rescheduleDuration,
    court: string = rescheduleCourt,
    excludeId?: string | number | null
  ) => {
    if (!date) return;

    // Use the explicit id when given (state may not be updated yet when Manage is clicked)
    const ownId = excludeId ?? selectedManageBooking?.id ?? null;

    const { data: bookings } = await supabase
      .from("bookings")
      .select("id,start_time,duration_minutes,booking_type,court_number")
      .eq("booking_date", date);

    const { data: blocked } = await supabase
      .from("blocked_slots")
      .select("start_time,duration_minutes,court_number")
      .eq("booking_date", date);

    const allBusy = [
      ...(bookings || []).filter((b: any) => ownId === null || b.id !== ownId),
      ...(blocked || [])
    ];

    const availableTimes: string[] = [];

    adminTimeSlots.forEach((slot) => {
      const slotStart = convertToMins(slot);
      const slotEnd = slotStart + duration;

      // Restrict Reschedule to 11 PM
      if (slotEnd > 23 * 60) return;

      const isConflict = allBusy.some((b: any) => {
        const bStart = convertToMins(b.start_time);
        const bEnd = bStart + (b.duration_minutes || 60);

        const timeOverlaps = slotStart < bEnd && slotEnd > bStart;
        if (!timeOverlaps) return false;

        const bIsFull = b.booking_type === "Full Court" || b.court_number === "Full Court" || b.court_number === "Both Courts";
        const targetIsFull = court === "Full Court" || court === "Both Courts";

        if (targetIsFull || bIsFull) return true;
        return b.court_number === court;
      });

      if (!isConflict) {
        availableTimes.push(slot);
      }
    });

    setAvailableRescheduleSlots(availableTimes);
  };

  const saveBlockedSlot = async () => {
    if (!slotDate || !slotTime) { alert("Please select date and time"); return; }

    const { data: existingBookings } = await supabase.from("bookings").select("*").eq("booking_date", slotDate);
    const { data: existingBlocks } = await supabase.from("blocked_slots").select("*").eq("booking_date", slotDate);
    
    const selectedStart = convertToMins(slotTime);
    let selectedEnd = selectedStart + Number(slotDuration);
    
    if (slotReason === "TOURNAMENT" || slotReason === "MAINTENANCE") {
      if (!slotEndTime) { alert("Please select an End Time for the block"); return; }
      selectedEnd = convertToMins(slotEndTime);
      if (selectedEnd <= selectedStart) { alert("End time must be after the start time"); return; }
    }

    const actualCalculatedDuration = selectedEnd - selectedStart;
    const allBusyItems = [...(existingBookings || []), ...(existingBlocks || [])];

    const isOverlapping = allBusyItems.some((item) => {
      const itemStart = convertToMins(item.start_time);
      const itemEnd = itemStart + (item.duration_minutes || 60);
      const overlaps = selectedStart < itemEnd && selectedEnd > itemStart;
      if (!overlaps) return false;
      if (slotCourt === "Full Court" || slotCourt === "Both Courts") return true;
      if (item.booking_type === "Full Court" || item.court_number === "Full Court" || item.court_number === "Both Courts") return true;
      return item.court_number === slotCourt;
    });

    if (isOverlapping) { alert("⚠️ This court is already booked or blocked during the selected time period."); return; }

    if (slotReason === "OFFLINE BOOKING") {
      const totalCost = Number(offlineAmount || 0);
      let advancePaid = 0;
      let cashReceived = 0;
      let upiReceived = 0;

      if (offlinePaymentMethod === "Cash") { advancePaid = Number(offlineAdvanceAmount || 0); cashReceived = advancePaid; }
      if (offlinePaymentMethod === "UPI") { advancePaid = Number(offlineAdvanceAmount || 0); upiReceived = advancePaid; }
      if (offlinePaymentMethod === "Cash + UPI") {
        cashReceived = Number(offlineCashAmount || 0);
        upiReceived = Number(offlineUpiAmount || 0);
        advancePaid = cashReceived + upiReceived;
      }

      if (totalCost <= 0) { alert("Enter Total Amount for the Turf"); return; }
      if (advancePaid < 0) { alert("Advance cannot be negative"); return; }
      if (advancePaid > totalCost) { alert("Advance cannot be greater than Total Amount"); return; }
      const who = await requireStaff();
      if (!who) return;

      const balanceDue = totalCost - advancePaid;

      const { error } = await supabase.from("bookings").insert([{
        customer_name: offlineName.trim() || "Offline Booking",
        phone: offlinePhone.trim() || "-",
        email: offlineEmail.trim() || null,
        sport: "Football",
        booking_date: slotDate,
        start_time: slotTime,
        duration_minutes: actualCalculatedDuration,
        booking_type: slotCourt === "Full Court" ? "Full Court" : "Half Court",
        court_number: slotCourt,
        total_amount: totalCost,
        advance_amount: advancePaid,
        balance_amount: balanceDue,
        payment_status: balanceDue <= 0 ? "paid" : "pending",
        payment_method: offlinePaymentMethod,
        cash_received: cashReceived,
        upi_received: upiReceived,
        payment_completed: balanceDue <= 0,
        collected_by: advancePaid > 0 ? who.name : null,
        collected_by_role: advancePaid > 0 ? who.role : null,
        collected_at: advancePaid > 0 ? new Date().toISOString() : null,
        payment_date: getTodayStr(), 
      }]);
      
      if (error) { alert(error.message); return; }

      if (advancePaid > 0) await logPayment({ staff: who, kind: "booking_advance", amount: advancePaid, method: offlinePaymentMethod, note: `Offline booking ${slotDate} ${slotTime} (${offlineName.trim() || "Offline Booking"})` });
      alert("✅ Offline Booking Saved");
      await loadBookings();
      setSlotDate(""); setSlotTime(""); setSlotDuration(60); setSlotEndTime("");
      setSlotReason("OFFLINE BOOKING"); setSlotCourt("Full Court");
      setOfflineName(""); setOfflinePhone(""); setOfflineEmail("");
      setOfflineAmount(""); setOfflineAdvanceAmount(""); setOfflineCashAmount(""); setOfflineUpiAmount("");
      setShowManageSlots(false);
      return;
    }

    // Append Name & Phone into the Block Reason for Tournaments & Maintenance so it shows on the UI
    let finalReason = slotReason;
    if (slotReason === "TOURNAMENT" || slotReason === "MAINTENANCE") {
      const extras = [];
      if (offlineName.trim()) extras.push(offlineName.trim());
      if (offlinePhone.trim()) extras.push(offlinePhone.trim());
      if (extras.length > 0) finalReason += ` (${extras.join(" - ")})`;
    }

    const { error } = await supabase.from("blocked_slots").insert([{
      booking_date: slotDate,
      start_time: slotTime,
      duration_minutes: actualCalculatedDuration,
      reason: finalReason,
      court_number: slotCourt,
    }]);

    if (error) { alert(error.message); return; }

    alert("✅ Field Block Saved Successfully");
    await loadBookings();

    setSlotDate(""); setSlotTime(""); setSlotEndTime(""); setSlotDuration(60);
    setSlotReason("OFFLINE BOOKING"); setSlotCourt("Full Court");
    setOfflineName(""); setOfflinePhone(""); setOfflineEmail("");
    setShowManageSlots(false);
  };

  /* ========================================================================= */
  /* 💬 MANUAL WHATSAPP CONFIRMATION TRIGGER */
  /* ========================================================================= */
  
  const handleSendWhatsApp = async () => {
    if (!selectedManageBooking) return;
    
    // Automatically prompt for a phone number if the booking has no phone ("-")
    let targetPhone = selectedManageBooking.phone;
    if (!targetPhone || targetPhone === "-") {
      const enteredPhone = window.prompt("No phone number found for this booking.\n\nEnter 10-digit phone number to send WhatsApp:");
      if (!enteredPhone) return;
      targetPhone = enteredPhone.trim();
    }

    const confirmSend = window.confirm(`Send official WhatsApp confirmation to ${targetPhone}?`);
    if (!confirmSend) return;

    setIsSendingWhatsApp(true);
    
    try {
      // 1. Calculate perfect start and end time (handling raw DB formats like '05:00:00' securely)
      let startH = 0, startM = 0, ampm = "AM";
      const rawTime = selectedManageBooking.start_time || "";
      
      if (rawTime.includes("AM") || rawTime.includes("PM")) {
        const [tStr, p] = rawTime.split(" ");
        const [h, m] = tStr.split(":").map(Number);
        startH = h; startM = m; ampm = p;
      } else {
        const [h, m] = rawTime.split(":").map(Number);
        ampm = h >= 12 ? "PM" : "AM";
        startH = h % 12 || 12;
        startM = m;
      }
      
      const displayStart = `${String(startH).padStart(2, "0")}:${String(startM).padStart(2, "0")} ${ampm}`;
      
      let h24 = startH;
      if (ampm === "PM" && startH !== 12) h24 += 12;
      if (ampm === "AM" && startH === 12) h24 = 0;

      const totalMins = h24 * 60 + startM + Number(selectedManageBooking.duration_minutes || 60);
      const endH24 = Math.floor(totalMins / 60) % 24;
      const endM = totalMins % 60;
      const endH12 = endH24 % 12 === 0 ? 12 : endH24 % 12;
      const endAMPM = endH24 >= 12 ? "PM" : "AM";

      const displayEnd = `${String(endH12).padStart(2, "0")}:${String(endM).padStart(2, "0")} ${endAMPM}`;
      
      // 2. Safe Meta Formatter
      const sanitize = (str: string) => (str || "").replace(/[\n\t]/g, ' ').replace(/\s{2,}/g, ' ').trim();

      const safeTimeFormat = sanitize(`${displayStart} - ${displayEnd}`);
      const safeName = sanitize(selectedManageBooking.customer_name);
      const safeSport = sanitize(selectedManageBooking.sport || "Football");

      const response = await fetch("/api/whatsapp", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          customerPhone: targetPhone,
          customerName: safeName,
          email: selectedManageBooking.email || null,
          date: selectedManageBooking.booking_date?.split('T')[0],
          time: safeTimeFormat,
          duration: selectedManageBooking.duration_minutes || 60,
          sport: safeSport,
          court: selectedManageBooking.court_number || selectedManageBooking.booking_type || "Full Court",
          bookingId: `#${selectedManageBooking.id}`,
          referenceId: selectedManageBooking.booking_reference || "N/A",
          totalAmount: Number(selectedManageBooking.total_amount || 0),
          advanceAmount: Number(selectedManageBooking.advance_amount || 0),
          balanceAmount: Number(selectedManageBooking.balance_amount || 0)
        })
      });

      if (!response.ok) {
        const errorText = await response.text();
        alert(`❌ WhatsApp API Error:\n${errorText}`);
      } else {
        alert("✅ WhatsApp Confirmation Sent Successfully!");
      }

    } catch (error) {
      console.error("WhatsApp Dispatch Failed:", error);
      alert("❌ Failed to reach WhatsApp server. Check console.");
    } finally {
      setIsSendingWhatsApp(false);
    }
  };

  /* ========================================================================= */
  /* 🔒 MASTER OTP SECURITY LOGIC */
  /* ========================================================================= */

  type OtpActionType = "reschedule" | "extend" | "upgrade_full" | "cancel_refund" | "cancel_no_refund";

  // 📧 Builds the "what is being changed" lines that go into the OTP email
  const buildOtpDetails = (actionType: OtpActionType): { label: string; value: string }[] => {
    const rows: { label: string; value: string }[] = [];
    const fmtDate = (d?: string) =>
      d ? new Date(d.split("T")[0] + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "-";

    rows.push({ label: "Requested by", value: "Sub-Admin" });

    const b = selectedManageBooking;
    if (!b) return rows;

    const dur = b.duration_minutes || 60;
    const court = b.court_number || b.booking_type || "-";
    const totalPaid = (b.total_amount || 0) - (b.balance_amount || 0);

    rows.push({ label: "Customer", value: `${b.customer_name || "-"}${b.phone ? ` (${b.phone})` : ""}` });
    if (b.booking_reference) rows.push({ label: "Booking ref", value: String(b.booking_reference) });
    rows.push({ label: "Current slot", value: `${fmtDate(b.booking_date)} · ${b.start_time} · ${dur} min · ${court}` });
    rows.push({ label: "Booking total", value: `₹${b.total_amount || 0} (paid ₹${totalPaid}, balance ₹${b.balance_amount || 0})` });

    if (actionType === "cancel_refund") {
      rows.push({ label: "Action", value: "Booking deleted" });
      rows.push({ label: "Refund to return", value: `₹${totalPaid}` });
    } else if (actionType === "cancel_no_refund") {
      rows.push({ label: "Action", value: "Booking deleted" });
      rows.push({ label: "Refund", value: "None (no refund issued)" });
    } else if (actionType === "extend") {
      rows.push({ label: "Extension", value: `+${extendMinutes} minutes (new total ${dur + Number(extendMinutes)} min)` });
      if (extendCourtSize) rows.push({ label: "Court change", value: "Upgraded to Full Court" });
    } else if (actionType === "upgrade_full") {
      const c = upgradeCalc(b);
      rows.push({ label: "Upgrade", value: `Half Court → Full Court after ${upgradeAfterMins} min of play` });
      rows.push({ label: "Time", value: `${c.switchedMins} min of booked time switched to Full${c.extra ? ` + ${c.extra} min extra` : ""} (new total ${c.newDur} min)` });
      rows.push({ label: "Extra amount", value: `₹${c.amount}${c.amount !== c.suggested ? ` (calculated ₹${c.suggested}, entered manually)` : ""}` });
    } else if (actionType === "reschedule") {
      rows.push({ label: "Moved to", value: `${fmtDate(rescheduleDate)} · ${rescheduleTime} · ${rescheduleDuration} min · ${rescheduleCourt}` });
      if (Number(rescheduleDuration) !== dur) {
        rows.push({
          label: "Duration change",
          value: `${dur} min → ${rescheduleDuration} min (${Number(rescheduleDuration) > dur ? "extended" : "reduced"})`,
        });
      }
    }
    return rows;
  };

  // 📋 One-tap paste: copy the code in Gmail, then tap this
  const pasteOtpFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const match = text.match(/\d{6}/);
      if (match) {
        setOtpInput(match[0]);
      } else {
        alert("No 6-digit code found on your clipboard. Copy the code from the email first.");
      }
    } catch {
      alert("Couldn't read the clipboard. Long-press the box and choose Paste instead.");
    }
  };

  const triggerOtpProtection = async (actionType: OtpActionType) => {
    setIsSendingOtp(true);
    try {
      const requester = await getCurrentStaff();
      const { data: sessionData } = await supabase.auth.getSession();
      const response = await fetch("/api/admin-otp", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          action: "generate",
          accessToken: sessionData?.session?.access_token || null,
          email: "sports@smesturf.com",
          actionType,
          requestedBy: requester ? `${requester.name} (${ROLE_LABEL[requester.role]})` : "Staff",
          details: buildOtpDetails(actionType),
        })
      });
      
      if (!response.ok) throw new Error("Failed to trigger OTP");
      
      setPendingAction(actionType);
      setShowOtpModal(true);
    } catch (error) {
      alert("Failed to send OTP. Please check your internet connection.");
    } finally {
      setIsSendingOtp(false);
    }
  };

  const verifyOtpAndExecute = async () => {
    if (!otpInput || otpInput.length !== 6) {
      alert("Please enter a valid 6-digit OTP.");
      return;
    }
    
    setIsVerifyingOtp(true);
    try {
      const response = await fetch("/api/admin-otp", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ action: "verify", otp: otpInput })
      });
      
      const data = await response.json();
      
      if (data.success) {
        setShowOtpModal(false);
        setOtpInput("");
        
        // Execute the correct function with otpVerified = true bypass flag
        if (pendingAction === "reschedule") await handleRescheduleBooking(true);
        else if (pendingAction === "extend") await checkAndExtendBooking(true);
        else if (pendingAction === "upgrade_full") await handleUpgradeToFull(true);
        else if (pendingAction === "cancel_refund") await handleCancelWithRefund(true);
        else if (pendingAction === "cancel_no_refund") await handleCancelWithoutRefund(true);
        
        setPendingAction(null);
      } else {
        alert("❌ Invalid or Expired OTP. Please try again.");
      }
    } catch (error) {
      alert("Error verifying OTP.");
    } finally {
      setIsVerifyingOtp(false);
    }
  };


  // ❌ Cancel & Refund (OTP protected, same as Admin)
  const handleCancelWithRefund = async (otpVerified = false) => {
    if (!selectedManageBooking) return;
    const totalPaid = (selectedManageBooking.total_amount || 0) - (selectedManageBooking.balance_amount || 0);

    if (!otpVerified) {
      const confirmCancel = confirm(
        `Are you sure you want to cancel booking for "${selectedManageBooking.customer_name}"?\n\n💰 Refund to return: ₹${totalPaid}`
      );
      if (!confirmCancel) return;
      await triggerOtpProtection("cancel_refund");
      return;
    }

    const { error } = await supabase.from("bookings").delete().eq("id", selectedManageBooking.id);
    if (error) { alert(error.message); return; }

    alert(`✅ Booking Cancelled. Refund of ₹${totalPaid} marked to be returned.`);
    setShowManageModal(false);
    setSelectedManageBooking(null);
    loadBookings();
  };

  // ⛔ Cancel Without Refund (OTP protected, same as Admin)
  const handleCancelWithoutRefund = async (otpVerified = false) => {
    if (!selectedManageBooking) return;

    if (!otpVerified) {
      const confirmCancel = confirm(
        `Are you sure you want to cancel the booking for "${selectedManageBooking.customer_name}" WITHOUT issuing a refund?`
      );
      if (!confirmCancel) return;
      await triggerOtpProtection("cancel_no_refund");
      return;
    }

    const { error } = await supabase.from("bookings").delete().eq("id", selectedManageBooking.id);
    if (error) { alert(error.message); return; }

    alert("✅ Booking Cancelled (No Refund Issued).");
    setShowManageModal(false);
    setSelectedManageBooking(null);
    loadBookings();
  };

  // 🔄 HALF → FULL COURT UPGRADE ------------------------------------------------
  // Price logic: minutes already inside the booked slot that switch to Full Court cost the
  // DIFFERENCE (full rate − half rate). Minutes added after the end cost the full rate.
  const upgradeCalc = (b: any) => {
    const dur = b?.duration_minutes || 60;
    const fullPerMin = livePricing.full_hour / 60;
    const halfPerMin = livePricing.half_hour / 60;
    const switchedMins = Math.max(0, dur - Number(upgradeAfterMins));
    const extra = Number(upgradeExtraMins);
    const suggested = Math.round(switchedMins * (fullPerMin - halfPerMin) + extra * fullPerMin);
    const entered = upgradeAmountInput === "" ? suggested : Math.max(0, Math.round(Number(upgradeAmountInput) || 0));
    return { dur, switchedMins, extra, suggested, amount: entered, newDur: dur + extra };
  };

  const handleUpgradeToFull = async (otpVerified = false) => {
    const b = selectedManageBooking;
    if (!b) return;

    const { dur, extra, amount, newDur } = upgradeCalc(b);
    const after = Number(upgradeAfterMins);

    if (!Number.isFinite(amount) || amount < 0) { alert("⚠️ Please enter a valid extra amount."); return; }
    if (after < 30 || after > dur) { alert("⚠️ Please choose how long they played on Half Court."); return; }
    if (after === dur && extra === 0) { alert("⚠️ Nothing to upgrade: add extra Full Court time, or choose an earlier switch point."); return; }

    const bDate = b.booking_date?.split("T")[0];
    const startMins = convertToMins(b.start_time);
    const checkStart = startMins + after;
    const newEnd = startMins + newDur;

    if (newEnd > 23 * 60) { alert("⚠️ Upgrade Failed: The turf closes strictly at 11:00 PM."); return; }

    // The OTHER half must be free from the switch point until the new end
    const { data: existingBookings } = await supabase.from("bookings").select("*").eq("booking_date", bDate);
    const { data: existingBlocks } = await supabase.from("blocked_slots").select("*").eq("booking_date", bDate);
    const busy = [
      ...(existingBookings || []).filter((x: any) => x.id !== b.id),
      ...(existingBlocks || []),
    ];
    const isOverlapping = busy.some((item: any) => {
      const itemStart = convertToMins(item.start_time);
      const itemEnd = itemStart + (item.duration_minutes || 60);
      return checkStart < itemEnd && newEnd > itemStart;
    });
    if (isOverlapping) {
      alert("⚠️ Upgrade Failed: The other half of the court is booked or blocked during that time, so Full Court is not possible.");
      return;
    }

    if (!otpVerified) {
      const ok = confirm(
        `Upgrade "${b.customer_name}" to FULL COURT?\n\n` +
        `Extra amount to collect: ₹${amount}\n` +
        `New end time: ${getTimeRangeLabel(b.start_time, newDur).split(" to ")[1]}`
      );
      if (!ok) return;
      await triggerOtpProtection("upgrade_full");
      return;
    }

    const newTotal = (b.total_amount || 0) + amount;
    const newBalance = (b.balance_amount || 0) + amount;

    const { error } = await supabase
      .from("bookings")
      .update({
        duration_minutes: newDur,
        total_amount: newTotal,
        balance_amount: newBalance,
        booking_type: "Full Court",
        court_number: "Full Court",
        // extra money is now due, so the booking must show up as "to collect" again
        ...(amount > 0 ? { payment_completed: false } : {}),
      })
      .eq("id", b.id);

    if (error) { alert(error.message); return; }

    alert(`✅ Upgraded to Full Court. Extra ₹${amount} added — collect it with "Collect Payment". New total: ₹${newTotal}.`);
    setShowManageModal(false);
    setSelectedManageBooking(null);
    loadBookings();
  };

  // 1. Reschedule
  const handleRescheduleBooking = async (otpVerified = false) => {
    if (!selectedManageBooking || !rescheduleDate || !rescheduleTime) {
      alert("Please select both Date and Time for rescheduling.");
      return;
    }

    const { data: existingBookings } = await supabase.from("bookings").select("*").eq("booking_date", rescheduleDate);
    const { data: existingBlocks } = await supabase.from("blocked_slots").select("*").eq("booking_date", rescheduleDate);

    const selectedStart = convertToMins(rescheduleTime);
    const selectedEnd = selectedStart + Number(rescheduleDuration);

    const allBusyItems = [
      ...(existingBookings || []).filter((b: any) => b.id !== selectedManageBooking.id),
      ...(existingBlocks || [])
    ];

    const isOverlapping = allBusyItems.some((item) => {
      const itemStart = convertToMins(item.start_time);
      const itemEnd = itemStart + (item.duration_minutes || 60);
      const overlaps = selectedStart < itemEnd && selectedEnd > itemStart;
      if (!overlaps) return false;
      if (rescheduleCourt === "Full Court" || rescheduleCourt === "Both Courts") return true;
      if (item.booking_type === "Full Court" || item.court_number === "Full Court" || item.court_number === "Both Courts") return true;
      return item.court_number === rescheduleCourt;
    });

    if (isOverlapping) {
      alert("⚠️ The selected slot or court is already booked/blocked. Please select another time or court.");
      return;
    }

    if (!otpVerified) {
      await triggerOtpProtection("reschedule");
      return; // Stop execution here until OTP is verified
    }

    const originalDur = selectedManageBooking.duration_minutes || 60;
    const originalTotal = selectedManageBooking.total_amount || 0;
    const pricePerMin = originalTotal / originalDur;
    const newTotal = Math.round(pricePerMin * rescheduleDuration);
    const priceDiff = newTotal - originalTotal;
    const newBalance = (selectedManageBooking.balance_amount || 0) + priceDiff;

    const { error } = await supabase
      .from("bookings")
      .update({
        booking_date: rescheduleDate,
        start_time: rescheduleTime,
        duration_minutes: rescheduleDuration,
        court_number: rescheduleCourt,
        total_amount: newTotal,
        balance_amount: newBalance,
      })
      .eq("id", selectedManageBooking.id);

    if (error) { alert(error.message); return; }

    alert("✅ Booking Rescheduled Successfully with updated rates!");
    setShowManageModal(false);
    setSelectedManageBooking(null);
    loadBookings();
  };

  // 2. Extend Slot
  const checkAndExtendBooking = async (otpVerified = false) => {
    if (!selectedManageBooking) return;

    const bDate = selectedManageBooking.booking_date?.split("T")[0];
    const startMins = convertToMins(selectedManageBooking.start_time);
    const currentDur = selectedManageBooking.duration_minutes || 60;
    const extensionStart = startMins + currentDur;
    const extensionEnd = extensionStart + Number(extendMinutes);

    // Check overlap ONLY for the newly extended time, ignoring the past hour
    const checkStart = extensionStart; 
    const targetCourt = extendCourtSize ? "Full Court" : (selectedManageBooking.court_number || "Full Court");

    if (extensionEnd > 23 * 60) {
       alert("⚠️ Extension Failed: The turf closes strictly at 11:00 PM.");
       return;
    }

    const { data: existingBookings } = await supabase.from("bookings").select("*").eq("booking_date", bDate);
    const { data: existingBlocks } = await supabase.from("blocked_slots").select("*").eq("booking_date", bDate);

    const allBusyItems = [
      ...(existingBookings || []).filter((b: any) => b.id !== selectedManageBooking.id),
      ...(existingBlocks || [])
    ];

    const isOverlapping = allBusyItems.some((item) => {
      const itemStart = convertToMins(item.start_time);
      const itemEnd = itemStart + (item.duration_minutes || 60);
      const overlaps = checkStart < itemEnd && extensionEnd > itemStart;
      if (!overlaps) return false;
      
      if (targetCourt === "Full Court" || targetCourt === "Both Courts") return true;
      if (item.booking_type === "Full Court" || item.court_number === "Full Court" || item.court_number === "Both Courts") return true;
      return item.court_number === targetCourt;
    });

    if (isOverlapping) {
      alert("⚠️ Extension Failed: The target extended time slot is already booked/blocked.");
      return;
    }
    
    if (!otpVerified) {
      await triggerOtpProtection("extend");
      return; 
    }

    const currentTotal = selectedManageBooking.total_amount || 0;
    const currentBalance = selectedManageBooking.balance_amount || 0;
    
    // Math Fix: Keep the original paid time as-is, and ONLY charge the Full Court rate for the extra minutes added
    const pricePerMin = currentTotal / currentDur;
    const addedPrice = extendCourtSize 
      ? Math.round((pricePerMin * 2) * Number(extendMinutes)) 
      : Math.round(pricePerMin * Number(extendMinutes));
    
    const newDuration = currentDur + Number(extendMinutes);
    const newTotal = currentTotal + addedPrice;
    const newBalance = currentBalance + addedPrice;
    const newBookingType = extendCourtSize ? "Full Court" : selectedManageBooking.booking_type;
    const newCourtNumber = extendCourtSize ? "Full Court" : selectedManageBooking.court_number;

    const { error } = await supabase
      .from("bookings")
      .update({
        duration_minutes: newDuration,
        total_amount: newTotal,
        balance_amount: newBalance,
        booking_type: newBookingType,
        court_number: newCourtNumber
      })
      .eq("id", selectedManageBooking.id);

    if (error) { alert(error.message); return; }

    alert(`✅ Slot Extended! Duration: ${newDuration} mins, New Price: ₹${newTotal}.`);
    setShowManageModal(false);
    setSelectedManageBooking(null);
    loadBookings();
  };

  /* ========================================================================= */

  /* -------- DYNAMIC EXCEL EXPORT (FIXED MATH & DOUBLE COUNT) -------- */
  const exportToExcel = async () => {
    const { data: dbBookings, error: dbError } = await supabase
      .from("bookings")
      .select("*")
      .order("booking_date", { ascending: true })
      .order("start_time", { ascending: true });

    if (dbError) {
      alert("Failed to fetch full booking history for export.");
      return;
    }
    const fullBookings = dbBookings || [];

    const { data: dbStudents } = await supabase
      .from("students")
      .select(`*, student_payments(*), student_attendance(*)`)
      .order("name", { ascending: true });

    // Payment log (only exists after the staff SQL has been run; ignore errors)
    const { data: dbLog } = await supabase.from("payment_log").select("*").order("created_at", { ascending: false }).limit(5000);
    const who = await getCurrentStaff();

    try {
      await downloadMasterReport({
        bookings: fullBookings,
        students: dbStudents || [],
        paymentLog: dbLog || [],
        todayStr: getTodayStr(),
        exportedBy: who ? who.name : "Unknown",
        exportedByRole: who ? ROLE_LABEL[who.role] : "-",
        fixedFee: FIXED_COACHING_FEE,
        isNewStudent: (s: any) => { const j = new Date(s.created_at); const n = new Date(); return j.getMonth() === n.getMonth() && j.getFullYear() === n.getFullYear(); },
      });
    } catch (err: any) {
      console.error("Excel export failed:", err);
      alert("Excel export failed: " + (err?.message || err) + "\n\nMake sure the 'exceljs' package is installed (npm install exceljs).");
    }
  };

  const handleLogout = async () => {
    await supabase.auth.signOut({ scope: "local" });
    router.push("/staff");
  };

  // ⚡ FIX: Adjusted savePayment to properly accumulate cash/UPI on top of the original Razorpay advance
  const savePayment = async () => {
    if (!selectedBooking) return;
    const who = await requireStaff();
    if (!who) return;
    const balance = Number(selectedBooking.balance_amount || 0);
    
    let addCash = 0;
    let addUpi = 0;

    if (paymentType === "Full Cash") addCash = balance;
    if (paymentType === "Full UPI") addUpi = balance;
    if (paymentType === "Cash + UPI") {
      addCash = Number(cashAmount || 0);
      addUpi = Number(upiAmount || 0);
      if (addCash + addUpi !== balance) { 
        alert(`Cash + UPI must exactly equal the due balance of ₹${balance}`); 
        return; 
      }
    }

    const newCash = Number(selectedBooking.cash_received || 0) + addCash;
    const newUpi = Number(selectedBooking.upi_received || 0) + addUpi;

    // Smart payment method label update
    let finalMethod = selectedBooking.payment_method || "Cash + UPI";
    if (selectedBooking.payment_method === "UPI" && paymentType === "Full Cash") finalMethod = "Cash + UPI";
    else if (selectedBooking.payment_method === "Cash" && paymentType === "Full UPI") finalMethod = "Cash + UPI";
    else if (paymentType === "Cash + UPI") finalMethod = "Cash + UPI";
    else if (!selectedBooking.payment_method) finalMethod = paymentType;

    const { error } = await supabase
      .from("bookings")
      .update({
        cash_received: newCash,
        upi_received: newUpi,
        payment_method: finalMethod,
        payment_completed: true,
        balance_amount: 0,
        collected_by: who.name, collected_by_role: who.role, collected_at: new Date().toISOString(),
        payment_date: getTodayStr(), 
      })
      .eq("id", selectedBooking.id);
      
    if (error) { alert(error.message); return; }

    await logPayment({ staff: who, kind: "booking_balance", amount: balance, method: finalMethod, bookingId: selectedBooking.id, note: `${selectedBooking.customer_name} · ${selectedBooking.booking_date?.split("T")[0]}` });
    alert("✅ Payment Collected & Saved Successfully");
    setShowPaymentModal(false);
    setCashAmount("");
    setUpiAmount("");
    loadBookings();
  };

  const resetPayment = async (booking: any) => {
    const confirmed = confirm("Reset this payment? The advance will remain untouched, but the remaining balance will be marked as DUE again.");
    if (!confirmed) return;
    const who = await requireStaff();
    if (!who) return;
    
    // Maintain the fixed ₹200 advance (or whatever it is in DB), only restore the pending balance
    const originalBalance = (booking.total_amount || 0) - (booking.advance_amount || 0);
    
    const { error = null } = await supabase
      .from("bookings")
      .update({
        cash_received: 0,
        upi_received: booking.advance_amount || 0, // Preserve the original Razorpay advance in the UPI vault
        payment_method: booking.advance_amount > 0 ? "UPI" : null,
        payment_completed: false,
        balance_amount: originalBalance, 
        payment_date: null,
        collected_by: null,
        collected_by_role: null,
        collected_at: null,
      })
      .eq("id", booking.id);
      
    if (error) { alert(error.message); return; }

    await logPayment({ staff: who, kind: "booking_reset", amount: Number(booking.total_amount || 0) - Number(booking.balance_amount || 0) - Number(booking.advance_amount || 0), bookingId: booking.id, note: `Payment reset for ${booking.customer_name}` });
    alert("✅ Payment Reset Successfully");
    loadBookings();
  };

  /* -------- HELPER: AUTO-HIDE PAST COMPLETED BOOKINGS -------- */
  const isBookingCompletedAndPassed = (booking: any) => {
    // Keep pending dues visible always
    if (Number(booking.balance_amount || 0) > 0) return false;
    
    const bDate = booking.booking_date?.split("T")[0];
    const todayStr = getTodayStr();
    
    if (!bDate) return false;
    if (bDate < todayStr) return true;
    if (bDate > todayStr) return false;

    // If it's today, check if end time has passed
    const now = new Date();
    const istTimeStr = now.toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour12: false });
    const [currentHours, currentMins] = istTimeStr.split(":").map(Number);
    const currentMinutes = currentHours * 60 + currentMins;

    // Safe extraction of 24-hour time saved in Supabase
    const timeParts = (booking.start_time || "").trim().split(" ");
    if (!timeParts[0]) return false;

    const [hStr, mStr] = timeParts[0].split(":");
    let h = Number(hStr);
    const m = parseInt(mStr || "0", 10);

    // Handle legacy AM/PM format if it exists
    if (timeParts[1]) {
      const ampm = timeParts[1].toUpperCase();
      if (ampm === "PM" && h !== 12) h += 12;
      if (ampm === "AM" && h === 12) h = 0;
    }

    const durationMins = Number(booking.duration_minutes || 60);
    const endMinutes = (h * 60 + m) + durationMins;
    
    return endMinutes <= currentMinutes;
  };

  const filteredBookings = bookings
    .filter((booking) => {
      // 1. Check Date Filter Logic
      if (filterDate) {
        // If a specific date is selected, respect it strictly
        if (booking.booking_date?.split("T")[0] !== filterDate) return false;
      } else {
        // DEFAULT VIEW: Auto-hide fully paid bookings if their time has passed
        if (isBookingCompletedAndPassed(booking)) return false;
      }
      
      // 2. Apply Search Terms
      const search = searchTerm.toLowerCase().trim();
      if (!search) return true;
      return (
        booking.customer_name?.toLowerCase().includes(search) ||
        booking.phone?.toLowerCase().includes(search) ||
        booking.email?.toLowerCase().includes(search) || 
        booking.booking_date?.toLowerCase().includes(search) ||
        booking.booking_reference?.toLowerCase().includes(search) ||
        booking.id?.toString().includes(search) 
      );
    })
    .sort((a, b) => {
      const search = searchTerm.trim();
      if (!search) return 0;
      
      const aIsExactId = a.id?.toString() === search;
      const bIsExactId = b.id?.toString() === search;
      
      if (aIsExactId && !bIsExactId) return -1;
      if (!aIsExactId && bIsExactId) return 1;
      
      return 0; 
    });

  const filteredAcademyStudents = useMemo(() => {
    const q = academySearch.trim().toLowerCase();
    return academyStudents.filter(s =>
      s.batch === rosterTab &&
      (!q ||
        s.name?.toLowerCase().includes(q) ||
        s.phone?.includes(q) ||
        s.email?.toLowerCase().includes(q))
    );
  }, [academyStudents, rosterTab, academySearch]);

  // 📊 Per-batch strength (students, fees paid/due, ₹ collected, present today) for the selected fee month
  const academyStats = useMemo(() => {
    const today = getTodayStr();
    const calc = (batch: BatchTabType) => {
      const list = academyStudents.filter(s => s.batch === batch);
      const paid = list.filter(s => s.payment_status === "settled").length;
      const present = list.filter(s =>
        s.student_attendance?.some((a: any) => a.date === today && a.status === "Present")
      ).length;
      const collected = list.reduce(
        (sum: number, s: any) => sum + (s.payment_status === "settled" ? Number(s.amount_paid || 0) : 0), 0
      );
      return { total: list.length, paid, due: list.filter(isDue).length, present, collected };
    };
    return { morning: calc("Morning Batch"), evening: calc("Evening Batch") };
  }, [academyStudents]);

  // 🔢 Serial numbers: 1, 2, 3... separately for Morning and Evening batch
  const academySerials = useMemo(() => {
    const map: Record<string, number> = {};
    (["Morning Batch", "Evening Batch"] as BatchTabType[]).forEach((batch) => {
      academyStudents
        .filter((st) => st.batch === batch)
        .forEach((st, i) => { map[st.id] = i + 1; });
    });
    return map;
  }, [academyStudents]);

  // 🧾 Payment-history sheet data (read-only: payments can only be added, never undone here)
  const historyStudent = historyStudentId ? academyStudents.find((st) => st.id === historyStudentId) : null;
  const historyRows: { ym: string; rec: any }[] = (() => {
    if (!historyStudent) return [];
    const payments: any[] = historyStudent.student_payments || [];
    const joinYm = istMonthOfTimestamp(historyStudent.created_at) || currentMonthYear;
    const rawEarliest = [joinYm, ...payments.map((p: any) => p.month_year)].filter(Boolean).sort()[0];
    const earliest = rawEarliest < COACHING_START_MONTH ? COACHING_START_MONTH : rawEarliest;
    const rows: { ym: string; rec: any }[] = [];
    for (let ym = currentMonthYear; ym >= earliest && rows.length < 60; ym = shiftMonth(ym, -1)) {
      rows.push({ ym, rec: payments.find((p: any) => p.month_year === ym) });
    }
    return rows;
  })();
  const historyPaidCount = historyRows.filter((r) => r.rec && r.rec.status === "settled").length;
  const historyDueCount = historyRows.filter((r) => r.rec?.status !== "settled" && r.rec?.status !== "not_enrolled").length;
  const historyTotalPaid = historyRows.reduce(
    (sum, r) => sum + (r.rec && r.rec.status === "settled" ? Number(r.rec.amount_paid || 0) : 0), 0
  );

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 font-sans tracking-tight antialiased relative w-full overflow-x-hidden selection:bg-lime-400 selection:text-black">
      <BackLogoutGuard onLogout={handleLogout} />

      {/* Animated Background */}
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

      <div className="relative z-10 max-w-[1600px] mx-auto p-4 sm:p-6 md:p-10">

        {/* ---------- Header ---------- */}
        <motion.div
          variants={stagger}
          initial="hidden"
          animate="show"
          className="flex flex-col md:flex-row items-start md:items-end justify-between gap-4 pb-6 mb-8 border-b border-neutral-900"
        >
          <motion.div variants={fadeUp}>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-900/80 backdrop-blur border border-neutral-800 text-[10px] font-mono uppercase tracking-widest text-lime-400 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-pulse" />
              // Control Center Tower
            </div>
            <h1 className="text-3xl sm:text-5xl font-black uppercase tracking-tighter text-white leading-none">
              <span className="bg-clip-text text-transparent bg-gradient-to-b from-white via-white to-neutral-400">
                SMES Sub-Admin Panel
              </span>
            </h1>
            <p className="text-neutral-400 text-sm mt-2 font-mono">
              Live control · Real-time sync · <span className="text-lime-400">{currentMonthLabel}</span>
            </p>
            {staff && (
              <p className="text-[11px] font-mono text-neutral-500 mt-1">
                👤 Signed in as <span className="text-white font-bold">{staff.name}</span> · {ROLE_LABEL[staff.role]}
              </p>
            )}
          </motion.div>

          <motion.button
            variants={fadeUp}
            whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(239,68,68,0.25)" }}
            whileTap={{ scale: 0.97 }}
            onClick={handleLogout}
            className="bg-neutral-900 hover:bg-red-950 border border-neutral-800 hover:border-red-900 text-neutral-300 hover:text-white px-6 py-4 font-mono text-xs uppercase tracking-widest font-black transition-colors flex items-center gap-2"
          >
            🚪 End Session
          </motion.button>
        </motion.div>

        {/* ---------- Stat Cards ---------- */}
        <motion.div
          variants={stagger}
          initial="hidden"
          animate="show"
          className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 sm:gap-4 mb-10"
        >
          {dashboardStats.map((s) => (
            <motion.div
              key={s.label}
              variants={fadeUp}
              whileHover={{ y: -3, borderColor: "rgba(163,230,53,0.4)" }}
              className="border border-neutral-900 bg-neutral-900/30 backdrop-blur p-4 transition-colors"
            >
              <span className="text-[10px] font-mono text-neutral-600 block mb-2">{s.tag} //</span>
              <p className="text-[10px] font-mono uppercase tracking-widest text-neutral-400">
                {s.label}
              </p>
              <AnimatePresence mode="wait">
                <motion.div
                  key={String(s.value)}
                  initial={{ opacity: 0, y: -6, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.9 }}
                  transition={{ duration: 0.25, ease: easeOut }}
                  className={`text-2xl font-black mt-1 ${s.accent}`}
                >
                  {s.value}
                </motion.div>
              </AnimatePresence>
            </motion.div>
          ))}
        </motion.div>

        {/* ---------- Toolbar ---------- */}
        <motion.div
          variants={fadeUp}
          initial="hidden"
          animate="show"
          className="flex flex-col md:flex-row items-stretch justify-between gap-4 mb-6"
        >
          <div className="w-full md:w-96 relative">
            <input
              type="text"
              placeholder="🔍 Filter by ID, name, email, phone..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full p-4 bg-neutral-900/60 text-white border border-neutral-800 focus:border-lime-400 outline-none placeholder:text-neutral-600 text-sm font-mono transition-colors"
            />
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 md:flex md:items-center">
            <motion.button
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              className="bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-mono text-xs uppercase tracking-widest px-5 py-4 font-black transition-colors"
              onClick={() => {
                setShowManageSlots(true);
                setSlotDate(getTodayStr()); 
              }}
            >
              ⚙️ Manage Slots
            </motion.button>

            <motion.button
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              className={`font-mono text-xs uppercase tracking-widest px-5 py-4 font-black transition-colors ${showCoachingPanel ? 'bg-lime-400 text-black' : 'bg-blue-600 hover:bg-blue-500 text-white'}`}
              onClick={() => {
                const nextState = !showCoachingPanel;
                setShowCoachingPanel(nextState);
                if (nextState) setAcademyTab("existing");
              }}
            >
              ⚽ Football Coaching
            </motion.button>

            <motion.button
              whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.35)" }}
              whileTap={{ scale: 0.97 }}
              onClick={exportToExcel}
              className="bg-lime-400 hover:bg-lime-300 text-black font-mono text-xs uppercase tracking-widest px-5 py-4 font-black transition-colors"
            >
              📊 Export Excel
            </motion.button>
          </div>
        </motion.div>

        {/* ---------- Football Coaching Panel ---------- */}
        <AnimatePresence>
          {showCoachingPanel && (
            <motion.div
              initial={{ opacity: 0, y: -12, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -12, height: 0 }}
              transition={{ duration: 0.35, ease: easeOut }}
              className="overflow-hidden mb-8"
            >
              <div className="px-5 sm:px-6 pt-4 pb-0 border border-b-0 border-neutral-900 bg-neutral-900/30 backdrop-blur">
                {/* New student requests (from the public registration link) */}
                <StudentApplications role="subadmin" onAccepted={loadAcademyData} />
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 p-5 sm:p-6 border border-neutral-900 bg-neutral-900/30 backdrop-blur">

                {/* Form Column */}
                <div className="lg:col-span-1 border border-neutral-900 bg-neutral-900/50 p-5 space-y-4 h-fit">
                  <div>
                    <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block mb-1">
                      A1 — Coaching Ledger
                    </span>
                    <h2 className="text-lg font-black uppercase text-white">Academy Actions</h2>
                  </div>

                  {/* Fee month picker — settle any month (add only) */}
                  <div className="space-y-2">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">Fee Month</span>
                    <div className="flex items-stretch gap-2">
                      <button
                        type="button"
                        aria-label="Previous month"
                        disabled={feeMonth <= COACHING_START_MONTH}
                        onClick={() => setFeeMonth(shiftMonth(feeMonth, -1))}
                        className="w-12 min-h-[48px] shrink-0 flex items-center justify-center bg-neutral-950 border border-neutral-800 text-lime-400 text-2xl active:bg-neutral-900 disabled:opacity-30"
                      >
                        ‹
                      </button>
                      <select
                        value={feeMonth}
                        onChange={(e) => setFeeMonth(e.target.value)}
                        className="flex-1 min-h-[48px] bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-center text-xs font-black uppercase tracking-wide text-white"
                      >
                        {feeMonthOptions.map((ym) => (
                          <option key={ym} value={ym}>
                            {monthLabelOf(ym)}{ym === currentMonthYear ? " (Current)" : ""}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        aria-label="Next month"
                        disabled={feeMonth >= currentMonthYear}
                        onClick={() => setFeeMonth(shiftMonth(feeMonth, 1))}
                        className="w-12 min-h-[48px] shrink-0 flex items-center justify-center bg-neutral-950 border border-neutral-800 text-lime-400 text-2xl active:bg-neutral-900 disabled:opacity-30"
                      >
                        ›
                      </button>
                    </div>
                    {feeMonth !== currentMonthYear && (
                      <div className="flex items-center justify-between gap-2 p-2.5 bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-300">
                        <span>📅 Viewing {feeMonthLabel}</span>
                        <button
                          type="button"
                          onClick={() => setFeeMonth(currentMonthYear)}
                          className="px-2.5 py-1.5 border border-amber-500/40 font-black uppercase shrink-0"
                        >
                          Current
                        </button>
                      </div>
                    )}
                  </div>

                  <LayoutGroup>
                    <div className="grid grid-cols-2 gap-2 p-1.5 border border-neutral-800 bg-neutral-950">
                      {[
                        { id: "existing", label: "🔄 Log Old Fee" },
                        { id: "new", label: "👶 Enroll" },
                      ].map((t) => (
                        <motion.button
                          key={t.id}
                          whileTap={{ scale: 0.97 }}
                          onClick={() => setAcademyTab(t.id as any)}
                          className={`relative py-2.5 text-[10px] font-mono uppercase tracking-widest transition-colors ${
                            academyTab === t.id ? "text-black font-black" : "text-neutral-500 hover:text-white"
                          }`}
                        >
                          {academyTab === t.id && (
                            <motion.span
                              layoutId="academy-tab-highlight"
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
                    {academyTab === "new" ? (
                      <motion.form
                        key="new-form"
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 8 }}
                        onSubmit={handleAdminEnrollStudent}
                        className="space-y-3"
                      >
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Student Name</label>
                          <input
                            type="text"
                            placeholder="Enter player name"
                            value={adminNewStudentName}
                            onChange={(e) => setAdminNewStudentName(e.target.value)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Phone (10 Digits)</label>
                          <input
                            type="text"
                            placeholder="10-digit number"
                            value={adminNewStudentPhone}
                            onChange={(e) => {
                              const numericValue = e.target.value.replace(/\D/g, "");
                              if (numericValue.length <= 10) setAdminNewStudentPhone(numericValue);
                            }}
                            maxLength={10}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono font-medium transition-colors text-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Date of Birth</label>
                          <input
                            type="date"
                            value={adminNewStudentDOB}
                            onChange={(e) => setAdminNewStudentDOB(e.target.value)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white"
                            style={{ colorScheme: "dark" }}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Email ID</label>
                          <input
                            type="email"
                            placeholder="example@email.com"
                            value={adminNewStudentEmail}
                            onChange={(e) => setAdminNewStudentEmail(e.target.value)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Assign Batch</label>
                          <select
                            value={adminNewStudentBatch}
                            onChange={(e) => setAdminNewStudentBatch(e.target.value as BatchTabType)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white appearance-none"
                          >
                            <option value="Morning Batch">Morning Batch</option>
                            <option value="Evening Batch">Evening Batch</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Payment Method</label>
                          <select
                            value={adminNewStudentMethod}
                            onChange={(e) => setAdminNewStudentMethod(e.target.value)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white appearance-none"
                          >
                            <option value="UPI">UPI</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                        <label className="flex items-start gap-3 p-3 bg-sky-500/10 border border-sky-500/30 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={adminNewStudentStartNext}
                            onChange={(e) => setAdminNewStudentStartNext(e.target.checked)}
                            className="mt-0.5 w-5 h-5 accent-sky-400"
                          />
                          <span className="text-[11px] font-mono text-sky-200 leading-relaxed">
                            ⏭️ Start from next month ({nextMonthLabel(currentMonthYear)}) — joins now, no fee this month.
                          </span>
                        </label>
                        {adminNewStudentStartNext ? null : isHalfFeeEligible ? (
                          <div className="space-y-2.5 p-3 bg-amber-500/10 border border-amber-500/30">
                            <p className="text-[11px] font-mono text-amber-200 leading-relaxed">
                              📅 Joining after the 12th: you can collect half the fee for this first month. From next month it is the full fee.
                            </p>
                            <div className="grid grid-cols-2 gap-2">
                              {([
                                { id: "full", label: "Full Fee", amt: FIXED_COACHING_FEE },
                                { id: "half", label: "Half Fee", amt: HALF_COACHING_FEE },
                              ] as const).map((o) => (
                                <button
                                  key={o.id}
                                  type="button"
                                  onClick={() => setAdminNewStudentFeeType(o.id)}
                                  className={`min-h-[56px] border font-mono font-black uppercase transition-colors ${
                                    adminNewStudentFeeType === o.id
                                      ? "bg-lime-400 text-black border-lime-400"
                                      : "bg-neutral-950 text-neutral-300 border-neutral-700"
                                  }`}
                                >
                                  <span className="block text-[10px] tracking-widest">{o.label}</span>
                                  <span className="block text-base">₹{o.amt.toLocaleString("en-IN")}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="p-3 bg-neutral-950 border border-neutral-800 text-xs font-mono font-black text-lime-400">
                            Fixed Fee Rate: ₹2,500
                          </div>
                        )}
                        <motion.button
                          whileHover={{ y: -2, boxShadow: "0 10px 25px rgba(163,230,53,0.3)" }}
                          whileTap={{ scale: 0.97 }}
                          type="submit"
                          className="w-full bg-lime-400 hover:bg-lime-300 text-black font-mono font-black py-4 text-xs uppercase tracking-widest transition-colors"
                        >
                          {adminNewStudentStartNext ? `Enroll · Starts ${nextMonthLabel(currentMonthYear)}` : `Enroll & Mark Paid · ₹${enrollFee.toLocaleString("en-IN")}`}
                        </motion.button>
                      </motion.form>
                    ) : (
                      <motion.form
                        key="existing-form"
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: 8 }}
                        onSubmit={handleAdminOldPayment}
                        className="space-y-3"
                      >
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Select Due Student · {feeMonthLabel}</label>
                          <select
                            value={adminSelectedStudentId}
                            onChange={(e) => { setAdminSelectedStudentId(e.target.value); setAdminExistingFeeType("full"); }}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white"
                          >
                            <option value="">-- Select Due Student --</option>
                            {academyStudents.filter(isDue).map(s => (
                              <option key={s.id} value={s.id}>{s.name} ({s.phone})</option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-mono uppercase text-neutral-400">Payment Method</label>
                          <select
                            value={adminExistingMethod}
                            onChange={(e) => setAdminExistingMethod(e.target.value)}
                            className="w-full p-3.5 bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors text-white"
                          >
                            <option value="UPI">UPI</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                        {(() => {
                          const sel = academyStudents.find((x) => x.id === adminSelectedStudentId);
                          if (sel && halfFeeAllowed(sel, feeMonth)) {
                            return (
                              <div className="space-y-2.5 p-3 bg-amber-500/10 border border-amber-500/30">
                                <p className="text-[11px] font-mono text-amber-200 leading-relaxed">
                                  📅 {sel.name} joined on {fmtAddedOn(sel.created_at)} (after the 12th). Choose full or half fee for this month.
                                </p>
                                <div className="grid grid-cols-2 gap-2">
                                  {([
                                    { id: "full", label: "Full Fee", amt: FIXED_COACHING_FEE },
                                    { id: "half", label: "Half Fee", amt: HALF_COACHING_FEE },
                                  ] as const).map((o) => (
                                    <button
                                      key={o.id}
                                      type="button"
                                      onClick={() => setAdminExistingFeeType(o.id)}
                                      className={`min-h-[56px] border font-mono font-black uppercase transition-colors ${
                                        adminExistingFeeType === o.id
                                          ? "bg-lime-400 text-black border-lime-400"
                                          : "bg-neutral-950 text-neutral-300 border-neutral-700"
                                      }`}
                                    >
                                      <span className="block text-[10px] tracking-widest">{o.label}</span>
                                      <span className="block text-base">₹{o.amt.toLocaleString("en-IN")}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div className="p-3 bg-neutral-950 border border-neutral-800 text-xs font-mono font-black text-lime-400">
                              Enforced Rate: ₹2,500
                            </div>
                          );
                        })()}
                        <motion.button
                          whileHover={{ y: -2, boxShadow: "0 10px 25px rgba(217,70,239,0.3)" }}
                          whileTap={{ scale: 0.97 }}
                          type="submit"
                          className="w-full bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-mono font-black py-4 text-xs uppercase tracking-widest transition-colors"
                        >
                          Settle {feeMonthLabel}
                        </motion.button>
                      </motion.form>
                    )}
                  </AnimatePresence>
                </div>

                {/* Roster Column — Football Academy (tap to open batches & roster) */}
                <div className="lg:col-span-2 space-y-3 sm:space-y-4">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setShowAcademyRoster((v) => !v)}
                    aria-expanded={showAcademyRoster}
                    className={`w-full text-left p-4 border transition-colors relative overflow-hidden ${
                      showAcademyRoster
                        ? "bg-lime-400/10 border-lime-400/60 shadow-[0_0_24px_rgba(163,230,53,0.12)]"
                        : "bg-neutral-950 border-neutral-800 hover:border-lime-400/40"
                    }`}
                  >
                    {showAcademyRoster && <span className="absolute top-0 inset-x-0 h-0.5 bg-lime-400" />}
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 shrink-0 rounded-full bg-lime-400/10 border border-lime-400/40 flex items-center justify-center text-2xl">
                        ⚽
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">A2 — Academy</span>
                        <h3 className="text-base font-black uppercase text-white leading-tight">Football Academy</h3>
                        <p className="text-[11px] font-mono text-neutral-400 mt-0.5">
                          {showAcademyRoster ? "Tap to close" : "Tap to view batches & roster"}
                        </p>
                      </div>
                      <motion.span
                        animate={{ rotate: showAcademyRoster ? 180 : 0 }}
                        className="text-lime-400 text-xl shrink-0 leading-none"
                      >
                        ▾
                      </motion.span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-mono font-black uppercase">
                      <span className="px-2 py-1 bg-neutral-900 border border-neutral-800 text-neutral-200">🌅 Morning {academyStats.morning.total}</span>
                      <span className="px-2 py-1 bg-neutral-900 border border-neutral-800 text-neutral-200">🌙 Evening {academyStats.evening.total}</span>
                      {academyStats.morning.due + academyStats.evening.due > 0 && (
                        <span className="px-2 py-1 bg-red-500/10 border border-red-500/30 text-red-400">
                          ⚠️ {academyStats.morning.due + academyStats.evening.due} due
                        </span>
                      )}
                    </div>
                  </motion.button>

                  <AnimatePresence initial={false}>
                    {showAcademyRoster && (
                      <motion.div
                        key="academy-open"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.3, ease: easeOut }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-3 sm:space-y-4">
                          {/* Batch Strength Cards (tap to open that batch) */}
                          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                            {([
                              { id: "Morning Batch", icon: "🌅", label: "Morning", stats: academyStats.morning },
                              { id: "Evening Batch", icon: "🌙", label: "Evening", stats: academyStats.evening },
                            ] as const).map((b) => {
                              const active = rosterTab === b.id;
                              return (
                                <motion.button
                                  key={b.id}
                                  type="button"
                                  whileTap={{ scale: 0.97 }}
                                  onClick={() => setRosterTab(b.id)}
                                  className={`relative text-left p-3.5 sm:p-4 border transition-colors overflow-hidden ${
                                    active
                                      ? "bg-lime-400/10 border-lime-400/60 shadow-[0_0_24px_rgba(163,230,53,0.12)]"
                                      : "bg-neutral-950 border-neutral-800 hover:border-neutral-600"
                                  }`}
                                >
                                  {active && <span className="absolute top-0 inset-x-0 h-0.5 bg-lime-400" />}
                                  <div className="flex items-center justify-between">
                                    <span className="text-[10px] sm:text-[11px] font-mono uppercase tracking-widest text-neutral-400 font-black">
                                      {b.icon} {b.label}
                                    </span>
                                    {active && <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-pulse" />}
                                  </div>
                                  <div className="flex items-baseline gap-1.5 mt-2">
                                    <span className={`text-4xl sm:text-5xl font-black leading-none ${active ? "text-lime-400" : "text-white"}`}>
                                      {b.stats.total}
                                    </span>
                                    <span className="text-[10px] font-mono uppercase text-neutral-500">
                                      {b.stats.total === 1 ? "student" : "students"}
                                    </span>
                                  </div>
                                  <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] font-mono">
                                    <span className="text-lime-400">✅ {b.stats.paid} paid</span>
                                    <span className={b.stats.due > 0 ? "text-red-400" : "text-neutral-600"}>⚠️ {b.stats.due} due</span>
                                  </div>
                                </motion.button>
                              );
                            })}
                          </div>

                          {/* Overall strip */}
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                            <div className="p-2.5 bg-neutral-950 border border-neutral-900">
                              <span className="block text-lg sm:text-xl font-black text-white leading-none">{academyStats.morning.total + academyStats.evening.total}</span>
                              <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Total</span>
                            </div>
                            <div className="p-2.5 bg-neutral-950 border border-neutral-900">
                              <span className="block text-lg sm:text-xl font-black text-lime-400 leading-none">{academyStats.morning.paid + academyStats.evening.paid}</span>
                              <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Fees Paid</span>
                            </div>
                            <div className="p-2.5 bg-neutral-950 border border-neutral-900">
                              <span className="block text-lg sm:text-xl font-black text-red-400 leading-none">{academyStats.morning.due + academyStats.evening.due}</span>
                              <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Fees Due</span>
                            </div>
                            <div className="p-2.5 bg-neutral-950 border border-neutral-900">
                              <span className="block text-lg sm:text-xl font-black text-emerald-400 leading-none">₹{(academyStats.morning.collected + academyStats.evening.collected).toLocaleString("en-IN")}</span>
                              <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500 mt-1">Collected</span>
                            </div>
                          </div>

                {/* Roster */}
                <div className="border border-neutral-900 bg-neutral-900/30 overflow-hidden flex flex-col">
                  <div className="p-4 border-b border-neutral-900 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div>
                      <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block">
                        A2 — Master Roster
                      </span>
                      <h2 className="text-sm font-black uppercase text-white mt-0.5">
                        Academy Coaching Roster · <span className="text-lime-400">{feeMonthLabel}</span>
                      </h2>
                    </div>
                    
                    <motion.button
                      whileHover={{ y: -2, boxShadow: "0 8px 25px rgba(239,68,68,0.25)" }}
                      whileTap={{ scale: 0.97 }}
                      onClick={sendEmailReminders}
                      disabled={isSendingEmails}
                      className={`bg-neutral-900 border border-neutral-800 text-red-400 hover:bg-red-950 hover:border-red-900 hover:text-white font-mono text-[10px] uppercase tracking-widest px-4 py-2.5 font-black transition-colors flex items-center gap-2 ${isSendingEmails ? "opacity-50 cursor-not-allowed" : ""}`}
                    >
                      {isSendingEmails ? "⏳ Dispatching..." : "📧 Email Due Reminders"}
                    </motion.button>

                    <motion.button
                      whileHover={{ y: -2, boxShadow: "0 8px 25px rgba(163,230,53,0.25)" }}
                      whileTap={{ scale: 0.97 }}
                      onClick={sendWhatsAppFeeReminders}
                      disabled={isSendingFeeWA}
                      className={`bg-neutral-900 border border-neutral-800 text-lime-400 hover:bg-lime-950 hover:border-lime-900 hover:text-white font-mono text-[10px] uppercase tracking-widest px-4 py-2.5 font-black transition-colors flex items-center gap-2 ${isSendingFeeWA ? "opacity-50 cursor-not-allowed" : ""}`}
                    >
                      {isSendingFeeWA ? "⏳ Sending..." : "💬 WhatsApp Due Reminders"}
                    </motion.button>
                  </div>

                  {/* Animated Batch Tabs */}
                  <LayoutGroup id="subadmin-roster-tabs">
                    <div className="grid grid-cols-2 gap-2 p-3 border-b border-neutral-900 bg-neutral-900/50 backdrop-blur">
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
                              layoutId="subadmin-roster-tab-highlight"
                              className="absolute inset-0 bg-lime-400 -z-0"
                              transition={{ type: "spring", stiffness: 350, damping: 30 }}
                            />
                          )}
                          <span className="relative z-10">{t.label}</span>
                        </motion.button>
                      ))}
                    </div>
                  </LayoutGroup>

                  {/* Search students */}
                  <div className="p-3 border-b border-neutral-900 bg-neutral-900/30">
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="search"
                        placeholder="🔍 Search name, phone or email"
                        value={academySearch}
                        onChange={(e) => setAcademySearch(e.target.value)}
                        className="w-full min-h-[48px] bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none px-3 pr-11 text-sm text-white font-mono placeholder:text-neutral-600"
                      />
                      {academySearch && (
                        <button
                          type="button"
                          aria-label="Clear search"
                          onClick={() => setAcademySearch("")}
                          className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-neutral-400 hover:text-white"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    {academySearch && (
                      <p className="text-[10px] font-mono text-neutral-500 mt-1.5">
                        {filteredAcademyStudents.length} found in {rosterTab}
                      </p>
                    )}
                  </div>

                  {/* Empty state */}
                  {filteredAcademyStudents.length === 0 && (
                    <div className="py-10 px-4 text-center space-y-2">
                      <span className="text-3xl block">⚽</span>
                      <p className="text-xs font-mono font-black uppercase tracking-widest text-neutral-400">
                        {academySearch ? "No students match your search" : `No students in ${rosterTab}`}
                      </p>
                    </div>
                  )}

                  {/* Mobile View */}
                  <div className="block sm:hidden max-h-[380px] overflow-y-auto p-3 space-y-3">
                    {filteredAcademyStudents.map((s) => {
                      const isUnpaid = isDue(s);
                      const todayAtt = s.student_attendance?.find((a: any) => a.date === getTodayStr());
                      const isPresent = todayAtt?.status === "Present";
                      const isAbsent = todayAtt?.status === "Absent";

                      return (
                        <motion.div
                          key={s.id}
                          layout
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          className={`p-4 border transition-colors space-y-3 ${
                            isUnpaid ? 'bg-red-500/[0.06] border-red-500/20' : 'bg-lime-400/[0.05] border-neutral-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-10 h-10 shrink-0 rounded-full flex items-center justify-center font-black text-base border ${
                                isUnpaid ? "bg-red-500/10 border-red-500/40 text-red-400" : "bg-lime-400/10 border-lime-400/40 text-lime-400"
                              }`}>
                                {academySerials[s.id] ?? "-"}
                              </div>
                              <div className="min-w-0">
                                <h4 className="text-sm font-black text-white truncate">{s.name}</h4>
                                <p className="text-[10px] font-mono text-neutral-500 mt-0.5">
                                  DOB: {s.dob ? new Date(s.dob).toLocaleDateString("en-GB") : "-"}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setHistoryStudentId(s.id)}
                              className="px-2.5 py-1 text-[10px] font-mono uppercase bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-lime-400 transition-colors shrink-0"
                            >
                              🧾 History
                            </button>
                          </div>
{(isUnpaid || (s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD)) && (
<button
type="button"
onClick={() => ((s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD) ? resumeStudentMonth : pauseStudentMonth)(s, feeMonth, loadAcademyData)}
className="w-full h-10 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
{(s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD) ? "▶️ Resume" : "⏸️ Pause"}
</button>
)}
                          <div className="grid grid-cols-2 gap-2 text-[11px] bg-neutral-950/60 p-2.5 border border-neutral-900 font-mono">
                            <div>
                              <span className="block text-[9px] uppercase tracking-widest text-neutral-500 font-black mb-0.5">Contact</span>
                              <span className="text-neutral-300">{s.phone}</span>
                            </div>
                            <div className="truncate">
                              <span className="block text-[9px] uppercase tracking-widest text-neutral-500 font-black mb-0.5">Email</span>
                              <span className="text-neutral-300 truncate block">{s.email || "-"}</span>
                            </div>
                          </div>
                          <div className="flex items-center justify-between pt-1 border-t border-neutral-900">
                            <span className="text-[10px] font-mono text-neutral-500 uppercase tracking-widest font-black">Month Fee</span>
                            {isUnpaid ? (
                              <motion.span
                                animate={{ opacity: [1, 0.55, 1] }}
                                transition={{ duration: 2, repeat: Infinity }}
                                className="px-2.5 py-1 text-[10px] font-mono uppercase bg-red-500/15 border border-red-500/40 text-red-400 font-black"
                              >
                                ⚠️ Unpaid
                              </motion.span>
                            ) : (
                              <span className="px-2.5 py-1 text-[10px] font-mono uppercase bg-lime-400/10 border border-lime-400/30 text-lime-400 font-black">
                                {s.payment_status === "not_enrolled" ? (s.payment_method === PAUSED_METHOD ? "⏸️ Paused" : "Joined later") : `✅ Paid ₹${Number(s.amount_paid || 0).toLocaleString("en-IN")}${Number(s.amount_paid || 0) < FIXED_COACHING_FEE ? " (half)" : ""} · ${s.payment_method}${s.collected_by ? ` · by ${s.collected_by}` : ""}`}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between pt-1 border-t border-neutral-900 mt-2">
                            <span className="text-[10px] font-mono text-neutral-500 uppercase tracking-widest font-black">Attendance</span>
                            <div className="flex items-center gap-2">
                              <button 
                                onClick={() => markAttendance(s.id, "Present")}
                                className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                  isPresent ? 'bg-lime-500 text-black border-lime-500 shadow-[0_0_15px_rgba(132,204,22,0.5)] scale-110' : 'bg-lime-500/10 text-lime-500 border-lime-500/30 hover:bg-lime-500/30'
                                }`}
                              >P</button>
                              <button 
                                onClick={() => markAttendance(s.id, "Absent")}
                                className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                  isAbsent ? 'bg-red-600 text-white border-red-600 shadow-[0_0_15px_rgba(220,38,38,0.6)] scale-110' : 'bg-red-500/10 text-red-500 border-red-500/30 hover:bg-red-500/30'
                                }`}
                              >A</button>
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>

                  {/* Desktop View */}
                  <div className="hidden sm:block overflow-x-auto max-h-[420px] overflow-y-auto">
                    <table className="w-full text-left border-collapse min-w-[520px]">
                      <thead>
                        <tr className="border-b border-neutral-900 text-[10px] font-mono uppercase tracking-widest text-neutral-500 bg-neutral-950/40 sticky top-0 backdrop-blur z-20">
                          <th className="p-4 w-12 text-center">#</th>
                          <th className="p-4">Student Profile</th>
                          <th className="p-4">Contact Logs</th>
                          <th className="p-4 text-center">Status</th>
                          <th className="p-4 text-center">Attendance</th>
                        </tr>
                      </thead>
                      <motion.tbody
                        variants={stagger}
                        initial="hidden"
                        animate="show"
                        className="divide-y divide-neutral-900 text-xs font-medium"
                      >
                        {filteredAcademyStudents.map((s) => {
                          const isUnpaid = isDue(s);
                          const todayAtt = s.student_attendance?.find((a: any) => a.date === getTodayStr());
                          const isPresent = todayAtt?.status === "Present";
                          const isAbsent = todayAtt?.status === "Absent";

                          return (
                            <motion.tr
                              key={s.id}
                              variants={rowItem}
                              layout
                              className={`transition-colors ${isUnpaid ? 'bg-red-500/[0.04] hover:bg-red-500/[0.08]' : 'hover:bg-lime-400/[0.03]'}`}
                            >
                              <td className="p-4 text-center">
                                <span className="inline-flex w-8 h-8 items-center justify-center rounded-full bg-neutral-950 border border-neutral-800 text-lime-400 font-mono font-black text-xs">
                                  {academySerials[s.id] ?? "-"}
                                </span>
                              </td>
                              <td className="p-4">
                                <div className="font-black text-white flex items-center gap-2">
                                  <span>{s.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => setHistoryStudentId(s.id)}
                                    className="px-2 py-0.5 text-[9px] font-mono uppercase bg-neutral-900 hover:bg-neutral-800 border border-neutral-700 text-lime-400 transition-colors"
                                  >
                                    🧾 History
                                  </button>
{(isUnpaid || (s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD)) && (
<button
type="button"
onClick={() => ((s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD) ? resumeStudentMonth : pauseStudentMonth)(s, feeMonth, loadAcademyData)}
className="px-2 py-0.5 text-[9px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
{(s.payment_status === "not_enrolled" && s.payment_method === PAUSED_METHOD) ? "▶️ Resume" : "⏸️ Pause"}
</button>
)}
                                </div>
                                <div className="text-[10px] font-mono text-neutral-500 mt-0.5">
                                  DOB: {s.dob ? new Date(s.dob).toLocaleDateString("en-GB") : "-"}
                                </div>
                              </td>
                              <td className="p-4 space-y-0.5">
                                <div className="font-mono text-neutral-300">{s.phone}</div>
                                <div className="text-[11px] text-neutral-500 truncate max-w-[180px]">{s.email || "-"}</div>
                              </td>
                              <td className="p-4 text-center">
                                {isUnpaid ? (
                                  <motion.span
                                    animate={{ opacity: [1, 0.55, 1] }}
                                    transition={{ duration: 2, repeat: Infinity }}
                                    className="px-2 py-0.5 text-[10px] font-mono uppercase bg-red-500/15 border border-red-500/40 text-red-400 font-black whitespace-nowrap"
                                  >
                                    ⚠️ Unpaid
                                  </motion.span>
                                ) : (
                                  <span className="px-2 py-0.5 text-[10px] font-mono uppercase bg-lime-400/10 border border-lime-400/30 text-lime-400 font-black whitespace-nowrap">
                                    {s.payment_status === "not_enrolled" ? (s.payment_method === PAUSED_METHOD ? "⏸️ Paused" : "Joined later") : `✅ Paid ₹${Number(s.amount_paid || 0).toLocaleString("en-IN")}${Number(s.amount_paid || 0) < FIXED_COACHING_FEE ? " (half)" : ""} · ${s.payment_method}${s.collected_by ? ` · by ${s.collected_by}` : ""}`}
                                  </span>
                                )}
                              </td>
                              <td className="p-4 text-center">
                                <div className="flex items-center justify-center gap-2">
                                  <button 
                                    onClick={() => markAttendance(s.id, "Present")}
                                    className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                      isPresent ? 'bg-lime-500 text-black border-lime-500 shadow-[0_0_15px_rgba(132,204,22,0.5)] scale-110' : 'bg-lime-500/10 text-lime-500 border-lime-500/30 hover:bg-lime-500/30'
                                    }`}
                                  >P</button>
                                  <button 
                                    onClick={() => markAttendance(s.id, "Absent")}
                                    className={`w-8 h-8 flex items-center justify-center text-sm font-mono font-black transition-all rounded border ${
                                      isAbsent ? 'bg-red-600 text-white border-red-600 shadow-[0_0_15px_rgba(220,38,38,0.6)] scale-110' : 'bg-red-500/10 text-red-500 border-red-500/30 hover:bg-red-500/30'
                                    }`}
                                  >A</button>
                                </div>
                              </td>
                            </motion.tr>
                          );
                        })}
                      </motion.tbody>
                    </table>
                  </div>
                </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results count */}
        <p className="mb-3 text-[11px] font-mono text-neutral-500 tracking-widest uppercase px-1">
          // Showing {filteredBookings.length} booking(s) active
        </p>

        {/* ---------- COMPACT BOOKINGS TABLE ---------- */}
        <motion.section
          variants={fadeUp}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.05 }}
          className="border border-neutral-900 bg-neutral-900/30 backdrop-blur overflow-hidden"
        >
          <div className="p-4 border-b border-neutral-900 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block">
                01 — Bookings Matrix
              </span>
              <h2 className="text-base font-black uppercase text-white mt-0.5">
                Active Orders · <span className="text-lime-400">Live Feed</span>
              </h2>
            </div>
            
            <div className="flex items-center gap-2 bg-neutral-950 border border-neutral-800 p-1.5 px-3">
              <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500">
                📅 Date Sort:
              </span>
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                style={{ colorScheme: "dark" }}
                className="bg-transparent text-white text-xs font-mono outline-none cursor-pointer"
              />
              {filterDate && (
                <button
                  onClick={() => setFilterDate("")}
                  className="text-[10px] uppercase font-black tracking-widest text-red-400 hover:text-red-300 ml-2"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
          
          <div className="overflow-x-auto">
            <table className="block sm:table w-full text-left border-collapse sm:min-w-[800px]">
              <thead className="hidden sm:table-header-group">
                <tr className="border-b border-neutral-900 bg-neutral-950/40 text-[10px] font-mono uppercase tracking-widest text-neutral-500">
                  <th className="p-4">Order & Client</th>
                  <th className="p-4 hidden sm:table-cell">Schedule Info</th>
                  <th className="p-4">Arena Details</th>
                  <th className="p-4">Financials</th>
                  <th className="p-4 text-center">Operations</th>
                </tr>
              </thead>
              <motion.tbody
                variants={stagger}
                initial="hidden"
                animate="show"
                className="block sm:table-row-group p-2 sm:p-0 space-y-2 sm:space-y-0 sm:divide-y sm:divide-neutral-900 text-sm font-medium text-neutral-300"
              >
                <AnimatePresence>
                  {filteredBookings.map((booking) => {
                    const bookingDate = booking.booking_date?.split("T")[0];
                    let rowColor = "bg-transparent";
                    if (bookingDate === getTodayStr()) rowColor = "bg-lime-500/[0.05]";
                    else if (bookingDate === getTomorrowStr()) rowColor = "bg-amber-500/[0.04]";

                    return (
                      <motion.tr
                        key={booking.id}
                        variants={rowItem}
                        layout
                        className={`${rowColor} flex flex-wrap items-stretch sm:table-row ring-1 ring-neutral-700 sm:ring-0 hover:bg-white/[0.03] transition-colors`}
                      >
                        <td className="block flex-1 min-w-0 sm:table-cell sm:flex-none p-2.5 sm:p-4 align-top">
                          <div className="flex flex-col gap-1">
                            {/* Mobile only: ID | Name | REF on one line */}
                            <div className="sm:hidden flex items-center gap-1.5 min-w-0">
                              <span className="shrink-0 px-1.5 py-0.5 bg-neutral-900 border border-neutral-800 text-[9px] font-mono text-neutral-400">#{booking.id}</span>
                              <span className="font-black text-white text-sm leading-tight min-w-0 break-words">{booking.customer_name}</span>
                            </div>
                            <div className="hidden sm:flex items-center gap-2 flex-wrap">
                              <span className="font-black text-white text-sm whitespace-nowrap">{booking.customer_name}</span>
                              <span className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-800 text-[9px] font-mono text-neutral-400 uppercase whitespace-nowrap">
                                #{booking.id}{booking.booking_reference ? ` | REF: ${booking.booking_reference}` : ""}
                              </span>
                            </div>
                            <span className="hidden sm:block font-mono text-[11px] text-neutral-400 truncate max-w-[200px]">
                              {booking.email || "No Email Provided"}
                            </span>
                            <span className="hidden sm:block font-mono text-xs text-neutral-500 whitespace-nowrap">
                              {booking.phone}
                            </span>
                            {/* Mobile only: compact info block */}
                            <div className="sm:hidden flex flex-col gap-0.5 mt-0.5 font-mono text-[11px] leading-tight">
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <span className="text-neutral-400">
                                  {new Date(bookingDate).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                                </span>
                                <span className="text-neutral-600">•</span>
                                <span className="text-white font-black">
                                  {getTimeRangeLabel(booking.start_time, booking.duration_minutes || 60)}
                                </span>
                                {bookingDate === getTodayStr() && (
                                  <span className="px-1 py-px bg-lime-400/10 border border-lime-400/30 text-lime-400 text-[8px] font-black uppercase">Today</span>
                                )}
                                {bookingDate === getTomorrowStr() && (
                                  <span className="px-1 py-px bg-amber-400/10 border border-amber-400/30 text-amber-400 text-[8px] font-black uppercase">Tmrw</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <span className={`px-1 py-px text-[8px] uppercase tracking-widest ${
                                  booking.booking_type === "Half Court"
                                    ? "bg-cyan-500/10 border border-cyan-500/30 text-cyan-400"
                                    : "bg-fuchsia-500/10 border border-fuchsia-500/30 text-fuchsia-400"
                                }`}>
                                  {booking.booking_type || "Full Court"}
                                </span>
                                <span className="text-neutral-400">{booking.sport} {booking.court_number || ""}</span>
                              </div>
                              <div className="flex flex-col">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="shrink-0 text-neutral-300 whitespace-nowrap select-all">{booking.phone}</span>
                                  <span className="min-w-0 truncate text-[9px] text-neutral-500">{booking.booking_reference || ""}</span>
                                </div>
                                <span className="text-neutral-500 truncate max-w-[200px]">{booking.email || "No Email Provided"}</span>
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="p-4 align-top hidden sm:table-cell">
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 whitespace-nowrap">
                              <span className="text-neutral-200 font-mono text-xs">
                                {new Date(bookingDate).toLocaleDateString("en-GB")}
                              </span>
                              {bookingDate === getTodayStr() && (
                                <span className="px-2 py-0.5 bg-lime-400/10 border border-lime-400/30 text-lime-400 text-[9px] font-black uppercase tracking-widest">
                                  Today
                               </span>
                              )}
                              {bookingDate === getTomorrowStr() && (
                                <span className="px-2 py-0.5 bg-amber-400/10 border border-amber-400/30 text-amber-400 text-[9px] font-black uppercase tracking-widest">
                                  Tomorrow
                               </span>
                              )}
                            </div>
                            <span className="font-mono text-xs text-white whitespace-nowrap">
                              {getTimeRangeLabel(booking.start_time, booking.duration_minutes || 60)}
                            </span>
                            <span className="text-[11px] text-neutral-500 font-mono whitespace-nowrap">
                              {formatDurationLabel(booking.duration_minutes || 60)}
                            </span>
                          </div>
                        </td>

                        <td className="hidden sm:table-cell p-4 align-top">
                          <div className="flex flex-col gap-1 items-start whitespace-nowrap">
                            <span className="text-xs uppercase tracking-widest font-black text-neutral-300">
                              {booking.sport}
                            </span>
                            <span className={`px-2 py-0.5 text-[9px] font-mono uppercase tracking-widest ${
                              booking.booking_type === "Half Court"
                                ? "bg-cyan-500/10 border border-cyan-500/30 text-cyan-400"
                                : "bg-fuchsia-500/10 border border-fuchsia-500/30 text-fuchsia-400"
                            }`}>
                              {booking.booking_type || "Full Court"}
                            </span>
                            <span className="font-mono text-[11px] text-neutral-500">
                              {booking.court_number || "-"}
                            </span>
                          </div>
                        </td>

                        <td className="hidden sm:table-cell p-4 align-top">
                          <div className="flex flex-col gap-1 font-mono text-xs min-w-[120px] whitespace-nowrap">
                            <div className="flex justify-between">
                              <span className="text-neutral-500">Total:</span> 
                              <span className="text-neutral-200">₹{booking.total_amount}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-neutral-500">Adv:</span> 
                              <span className="text-emerald-400">₹{booking.advance_amount || 0}</span>
                            </div>
                            <div className="flex justify-between border-t border-neutral-800 pt-1 mt-0.5">
                              <span className="text-neutral-500">Due:</span> 
                              {Number(booking.balance_amount || 0) > 0 ? (
                                <span className="text-red-400 font-black">₹{booking.balance_amount}</span>
                              ) : (
                                <span className="text-lime-400 font-black">₹0</span>
                              )}
                            </div>
                            {booking.collected_by && (
                              <div className="flex justify-between border-t border-neutral-800 pt-1 mt-0.5">
                                <span className="text-neutral-500">By:</span>
                                <span className="text-fuchsia-400 font-black">👤 {booking.collected_by}</span>
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="block shrink-0 sm:table-cell p-2.5 pb-1 sm:p-4 align-top text-center">
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-1.5 sm:gap-2">
                            {Number(booking.balance_amount || 0) > 0 ? (
                              <motion.button
                                whileHover={{ y: -1 }}
                                whileTap={{ scale: 0.96 }}
                                onClick={() => { setSelectedBooking(booking); setShowPaymentModal(true); }}
                                className="bg-lime-400 hover:bg-lime-300 text-black text-xs font-mono uppercase font-black px-3 py-1.5 transition-colors whitespace-nowrap"
                              >
                                💰 Collect
                              </motion.button>
                            ) : (
                              booking.customer_name !== "Offline Booking" && (
                                <motion.button
                                  whileHover={{ y: -1 }}
                                  whileTap={{ scale: 0.96 }}
                                  onClick={() => resetPayment(booking)}
                                  className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-amber-400 text-xs font-mono uppercase font-black px-3 py-1.5 transition-colors whitespace-nowrap"
                                >
                                  🔄 Reset
                                </motion.button>
                              )
                            )}

                            {/* ⚙️ SUB-ADMIN MANAGE BUTTON */}
                            <motion.button
                              whileHover={{ y: -1 }}
                              whileTap={{ scale: 0.96 }}
                              onClick={() => {
                                setSelectedManageBooking(booking);
                                setManageMode("options");
                                setExtendMinutes(30);
                                setExtendCourtSize(false);
                                setUpgradeAfterMins(30);
                                setUpgradeExtraMins(0);
                                setUpgradeAmountInput("");

                                const bDate = booking.booking_date?.split("T")[0] || getTodayStr();
                                const bDur = booking.duration_minutes || 60;
                                const bCourt = booking.court_number || "Full Court";

                                setRescheduleDate(bDate);
                                setRescheduleTime(booking.start_time || "");
                                setRescheduleDuration(bDur);
                                setRescheduleCourt(bCourt);

                                loadRescheduleAvailableSlots(bDate, bDur, bCourt, booking.id);
                                setShowManageModal(true);
                              }}
                              className="bg-neutral-900 hover:bg-fuchsia-950 border border-neutral-800 hover:border-fuchsia-800 text-fuchsia-400 hover:text-white text-xs font-mono uppercase font-black px-3 py-1.5 transition-colors whitespace-nowrap"
                            >
                              ⚙️ Manage
                            </motion.button>
                          </div>
                          {/* Mobile only: payment method + collected by, under the buttons */}
                          <div className="sm:hidden mt-1 flex flex-col items-center text-[10px] leading-[11px] font-black">
                            {Number(booking.balance_amount || 0) === 0 && (() => {
                              // Advance paid online sits inside upi_received, so remove it to see how the balance was collected
                              const isOffline = booking.customer_name === "Offline Booking";
                              const advance = isOffline ? 0 : Number(booking.advance_amount || 0);
                              const cash = Number(booking.cash_received || 0);
                              const upi = Math.max(0, Number(booking.upi_received || 0) - advance);
                              let label = "";
                              let color = "text-neutral-300";
                              if (cash > 0 && upi > 0) { label = "Cash + UPI"; color = "text-fuchsia-400"; }
                              else if (cash > 0) { label = "Full Cash"; color = "text-amber-400"; }
                              else if (upi > 0) { label = "Full UPI"; color = "text-cyan-400"; }
                              else if (Number(booking.upi_received || 0) > 0) { label = "Full UPI"; color = "text-cyan-400"; }
                              else if (booking.payment_method) { label = String(booking.payment_method); }
                              if (!label) return null;
                              return <span className={`${color} max-w-full truncate`}>{label}</span>;
                            })()}
                            <span className={`max-w-full truncate ${booking.collected_by ? "text-fuchsia-400" : "text-neutral-600"}`}>👤 {booking.collected_by || "—"}</span>
                          </div>
                        </td>
                        <td className="block w-full sm:hidden px-3 py-1.5 border-t border-neutral-800">
                          <div className="flex items-center justify-between gap-2 font-mono text-sm font-bold whitespace-nowrap">
                            <span className="shrink-0 text-neutral-200"><span className="text-neutral-500 font-normal text-xs">Total </span>₹{booking.total_amount}</span>
                            <span className="shrink-0 text-emerald-400"><span className="text-neutral-500 font-normal text-xs">Adv </span>₹{booking.advance_amount ?? ((booking.total_amount || 0) - (booking.balance_amount || 0))}</span>
                            {Number(booking.balance_amount || 0) > 0 ? (
                              <span className="shrink-0 text-red-400 font-black"><span className="text-neutral-500 font-normal text-xs">Due </span>₹{booking.balance_amount}</span>
                            ) : (
                              <span className="shrink-0 text-lime-400 font-black">✓ Paid</span>
                            )}
                          </div>
                        </td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </motion.tbody>
            </table>
          </div>
        </motion.section>

        {/* ---------- Blocked Slots Table ---------- */}
        <motion.section
          variants={fadeUp}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.05 }}
          className="border border-neutral-900 bg-neutral-900/30 backdrop-blur overflow-hidden mt-8"
        >
          <div className="p-4 border-b border-neutral-900">
            <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block">
              02 — Field Blocks
            </span>
            <h2 className="text-base font-black uppercase text-white mt-0.5">
              🚫 Excluded Field Blocks
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[600px]">
              <thead>
                <tr className="border-b border-neutral-900 bg-neutral-950/40 text-[10px] font-mono uppercase tracking-widest text-neutral-500">
                  <th className="p-4">Target Date</th>
                  <th className="p-4">Time Block Range</th>
                  <th className="p-4">Duration</th>
                  <th className="p-4">Court Section</th>
                  <th className="p-4">Block Reason</th>
                </tr>
              </thead>
              <motion.tbody
                variants={stagger}
                initial="hidden"
                animate="show"
                className="divide-y divide-neutral-900 text-sm font-medium text-neutral-300"
              >
                <AnimatePresence>
                  {blockedSlots.map((slot) => (
                    <motion.tr
                      key={slot.id}
                      variants={rowItem}
                      layout
                      className="hover:bg-red-500/[0.03] transition-colors"
                    >
                      <td className="p-4 font-mono text-xs text-neutral-200">
                        {new Date(slot.booking_date).toLocaleDateString("en-GB")}
                      </td>
                      <td className="p-4 font-mono text-xs text-white font-black whitespace-nowrap">
                        {getTimeRangeLabel(slot.start_time, slot.duration_minutes || 60)}
                      </td>
                      <td className="p-4 text-xs font-mono">{formatDurationLabel(slot.duration_minutes)}</td>
                      <td className="p-4 font-mono text-xs font-black text-cyan-400">{slot.court_number}</td>
                      <td className="p-4 font-mono text-xs text-neutral-400 uppercase tracking-widest">{slot.reason}</td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </motion.tbody>
            </table>
          </div>
        </motion.section>

        {/* Footer */}
        <div className="text-[10px] font-mono text-neutral-600 uppercase tracking-widest text-center pt-8">
          // SMES Sports Academy · Sub-Admin Terminal · Live Sync Enabled
        </div>
      </div>

      {/* ---------- MANAGE SLOTS MODAL (RESTORED & FIXED) ---------- */}
      <AnimatePresence>
        {showManageSlots && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-[9999]"
          >
            <motion.div
              initial={{ scale: 0.9, y: 12, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.9, y: 12, opacity: 0 }}
              transition={{ duration: 0.3, ease: easeOut }}
              className="bg-neutral-950 border border-neutral-800 p-5 w-full max-w-lg space-y-3 relative max-h-[85vh] overflow-y-auto rounded-lg shadow-2xl"
            >
              <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-b from-fuchsia-500/10 to-transparent pointer-events-none" />
              
              <div className="relative">
                <span className="text-[10px] font-mono uppercase tracking-widest text-fuchsia-400 block mb-0.5">
                  // Slot Manager
                </span>
                <h2 className="text-lg font-black uppercase tracking-tight text-white">
                  ⚙️ Manage Turf Slots
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 relative mt-2">
                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Reason</label>
                  <select
                    value={slotReason}
                    onChange={(e) => setSlotReason(e.target.value)}
                    className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors"
                  >
                    <option value="OFFLINE BOOKING">OFFLINE BOOKING</option>
                    <option value="TOURNAMENT">TOURNAMENT</option>
                    <option value="MAINTENANCE">MAINTENANCE</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Date</label>
                  <input
                    type="date"
                    value={slotDate}
                    min={getTodayStr()}
                    onChange={(e) => setSlotDate(e.target.value)}
                    style={{ colorScheme: "dark" }}
                    className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Court Section</label>
                  <select
                    value={slotCourt}
                    onChange={(e) => setSlotCourt(e.target.value)}
                    className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors"
                  >
                    <option value="Full Court">Full Court</option>
                    <option value="Court 1">Court 1</option>
                    <option value="Court 2">Court 2</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-mono uppercase text-neutral-400">Start Time</label>
                  <select
                    value={slotTime}
                    onChange={(e) => setSlotTime(e.target.value)}
                    className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                  >
                    <option value="">-- Select Time --</option>
                    {availableAdminSlots.length === 0 ? (
                      <option value="" disabled>No slots available</option>
                    ) : (
                      availableAdminSlots.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))
                    )}
                  </select>
                </div>

                {slotReason === "TOURNAMENT" || slotReason === "MAINTENANCE" ? (
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono uppercase text-neutral-400">End Time (Optional)</label>
                    <select
                      value={slotEndTime}
                      onChange={(e) => setSlotEndTime(e.target.value)}
                      className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                    >
                      <option value="">-- Select End Time --</option>
                      {adminTimeSlots.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label className="text-[10px] font-mono uppercase text-neutral-400">Duration (Minutes)</label>
                    <select
                      value={slotDuration}
                      onChange={(e) => setSlotDuration(Number(e.target.value))}
                      className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                    >
                      <option value={30}>30 mins</option>
                      <option value={60}>60 Mins (1 Hour)</option>
                      <option value={90}>90 Mins (1.5 Hours)</option>
                      <option value={120}>120 Mins (2 Hours)</option>
                      <option value={150}>150 Mins (2.5 Hours)</option>
                      <option value={180}>180 Mins (3 Hours)</option>
                    </select>
                  </div>
                )}

                {(slotReason === "OFFLINE BOOKING" || slotReason === "TOURNAMENT" || slotReason === "MAINTENANCE") && (
                  <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-neutral-800 mt-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Name (Optional)</label>
                      <input
                        type="text"
                        placeholder="Customer/Team Name"
                        value={offlineName}
                        onChange={(e) => setOfflineName(e.target.value)}
                        className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-cyan-400 outline-none text-xs font-mono transition-colors"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Phone Number (Optional)</label>
                      <input
                        type="text"
                        placeholder="e.g. 9876543210"
                        value={offlinePhone}
                        onChange={(e) => {
                           const numeric = e.target.value.replace(/\D/g, "");
                           if (numeric.length <= 10) setOfflinePhone(numeric);
                        }}
                        className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-cyan-400 outline-none text-xs font-mono transition-colors"
                      />
                    </div>
                    {slotReason === "OFFLINE BOOKING" && (
                      <div className="space-y-1 sm:col-span-2">
                        <label className="text-[10px] font-mono uppercase text-neutral-400">Email (Optional)</label>
                        <input
                          type="email"
                          placeholder="example@email.com"
                          value={offlineEmail}
                          onChange={(e) => setOfflineEmail(e.target.value)}
                          className="w-full p-2.5 bg-neutral-900 text-white border border-neutral-800 focus:border-cyan-400 outline-none text-xs font-mono transition-colors"
                        />
                      </div>
                    )}
                  </div>
                )}

                {slotReason === "OFFLINE BOOKING" && (
                  <div className="sm:col-span-2 p-3 bg-neutral-900 border border-neutral-800 space-y-2 relative mt-1">
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Total Turf Cost</label>
                      <input
                        type="number"
                        placeholder="Total Amount (e.g. 1200)"
                        value={offlineAmount}
                        onChange={(e) => setOfflineAmount(e.target.value)}
                        className="w-full p-2 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors"
                      />
                    </div>

                    <div className="space-y-1 pt-2 border-t border-neutral-800 mt-2">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Advance Collected & Payment Route</label>
                      <select
                        value={offlinePaymentMethod}
                        onChange={(e) => setOfflinePaymentMethod(e.target.value)}
                        className="w-full p-2 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-medium transition-colors mb-2"
                      >
                        <option value="Cash">Cash</option>
                        <option value="UPI">UPI</option>
                        <option value="Cash + UPI">Cash + UPI</option>
                      </select>

                      {offlinePaymentMethod === "Cash + UPI" ? (
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            placeholder="Cash Advance (₹)"
                            value={offlineCashAmount}
                            onChange={(e) => setOfflineCashAmount(e.target.value)}
                            className="w-full p-2 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors"
                          />
                          <input
                            type="number"
                            placeholder="UPI Advance (₹)"
                            value={offlineUpiAmount}
                            onChange={(e) => setOfflineUpiAmount(e.target.value)}
                            className="w-full p-2 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors"
                          />
                        </div>
                      ) : (
                        <input
                          type="number"
                          placeholder="Advance Received (Enter 0 if none)"
                          value={offlineAdvanceAmount}
                          onChange={(e) => setOfflineAdvanceAmount(e.target.value)}
                          className="w-full p-2 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors"
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-3 mt-2 relative border-t border-neutral-900">
                <motion.button
                  whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(217,70,239,0.3)" }}
                  whileTap={{ scale: 0.97 }}
                  onClick={saveBlockedSlot}
                  className="w-full bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                >
                  Save Field Block
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  onClick={() => {
                    setShowManageSlots(false);
                    setOfflineName("");
                    setOfflinePhone("");
                    setOfflineEmail("");
                  }}
                  className="w-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                >
                  Cancel
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ---------- MANAGE BOOKING MODAL (INTEGRATED POP-UP) ---------- */}
      <AnimatePresence>
        {showManageModal && selectedManageBooking && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-[9999]"
          >
            <motion.div
              initial={{ scale: 0.9, y: 12, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.9, y: 12, opacity: 0 }}
              transition={{ duration: 0.3, ease: easeOut }}
              className="bg-neutral-950 border border-neutral-800 p-3 sm:p-6 w-full max-w-md space-y-2 sm:space-y-4 relative overflow-y-auto max-h-[96vh] sm:max-h-[90vh] rounded-lg shadow-2xl"
            >
              <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-b from-fuchsia-500/10 to-transparent pointer-events-none" />

              {/* Modal Header */}
              <div className="relative">
                <span className="text-[10px] font-mono uppercase tracking-widest text-fuchsia-400 hidden sm:block mb-1">
                  // Order Management Node
                </span>
                <h2 className="text-base sm:text-xl font-black uppercase tracking-tight text-white">
                  ⚙️ Manage Booking
                </h2>
                <p className="text-neutral-400 text-xs mt-1 font-mono">
                  Client: <span className="text-white font-bold">{selectedManageBooking.customer_name}</span> ({selectedManageBooking.phone})
                </p>
              </div>

              {/* Mode Switcher */}
              {manageMode === "options" ? (
                <div className="space-y-1.5 sm:space-y-2.5 relative">
                  <div className="p-2 sm:p-3 bg-neutral-900/80 border border-neutral-800 text-xs font-mono space-y-0.5 sm:space-y-1">
                    <div className="flex justify-between text-neutral-400">
                      <span>Total Amount:</span>
                      <span className="text-white font-bold">₹{selectedManageBooking.total_amount}</span>
                    </div>
                    <div className="flex justify-between text-emerald-400 font-bold">
                      <span>Advance Paid:</span>
                      <span>₹{selectedManageBooking.advance_amount || 0}</span>
                    </div>
                  </div>

                  {/* Option 1: Send WhatsApp Confirmation */}
                  <motion.button
                    whileHover={{ scale: 1.01, borderColor: "rgba(34, 197, 94, 0.6)" }}
                    whileTap={{ scale: 0.98 }}
                    onClick={handleSendWhatsApp}
                    disabled={isSendingWhatsApp}
                    className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-green-950/30 transition-colors group"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-black uppercase text-green-400 group-hover:text-green-300">
                        {isSendingWhatsApp ? "⏳ Sending..." : "💬 Send WhatsApp Confirmation"}
                      </span>
                      <span className="text-xs font-mono text-green-400 font-black flex items-center gap-2">
                        Send →
                      </span>
                    </div>
                    <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">
                      Manually trigger confirmation receipt to customer's phone.
                    </p>
                  </motion.button>

                  {/* Option 2: Reschedule Time Slot (Sub-Admin Allowed) */}
                  <motion.button
                    whileHover={{ scale: 1.01, borderColor: "rgba(163, 230, 53, 0.6)" }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setManageMode("reschedule")}
                    className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-lime-950/30 transition-colors group"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-black uppercase text-lime-400 group-hover:text-lime-300">
                        📅 Reschedule Time Slot
                      </span>
                      <span className="text-xs font-mono text-neutral-400">Change slot →</span>
                    </div>
                    <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">
                      Shift this booking to a new time slot or date.
                    </p>
                  </motion.button>

                  {/* Option 3: Extend Slot (Sub-Admin Allowed) */}
                  <motion.button
                    whileHover={{ scale: 1.01, borderColor: "rgba(6, 182, 212, 0.6)" }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => setManageMode("extend")}
                    className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-cyan-950/30 transition-colors group"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-black uppercase text-cyan-400 group-hover:text-cyan-300">
                        ⏱️ Extend Slot (Check & Extend)
                      </span>
                      <span className="text-xs font-mono text-cyan-400">Extend →</span>
                    </div>
                    <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">
                      Check next slot availability and extend match duration.
                    </p>
                  </motion.button>

                  {/* Half → Full Court upgrade (only for Half Court bookings) */}
                  {selectedManageBooking.booking_type === "Half Court" && (
                    <motion.button
                      whileHover={{ scale: 1.01, borderColor: "rgba(168, 85, 247, 0.6)" }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => { setUpgradeAfterMins(Math.min(30, selectedManageBooking.duration_minutes || 60)); setUpgradeExtraMins(0); setUpgradeAmountInput(""); setManageMode("upgrade"); }}
                      className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-purple-950/30 transition-colors group"
                    >
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-black uppercase text-purple-400 group-hover:text-purple-300">
                          🔄 Upgrade Half → Full Court
                        </span>
                        <span className="text-xs font-mono text-purple-400">Upgrade →</span>
                      </div>
                      <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">
                        Customer playing on Half Court wants the full court for the rest of the time.
                      </p>
                    </motion.button>
                  )}

                  {/* Cancel & Refund (OTP) */}
                  <motion.button
                    whileHover={{ scale: 1.01, borderColor: "rgba(239, 68, 68, 0.6)" }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => handleCancelWithRefund(false)}
                    className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-red-950/40 transition-colors group"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-black uppercase text-red-400 group-hover:text-red-300">❌ Cancel & Refund</span>
                      <span className="text-xs font-mono text-emerald-400 font-black">🔒 OTP Required</span>
                    </div>
                    <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">Cancels order completely & returns paid amount.</p>
                  </motion.button>

                  {/* Cancel Without Refund (OTP) */}
                  <motion.button
                    whileHover={{ scale: 1.01, borderColor: "rgba(245, 158, 11, 0.6)" }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => handleCancelWithoutRefund(false)}
                    className="w-full text-left p-2.5 sm:p-3.5 bg-neutral-900 border border-neutral-800 hover:bg-amber-950/30 transition-colors group"
                  >
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-black uppercase text-amber-400 group-hover:text-amber-300">⛔ Cancel Without Refund</span>
                      <span className="text-xs font-mono text-amber-400">🔒 OTP Required</span>
                    </div>
                    <p className="hidden sm:block text-[10px] text-neutral-500 mt-0.5 font-mono">Cancels order but retains advance deposit.</p>
                  </motion.button>
                </div>
              ) : manageMode === "reschedule" ? (
                /* Reschedule View */
                <div className="space-y-3 relative">
                  {/* Field 1: Date */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-mono uppercase text-neutral-400">New Date</label>
                    <input
                      type="date"
                      min={getTodayStr()}
                      value={rescheduleDate}
                      onChange={(e) => {
                        const newDate = e.target.value;
                        setRescheduleDate(newDate);
                        if (newDate) loadRescheduleAvailableSlots(newDate, rescheduleDuration, rescheduleCourt);
                      }}
                      style={{ colorScheme: "dark" }}
                      className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors"
                    />
                  </div>

                  {/* Fields 2 & 3: Court and Duration (Locked & Filtered) */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Court (Locked)</label>
                      <input
                        type="text"
                        value={selectedManageBooking.court_number || selectedManageBooking.booking_type || "Full Court"}
                        disabled
                        className="w-full p-3 bg-neutral-900/50 text-neutral-500 border border-neutral-800 outline-none text-xs font-mono cursor-not-allowed"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Duration (Same or Extend)</label>
                      <select
                        value={rescheduleDuration}
                        onChange={(e) => {
                          const newDur = Number(e.target.value);
                          setRescheduleDuration(newDur);
                          if (rescheduleDate) loadRescheduleAvailableSlots(rescheduleDate, newDur, rescheduleCourt);
                        }}
                        className="w-full p-3 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-xs font-mono transition-colors"
                      >
                        {[30, 60, 90, 120, 150, 180]
                          .filter((d) => d >= (selectedManageBooking?.duration_minutes || 60))
                          .map((d) => (
                            <option key={d} value={d}>{formatDurationLabel(d)}</option>
                          ))}
                      </select>
                    </div>
                  </div>

                  {/* Field 4: Time Slot */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-mono uppercase text-neutral-400">New Time Slot</label>
                    <select
                      value={rescheduleTime}
                      onChange={(e) => setRescheduleTime(e.target.value)}
                      className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                    >
                      <option value="">-- Select Time Slot --</option>
                      {availableRescheduleSlots.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>

                  {/* Projected Reschedule Pricing Box */}
                  <div className="p-3 bg-lime-950/30 border border-lime-800/50 text-xs font-mono text-lime-400">
                    Calculated New Price Matrix:<br />
                    <span className="font-bold text-white text-sm">
                      Total: ₹{Math.round((selectedManageBooking.total_amount / (selectedManageBooking.duration_minutes || 60)) * rescheduleDuration)} | Pending Due: ₹{(selectedManageBooking.balance_amount || 0) + (Math.round((selectedManageBooking.total_amount / (selectedManageBooking.duration_minutes || 60)) * rescheduleDuration) - selectedManageBooking.total_amount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => handleRescheduleBooking()}
                      className="w-full bg-lime-400 hover:bg-lime-300 text-black font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors flex items-center justify-center gap-2"
                    >
                      🔒 OTP & Reschedule
                    </motion.button>

                    <button
                      type="button"
                      onClick={() => setManageMode("options")}
                      className="w-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                    >
                      ← Back
                    </button>
                  </div>
                </div>
              ) : manageMode === "upgrade" ? (
                /* Half → Full Court Upgrade View */
                (() => {
                  const c = upgradeCalc(selectedManageBooking);
                  const stepOptions: number[] = [];
                  for (let m = 30; m <= c.dur; m += 30) stepOptions.push(m);
                  const clockAt = (mins: number) => getTimeRangeLabel(selectedManageBooking.start_time, mins).split(" to ")[1];
                  return (
                    <div className="space-y-3 relative">
                      <div className="p-3 bg-neutral-900 border border-neutral-800 text-xs font-mono space-y-1">
                        <div className="flex justify-between text-neutral-400">
                          <span>Booked Slot:</span>
                          <span className="text-white font-bold">{getTimeRangeLabel(selectedManageBooking.start_time, c.dur)}</span>
                        </div>
                        <div className="flex justify-between text-neutral-400">
                          <span>Current Court:</span>
                          <span className="text-purple-400 font-bold">Half Court · {c.dur} mins</span>
                        </div>
                        <div className="flex justify-between text-neutral-400">
                          <span>Total / Balance Due:</span>
                          <span className="text-white font-bold">₹{selectedManageBooking.total_amount} / ₹{selectedManageBooking.balance_amount || 0}</span>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-mono uppercase text-neutral-400">Played on Half Court for</label>
                        <select
                          value={upgradeAfterMins}
                          onChange={(e) => { setUpgradeAfterMins(Number(e.target.value)); setUpgradeAmountInput(""); }}
                          className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-purple-400 outline-none text-sm font-mono font-medium transition-colors"
                        >
                          {stepOptions.map((m) => (
                            <option key={m} value={m}>
                              {m} min — Full Court starts at {clockAt(m)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-mono uppercase text-neutral-400">Extra Full Court time after the booked end</label>
                        <select
                          value={upgradeExtraMins}
                          onChange={(e) => { setUpgradeExtraMins(Number(e.target.value)); setUpgradeAmountInput(""); }}
                          className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-purple-400 outline-none text-sm font-mono font-medium transition-colors"
                        >
                          <option value={0}>None — only the rest of the booked time</option>
                          <option value={30}>+ 30 minutes</option>
                          <option value={60}>+ 60 minutes (1 hour)</option>
                          <option value={90}>+ 90 minutes (1.5 hours)</option>
                          <option value={120}>+ 120 minutes (2 hours)</option>
                        </select>
                      </div>

                      <div className="p-3 bg-purple-950/30 border border-purple-800/50 text-xs font-mono text-purple-200 space-y-1">
                        <div className="flex justify-between"><span>Half Court until</span><span className="font-bold text-white">{clockAt(Number(upgradeAfterMins))}</span></div>
                        <div className="flex justify-between"><span>Full Court until</span><span className="font-bold text-white">{clockAt(c.newDur)}</span></div>
                        <div className="flex justify-between"><span>Booked time switched to Full</span><span className="font-bold text-white">{c.switchedMins} min</span></div>
                        <div className="flex justify-between"><span>Extra time added</span><span className="font-bold text-white">{c.extra} min</span></div>
                        <div className="flex justify-between border-t border-purple-800/50 pt-1 mt-1"><span>Calculated extra amount</span><span className="font-black text-white">₹{c.suggested}</span></div>
                        <p className="text-[10px] text-purple-300/70 pt-1">
                          Based on ₹{livePricing.half_hour}/hr Half and ₹{livePricing.full_hour}/hr Full. Switched time costs the difference; extra time costs the full rate.
                        </p>
                      </div>

                      <div className="space-y-1.5">
                        <label className="text-[10px] font-mono uppercase text-neutral-400">Extra amount to collect (₹) — you can change it</label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={upgradeAmountInput === "" ? String(c.suggested) : upgradeAmountInput}
                          onChange={(e) => setUpgradeAmountInput(e.target.value)}
                          className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-purple-400 outline-none text-lg font-mono font-black transition-colors"
                        />
                        {upgradeAmountInput !== "" && Number(upgradeAmountInput) !== c.suggested && (
                          <button type="button" onClick={() => setUpgradeAmountInput("")} className="text-[10px] font-mono uppercase text-purple-400 underline">
                            Reset to calculated ₹{c.suggested}
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-2">
                        <motion.button
                          whileHover={{ y: -1 }}
                          whileTap={{ scale: 0.97 }}
                          onClick={() => handleUpgradeToFull(false)}
                          className="w-full bg-purple-500 hover:bg-purple-400 text-black font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                        >
                          🔒 Upgrade · +₹{c.amount}
                        </motion.button>
                        <button
                          type="button"
                          onClick={() => setManageMode("options")}
                          className="w-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                        >
                          ← Back
                        </button>
                      </div>
                    </div>
                  );
                })()
              ) : (
                /* Extend Slot View */
                <div className="space-y-3 relative">
                  <div className="p-3 bg-neutral-900 border border-neutral-800 text-xs font-mono space-y-1">
                    <div className="flex justify-between text-neutral-400">
                      <span>Current Slot Range:</span>
                      <span className="text-white font-bold">
                        {getTimeRangeLabel(selectedManageBooking.start_time, selectedManageBooking.duration_minutes || 60)}
                      </span>
                    </div>
                    <div className="flex justify-between text-neutral-400">
                      <span>Current Duration:</span>
                      <span className="text-cyan-400 font-bold">{selectedManageBooking.duration_minutes || 60} mins</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[10px] font-mono uppercase text-neutral-400">Extend Duration By</label>
                    <select
                      value={extendMinutes}
                      onChange={(e) => setExtendMinutes(Number(e.target.value))}
                      className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-cyan-400 outline-none text-sm font-mono font-medium transition-colors"
                    >
                      <option value={30}>+ 30 minutes</option>
                      <option value={60}>+ 60 minutes (1 hour)</option>
                      <option value={90}>+ 90 minutes (1.5 hours)</option>
                      <option value={120}>+ 120 minutes (2 hours)</option>
                    </select>
                  </div>

                  {selectedManageBooking.booking_type === "Half Court" && (
                    <div className="space-y-1.5 border-t border-neutral-800 pt-3 mt-3">
                      <label className="text-[10px] font-mono uppercase text-neutral-400">Court Size Upgrade</label>
                      <button
                        onClick={() => setExtendCourtSize(!extendCourtSize)}
                        className="flex items-center gap-3 w-full p-2 bg-neutral-900 border border-neutral-800 transition-colors hover:bg-neutral-800"
                      >
                        <div className={`relative w-10 h-5 rounded-full transition-colors ${extendCourtSize ? 'bg-cyan-400' : 'bg-neutral-700'}`}>
                          <motion.div
                            layout
                            className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm ${extendCourtSize ? 'translate-x-5' : 'translate-x-0'}`}
                            transition={{ type: "spring", stiffness: 400, damping: 25 }}
                          />
                        </div>
                        <span className={`text-[11px] font-mono font-bold uppercase tracking-widest ${extendCourtSize ? 'text-cyan-400' : 'text-neutral-500'}`}>
                          {extendCourtSize ? "Upgrading to 7v7 Full Arena" : "Keep 5v5 Half Court"}
                        </span>
                      </button>
                    </div>
                  )}

                  <div className="p-3 bg-cyan-950/30 border border-cyan-800/50 text-xs font-mono text-cyan-300 mt-3">
                    Projected Target Range:<br />
                    <span className="font-bold text-white text-sm">
                      {getTimeRangeLabel(
                        selectedManageBooking.start_time,
                        (selectedManageBooking.duration_minutes || 60) + Number(extendMinutes)
                      )}
                    </span>
                    <br /><br />
                   Projected Added Cost:<br />
                    <span className="font-bold text-white text-sm">
                       + ₹{extendCourtSize 
                         ? Math.round(((selectedManageBooking.total_amount / (selectedManageBooking.duration_minutes || 60)) * 2) * Number(extendMinutes))
                         : Math.round((selectedManageBooking.total_amount / (selectedManageBooking.duration_minutes || 60)) * Number(extendMinutes))}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <motion.button
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => checkAndExtendBooking()}
                      className="w-full bg-cyan-500 hover:bg-cyan-400 text-black font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors flex items-center justify-center gap-2"
                    >
                      🔒 Check & Extend
                    </motion.button>

                    <button
                      type="button"
                      onClick={() => setManageMode("options")}
                      className="w-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-400 font-mono text-xs uppercase tracking-widest py-3 font-black transition-colors"
                    >
                      ← Back
                    </button>
                  </div>
                </div>
              )}

              {/* Close Button */}
              <div className="pt-2 border-t border-neutral-900 flex justify-end">
                <button
                  onClick={() => { setShowManageModal(false); setSelectedManageBooking(null); }}
                  className="text-xs font-mono uppercase text-neutral-500 hover:text-white transition-colors"
                >
                  Close Modal
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* ---------- Payment Modal ---------- */}
      <AnimatePresence>
        {showPaymentModal && selectedBooking && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-[9999]"
          >
            <motion.div
              initial={{ scale: 0.9, y: 12, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.9, y: 12, opacity: 0 }}
              transition={{ duration: 0.3, ease: easeOut }}
              className="bg-neutral-950 border border-neutral-800 p-4 sm:p-6 w-full max-w-sm space-y-4 relative overflow-y-auto max-h-[90vh] rounded-lg shadow-2xl"
            >
              <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-b from-lime-500/10 to-transparent pointer-events-none" />
              <div className="relative">
                <span className="text-[10px] font-mono uppercase tracking-widest text-lime-400 block mb-1">
                  // Payment Node
                </span>
                <h2 className="text-xl font-black uppercase tracking-tight text-white">
                  💰 Balance Clearing
                </h2>
                <p className="text-neutral-400 text-xs mt-1 font-mono">
                  Collect the remaining match dues directly below.
                </p>
              </div>

              <div className="p-4 bg-neutral-900 border border-neutral-800 flex justify-between items-center relative">
                <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500">Outstanding Balance</span>
                <span className="text-lg font-black text-red-400 font-mono">
                  ₹{selectedBooking?.balance_amount || 0}
                </span>
              </div>

              <div className="space-y-3 relative">
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-mono uppercase tracking-widest text-neutral-400">
                    Payment Route
                  </label>
                  <select
                    value={paymentType}
                    onChange={(e) => setPaymentType(e.target.value)}
                    className="w-full p-3.5 bg-neutral-900 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-medium transition-colors"
                  >
                    <option value="Full Cash">Full Cash</option>
                    <option value="Full UPI">Full UPI</option>
                    <option value="Cash + UPI">Cash + UPI</option>
                  </select>
                </div>

                {(paymentType === "Full UPI" || paymentType === "Cash + UPI") && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="flex flex-col gap-3"
                  >
                    <div className="flex flex-col items-center justify-center p-4 bg-neutral-900 border border-neutral-800 rounded-md mt-2">
                      <span className="text-[10px] font-mono text-neutral-400 uppercase tracking-widest mb-3">Scan to Pay</span>
                      <UpiQr amount={paymentType === "Full UPI" ? Number(selectedBooking?.balance_amount || 0) : Number(upiAmount || 0)} />
                    </div>
                    
                    {paymentType === "Cash + UPI" && (
                      <div className="grid grid-cols-2 gap-2 p-3 bg-neutral-900 border border-neutral-800">
                        <input
                          type="number"
                          placeholder="Cash Amount"
                          value={cashAmount}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCashAmount(v);
                            // Auto-fill UPI with whatever is left of the due balance
                            setUpiAmount(v === "" ? "" : String(Math.max(0, Number(selectedBooking?.balance_amount || 0) - Number(v))));
                          }}
                          className="w-full p-3 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                        />
                        <input
                          type="number"
                          placeholder="UPI Amount"
                          value={upiAmount}
                          onChange={(e) => {
                            const v = e.target.value;
                            setUpiAmount(v);
                            // Auto-fill Cash with whatever is left of the due balance
                            setCashAmount(v === "" ? "" : String(Math.max(0, Number(selectedBooking?.balance_amount || 0) - Number(v))));
                          }}
                          className="w-full p-3 bg-neutral-950 text-white border border-neutral-800 focus:border-lime-400 outline-none text-sm font-mono font-medium transition-colors"
                        />
                      </div>
                    )}
                  </motion.div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 relative">
                <motion.button
                  whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.3)" }}
                  whileTap={{ scale: 0.97 }}
                  onClick={savePayment}
                  className="w-full bg-lime-400 hover:bg-lime-300 text-black font-mono text-xs uppercase tracking-widest py-3.5 font-black transition-colors"
                >
                  Save Payment
                </motion.button>
                <motion.button
                  whileTap={{ scale: 0.97 }}
                  onClick={() => { setShowPaymentModal(false); setSelectedBooking(null); }}
                  className="w-full bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-300 font-mono text-xs uppercase tracking-widest py-3.5 font-black transition-colors"
                >
                  Cancel
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ---------- PAYMENT HISTORY (read-only + add payment) ---------- */}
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
                    <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 block">Payment History</span>
                    <h3 className="text-lg font-black text-white truncate">{historyStudent.name}</h3>
                    <p className="text-[11px] font-mono text-neutral-400">{historyStudent.batch} · {historyStudent.phone}</p>
                    <p className="text-[11px] font-mono text-lime-400 mt-0.5">🗓️ Added on {fmtAddedOn(historyStudent.created_at)}</p>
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
                {historyRows.map(({ ym, rec }) => {
                  const paid = rec && rec.status === "settled";
                  const paused = isPaused(rec);
                  const when = rec ? (rec.updated_at || rec.created_at) : null;
                  const key = `${historyStudent.id}:${ym}`;
                  const canHalf = halfFeeAllowed(historyStudent, ym);
                  const choice = historyFeeChoice[key] || "full";
                  return (
                    <div
                      key={ym}
                      className={`p-3 border space-y-2.5 ${paid ? "bg-lime-400/[0.04] border-lime-400/20" : "bg-red-500/[0.05] border-red-500/25"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black text-white">{monthLabelOf(ym)}</span>
                        {paid ? (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-lime-400/10 border border-lime-400/30 text-lime-400 font-black">
                            ✅ Paid ₹{Number(rec.amount_paid || 0).toLocaleString("en-IN")}{Number(rec.amount_paid || 0) < FIXED_COACHING_FEE ? " (half)" : ""}
                          </span>
                        ) : paused ? (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-amber-500/10 border border-amber-500/40 text-amber-300 font-black whitespace-nowrap">⏸️ Paused</span>
                        ) : rec?.status === "not_enrolled" ? (
                          <span className="text-[10px] font-mono uppercase text-neutral-400">No fee</span>
                        ) : (
                          <span className="px-2 py-1 text-[10px] font-mono uppercase bg-red-500/15 border border-red-500/40 text-red-400 font-black">
                            ⚠️ Due ₹{FIXED_COACHING_FEE.toLocaleString("en-IN")}
                            {canHalf ? ` / ₹${HALF_COACHING_FEE.toLocaleString("en-IN")} half` : ""}
                          </span>
                        )}
                      </div>
                      {paid ? (
                        <span className="block text-[10px] font-mono text-neutral-400">
                          {rec.payment_method}{rec.collected_by ? ` · by ${rec.collected_by}` : ""}
                          {when ? ` · ${new Date(when).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" })}` : ""}
                        </span>
                      ) : paused ? (
<button
type="button"
onClick={() => (true ? resumeStudentMonth : pauseStudentMonth)(historyStudent, ym, loadAcademyData)}
className="w-full h-10 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
▶️ Resume this month
</button>
) : rec?.status === "not_enrolled" ? null : (
                        <div className="space-y-2">
<button
type="button"
onClick={() => (false ? resumeStudentMonth : pauseStudentMonth)(historyStudent, ym, loadAcademyData)}
className="w-full h-10 text-[10px] bg-amber-500/10 border border-amber-500/40 text-amber-300 font-mono font-black uppercase"
>
⏸️ Pause this month
</button>
                          {canHalf && (
                            <div className="space-y-1.5 p-2 bg-amber-500/10 border border-amber-500/30">
                              <p className="text-[10px] font-mono text-amber-200">Joined after the 12th: pick the fee to collect.</p>
                              <div className="grid grid-cols-2 gap-2">
                                {([
                                  { id: "full", label: "Full", amt: FIXED_COACHING_FEE },
                                  { id: "half", label: "Half", amt: HALF_COACHING_FEE },
                                ] as const).map((o) => (
                                  <button
                                    key={o.id}
                                    type="button"
                                    onClick={() => setHistoryFeeChoice((prev) => ({ ...prev, [key]: o.id }))}
                                    className={`h-10 border font-mono font-black text-[11px] uppercase ${
                                      choice === o.id ? "bg-lime-400 text-black border-lime-400" : "bg-neutral-950 text-neutral-300 border-neutral-700"
                                    }`}
                                  >
                                    {o.label} · ₹{o.amt.toLocaleString("en-IN")}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-2">
                            {["UPI", "Cash"].map((method) => (
                              <button
                                key={method}
                                type="button"
                                onClick={async () => {
                                  const amount = canHalf && choice === "half" ? HALF_COACHING_FEE : FIXED_COACHING_FEE;
                                  const ok = await settleStudentMonth(historyStudent.id, ym, method, amount);
                                  if (!ok) return;
                                  loadAcademyData();
                                }}
                                className="h-11 bg-lime-400 text-black font-mono font-black text-[11px] uppercase tracking-widest active:bg-lime-300"
                              >
                                Paid · {method}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ---------- 🔒 SECURITY OTP MODAL ---------- */}
      <AnimatePresence>
        {showOtpModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 z-[99999]"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.95, y: 10, opacity: 0 }}
              className="bg-neutral-950 border border-neutral-800 p-6 sm:p-8 w-full max-w-sm relative overflow-hidden"
            >
              {/* Security Warning Header */}
              <div className="absolute top-0 inset-x-0 h-1 bg-red-500" />
              <div className="flex flex-col items-center text-center space-y-3 mb-6">
                <div className="w-12 h-12 bg-red-500/10 border border-red-500/20 rounded-full flex items-center justify-center text-red-500 text-xl">
                  🔒
                </div>
                <div>
                  <h3 className="text-white font-black uppercase tracking-widest text-sm">Security Clearance</h3>
                  <p className="text-neutral-500 text-[10px] font-mono mt-1">
                    An authorization code has been dispatched to the master admin WhatsApp and emails.
                  </p>
                </div>
              </div>

              {/* Input Area */}
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-mono uppercase text-neutral-400 block text-center">
                    Enter 6-Digit Code
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={otpInput}
                    onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ""))}
                    placeholder="• • • • • •"
                    className="w-full bg-neutral-900 border border-neutral-800 focus:border-red-500 outline-none p-4 text-center text-2xl font-mono text-white tracking-[0.5em] transition-colors"
                  />
                </div>

                <button
                  type="button"
                  onClick={pasteOtpFromClipboard}
                  className="w-full min-h-[44px] border border-neutral-700 bg-neutral-900 hover:bg-neutral-800 text-neutral-200 font-mono text-[11px] uppercase tracking-widest font-black transition-colors"
                >
                  📋 Paste code from clipboard
                </button>

                {isSendingOtp ? (
                  <div className="w-full bg-neutral-900 border border-neutral-800 text-neutral-500 font-mono text-xs uppercase tracking-widest py-3.5 text-center font-black">
                    Transmitting...
                  </div>
                ) : (
                  <motion.button
                    whileHover={{ y: -2, boxShadow: "0 10px 25px rgba(239,68,68,0.2)" }}
                    whileTap={{ scale: 0.97 }}
                    onClick={verifyOtpAndExecute}
                    disabled={isVerifyingOtp}
                    className="w-full bg-red-500 hover:bg-red-400 text-black font-mono text-xs uppercase tracking-widest py-3.5 font-black transition-colors"
                  >
                    {isVerifyingOtp ? "Verifying..." : "Authorize Action"}
                  </motion.button>
                )}
                

                <button
                  onClick={() => {
                    setShowOtpModal(false);
                    setPendingAction(null);
                    setOtpInput("");
                  }}
                  className="w-full text-[10px] font-mono uppercase text-neutral-500 hover:text-white pt-2 transition-colors"
                >
                  Cancel & Abort
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}