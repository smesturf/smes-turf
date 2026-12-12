// Single source of truth for the VIP loyalty rules.
// Used by the booking page (display) and by /api/create-order + /api/verify-booking (the real price).
// Pure functions only: no Supabase or browser imports, so it is safe on both client and server.

export const LOYALTY_START_DATE = "2026-09-21"; // spend counts from this date
export const LOYALTY_STEP = 11000; // every ₹11,000 of spend earns 1 reward
export const LOYALTY_REWARD = 1000; // each reward = ₹1,000 off

// Columns the loyalty calculation needs from the `bookings` table
export const LOYALTY_BOOKING_COLUMNS =
  "duration_minutes, booking_type, total_amount, loyalty_discount, booking_status";

export type LoyaltyRates = { full_hour: number; half_hour: number };

/**
 * Adds up a customer's past bookings.
 * - totalSpend: value of all non-cancelled bookings at the normal price
 * - loyaltyGivenTotal: ₹ of loyalty discount already given on them
 * Cancelled bookings are ignored, so their reward is given back.
 */
export function summarizeLoyalty(rows: any[] | null | undefined, rates: LoyaltyRates) {
  let totalSpend = 0;
  let loyaltyGivenTotal = 0;

  (rows || []).forEach((b: any) => {
    if (String(b.booking_status || "").toLowerCase().includes("cancel")) return;

    const mins = b.duration_minutes || 60;
    const isHalf = b.booking_type === "Half Court";
    let base = Math.round((mins / 60) * (isHalf ? rates.half_hour : rates.full_hour));

    // If an offline booking has a higher manual total, trust it
    if (b.total_amount !== null && b.total_amount !== undefined && b.total_amount > base) {
      base = b.total_amount;
    }

    totalSpend += base;
    loyaltyGivenTotal += Number(b.loyalty_discount || 0);
  });

  return { totalSpend, loyaltyGivenTotal };
}

/** Rewards already used = ₹ of loyalty discount recorded ÷ ₹1,000 */
export const rewardsUsedFrom = (loyaltyGivenTotal: number) =>
  Math.floor(loyaltyGivenTotal / LOYALTY_REWARD);

/** Rewards earned, optionally including the booking being made right now */
export const rewardsEarnedFrom = (totalSpend: number, currentBookingBase = 0) =>
  Math.floor((totalSpend + currentBookingBase) / LOYALTY_STEP);

/** True when this booking earns (or already holds) an unused reward */
export const isRewardAvailable = (
  totalSpend: number,
  currentBookingBase: number,
  loyaltyGivenTotal: number
) => rewardsEarnedFrom(totalSpend, currentBookingBase) > rewardsUsedFrom(loyaltyGivenTotal);

/** ₹ still to spend before the next reward unlocks */
export const amountToNextReward = (totalSpend: number) =>
  LOYALTY_STEP - (totalSpend % LOYALTY_STEP);
