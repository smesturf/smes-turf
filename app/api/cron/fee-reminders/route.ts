import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendFeeReminders } from "../../../lib/feeReminders";

// Auto-reminder (cron runs daily, sends only on REMINDER_DAYS): app/api/cron/fee-reminders/route.ts  (triggered by vercel.json cron)
const FEE_DUE_DAY = 5;
const REMINDER_DAYS = [5, 10, 15]; // days of the month on which auto-reminders go out
const FIXED_COACHING_FEE = 2500;
const COACHING_START_MONTH = "2026-09";

export const dynamic = "force-dynamic";

const istDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD

export async function GET(req: Request) {
  // Only Vercel Cron (or someone with the secret) may trigger this
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const today = istDate(new Date());
  const month = today.slice(0, 7);
  const day = Number(today.slice(8, 10));

  if (!REMINDER_DAYS.includes(day) || month < COACHING_START_MONTH) {
    return NextResponse.json({ skipped: true, reason: "Not a reminder day" });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Missing Supabase server credentials" }, { status: 500 });
  }
  const db = createClient(url, key);

  const { data, error } = await db
    .from("students")
    .select("name, phone, created_at, student_payments(month_year, status)")
    .is("deleted_at", null);
  if (error) {
    console.error("Cron: could not load students", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Same rule as the admin page: unpaid = no settled payment for this month (and already joined by then)
  const due = (data || []).filter((s: any) => {
    if (!s.phone) return false;
    const rec = s.student_payments?.find((p: any) => p.month_year === month);
    if (rec) return rec.status !== "settled" && rec.status !== "not_enrolled";
    return istDate(new Date(s.created_at)).slice(0, 7) <= month;
  });

  if (due.length === 0) return NextResponse.json({ success: true, sent: 0, note: "Everyone has paid" });

  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const { sent, failed, reasons } = await sendFeeReminders({
    students: due.map((s: any) => ({ name: s.name, phone: s.phone })),
    month: monthLabel,
    fee: FIXED_COACHING_FEE,
    dueDay: FEE_DUE_DAY,
  });

  return NextResponse.json({ success: true, sent, failed, reasons });
}
