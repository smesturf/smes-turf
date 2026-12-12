// SERVER-ONLY: OTP codes are stored as a keyed hash, never as plain text.
import { createHmac } from "crypto";

export function hashOtp(email: string, otp: string) {
  const pepper = process.env.OTP_PEPPER || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return createHmac("sha256", pepper).update(`${email}:${otp}`).digest("hex");
}
