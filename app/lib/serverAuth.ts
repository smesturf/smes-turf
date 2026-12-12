// SERVER-ONLY helpers that decide "is this request allowed?"
import { createHmac, timingSafeEqual } from "crypto";
import { supabaseAdmin } from "./supabaseAdmin";

/** Returns the logged-in staff user for a request, or null. Token comes from `Authorization: Bearer <token>`. */
export async function getStaffUser(req: Request, fallbackToken?: unknown) {
  const header = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const token = header || (typeof fallbackToken === "string" ? fallbackToken : "");
  if (!token) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

/** Cron jobs must send `Authorization: Bearer <CRON_SECRET>`. Fails closed if the secret is not configured. */
export function isCronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return safeEqual(req.headers.get("authorization") || "", `Bearer ${secret}`);
}

/** Constant-time string comparison */
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Checks Meta's `X-Hub-Signature-256` header against the raw request body. */
export function isValidMetaSignature(rawBody: string, signatureHeader: string | null) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !signatureHeader) return false;
  const expected = "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(signatureHeader, expected);
}
