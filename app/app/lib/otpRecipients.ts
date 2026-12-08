// Server-side only: who gets the WhatsApp OTP.
// Rule: Abhay ALWAYS receives the OTP. The person who requested it receives it too.
// If Abhay is the one requesting, only Abhay receives it.
// (Email OTP is unchanged and is handled separately in api/admin-otp.)

export const OTP_OWNER_ID = "abhay";

// 10-digit Indian mobile numbers, keyed by the staff account id in lib/staff.ts
export const STAFF_WHATSAPP: Record<string, string> = {
  abhay: "8660064676",
  ullas: "8453095258",
  ravi: "7829651872",
  sandesh: "9008414508", // Sandeep / Sandesh - same person, id as in STAFF_ACCOUNTS
};

// Login email -> staff id (mirrors STAFF_ACCOUNTS in lib/staff.ts; no browser imports here)
const EMAIL_TO_ID: Record<string, string> = {
  "sports+abhay@smesturf.com": "abhay",
  "sports+anand@smesturf.com": "anand",
  "sports+ullas@smesturf.com": "ullas",
  "sports+sandesh@smesturf.com": "sandesh",
  "sports+ravi@smesturf.com": "ravi",
  "sports+coach@smesturf.com": "coach",
};

export const staffIdFromEmail = (email?: string | null) =>
  EMAIL_TO_ID[(email || "").toLowerCase()] || null;

// Display names, keyed by staff id (mirrors STAFF_ACCOUNTS in lib/staff.ts; no browser imports here)
const STAFF_NAMES: Record<string, string> = {
  abhay: "Abhay",
  anand: "Anand K",
  ullas: "Ullas",
  sandesh: "Sandesh",
  ravi: "Ravi",
  coach: "Coach",
};

/** Name of the person behind a verified login (null if unknown). */
export const staffNameFromId = (id?: string | null) => (id ? STAFF_NAMES[id] || null : null);

const toWaPhone = (phone?: string) => {
  const cleaned = String(phone || "").replace(/\D/g, "");
  return cleaned.length === 10 ? `91${cleaned}` : cleaned;
};

/** WhatsApp numbers (with country code) that should get the OTP for this requester. */
export function whatsappRecipients(requesterId: string | null): string[] {
  const ids = new Set<string>([OTP_OWNER_ID]);
  if (requesterId && STAFF_WHATSAPP[requesterId]) ids.add(requesterId);
  return Array.from(ids)
    .map((id) => toWaPhone(STAFF_WHATSAPP[id]))
    .filter(Boolean);
}
