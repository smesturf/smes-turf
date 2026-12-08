import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendFeeReminders } from "../../lib/feeReminders";

// Manual button route: app/api/whatsapp-fee-reminder/route.ts
// Any logged-in user (admin or subadmin) may send reminders; outsiders may not
async function isLoggedIn(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !url || !key) return false;
  const { data, error } = await createClient(url, key).auth.getUser(token);
  return !error && !!data?.user;
}

export async function POST(req: Request) {
  try {
    if (!(await isLoggedIn(req))) {
      return NextResponse.json({ error: "Please log in again to send reminders" }, { status: 401 });
    }
    const { students, month, fee, dueDay } = await req.json();
    if (!Array.isArray(students) || students.length === 0) {
      return NextResponse.json({ error: "No students supplied" }, { status: 400 });
    }
    const { sent, failed, reasons } = await sendFeeReminders({ students, month, fee, dueDay });
    return NextResponse.json({ success: true, sent, failed, reasons });
  } catch (error: any) {
    console.error("Fee reminder route error:", error);
    return NextResponse.json({ error: error?.message || "Internal Server Error" }, { status: 500 });
  }
}
