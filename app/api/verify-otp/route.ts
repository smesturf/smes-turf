import { NextResponse } from "next/server";
import { supabaseAdmin } from "../../lib/supabaseAdmin";
import { hashOtp } from "../../lib/otpHash";
import { safeEqual } from "../../lib/serverAuth";

const MAX_WRONG_ATTEMPTS = 5; // after this the code is destroyed and a new one must be requested

export async function POST(request: Request) {
  try {
    const { email, otp } = await request.json();
    if (typeof email !== "string" || typeof otp !== "string" || !/^\d{6}$/.test(otp.trim())) {
      return NextResponse.json({ error: "Incorrect OTP" }, { status: 400 });
    }
    const safeEmail = email.toLowerCase().trim();

    let hasAttempts = true;
    let res: any = await supabaseAdmin
      .from("otp_verifications")
      .select("otp, created_at, attempts")
      .eq("email", safeEmail)
      .maybeSingle();
    if (res.error) {
      // attempts column not created yet: still verify, just without the guess limit
      hasAttempts = false;
      res = await supabaseAdmin.from("otp_verifications").select("otp, created_at").eq("email", safeEmail).maybeSingle();
    }
    const data = res.data;
    if (res.error || !data) {
      return NextResponse.json({ error: "No OTP found for this email" }, { status: 400 });
    }

    // Expired (5 minutes)
    if (Date.now() - new Date(data.created_at).getTime() > 5 * 60 * 1000) {
      await supabaseAdmin.from("otp_verifications").delete().eq("email", safeEmail);
      return NextResponse.json({ error: "OTP has expired" }, { status: 400 });
    }

    // Too many wrong guesses
    if (hasAttempts && (data.attempts || 0) >= MAX_WRONG_ATTEMPTS) {
      await supabaseAdmin.from("otp_verifications").delete().eq("email", safeEmail);
      return NextResponse.json({ error: "Too many wrong attempts. Please request a new code." }, { status: 429 });
    }

    if (!safeEqual(String(data.otp), hashOtp(safeEmail, otp.trim()))) {
      if (hasAttempts) {
        await supabaseAdmin
          .from("otp_verifications")
          .update({ attempts: (data.attempts || 0) + 1 })
          .eq("email", safeEmail);
      }
      return NextResponse.json({ error: "Incorrect OTP" }, { status: 400 });
    }

    // Success: delete the used OTP so it can't be reused
    await supabaseAdmin.from("otp_verifications").delete().eq("email", safeEmail);
    return NextResponse.json({ success: true, message: "Verified" });
  } catch (error: any) {
    return NextResponse.json({ error: "Verification failed" }, { status: 500 });
  }
}
