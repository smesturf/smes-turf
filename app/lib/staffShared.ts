// Shared by /admin and /subadmin: motion presets, IST date helpers and coaching constants.
// (Moved out of the two big page files so there is one copy to maintain.)

export const easeOut = [0.22, 1, 0.36, 1] as const;

export const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: easeOut } },
};

export const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.06, delayChildren: 0.05 } },
};

export const rowItem = {
  hidden: { opacity: 0, x: -12 },
  show: { opacity: 1, x: 0, transition: { duration: 0.35, ease: easeOut } },
};

// ⚙️ Midnight Rollover Helpers 
export const getTodayStr = () => {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};
export const getTomorrowStr = () => {
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  return tomorrowDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
};

// Shared styling for coaching form fields (16px on phones so iOS doesn't zoom on focus)
export const coachingInputCls =
  "w-full p-3.5 min-h-[48px] bg-neutral-950 border border-neutral-800 focus:border-lime-400 outline-none text-base sm:text-sm font-medium text-white placeholder:text-neutral-600 transition-colors rounded-none";
export const coachingLabelCls = "text-[11px] font-mono uppercase tracking-widest text-neutral-400";

// 🇮🇳 Month helpers (always IST, so the month rolls over at IST midnight on the 1st)
export const shiftMonth = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
export const monthLabelOf = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};
export const istMonthOfTimestamp = (ts?: string) =>
  ts ? new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7) : "";
export const istDayOfTimestamp = (ts?: string) =>
  ts ? Number(new Date(ts).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(8, 10)) : 0;
// "Added on" stamp shown in the student's history, always in IST
export const fmtAddedOn = (ts?: string) =>
  ts
    ? new Date(ts).toLocaleString("en-GB", {
        timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
        hour: "2-digit", minute: "2-digit", hour12: true,
      })
    : "-";
// A student "owes" a month only if they have no settled payment AND had already joined by then
export const isDue = (s: any) => s.payment_status !== "settled" && s.payment_status !== "not_enrolled";

// Paused month (student temporarily away): stored as "not_enrolled" so dues and reminders skip it
export const PAUSED_METHOD = "Paused";
export const isPaused = (rec: any) => rec?.status === "not_enrolled" && rec?.payment_method === PAUSED_METHOD;

// Coaching started in September 2026 — no earlier months are shown anywhere
export const COACHING_START_MONTH = "2026-09";

// New students who join on or after this day of the month can pay half the fee for that first month
export const HALF_FEE_FROM_DAY = 13;

export type BatchTabType = "Morning Batch" | "Evening Batch";

// "Starts next month": a student who joins late in the month can be enrolled now but only owes
// fees from next month. We store this as a "not_enrolled" payment record for the current month,
// which every screen, report and reminder already treats as "nothing due".
export const nextMonthLabel = (ym: string) => monthLabelOf(shiftMonth(ym, 1));
