"use client";

import { QRCodeSVG } from "qrcode.react";

// Payee that receives the money. Change here if the UPI ID ever changes.
const UPI_ID = "nssandesha@axl";
const PAYEE_NAME = "SMES TURF";

/**
 * UPI QR with the amount built in. When the customer scans it, their UPI app opens
 * with the amount already filled in (e.g. 2500), so they don't type it themselves.
 */
export default function UpiQr({ amount, note = "SMES Turf Booking" }: { amount: number; note?: string }) {
  const amt = Math.round(Number(amount) * 100) / 100;

  if (!Number.isFinite(amt) || amt <= 0) {
    return (
      <div className="w-48 h-48 flex items-center justify-center text-center text-[11px] font-mono text-neutral-400 border border-neutral-700 rounded-md p-4">
        Enter the UPI amount to generate the QR
      </div>
    );
  }

  const params = new URLSearchParams({
    pa: UPI_ID,
    pn: PAYEE_NAME,
    am: amt.toFixed(2),
    cu: "INR",
    tn: note,
  });
  const upiUrl = `upi://pay?${params.toString().replace(/\+/g, "%20")}`;

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="bg-white p-3 rounded-md border border-neutral-700 shadow-[0_0_15px_rgba(163,230,53,0.1)]">
        <QRCodeSVG value={upiUrl} size={192} level="M" />
      </div>
      <span className="text-lime-400 font-mono text-sm font-bold">Pay ₹{amt}</span>
    </div>
  );
}