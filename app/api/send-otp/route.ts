import { NextResponse } from "next/server";
import { randomInt } from "crypto";
import nodemailer from "nodemailer";
import { supabaseAdmin } from "../../lib/supabaseAdmin";
import { hashOtp } from "../../lib/otpHash";

const COOLDOWN_SECONDS = 60; // wait between two codes for the same email
const MAX_SENDS_PER_HOUR = 5; // per email address
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const { email } = await request.json();
    if (typeof email !== "string" || email.length > 254 || !EMAIL_RE.test(email.trim())) {
      return NextResponse.json({ error: "A valid email is required" }, { status: 400 });
    }
    const safeEmail = email.toLowerCase().trim();

    // Look at the previous code for this email (counters need the columns from the SQL file;
    // if they are not created yet we still send, just without the hourly limit)
    let hasCounters = true;
    let prev = await supabaseAdmin
      .from("otp_verifications")
      .select("created_at, send_count, window_start")
      .eq("email", safeEmail)
      .maybeSingle();
    if (prev.error) {
      hasCounters = false;
      prev = (await supabaseAdmin.from("otp_verifications").select("created_at").eq("email", safeEmail).maybeSingle()) as any;
      if (prev.error) throw prev.error;
    }
    const row: any = prev.data;
    const now = Date.now();

    if (row?.created_at && now - new Date(row.created_at).getTime() < COOLDOWN_SECONDS * 1000) {
      return NextResponse.json({ error: "Please wait a minute before asking for another code." }, { status: 429 });
    }

    let sendCount = 1;
    let windowStart = new Date(now).toISOString();
    if (hasCounters && row?.window_start && now - new Date(row.window_start).getTime() < 60 * 60 * 1000) {
      if ((row.send_count || 0) >= MAX_SENDS_PER_HOUR) {
        return NextResponse.json({ error: "Too many codes requested. Please try again in an hour." }, { status: 429 });
      }
      sendCount = (row.send_count || 0) + 1;
      windowStart = row.window_start;
    }

    // Cryptographically secure 6-digit code, stored only as a hash
    const otp = String(randomInt(100000, 1000000));
    const record: Record<string, unknown> = {
      email: safeEmail,
      otp: hashOtp(safeEmail, otp),
      created_at: new Date(now).toISOString(),
    };
    if (hasCounters) Object.assign(record, { attempts: 0, send_count: sendCount, window_start: windowStart });

    const { error: dbError } = await supabaseAdmin.from("otp_verifications").upsert(record);
    if (dbError) throw dbError;

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_APP_PASSWORD },
    });

    await transporter.sendMail({
      from: `"SMES Turf" <${process.env.EMAIL_USER}>`,
      to: safeEmail,
      subject: "Your Arena Pass OTP",
      html: `<h2>Your OTP is: <strong>${otp}</strong></h2><p>This code is valid for 5 minutes.</p>`,
    });

    return NextResponse.json({ success: true, message: "OTP Sent" });
  } catch (error: any) {
    console.error("Send OTP Error:", error);
    return NextResponse.json({ error: "Failed to send OTP" }, { status: 500 });
  }
}
