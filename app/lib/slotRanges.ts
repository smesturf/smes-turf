// Academy slot-range helpers used by /admin.

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// 30-minute slot labels exactly as the customer page uses them (5:00 AM – 10:30 PM)
export const ALL_SLOT_LABELS: string[] = (() => {
  const out: string[] = [];
  for (let mins = 5 * 60; mins <= 22 * 60 + 30; mins += 30) {
    const h24 = Math.floor(mins / 60);
    const m = mins % 60;
    const ap = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 || 12;
    out.push(`${String(h12).padStart(2, "0")}:${m === 0 ? "00" : "30"} ${ap}`);
  }
  return out;
})();

// ⏱️ Academy hours are picked as "from → to" ranges; they are expanded to the same 30-min slot
// labels as before when saving, so the customer page and the API need no change.
export const SLOT_STEP = 30;
export const RANGE_MIN = 5 * 60; // 05:00 AM
export const RANGE_MAX = 23 * 60; // 11:00 PM (end of the last 30-min slot, 10:30 PM)
export type TimeRange = { from: number; to: number }; // minutes since midnight

export const minsToLabel = (mins: number) => {
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ap = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${m === 0 ? "00" : "30"} ${ap}`;
};
export const FROM_OPTIONS: number[] = (() => {
  const out: number[] = [];
  for (let m = RANGE_MIN; m < RANGE_MAX; m += SLOT_STEP) out.push(m);
  return out;
})();
export const TO_OPTIONS: number[] = FROM_OPTIONS.map((m) => m + SLOT_STEP);

export const rangesToSlots = (ranges: TimeRange[]): string[] => {
  const set = new Set<number>();
  ranges.forEach((r) => {
    for (let m = r.from; m < r.to; m += SLOT_STEP) set.add(m);
  });
  return [...set].sort((a, b) => a - b).map(minsToLabel);
};
export const slotsToRanges = (slots: string[]): TimeRange[] => {
  const byLabel = new Map(FROM_OPTIONS.map((m) => [minsToLabel(m), m]));
  const mins = slots
    .map((l) => byLabel.get(l))
    .filter((m): m is number => m !== undefined)
    .sort((a, b) => a - b);
  const out: TimeRange[] = [];
  mins.forEach((m) => {
    const last = out[out.length - 1];
    if (last && last.to === m) last.to = m + SLOT_STEP;
    else if (!last || m >= last.to) out.push({ from: m, to: m + SLOT_STEP });
  });
  return out;
};
export const rangesText = (ranges: TimeRange[]) =>
  ranges.map((r) => `${minsToLabel(r.from)} – ${minsToLabel(r.to)}`).join(", ");
