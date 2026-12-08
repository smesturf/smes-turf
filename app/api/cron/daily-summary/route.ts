import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { STAFF_WHATSAPP } from "../../../lib/otpRecipients";

// Daily owner summary on WhatsApp: app/api/cron/daily-summary/route.ts
// Triggered by Vercel Cron (see vercel.json). Add ?dry=1 to preview the numbers without sending.
export const dynamic = "force-dynamic";

const TEMPLATE_NAME = process.env.WA_DAILY_SUMMARY_TEMPLATE || "daily_summary";
// Recipients: Abhay (86600 64676) and Anand (94498 25074).
// Override with OWNER_WHATSAPP = comma-separated 10-digit numbers if needed.
const RECIPIENTS: { name: string; phone: string }[] = process.env.OWNER_WHATSAPP
  ? process.env.OWNER_WHATSAPP.split(",").map((p, i) => ({ name: `Recipient ${i + 1}`, phone: p.trim() })).filter((r) => r.phone)
  : [
      { name: "Abhay", phone: STAFF_WHATSAPP.abhay || "8660064676" },
      { name: "Anand", phone: "9449825074" },
    ];

const istDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
const rupee = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const clean = (v: any) => String(v ?? "").replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
const formatPhone = (p: string) => {
  const c = String(p || "").replace(/\D/g, "");
  return c.length === 10 ? `91${c}` : c;
};

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "Missing Supabase server credentials" }, { status: 500 });
  const db = createClient(url, key);

  const now = new Date();
  const today = istDate(now);
  const tomorrow = istDate(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const month = today.slice(0, 7);
  const dateLabel = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });

  // ---- Turf bookings (same maths as the admin dashboard cards) ----
  const { data: bookings, error: bErr } = await db.from("bookings").select("*");
  if (bErr) {
    console.error("Daily summary: bookings load failed", bErr);
    return NextResponse.json({ error: bErr.message }, { status: 500 });
  }

  let todayMatches = 0, tomorrowMatches = 0, pendingDue = 0, cash = 0, upi = 0;
  (bookings || []).forEach((b: any) => {
    const bDate = String(b.booking_date || "").split("T")[0];
    const cDate = String(b.created_at || "").split("T")[0];
    const pDate = b.payment_date;
    const advance = Number(b.advance_amount || 0);
    const totalPaid = Number(b.total_amount || 0) - Number(b.balance_amount || 0);
    const cashTotal = Number(b.cash_received || 0);
    const upiTotal = Math.max(0, totalPaid - cashTotal);

    if (bDate === today) { todayMatches++; pendingDue += Number(b.balance_amount || 0); }
    if (bDate === tomorrow) tomorrowMatches++;

    if (cDate === today) {
      if (b.customer_name === "Offline Booking") {
        if (pDate === today) { cash += cashTotal; upi += upiTotal; }
      } else {
        upi += advance;
        if (pDate === today && Number(b.balance_amount) === 0 && Number(b.total_amount) > advance) {
          cash += cashTotal;
          upi += Math.max(0, upiTotal - advance);
        }
      }
    } else if (pDate === today && Number(b.balance_amount) === 0) {
      cash += cashTotal;
      upi += Math.max(0, upiTotal - advance);
    }
  });

  // ---- Academy: fees collected today + students still due this month ----
  let academyCollected = 0, academyDue = 0;
  const { data: students } = await db
    .from("students")
    .select("created_at, student_payments(month_year, status, amount_paid, collected_at)")
    .is("deleted_at", null);
  (students || []).forEach((s: any) => {
    const recs = s.student_payments || [];
    recs.forEach((p: any) => {
      if (p.status === "settled" && p.collected_at && istDate(new Date(p.collected_at)) === today) {
        academyCollected += Number(p.amount_paid || 0);
      }
    });
    const rec = recs.find((p: any) => p.month_year === month);
    if (rec) { if (rec.status !== "settled" && rec.status !== "not_enrolled") academyDue++; }
    else if (istDate(new Date(s.created_at)).slice(0, 7) <= month) academyDue++;
  });

  const params = [
    dateLabel,                          // {{1}}
    String(todayMatches),               // {{2}}
    String(tomorrowMatches),            // {{3}}
    rupee(cash),                        // {{4}}
    rupee(upi),                         // {{5}}
    rupee(cash + upi),                  // {{6}}
    rupee(pendingDue),                  // {{7}}
    rupee(academyCollected),            // {{8}}
    String(academyDue),                 // {{9}}
  ];

  if (new URL(req.url).searchParams.get("dry")) {
    return NextResponse.json({ dryRun: true, to: RECIPIENTS.map((r) => ({ name: r.name, phone: formatPhone(r.phone) })), template: TEMPLATE_NAME, params });
  }

  const phoneId = process.env.META_PHONE_NUMBER_ID;
  const token = process.env.META_ACCESS_TOKEN;
  if (!phoneId || !token) return NextResponse.json({ error: "Missing Meta credentials" }, { status: 500 });

  // One failure must not stop the other person from getting the summary
  const results = await Promise.all(
    RECIPIENTS.map(async (r) => {
      try {
        const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: formatPhone(r.phone),
            type: "template",
            template: {
              name: TEMPLATE_NAME,
              language: { code: "en" },
              components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text: clean(text) })) }],
            },
          }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          console.error(`Daily summary WhatsApp failed for ${r.name}:`, data?.error);
          return { name: r.name, ok: false, error: data?.error?.error_user_msg || data?.error?.message || "WhatsApp send failed", code: data?.error?.code };
        }
        return { name: r.name, ok: true };
      } catch (e: any) {
        return { name: r.name, ok: false, error: e?.message || "Network error" };
      }
    })
  );

  const allOk = results.every((r) => r.ok);
  return NextResponse.json({ success: allOk, results, params }, { status: allOk ? 200 : results.some((r) => r.ok) ? 207 : 502 });
}