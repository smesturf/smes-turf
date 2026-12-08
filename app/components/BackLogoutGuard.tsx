"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Phone/browser BACK button = "are you sure you want to log out?"
 *
 * - Uses an in-page dialog (not window.confirm). Mobile browsers suppress or auto-dismiss repeated
 *   confirm() popups, which is why the 2nd back press used to close the app.
 * - Every back press is caught and the guard entry is put back, so back can never leave the app
 *   until the person taps "Log out".
 * - Chrome ignores history entries that were added without a tap, so after each back press we add
 *   one more guard entry on the very next tap/keypress (a real user action).
 */
export default function BackLogoutGuard({ onLogout }: { onLogout: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const logoutRef = useRef(onLogout);
  logoutRef.current = onLogout;

  useEffect(() => {
    const push = () => window.history.pushState({ staffBackGuard: true }, "", window.location.href);
    let needsRearm = false;

    push();

    const onPopState = () => {
      push(); // put the guard back immediately so the next back press is caught too
      needsRearm = true;
      setOpen(true); // already open? stays open
    };

    const rearm = () => {
      if (!needsRearm) return;
      needsRearm = false;
      push(); // added during a real tap, so the browser will not skip it
    };

    window.addEventListener("popstate", onPopState);
    window.addEventListener("pointerdown", rearm, { passive: true });
    window.addEventListener("keydown", rearm);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("pointerdown", rearm);
      window.removeEventListener("keydown", rearm);
    };
  }, []);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="back-logout-title"
    >
      <div className="w-full max-w-sm border border-neutral-800 bg-neutral-950 p-6 text-center shadow-2xl">
        <h2 id="back-logout-title" className="text-lg font-black text-white">
          Are you sure you want to log out?
        </h2>
        <p className="mt-2 text-xs font-mono text-neutral-500">Going back will end your session.</p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={busy}
            className="border border-neutral-700 bg-neutral-900 py-3 text-xs font-mono uppercase tracking-widest text-neutral-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await logoutRef.current();
              } finally {
                setBusy(false);
                setOpen(false);
              }
            }}
            className="bg-red-500 py-3 text-xs font-black uppercase tracking-widest text-white hover:bg-red-400 disabled:opacity-60"
          >
            {busy ? "..." : "Log out"}
          </button>
        </div>
      </div>
    </div>
  );
}
