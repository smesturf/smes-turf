"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Script from "next/script";
import Image from "next/image";
import { supabase } from "./lib/supabase";
import { motion, AnimatePresence, LayoutGroup } from "framer-motion";

/* ------------------------------------------------------------------ */
/* Motion Presets                                                    */
/* ------------------------------------------------------------------ */
const easeOut = [0.22, 1, 0.36, 1] as const;

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: easeOut } },
};

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08, delayChildren: 0.1 } },
};

const slotItem = {
  hidden: { opacity: 0, scale: 0.9, y: 8 },
  show: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.25, ease: easeOut } },
};

/* ------------------------------------------------------------------ */
/* Main Component                                                    */
/* ------------------------------------------------------------------ */
export default function Home() {
  const router = useRouter();

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");

  // 📱 Phone-first customer flow: phone -> (lookup) -> new (name+email) -> ready
  const [customerStage, setCustomerStage] = useState<"phone" | "lookup" | "new" | "ready">("phone");
  const [isReturning, setIsReturning] = useState(false);
  const autoFilledRef = useRef(false);
  
  const [sport, setSport] = useState("");
  const [bookingType, setBookingType] = useState("");
  
  const [bookingDate, setBookingDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [duration, setDuration] = useState(""); 

  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  // Slots that are blocked for Half Court too (2 half bookings, a full booking, admin block, academy)
  const [halfBlockedSlots, setHalfBlockedSlots] = useState<string[]>([]);
  // Slots held for Football Coaching on the selected date (so we can tell customers WHY they are blocked)
  const [academyBlockedSlots, setAcademyBlockedSlots] = useState<string[]>([]);
  // Slot the customer tapped that is only available as Half Court (waiting for confirmation)
  const [pendingHalfSlot, setPendingHalfSlot] = useState<string | null>(null);
  
  // 🏆 VIP LOYALTY TRACKER & SPECIAL OFFER STATE
  const [pastSpend, setPastSpend] = useState(0);
  const [isDiscountAvailable, setIsDiscountAvailable] = useState(false);
  const [isRegularVIP, setIsRegularVIP] = useState(false);
  const [isCheckingLoyalty, setIsCheckingLoyalty] = useState(false);
  const [specialOffer, setSpecialOffer] = useState<{
    discount_percent: number;
    start_date: string;
    end_date: string;
    reason: string;
  } | null>(null);

  // 🔒 CLIENT DATE STATE (Strictly IST)
  const [minDate, setMinDate] = useState("");

  const [weather, setWeather] = useState<{ temp: number; condition: string } | null>(null);
  // 🌧️ Hourly rain chance, keyed like "2026-11-14T17:00" (Mysuru / IST)
  const [rainForecast, setRainForecast] = useState<Record<string, number>>({});

  // 💰 Admin-controlled settings (fall back to these defaults if the database has none)
  const [pricing, setPricing] = useState({ full_hour: 2200, full_regular: 2400, half_hour: 1100, half_regular: 1500 });
  const [academyHours, setAcademyHours] = useState({
    enabled: true,
    start_date: "2026-09-15",
    days: [1, 2, 3, 4, 5],
    slots: ["06:00 AM", "06:30 AM", "05:30 PM", "06:00 PM"],
  });
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isPaymentLoading, setIsPaymentLoading] = useState(false);
  const [isProcessingBooking, setIsProcessingBooking] = useState(false);
  const [successData, setSuccessData] = useState<any>(null);

  const autoPassRef = useRef<HTMLDivElement>(null);

  /* -------- HELPER: TIME RANGE FORMATTER -------- */
  const getTimeRangeLabel = (startTimeStr: string, durationMins: number | string) => {
    if (!startTimeStr) return "";
    const parts = startTimeStr.split(" ");
    if (parts.length < 2) return startTimeStr;

    const [time, ampm] = parts;
    let [h, m] = time.split(":").map(Number);
    if (ampm === "PM" && h !== 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;

    const startTotal = h * 60 + m;
    const endTotal = startTotal + Number(durationMins || 60);

    const formatString = (t: number) => {
      const hours24 = Math.floor(t / 60) % 24;
      const mins = t % 60;
      const displayH = hours24 % 12 === 0 ? 12 : hours24 % 12;
      const displayAMPM = hours24 >= 12 ? "PM" : "AM";
      return `${String(displayH).padStart(2, "0")}:${String(mins).padStart(2, "0")} ${displayAMPM}`;
    };

    return `${startTimeStr} - ${formatString(endTotal)}`;
  };

  // End time only, e.g. "08:30 AM"
  const getSessionEnd = (startTimeStr: string, durationMins: number | string) =>
    getTimeRangeLabel(startTimeStr, durationMins).split(" - ")[1] || "";

  // Plain-words range, e.g. "07:30 AM to 08:30 AM"
  const getSessionRange = (startTimeStr: string, durationMins: number | string) =>
    startTimeStr && durationMins ? `${startTimeStr} to ${getSessionEnd(startTimeStr, durationMins)}` : startTimeStr;

  const formatDurationLabel = (mins: string) => {
    if (mins === "60") return "60 Mins (1 Hour)";
    if (mins === "90") return "90 Mins (1.5 Hours)";
    if (mins === "120") return "120 Mins (2 Hours)";
    if (mins === "150") return "150 Mins (2.5 Hours)";
    if (mins === "180") return "180 Mins (3 Hours)";
    return `${mins} Mins`;
  };

  /* -------- AUTOMATIC PASS DOWNLOAD TRIGGER -------- */
  useEffect(() => {
    if (successData) {
      const triggerAutoDownload = async () => {
        try {
          await new Promise((resolve) => setTimeout(resolve, 600));
          if (!autoPassRef.current) return;
          const { toPng } = await import("html-to-image");

          const dataUrl = await toPng(autoPassRef.current, {
            quality: 0.95,
            pixelRatio: 2,
            backgroundColor: "#0a0a0a",
            cacheBust: true,
          });

          const link = document.createElement("a");
          link.download = `SMES_Arena_Pass_${successData.referenceId || successData.bookingId}.png`;
          link.href = dataUrl;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } catch (err) {
          console.error("Auto-download error:", err);
        }
      };

      triggerAutoDownload();
    }
  }, [successData]);

  /* -------- Fetch Live Mysuru Weather -------- */
  useEffect(() => {
    const fetchWeather = async () => {
      try {
        const res = await fetch("https://api.open-meteo.com/v1/forecast?latitude=12.3400&longitude=76.6100&current_weather=true");
        const data = await res.json();
        
        if (data?.current_weather) {
          const temp = Math.round(data.current_weather.temperature);
          const code = data.current_weather.weathercode;
          
          let condition = "Clear Conditions";
          if (code >= 1 && code <= 3) condition = "Partly Cloudy";
          if (code >= 45 && code <= 48) condition = "Fog Warning";
          if (code >= 51 && code <= 67) condition = "Light Drizzle";
          if (code >= 71 && code <= 82) condition = "Heavy Rain";
          if (code >= 95) condition = "Thunderstorm Warning";

          setWeather({ temp, condition });
        }
      } catch (e) {
        console.log("Weather node sync isolated.");
      }
    };
    fetchWeather();
  }, []);

  /* -------- Hourly Rain Forecast (next 16 days) -------- */
  useEffect(() => {
    const fetchRain = async () => {
      try {
        const res = await fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=12.3400&longitude=76.6100&hourly=precipitation_probability&timezone=Asia%2FKolkata&forecast_days=16"
        );
        const data = await res.json();
        const times: string[] = data?.hourly?.time || [];
        const probs: (number | null)[] = data?.hourly?.precipitation_probability || [];
        const map: Record<string, number> = {};
        times.forEach((t, i) => {
          if (typeof probs[i] === "number") map[t] = probs[i] as number;
        });
        setRainForecast(map);
      } catch (e) {
        console.log("Rain forecast unavailable.");
      }
    };
    fetchRain();
  }, []);

  /* -------- Live Pricing & Academy Hours (set by admin) -------- */
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const { data } = await supabase.from("site_settings").select("key,value");
        (data || []).forEach((row: any) => {
          if (row.key === "pricing" && row.value) {
            setPricing((prev) => ({ ...prev, ...row.value }));
          }
          if (row.key === "academy_hours" && row.value) {
            setAcademyHours((prev) => ({ ...prev, ...row.value }));
          }
        });
      } catch (e) {
        console.log("Using default pricing.");
      }
    };
    loadSettings();
  }, []);

  /* -------- Phone-first customer lookup -------- */
  useEffect(() => {
    if (phone.length !== 10) {
      setCustomerStage("phone");
      setIsReturning(false);
      if (autoFilledRef.current) {
        // Details were auto-fetched for the previous number: clear them
        setName("");
        setEmail("");
        autoFilledRef.current = false;
      }
      return;
    }

    let cancelled = false;
    setCustomerStage("lookup");

    (async () => {
      let found: { customer_name?: string; email?: string } | null = null;
      try {
        const { data } = await supabase
          .from("bookings")
          .select("customer_name, email")
          .eq("phone", phone)
          .order("id", { ascending: false })
          .limit(1);
        if (data && data.length > 0 && data[0].customer_name && data[0].email) {
          found = data[0];
        }
      } catch (e) {
        console.log("Customer lookup failed, treating as new customer.");
      }
      if (cancelled) return;

      if (found) {
        // Old customer: fetch details and go straight to next step
        setName(found.customer_name as string);
        setEmail(found.email as string);
        autoFilledRef.current = true;
        setIsReturning(true);
        setCustomerStage("ready");
      } else {
        // New customer: ask name + email, then Next
        if (autoFilledRef.current) {
          setName("");
          setEmail("");
          autoFilledRef.current = false;
        }
        setIsReturning(false);
        setCustomerStage("new");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [phone]);

  /* -------- VIP Database Scanner & Special Percentage Offer Scanner -------- */
  useEffect(() => {
    const checkLoyalty = async () => {
      const cleanEmail = email.trim().toLowerCase();
      if (cleanEmail.includes("@") && cleanEmail.includes(".") && phone.length === 10) {
        setIsCheckingLoyalty(true);

        // 1. Check for Special Percentage Discount (Tournament Practice Offer)
        const { data: offerData } = await supabase
          .from("customer_discounts")
          .select("discount_percent, start_date, end_date, reason")
          .ilike("email", cleanEmail)
          .eq("phone", phone)
          .order("created_at", { ascending: false })
          .limit(1);

        if (offerData && offerData.length > 0) {
          setSpecialOffer(offerData[0]);
        } else {
          setSpecialOffer(null);
        }

        // 2. Check Regular VIP Loyalty (₹11,000 Tracker)
        const { data: vipData } = await supabase
          .from("regular_customers")
          .select("id")
          .ilike("email", cleanEmail)
          .eq("phone", phone)
          .limit(1);

        if (vipData && vipData.length > 0) {
          setIsRegularVIP(true);
          
          const { data: bookingData } = await supabase
            .from("bookings")
            .select("duration_minutes, booking_type, total_amount")
            .ilike("email", cleanEmail)
            .eq("phone", phone)
            .gte("booking_date", "2026-09-21"); 
            
          let pastTotalBase = 0;
          let pastTotalPaid = 0;

          if (bookingData && bookingData.length > 0) {
            bookingData.forEach((b: any) => {
              const mins = b.duration_minutes || 60;
              const isHalf = b.booking_type === "Half Court";
              let base = Math.round((mins / 60) * (isHalf ? 1100 : 2200));
              
              // ⚡ FIX: If offline booking has a higher manual total, trust it!
              if (b.total_amount !== null && b.total_amount > base) {
                  base = b.total_amount;
              }

              pastTotalBase += base;
              pastTotalPaid += (b.total_amount !== null ? b.total_amount : base);
            });
          }

          const earnedDiscounts = Math.floor(pastTotalBase / 11000);
          
          // ⚡ FIX: Math.max(0) absolutely prevents negative discounts from glitching the system
          const discountsReceived = Math.max(0, Math.round((pastTotalBase - pastTotalPaid) / 1000));
          
          setPastSpend(pastTotalBase);
          setIsDiscountAvailable(earnedDiscounts > discountsReceived);

        } else {
          setIsRegularVIP(false);
          setPastSpend(0);
          setIsDiscountAvailable(false);
        }
        setIsCheckingLoyalty(false);
      } else {
        setSpecialOffer(null);
        setIsRegularVIP(false);
        setPastSpend(0);
        setIsDiscountAvailable(false);
      }
    };
    
    const timeout = setTimeout(checkLoyalty, 600);
    return () => clearTimeout(timeout);
  }, [email, phone]);

  /* -------- IST Strict Min Date & Lively Refresh -------- */
  const getLocalDateString = () =>
    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  const [liveTick, setLiveTick] = useState(0);

  useEffect(() => {
    setMinDate(getLocalDateString());
    
    const interval = setInterval(() => setLiveTick(t => t + 1), 60000);

    const channel = supabase
      .channel("public:customer_sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "bookings" }, () => {
        setLiveTick(t => t + 1); 
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "blocked_slots" }, () => {
        setLiveTick(t => t + 1); 
      })
      .subscribe();

    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    if (bookingDate && bookingType) loadBookedSlots(bookingDate);
  }, [bookingDate, bookingType, liveTick, academyHours]);

  // ⚡ DYNAMIC PRICE CALCULATION, SPECIAL OFFER & VIP MATH
  const { baseAmount, regularAmount } = useMemo(() => {
    if (!bookingType || !duration) return { baseAmount: 0, regularAmount: 0 };
    const mins = Number(duration);
    if (bookingType === "Half Court") {
      return { baseAmount: Math.round((mins / 60) * pricing.half_hour), regularAmount: Math.round((mins / 60) * pricing.half_regular) };
    } else {
      return { baseAmount: Math.round((mins / 60) * pricing.full_hour), regularAmount: Math.round((mins / 60) * pricing.full_regular) };
    }
  }, [duration, bookingType, pricing]);

  // Price label for the session-length dropdown
  const sessionPrice = (mins: number) =>
    Math.round((mins / 60) * (bookingType === "Half Court" ? pricing.half_hour : pricing.full_hour));

  // 🌧️ Rain chance for the chosen slot (or the whole day until a slot is picked)
  const rainInfo = useMemo(() => {
    if (!bookingDate) return null;
    let fromH = 5;
    let toH = 22;
    const slotSpecific = Boolean(startTime && duration);
    if (slotSpecific) {
      const [t, ap] = startTime.split(" ");
      let [h, m] = t.split(":").map(Number);
      if (ap === "PM" && h !== 12) h += 12;
      if (ap === "AM" && h === 12) h = 0;
      const startMin = h * 60 + m;
      const endMin = startMin + Number(duration);
      fromH = Math.floor(startMin / 60);
      toH = Math.max(fromH, Math.ceil(endMin / 60) - 1);
    }
    let max = 0;
    let found = false;
    for (let h = fromH; h <= toH; h++) {
      const p = rainForecast[`${bookingDate}T${String(h).padStart(2, "0")}:00`];
      if (typeof p === "number") {
        found = true;
        if (p > max) max = p;
      }
    }
    return found ? { prob: max, slotSpecific } : null;
  }, [bookingDate, startTime, duration, rainForecast]);

  const checkComparisonDate = bookingDate || minDate;
  const isSpecialOfferValid = Boolean(
    specialOffer &&
    checkComparisonDate >= specialOffer.start_date &&
    checkComparisonDate <= specialOffer.end_date
  );

  const specialDiscountAmount = isSpecialOfferValid
    ? Math.round((baseAmount * Number(specialOffer?.discount_percent || 0)) / 100)
    : 0;

  const isLoyaltyDiscount = !isSpecialOfferValid && isRegularVIP && isDiscountAvailable;
  const loyaltyDiscountAmount = isLoyaltyDiscount ? 1000 : 0;
  const discountAmount = specialDiscountAmount + loyaltyDiscountAmount;
  
  const totalAmount = Math.max(0, baseAmount - discountAmount);
  
  const advanceAmount = Math.min(200, totalAmount);
  const advanceWithFee = advanceAmount > 0 ? advanceAmount + 5 : 0;

  // Generates slots ONLY from 5:00 AM to 10:30 PM
  const allSlots = useMemo(() => {
    const slots = [];
    for (let i = 10; i <= 45; i++) {
      const h = Math.floor(i / 2);
      const m = i % 2 === 0 ? "00" : "30";
      const ampm = h >= 12 ? "PM" : "AM";
      const displayH = h % 12 === 0 ? 12 : h % 12;
      slots.push(`${String(displayH).padStart(2, "0")}:${m} ${ampm}`);
    }
    return slots;
  }, []);

  const isSlotAvailableFor = (slot: string, blockedList: string[]) => {
    if (!bookingDate || !duration || !bookingType) return false;
    
    const [time, ampm] = slot.split(" ");
    let [hours, minutes] = time.split(":").map(Number);
    if (ampm === "PM" && hours !== 12) hours += 12;
    if (ampm === "AM" && hours === 12) hours = 0;
    const slotMinutes = hours * 60 + minutes;

    const endMinutes = slotMinutes + Number(duration);
    if (endMinutes > 23 * 60) return false;
    
    const segmentsNeeded = Number(duration) / 30;
    const slotIndex = allSlots.indexOf(slot);
    if (slotIndex === -1) return false;
    
    for (let i = 0; i < segmentsNeeded; i++) {
      const targetIndex = slotIndex + i;
      if (targetIndex >= allSlots.length) return false;
      const nextSlot = allSlots[targetIndex];
      if (blockedList.includes(nextSlot)) return false;
    }
    
    const today = getLocalDateString();
    if (bookingDate && bookingDate < today) return false;
    if (bookingDate !== today) return true;

    const istTimeStr = new Date().toLocaleTimeString("en-US", {
      timeZone: "Asia/Kolkata",
      hour12: false,
    });
    const [currentHours, currentMins] = istTimeStr.split(":").map(Number);
    const currentMinutes = currentHours * 60 + currentMins;
    
    return slotMinutes > currentMinutes;
  };

  const isSlotAvailable = (slot: string) => isSlotAvailableFor(slot, bookedSlots);

  // Customer is looking at Full Court, slot is not free for Full Court,
  // but one half court is still free for the whole duration.
  const isHalfOnlySlot = (slot: string) =>
    bookingType === "Full Court" &&
    !isSlotAvailableFor(slot, bookedSlots) &&
    isSlotAvailableFor(slot, halfBlockedSlots);

  // True when a slot is unavailable because (part of) it falls inside Football Coaching hours
  const isAcademyBlocked = (slot: string) => {
    if (!bookingDate || !duration || !bookingType || academyBlockedSlots.length === 0) return false;
    const idx = allSlots.indexOf(slot);
    if (idx === -1) return false;
    const needed = Number(duration) / 30;
    for (let i = 0; i < needed; i++) {
      const s = allSlots[idx + i];
      if (!s) return false;
      if (academyBlockedSlots.includes(s)) return true;
      if (bookedSlots.includes(s)) return false;
    }
    return false;
  };

  // Friendly "06:00 AM – 07:00 AM" ranges of today's coaching hours, for the notice under the grid
  const academyRangesLabel = useMemo(() => {
    const idxs = academyBlockedSlots
      .map((s) => allSlots.indexOf(s))
      .filter((i) => i !== -1)
      .sort((a, b) => a - b);
    if (idxs.length === 0) return "";
    const ranges: string[] = [];
    let start = idxs[0];
    let prev = idxs[0];
    const close = (s: number, e: number) => {
      const endLabel = allSlots[e + 1] ?? "11:00 PM";
      ranges.push(`${allSlots[s]} – ${endLabel}`);
    };
    for (let k = 1; k < idxs.length; k++) {
      if (idxs[k] === prev + 1) { prev = idxs[k]; continue; }
      close(start, prev);
      start = idxs[k];
      prev = idxs[k];
    }
    close(start, prev);
    return ranges.join("  ·  ");
  }, [academyBlockedSlots, allSlots]);

  useEffect(() => {
    if (startTime && !isSlotAvailable(startTime)) setStartTime("");
  }, [bookingDate, bookedSlots, duration, bookingType, liveTick]);

  const loadBookedSlots = async (dateStr: string) => {
    if (!bookingType) return; 

    const selectedDate = new Date(`${dateStr}T00:00:00+05:30`);
    const prevDate = new Date(selectedDate.getTime() - 24 * 60 * 60 * 1000);

    const currentDateStr = dateStr;
    const prevDateStr = prevDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

    const { data: bookingsData, error } = await supabase
      .from("bookings")
      .select("start_time, duration_minutes, booking_type, court_number, booking_date")
      .in("booking_date", [prevDateStr, currentDateStr]);

    const { data: blockedData } = await supabase
      .from("blocked_slots")
      .select("start_time, duration_minutes, court_number, booking_date") 
      .in("booking_date", [prevDateStr, currentDateStr]);

    if (error) {
      console.log(error);
      return;
    }

    const slotCounts: Record<string, number> = {};

    const processSlots = (dataArray: any[] | null, isBlock = false) => {
      if (!dataArray) return;
      
      dataArray.forEach((slot: any) => {
        if (!slot.start_time) return;
        const time = slot.start_time.substring(0, 5);
        const [h, m] = time.split(":");
        let startMinutes = Number(h) * 60 + Number(m);
        const slotsToBlock = (slot.duration_minutes || 60) / 30;

        for (let i = 0; i < slotsToBlock; i++) {
          let currentMinute = startMinutes + i * 30;
          let isSlotForToday = false;

          if (slot.booking_date === currentDateStr) {
            if (currentMinute < 24 * 60) isSlotForToday = true;
          } else if (slot.booking_date === prevDateStr) {
            if (currentMinute >= 24 * 60) {
              isSlotForToday = true;
              currentMinute = currentMinute - (24 * 60); 
            }
          }

          if (isSlotForToday) {
            const hour24 = Math.floor(currentMinute / 60);
            const minute = currentMinute % 60;
            const ampm = hour24 >= 12 ? "PM" : "AM";
            const hour12 = hour24 % 12 || 12;
            const slotLabel = `${String(hour12).padStart(2, "0")}:${String(minute).padStart(2, "0")} ${ampm}`;

            let type = slot.booking_type; 
            
            if (isBlock) {
               if (slot.court_number === "Full Court" || slot.court_number === "Both Courts" || !slot.court_number) {
                  type = "Full Court";
               } else {
                  type = "Half Court";
               }
            }

            if (type === "Full Court") {
              slotCounts[slotLabel] = 999; 
            } else {
              slotCounts[slotLabel] = (slotCounts[slotLabel] || 0) + 1; 
            }
          }
        }
      });
    };

    processSlots(bookingsData, false);
    processSlots(blockedData, true);

    const blocked: string[] = [];
    const halfBlocked: string[] = [];
    Object.entries(slotCounts).forEach(([slot, count]) => {
      // Half Court is blocked only when both halves are taken (or a full booking/block exists)
      if (count >= 2) halfBlocked.push(slot);
      if (bookingType === "Full Court") {
        if (count >= 1) blocked.push(slot); 
      } else {
        if (count >= 2) blocked.push(slot); 
      }
    });

    const dayOfWeek = new Date(`${dateStr}T00:00:00+05:30`).getDay();

    const academyToday: string[] = [];
    if (academyHours.enabled && dateStr >= academyHours.start_date && academyHours.days.includes(dayOfWeek)) {
      academyHours.slots.forEach(slot => {
        academyToday.push(slot);
        if (!blocked.includes(slot)) blocked.push(slot);
        if (!halfBlocked.includes(slot)) halfBlocked.push(slot);
      });
    }

    setAcademyBlockedSlots(academyToday);
    setBookedSlots(blocked);
    setHalfBlockedSlots(halfBlocked);
  };

  /* -------- Secure Razorpay Intent -------- */
  const openRazorpay = async () => {
    if (!name || !phone || !email || !sport || !bookingType || !bookingDate || !startTime) {
      alert("⚠️ Please fill all fields, select a sport, arena configuration, and a valid time slot.");
      return;
    }
    if (phone.length !== 10) {
      alert("⚠️ Invalid Phone Number: Please enter exactly 10 digits.");
      return;
    }

    setIsPaymentLoading(true); 

    try {
      const response = await fetch("/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingDate,
          startTime,
          duration,
          bookingType,
          amount: advanceWithFee,
          totalAmount,
          name,
          phone,
          email,
          sport
        })
      });

      const orderData = await response.json();

      if (!response.ok) {
        setIsPaymentLoading(false);
        alert(`❌ ${orderData.error || "Slot is no longer available. Please select another time."}`);
        loadBookedSlots(bookingDate); 
        return;
      }

      const options = {
        key: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "SMES Turf",
        description: "Advance Booking Payment",
        order_id: orderData.id,
        handler: async function (paymentRes: any) {
          await handleBooking(paymentRes);
        },
        prefill: {
          name: name,
          email: email,
          contact: `+91${phone}`, 
        },
        readonly: {
          name: true,
          email: true,
          contact: true, 
        },
      };

      if ((window as any).Razorpay) {
        const razor = new (window as any).Razorpay(options);
        razor.open();
        setIsPaymentLoading(false);
      } else {
        setIsPaymentLoading(false);
        alert("Payment gateway script still loading. Please try again.");
      }
    } catch (error) {
      setIsPaymentLoading(false);
      console.error("Order creation failed:", error);
      alert("Failed to initiate secure checkout.");
    }
  };

  /* -------- Secure Server Booking Handler -------- */
  const handleBooking = async (paymentData: any) => {
    setIsProcessingBooking(true);

    try {
      const response = await fetch("/api/verify-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentData,
          bookingDetails: {
            name, phone, email, sport, bookingType, bookingDate, startTime, duration, totalAmount
          }
        }),
      });

      const verifyData = await response.json();

      if (!response.ok) {
        setIsProcessingBooking(false);
        alert(`❌ ${verifyData.error || "Payment verification failed."}`);
        return;
      }

      const balanceAmount = totalAmount - advanceAmount;
      const bookingId = verifyData.booking?.id ? `#${verifyData.booking.id}` : "#----";
      const referenceId = verifyData.booking?.booking_reference || paymentData.razorpay_payment_id || "N/A";
      const advancePaid = advanceAmount;

      setIsProcessingBooking(false);

      setSuccessData({
        bookingId,
        referenceId,
        name,
        phone,
        sport,
        bookingType,
        date: bookingDate,
        time: startTime,
        duration,
        totalAmount,
        advancePaid,
        balance: balanceAmount
      });

      setName("");
      setEmail("");
      setPhone("");
      setBookingDate("");
      setStartTime("");
      setDuration("");
      setSport("");
      setBookingType("");
    } catch (error) {
      console.error(error);
      setIsProcessingBooking(false);
      alert("A network error occurred during confirmation.");
    }
  };

  const scrollToBooking = () => {
    const el = document.getElementById("booking-engine-section");
    if (el) el.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <main className="min-h-screen bg-neutral-950 text-neutral-100 font-sans tracking-tight antialiased relative w-full overflow-x-hidden">
      
      <Script id="razorpay-js" src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />

      {/* Background */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
        <div className="absolute top-0 inset-x-0 h-[400px] sm:h-[640px] bg-gradient-to-b from-lime-500/10 via-transparent to-transparent" />
        <motion.div
          animate={{ x: [0, 40, 0], y: [0, 30, 0] }}
          transition={{ duration: 18, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-[-5%] left-[-10%] w-[60%] h-[40%] bg-emerald-500/10 rounded-full blur-[80px] sm:blur-[120px]"
        />
        <motion.div
          animate={{ x: [0, -50, 0], y: [0, 40, 0] }}
          transition={{ duration: 22, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-[15%] right-[-10%] w-[50%] h-[50%] bg-lime-500/10 rounded-full blur-[80px] sm:blur-[120px]"
        />
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.5) 1px, transparent 1px)",
            backgroundSize: "60px 60px",
          }}
        />
      </div>

      {/* Header */}
      <motion.header
        variants={stagger}
        initial="hidden"
        animate="show"
        className="max-w-7xl mx-auto px-4 pt-6 sm:pt-16 pb-6 sm:pb-8 relative z-10 flex flex-col lg:items-start"
      >
        <motion.div
          variants={fadeUp}
          className="inline-flex items-center gap-1.5 px-3 py-1 sm:px-4 sm:py-1.5 rounded-full bg-slate-900/80 backdrop-blur border border-slate-800 text-[10px] sm:text-xs font-semibold uppercase tracking-widest text-lime-400 mb-3 sm:mb-6 mt-1 sm:mt-4 mx-auto lg:mx-0"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-pulse" />
          Elite Sports Venue
        </motion.div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-8 sm:gap-12 w-full">
          <div className="flex flex-col items-center lg:items-start text-center lg:text-left w-full lg:w-auto">
            <motion.div variants={fadeUp} className="flex items-center justify-center lg:justify-start gap-3 sm:gap-6 w-full">
              <div className="relative w-20 h-20 sm:w-24 sm:h-24 md:w-28 md:h-28 shrink-0 rounded-full overflow-hidden border-2 border-lime-400/40 shadow-[0_0_20px_rgba(163,230,53,0.15)] bg-neutral-900">
                <Image 
                  src="/photos/logo.png" 
                  alt="SMES Turf Logo" 
                  fill 
                  className="object-cover" 
                  priority 
                  unoptimized={true}
                />
              </div>

              <div className="flex flex-col items-start text-left">
                <h1 className="text-5xl sm:text-7xl md:text-8xl font-black tracking-tighter uppercase leading-none text-white whitespace-nowrap">
                  <span className="inline-block bg-clip-text text-transparent bg-gradient-to-b from-white via-white to-neutral-400">
                    SMES TURF
                  </span>
                </h1>

                <div className="flex items-center justify-start gap-1.5 text-[10px] sm:text-sm font-mono text-lime-400 uppercase tracking-wider mt-1 sm:mt-3 font-bold">
                  <span className="text-xs sm:text-base">📍</span>
                  <span>Vijayanagar, 2nd Stage, Mysuru</span>
                </div>
              </div>
            </motion.div>

            <motion.p
              variants={fadeUp}
              className="text-base sm:text-lg md:text-xl font-medium tracking-normal text-neutral-400 mt-5 sm:mt-6 max-w-xl mx-auto lg:mx-0 text-center lg:text-left px-2 lg:px-0"
            >
               Premium multisport arena built for high-performance{" "}
              <span className="text-lime-400">Football</span> &{" "}
              <span className="text-lime-400">Cricket</span> action.
            </motion.p>
          </div>

          <motion.div
            variants={fadeUp}
            className="w-full max-w-md mx-auto lg:max-w-sm lg:mx-0 flex flex-col gap-3 mt-4 lg:mt-0 shrink-0"
          >
            <motion.button
              whileHover={{ y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.35)" }}
              whileTap={{ scale: 0.97 }}
              onClick={scrollToBooking}
              type="button"
              className="w-full bg-lime-400 hover:bg-lime-300 text-black text-xs font-mono uppercase tracking-wider p-4 rounded-none transition-colors font-black text-center shadow-lg shadow-lime-400/10 cursor-pointer flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                <path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zm0-12H5V6h14v2z"/>
              </svg>
              <span>BOOK NOW</span>
            </motion.button>

            <div className="grid grid-cols-2 gap-2 w-full">
              <motion.a
                whileHover={{ y: -2, borderColor: "rgba(163,230,53,0.6)" }}
                whileTap={{ scale: 0.97 }}
                href="/my-booking"
                className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-[10px] sm:text-xs font-mono uppercase tracking-wider p-3 rounded-none transition-colors text-center flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4 fill-lime-400 shrink-0" viewBox="0 0 24 24">
                  <path d="M22 10V6c0-1.11-.9-2-2-2H4c-1.1 0-1.99.89-1.99 2v4c1.1 0 1.99.9 1.99 2s-.89 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2zm-2-1.46c-1.19.69-2 1.99-2 3.46s.81 2.77 2 3.46V18H4v-2.54c1.19-.69 2-1.99 2-3.46s-.81-2.77-2-3.46V6h16v2.54zM11 7h2v2h-2zm0 4h2v2h-2zm0 4h2v2h-2z"/>
                </svg>
                <span>MY BOOKINGS</span>
              </motion.a>

              <motion.a
                whileHover={{ y: -2, borderColor: "rgba(163,230,53,0.6)" }}
                whileTap={{ scale: 0.97 }}
                href="https://wa.me/918073064676"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-[10px] sm:text-xs font-mono uppercase tracking-wider p-3 rounded-none transition-colors text-center flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4 fill-emerald-400 shrink-0" viewBox="0 0 24 24">
                  <path d="M12.012 2c-5.506 0-9.969 4.458-9.969 9.968 0 1.764.453 3.487 1.313 5.013l-1.396 5.099 5.234-1.365c1.472.802 3.137 1.222 4.818 1.222l.004-.001c5.505 0 9.967-4.457 9.967-9.968 0-2.663-1.038-5.168-2.923-7.051-1.884-1.884-4.388-2.92-7.048-2.92zm5.834 14.161c-.247.693-1.229 1.272-1.996 1.423-.523.103-1.205.186-3.504-.76-2.942-1.21-4.839-4.204-4.986-4.401-.147-.197-1.198-1.593-1.198-3.038 0-1.445.759-2.158 1.028-2.451.269-.293.587-.366.783-.366.196 0 .392.001.564.01.185.009.434-.07.679.529.245.599.833 2.032.906 2.18.073.148.122.321.024.518-.098.197-.147.321-.293.494-.147.173-.309.387-.441.52-.147.148-.302.309-.13.576.173.268.767 1.267 1.648 2.051 1.134 1.009 2.091 1.321 2.385 1.469.294.148.465.123.637-.074.172-.197.735-.856.932-1.15.196-.294.392-.246.661-.148.269.098 1.714.808 2.008.955.294.148.49.222.563.346.073.123.073.717-.174 1.41z"/>
                </svg>
                <span>WHATSAPP</span>
              </motion.a>

              <motion.a
                whileHover={{ y: -2, borderColor: "rgba(163,230,53,0.6)" }}
                whileTap={{ scale: 0.97 }}
                href="https://instagram.com/smesturf"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-[10px] sm:text-xs font-mono uppercase tracking-wider p-3 transition-colors text-center flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4 fill-pink-500 shrink-0" viewBox="0 0 24 24">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                </svg>
                <span>INSTAGRAM</span>
              </motion.a>

              <motion.a
                whileHover={{ y: -2, borderColor: "rgba(163,230,53,0.6)" }}
                whileTap={{ scale: 0.97 }}
                href="https://maps.app.goo.gl/WdjhtGKsXMq5jcoz6"
                target="_blank"
                rel="noopener noreferrer"
                className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-[10px] sm:text-xs font-mono uppercase tracking-wider p-3 transition-colors text-center flex items-center justify-center gap-2"
              >
                <svg className="w-4 h-4 fill-red-400 shrink-0" viewBox="0 0 24 24">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/>
                </svg>
                <span>FIND ARENA</span>
              </motion.a>

              <motion.a
                whileHover={{ y: -2, borderColor: "rgba(163,230,53,0.6)" }}
                whileTap={{ scale: 0.97 }}
                href="tel:+918073064676"
                className="bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white text-[10px] sm:text-xs font-mono uppercase tracking-wider p-3 transition-colors text-center flex items-center justify-center gap-2 col-span-2"
              >
                <svg className="w-4 h-4 fill-lime-400 shrink-0" viewBox="0 0 24 24">
                  <path d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/>
                </svg>
                <span>CALL DESK</span>
              </motion.a>
            </div>
          </motion.div>
        </div>

        <motion.div
          variants={fadeUp}
          className="mt-8 sm:mt-12 inline-flex items-center justify-center lg:justify-start gap-3 sm:gap-4 bg-neutral-900/70 backdrop-blur border border-neutral-800 px-4 py-3 rounded-none w-full sm:w-auto mx-auto lg:mx-0"
        >
          <span className="flex h-2 w-2 relative flex-shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-lime-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-lime-500" />
          </span>
          <p className="text-[11px] sm:text-xs font-mono uppercase tracking-wide text-neutral-300">
            ⚡ Turf Rate: <span className="text-neutral-500 line-through mr-1 font-medium">₹{pricing.full_regular}</span> <span className="text-lime-400 font-bold">₹{pricing.full_hour} / Hr</span>
           </p>
        </motion.div>
      </motion.header>

      {/* Disciplines */}
      <motion.section
        variants={stagger}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.2 }}
        className="max-w-7xl mx-auto px-4 py-12 sm:px-6 sm:py-16 border-b border-neutral-900 relative z-10"
      >
        <motion.span variants={fadeUp} className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block mb-2">
          01 — Disciplines
        </motion.span>
        <motion.h2 variants={fadeUp} className="text-2xl sm:text-3xl font-black uppercase tracking-tight text-white mb-8 sm:mb-12">
          Sports Arena Layout
        </motion.h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-8">
          {[
             {
              tag: "01 // TRACK FIELD",
              title: "Football Arena",
              desc: "From fast-paced 7-A-side tactical clashes to open-field training drills.",
            },
            {
              tag: "02 // NET BOX",
              title: "Box Cricket",
              desc: "High-bounce, entirely enclosed system built for maximum velocity cricket action.",
            },
          ].map((card) => (
            <motion.div
              key={card.title}
              variants={fadeUp}
              whileHover={{ y: -4, borderColor: "rgba(163,230,53,0.4)" }}
              transition={{ duration: 0.3, ease: easeOut }}
              className="border border-neutral-900 bg-neutral-900/20 p-6 sm:p-8 flex flex-col justify-between group transition-colors min-h-[180px] sm:min-h-[220px]"
            >
              <div>
                 <span className="text-[11px] font-mono text-neutral-600 block mb-3 sm:mb-4">
                  {card.tag}
                </span>
                <h3 className="text-xl sm:text-2xl font-bold uppercase tracking-tight text-white group-hover:text-lime-400 transition-colors">
                  {card.title}
                </h3>
                <p className="text-neutral-400 text-xs sm:text-sm mt-2 max-w-sm">{card.desc}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </motion.section>

      {/* Media Gallery */}
      <motion.section
        variants={stagger}
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, amount: 0.2 }}
        className="max-w-7xl mx-auto px-4 py-12 sm:px-6 sm:py-16 border-b border-neutral-900 relative z-10"
      >
        <motion.span variants={fadeUp} className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block mb-2">
          02 — Media
        </motion.span>
        <motion.h2 variants={fadeUp} className="text-2xl sm:text-3xl font-black uppercase tracking-tight text-white mb-8">
          Turf Gallery
        </motion.h2>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {[
            "20260709_154856.jpg",
            "20260709_154916.jpg",
            "20260715_190724.jpg",
            "IMG-20260608-WA0005.jpg",
            "IMG-20260608-WA0007.jpg",
            "arena-1.jpg", 
            "arena-2.jpg"  
          ].map((imgSrc, idx) => (
            <motion.div key={imgSrc} variants={fadeUp} className={`relative h-40 sm:h-48 rounded-md overflow-hidden border border-neutral-800 bg-neutral-900/50 ${idx === 6 ? "col-span-2 sm:col-span-1 lg:col-span-2" : ""}`}>
              <Image 
                src={`/photos/${imgSrc}`} 
                alt={`Arena View ${idx + 1}`} 
                fill 
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                className="object-cover hover:scale-105 transition-transform duration-500" 
              />
            </motion.div>
          ))}
        </div>
      </motion.section>

      {/* Booking Engine */}
      <section
         id="booking-engine-section"
        className="max-w-7xl mx-auto px-4 py-12 sm:px-6 sm:py-20 relative z-10 scroll-mt-6"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">

          {/* Form Side */}
          <motion.div
            variants={stagger}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, amount: 0.15 }}
            className="lg:col-span-7 space-y-6 sm:space-y-8"
          >
            <motion.div variants={fadeUp} className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-neutral-500 block mb-2">
                 03 — Reservation
                </span>
                <h2 className="text-2xl sm:text-3xl font-black uppercase tracking-tight text-white">
                  Select and Secure Pitch
                </h2>
              </div>
              
              {weather && (
                <div className="bg-neutral-900/40 border border-neutral-800 px-4 py-2.5 inline-flex items-center gap-3">
                  <span className="text-xl">🌤️</span>
                  <div>
                    <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500">
                      Vijayanagar 2nd Stage
                    </span>
                    <span className="text-xs font-mono text-white font-bold">
                      {weather.temp}°C — <span className="text-lime-400">{weather.condition}</span>
                    </span>
                  </div>
                </div>
              )}
            </motion.div>

            <div className="space-y-4 sm:space-y-6">
              <motion.div variants={fadeUp} className="space-y-4 sm:space-y-6">
                <div className="space-y-2 relative max-w-md">
                  <label className="text-xs font-mono uppercase text-neutral-400 flex justify-between items-end">
                    <span>Phone Number</span>
                    {phone.length === 10 && (isCheckingLoyalty || specialOffer || isRegularVIP) && (
                      <span className="text-[9px] text-fuchsia-400 tracking-widest font-black">
                        {isCheckingLoyalty
                          ? "Checking..."
                          : specialOffer
                          ? `${specialOffer.discount_percent}% Offer Found`
                          : isRegularVIP
                          ? "👑 VIP"
                          : ""}
                      </span>
                    )}
                  </label>
                  <input
                    type="tel"
                    placeholder="Enter your 10-digit number"
                    value={phone}
                    onChange={(e) => {
                      let sanitized = e.target.value.replace(/\D/g, "");
                      if (sanitized.startsWith("0") && sanitized.length > 10) sanitized = sanitized.slice(1);
                      else if (sanitized.startsWith("91") && sanitized.length > 10) sanitized = sanitized.slice(2);
                      setPhone(sanitized.slice(0, 10));
                    }}
                    className="w-full p-4 bg-neutral-900/50 text-white font-mono border border-neutral-800 focus:border-lime-400 outline-none rounded-none transition-all text-base md:text-sm"
                  />
                  {customerStage === "phone" && (
                    <p className="text-[10px] font-mono text-neutral-500">Enter your number to get started.</p>
                  )}
                  {customerStage === "lookup" && (
                    <p className="text-[10px] font-mono text-lime-400 animate-pulse">Looking you up...</p>
                  )}
                </div>

                {/* NEW CUSTOMER: ask name + email, then Next */}
                {customerStage === "new" && (
                  <div className="space-y-4">
                    <p className="text-[11px] font-mono uppercase tracking-widest text-lime-400">
                      Looks like you&apos;re new here — tell us a bit about yourself
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                      <div className="space-y-2">
                        <label className="text-xs font-mono uppercase text-neutral-400">Full Name</label>
                        <input
                          type="text"
                          placeholder="Enter athlete name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          className="w-full p-4 bg-neutral-900/50 text-lime-400 font-bold border border-neutral-800 focus:border-lime-400 outline-none rounded-none transition-all text-base md:text-sm"
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-xs font-mono uppercase text-neutral-400">Email Address</label>
                        <input
                          type="email"
                          placeholder="Email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="w-full p-4 bg-neutral-900/50 text-white font-mono border border-neutral-800 focus:border-lime-400 outline-none rounded-none transition-all text-base md:text-sm"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCustomerStage("ready")}
                      disabled={!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())}
                      className={`w-full sm:w-auto px-8 py-4 font-mono text-xs uppercase tracking-widest font-black transition-all ${
                        !name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
                          ? "bg-neutral-900 border border-neutral-800 text-neutral-600 cursor-not-allowed"
                          : "bg-lime-400 hover:bg-lime-300 text-black border border-lime-400"
                      }`}
                    >
                      Next →
                    </button>
                  </div>
                )}

                {/* DETAILS CONFIRMED (returning auto-fetched, or new after Next) */}
                {customerStage === "ready" && (
                  <div className="flex items-center justify-between gap-3 bg-neutral-900/40 border border-neutral-800 px-4 py-3">
                    <div className="min-w-0">
                      <span className="block text-[9px] font-mono uppercase tracking-widest text-neutral-500">
                        {isReturning ? "Welcome back" : "Booking as"}
                      </span>
                      <span className="block text-sm font-bold text-lime-400 truncate">{name}</span>
                      <span className="block text-[11px] font-mono text-neutral-400 truncate">{email}</span>
                    </div>
                    {!isReturning && (
                      <button
                        type="button"
                        onClick={() => setCustomerStage("new")}
                        className="text-[10px] font-mono uppercase tracking-widest text-neutral-400 hover:text-lime-400 underline underline-offset-4"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                )}
              </motion.div>

              {customerStage === "ready" && (
              <>
              <motion.div variants={fadeUp} className="space-y-6">
                <div className="space-y-2">
                  <label className="text-xs font-mono uppercase text-neutral-400">Sport Discipline</label>
                  <div className="relative">
                    <select
                      value={sport}
                      onChange={(e) => setSport(e.target.value)}
                      className={`w-full p-4 bg-neutral-900 outline-none rounded-none appearance-none text-base md:text-sm transition-colors border ${sport ? "text-lime-400 font-bold border-neutral-800 focus:border-lime-400" : "text-neutral-500 border-neutral-800 focus:border-neutral-600"}`}
                    >
                      <option value="" disabled hidden>-- Select Sport --</option>
                      <option value="Football">⚽ Football</option>
                      <option value="Cricket">🏏 Cricket</option>
                    </select>
                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-slate-500 text-xs">▼</div>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-mono uppercase text-neutral-400 flex justify-between items-center">
                    <span>Arena Scale Configuration</span>
                    {bookingType ? (
                      <span className="text-lime-400 tracking-wider font-black">{bookingType.toUpperCase()}</span>
                    ) : (
                      <span className="text-red-400 tracking-wider font-black animate-pulse flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-red-400 rounded-full inline-block" /> REQUIRED
                      </span>
                    )}
                  </label>
                  
                  <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 bg-neutral-900/40 p-3 sm:p-4 border border-neutral-800">
                    <div className="relative w-full sm:w-2/3 h-32 sm:h-40 bg-[#0d2a13] border-2 border-neutral-700 rounded-sm overflow-hidden flex shadow-inner group">
                      <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-40 group-hover:opacity-70 transition-opacity duration-300 z-10">
                        <div className="w-0.5 h-full bg-white" />
                        <div className="absolute w-14 sm:w-20 h-14 sm:h-20 border-2 border-white rounded-full" />
                        <div className="absolute w-1.5 h-1.5 bg-white rounded-full" />
                        <div className="absolute left-0 w-8 sm:w-12 h-16 sm:h-24 border-2 border-l-0 border-white top-1/2 -translate-y-1/2" />
                        <div className="absolute right-0 w-8 sm:w-12 h-16 sm:h-24 border-2 border-r-0 border-white top-1/2 -translate-y-1/2" />
                      </div>

                      <div className="absolute inset-0 z-20 pointer-events-none flex">
                        {bookingType === "Half Court" ? (
                          <>
                            <motion.div 
                              initial={{ opacity: 0 }} animate={{ opacity: 1 }} 
                              className="w-1/2 h-full bg-lime-400/30 flex items-center justify-center border-r-2 border-lime-400 border-dashed backdrop-blur-[1px]"
                            >
                              <span className="text-lime-400 text-[10px] sm:text-xs font-black tracking-widest font-mono bg-black/80 px-2.5 py-1.5 shadow-lg border border-lime-400/30 uppercase">
                                5v5 Half
                              </span>
                            </motion.div>
                            <motion.div 
                              initial={{ opacity: 0 }} animate={{ opacity: 1 }} 
                              className="w-1/2 h-full bg-black/70 flex items-center justify-center"
                            >
                              <span className="text-neutral-500 text-[9px] font-bold tracking-widest font-mono uppercase bg-black/60 px-2 py-0.5 border border-neutral-800">
                                Unused Space
                              </span>
                            </motion.div>
                          </>
                        ) : bookingType === "Full Court" ? (
                          <>
                            <motion.div 
                              initial={{ opacity: 0 }} animate={{ opacity: 1 }} 
                              className="w-full h-full bg-lime-400/20 flex items-center justify-center backdrop-blur-[1px]"
                            >
                              <span className="text-lime-400 text-xs sm:text-sm font-black tracking-widest font-mono bg-black/80 px-4 py-2 shadow-[0_0_20px_rgba(163,230,53,0.3)] border border-lime-400/50 uppercase">
                                7v7 Full Arena
                              </span>
                            </motion.div>
                          </>
                        ) : (
                          <motion.div 
                            initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                            className="w-full h-full bg-lime-400/10 flex items-center justify-center backdrop-blur-[2px]"
                          >
                            <span className="text-lime-400 text-[10px] sm:text-xs font-bold tracking-widest font-mono uppercase bg-black/80 px-4 py-2 border border-lime-400/40 shadow-[0_0_15px_rgba(163,230,53,0.2)]">
                              Awaiting Selection
                            </span>
                          </motion.div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-row sm:flex-col w-full sm:w-1/3 gap-2">
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => setBookingType("Half Court")}
                        className={`flex-1 flex flex-col items-center justify-center py-3 px-3 transition-all border-2 ${
                          bookingType === "Half Court" 
                            ? "bg-lime-400 text-black border-lime-400 border-solid shadow-[0_0_20px_rgba(163,230,53,0.4)]" 
                            : "bg-neutral-900/80 text-white border-neutral-500 border-dashed hover:border-lime-400 hover:bg-lime-400/5 hover:text-lime-400"
                        }`}
                      >
                        <span className="text-[10px] uppercase tracking-widest mb-0.5 font-bold opacity-90">5v5 Mode</span>
                        <span className="font-mono font-black text-sm uppercase tracking-wider">Half Court</span>
                      </motion.button>
                      
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.96 }}
                        onClick={() => setBookingType("Full Court")}
                        className={`flex-1 flex flex-col items-center justify-center py-3 px-3 transition-all border-2 ${
                          bookingType === "Full Court" 
                            ? "bg-lime-400 text-black border-lime-400 border-solid shadow-[0_0_20px_rgba(163,230,53,0.4)]" 
                            : "bg-neutral-900/80 text-white border-neutral-500 border-dashed hover:border-lime-400 hover:bg-lime-400/5 hover:text-lime-400"
                        }`}
                      >
                        <span className="text-[10px] uppercase tracking-widest mb-0.5 font-bold opacity-90">7v7 Mode</span>
                        <span className="font-mono font-black text-sm uppercase tracking-wider">Full Arena</span>
                      </motion.button>
                    </div>
                  </div>
                </div>
              </motion.div>

              {/* Date Box */}
              <motion.div variants={fadeUp} className="space-y-2">
                <label className="text-xs font-mono uppercase text-neutral-400">Calendar Date</label>
                <div className="w-full box-border max-w-full overflow-hidden relative">
                  <input
                    type="date"
                    min={minDate}
                    value={bookingDate}
                    onChange={(e) => {
                      setBookingDate(e.target.value);
                    }}
                    className="w-full max-w-full box-border appearance-none p-4 bg-neutral-900 text-lime-400 font-bold font-mono border border-neutral-800 focus:border-lime-400 outline-none rounded-none text-base md:text-sm"
                    style={{ colorScheme: "dark" }}
                  />
                </div>
              </motion.div>

              {/* Session Length */}
              <motion.div variants={fadeUp} className="space-y-2 relative">
                <label className="text-xs font-mono uppercase text-neutral-400">Session Length</label>
                <div className="relative">
                  <select
                    disabled={!bookingDate || !bookingType} 
                    value={duration}
                    onChange={(e) => setDuration(e.target.value)}
                    className={`w-full p-4 bg-neutral-900 text-white border outline-none rounded-none appearance-none text-base md:text-sm transition-all ${
                         !bookingDate || !bookingType ?
                        "border-neutral-800/50 opacity-40 cursor-not-allowed text-neutral-500" : "border-neutral-800 focus:border-lime-400"
                    }`}
                  >
                    <option value="" disabled hidden>-- Select Session Length --</option> 
                    <option value="60">60 Minutes (1 Hour) {bookingType ? `(₹${sessionPrice(60)})` : ""}</option>
                    <option value="90">90 Minutes (1.5 Hours) {bookingType ? `(₹${sessionPrice(90)})` : ""}</option>
                    <option value="120">120 Minutes (2 Hours) {bookingType ? `(₹${sessionPrice(120)})` : ""}</option>
                    <option value="150">150 Minutes (2.5 Hours) {bookingType ? `(₹${sessionPrice(150)})` : ""}</option>
                    <option value="180">180 Minutes (3 Hours) {bookingType ? `(₹${sessionPrice(180)})` : ""}</option>
                  </select>
                  <div className={`pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-xs transition-all ${
                    !bookingDate || !bookingType ? "text-neutral-700 opacity-40" : "text-neutral-500"
                  }`}>▼</div>
                </div>
              </motion.div>

              {/* Slot Grid */}
              <motion.div variants={fadeUp} className="space-y-2 relative">
                <label className="text-xs font-mono uppercase text-neutral-400">Kickoff Slot</label>

                {rainInfo && rainInfo.prob >= 40 && (
                  <div
                    role="status"
                    className={`flex items-start gap-3 p-3 border text-xs font-mono leading-relaxed ${
                      rainInfo.prob >= 70
                        ? "bg-sky-500/10 border-sky-500/50 text-sky-200"
                        : "bg-amber-500/10 border-amber-500/40 text-amber-200"
                    }`}
                  >
                    <span className="text-xl leading-none">{rainInfo.prob >= 70 ? "🌧️" : "🌦️"}</span>
                    <div>
                      <p className="font-black uppercase tracking-widest text-[11px]">
                        {rainInfo.prob >= 70 ? "Rain likely" : "Showers possible"} · {rainInfo.prob}% chance
                      </p>
                      <p className="mt-0.5 opacity-90">
                        {rainInfo.slotSpecific
                          ? "Rain is forecast during your selected time. Play may be affected — please keep this in mind before paying."
                          : "Rain is forecast on this date. Pick your slot carefully — play may be affected."}
                      </p>
                    </div>
                  </div>
                )}
                <div className="relative">
                  <LayoutGroup>
                    <motion.div
                      variants={stagger}
                      initial="hidden"
                      animate="show"
                      className={`grid gap-2 p-3 sm:p-4 bg-neutral-900/30 border border-neutral-800 max-h-[320px] overflow-y-auto scrollbar-thin scrollbar-thumb-neutral-700 transition-all ${
                        !bookingDate || !duration || !bookingType 
                          ? "opacity-40 pointer-events-none select-none grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8" 
                          : (bookingDate && duration && bookingType && !allSlots.some(s => isSlotAvailable(s) || isHalfOnlySlot(s)) 
                              ? "grid-cols-1" 
                              : "grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8")
                      }`}
                    >
                      {/* "Full Day Blocked" Empty State */}
                      {bookingDate && duration && bookingType && !allSlots.some(slot => isSlotAvailable(slot) || isHalfOnlySlot(slot)) ? (
                        <div className="py-12 flex flex-col items-center justify-center text-center space-y-3 col-span-full">
                          <span className="text-4xl drop-shadow-[0_0_15px_rgba(239,68,68,0.5)]">🚫</span>
                          <div>
                            <p className="text-sm font-mono text-red-400 font-black uppercase tracking-widest">No Slots Available</p>
                            <p className="text-[10px] font-mono text-neutral-500 uppercase tracking-widest mt-1 max-w-xs mx-auto">{academyBlockedSlots.length > 0 ? "The arena is fully booked, or reserved for Football Coaching, on this date." : "The arena is fully booked or under maintenance for this date."}</p>
                          </div>
                        </div>
                      ) : (
                        allSlots.map((slot) => {
                          const [time, ampm] = slot.split(" ");
                          let [h, m] = time.split(":").map(Number);
                          if (ampm === "PM" && h !== 12) h += 12;
                          if (ampm === "AM" && h === 12) h = 0;
                          const slotMins = h * 60 + m;

                          const istTime = new Date().toLocaleTimeString("en-US", { timeZone: "Asia/Kolkata", hour12: false });
                          const [currH, currM] = istTime.split(":").map(Number);
                          const currentMinsNow = currH * 60 + currM;
                          const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

                          const isPast = bookingDate === todayStr && slotMins <= currentMinsNow;
                          if (isPast) return null;

                          const available = isSlotAvailable(slot);
                          const selected = startTime === slot;
                          const halfOnly = !available && isHalfOnlySlot(slot);
                          const coaching = !available && !halfOnly && isAcademyBlocked(slot);
                          const showBooked = !available && !halfOnly && !coaching && bookingDate && duration && bookingType;

                          return (
                            <motion.button
                              key={slot}
                              variants={slotItem}
                              whileHover={available && !selected ? { scale: 1.06 } : {}}
                              whileTap={available ? { scale: 0.94 } : {}}
                              type="button"
                              disabled={(!available && !halfOnly) || !bookingDate || !duration || !bookingType} 
                              onClick={() => {
                                if (halfOnly) {
                                  // Ask before switching from Full Court to Half Court
                                  setPendingHalfSlot(slot);
                                } else {
                                  setStartTime(slot);
                                }
                              }}
                              className={`relative h-[60px] sm:h-[68px] w-full p-1 flex flex-col items-center justify-center gap-1 text-[11px] sm:text-xs font-mono font-bold uppercase transition-colors border ${
                                selected
                                  ? "bg-red-600 border-red-500 text-white"
                                  : halfOnly
                                  ? "bg-amber-500/10 border-amber-500/40 text-amber-400 hover:bg-amber-500 hover:text-black cursor-pointer"
                                  : coaching
                                  ? "bg-sky-500/10 border-sky-500/30 text-sky-300 cursor-not-allowed"
                                  : available && bookingDate && duration && bookingType
                                  ? "bg-lime-500/10 border-lime-500/30 text-lime-400 hover:bg-lime-500 hover:text-black cursor-pointer"
                                  : "bg-neutral-950 border-neutral-900 text-neutral-600 opacity-60 cursor-not-allowed"
                              }`}
                            >
                              {selected && (
                                <motion.span
                                  layoutId="slot-selected-glow"
                                  className="absolute inset-0 bg-red-600 -z-0 shadow-[0_0_18px_rgba(220,38,38,0.55)]"
                                  transition={{ type: "spring", stiffness: 350, damping: 30 }}
                                />
                               )}
                              <span className={`relative z-10 ${showBooked ? 'line-through opacity-40' : ''}`}>{slot}</span>
                              {selected && duration && (
                                <span className="relative z-10 text-[10px] font-black text-white leading-tight text-center whitespace-nowrap">
                                  to {getSessionEnd(slot, duration)}
                                </span>
                              )}
                              
                              {halfOnly && (
                                <span className="relative z-10 text-[8px] text-amber-400 font-black tracking-widest bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded-sm leading-none text-center">ONLY HALF</span>
                              )}

                              {coaching && (
                                <span className="relative z-10 text-[8px] text-sky-300 font-black tracking-widest bg-sky-500/10 border border-sky-500/30 px-1.5 py-0.5 rounded-sm leading-none text-center whitespace-nowrap">⚽ COACHING</span>
                              )}

                              {showBooked && (
                                <span className="relative z-10 text-[8px] text-red-500 font-black tracking-widest bg-red-500/10 border border-red-500/20 px-1.5 py-0.5 rounded-sm leading-none">BOOKED</span>
                              )}
                            </motion.button>
                          );
                        })
                      )}
                    </motion.div>
                  </LayoutGroup>
                </div>

                {bookingDate && duration && bookingType && academyBlockedSlots.length > 0 && (
                  <div className="flex items-start gap-3 p-3.5 bg-sky-500/10 border border-sky-500/30">
                    <span className="text-xl leading-none">⚽</span>
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono font-black uppercase tracking-widest text-sky-300">
                        Football Coaching hours
                      </p>
                      <p className="text-[11px] font-mono text-neutral-400 mt-0.5 leading-relaxed">
                        The ground is reserved for SMES Sports Academy football coaching on this day, so these times can&apos;t be booked:
                      </p>
                      <p className="text-[11px] font-mono font-bold text-sky-200 mt-1">{academyRangesLabel}</p>
                    </div>
                  </div>
                )}

                {startTime && duration ? (
                  <div className="flex items-center gap-3 p-3.5 bg-lime-400/10 border border-lime-400/40">
                    <span className="text-2xl">🕒</span>
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-400 block">Your session</span>
                      <span className="text-base sm:text-lg font-black text-lime-400 font-mono block">
                        {getSessionRange(startTime, duration)}
                      </span>
                      <span className="text-[11px] font-mono text-neutral-400 block">
                        {duration} minutes · {bookingType}
                      </span>
                    </div>
                  </div>
                ) : bookingDate && duration && bookingType ? (
                  <p className="text-[11px] font-mono text-neutral-500 leading-relaxed">
                    👆 Tap a start time. You&apos;ll see exactly when your {duration}-minute session ends (for example 07:30 AM to 08:30 AM).
                  </p>
                ) : null}
              </motion.div>
              </>
              )}
            </div>
          </motion.div>

          {/* Summary Side */}
          <motion.div
            initial={{ opacity: 0, y: 40 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.15 }}
            transition={{ duration: 0.7, ease: easeOut }}
            className="lg:col-span-5 lg:sticky lg:top-6"
          >
            <div className="relative bg-[#0a0a0a] border border-neutral-800 flex flex-col shadow-2xl overflow-hidden">
              <div className="h-2 w-full bg-gradient-to-r from-lime-500 to-emerald-400" />
              
              <div className="p-5 sm:p-6 pb-4 flex justify-between items-start">
                <div>
                  <motion.div
                    animate={{ opacity: [0.6, 1, 0.6] }}
                    transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
                    className="flex items-center gap-2 mb-1.5"
                  >
                    <span className="relative flex h-1.5 w-1.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-lime-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-lime-500"></span>
                    </span>
                    <span className="text-[10px] font-mono text-lime-400 uppercase tracking-[0.2em] drop-shadow-[0_0_8px_rgba(163,230,53,0.5)]">
                      Official Access Pass
                    </span>
                  </motion.div>
                  <h3 className="text-xl font-black uppercase text-white tracking-tight">SMES Turf Arena</h3>
                 </div>
                <div className="w-10 h-10 sm:w-12 sm:h-12 bg-neutral-900 border border-neutral-800 flex items-center justify-center rotate-3 shrink-0 shadow-[0_0_15px_rgba(163,230,53,0.15)]">
                  <span className="text-lime-400 text-xl sm:text-2xl font-black">{sport === "Cricket" ? "🏏" : "⚽"}</span>
                </div>
              </div>

              <div className="px-5 sm:px-6 py-4 grid grid-cols-2 gap-y-5 gap-x-4 bg-neutral-900/30">
                <div className="col-span-2 sm:col-span-1">
                   <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Pass Holder</span>
                  <span className="text-xs sm:text-sm font-bold text-lime-400 uppercase tracking-wider truncate block">
                    {name || "GUEST"}
                  </span>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Contact</span>
                  <span className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider">
                    {phone ? `+91 ${phone}` : "REQUIRED"}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Sport</span>
                  <span className="text-xs sm:text-sm font-bold text-lime-400 uppercase tracking-wider">{sport || "TBD"}</span>
                </div>
                <div>
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Scale</span>
                  <span className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider">{bookingType || "TBD"}</span>
                </div>
                 <div>
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Date</span>
                  <span className="text-xs sm:text-sm font-bold text-white uppercase tracking-wider">
                    {bookingDate ? new Date(bookingDate).toLocaleDateString("en-GB") : "TBD"}
                  </span>
                </div>
                <div>
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Kickoff</span>
                  <span className="text-xs sm:text-sm font-bold text-lime-400 uppercase tracking-wider">{startTime ? getSessionRange(startTime, duration) : "TBD"}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-[9px] text-neutral-500 font-mono uppercase block mb-1">Timeframe</span>
                  <span className="text-xs sm:text-sm font-bold text-lime-400 uppercase tracking-wider">
                    {duration ? formatDurationLabel(duration) : "TBD"}
                  </span>
                </div>
              </div>

              {/* Perforated Line */}
              <div className="relative w-full h-8 flex items-center justify-center my-1">
                 <div className="absolute left-[-16px] w-8 h-8 bg-neutral-950 rounded-full border border-neutral-800 z-10" />
                <div className="absolute left-[-20px] w-10 h-10 bg-neutral-950 z-20" /> 
                <div className="absolute left-[-16px] w-8 h-8 rounded-full border-r border-neutral-800 z-30" />
                <div className="w-full border-t-2 border-dashed border-neutral-800 relative z-0 mx-4" />
                <div className="absolute right-[-16px] w-8 h-8 bg-neutral-950 rounded-full border border-neutral-800 z-10" />
                <div className="absolute right-[-20px] w-10 h-10 bg-neutral-950 z-20" /> 
                <div className="absolute right-[-16px] w-8 h-8 rounded-full border-l border-neutral-800 z-30" />
              </div>

              {/* Pricing Breakdown */}
              <div className="px-5 sm:px-6 py-2 space-y-4">
                
                {/* 🏆 VIP Status Badge with ₹ Progress Bar */}
                {isRegularVIP && (
                  <div className="flex items-start gap-3 p-3 bg-fuchsia-500/10 border border-fuchsia-500/30 rounded-sm">
                    <span className="text-xl">👑</span>
                    <div className="w-full">
                      <span className="text-[10px] font-mono font-black text-fuchsia-400 uppercase tracking-widest block">Verified VIP Member</span>
                      <div className="flex justify-between items-end mt-2">
                        <span className="text-[9px] font-mono text-fuchsia-500 block">Reward Progress:</span>
                        <span className="text-[10px] font-mono text-fuchsia-400 font-bold block">₹{pastSpend % 11000} / ₹11,000</span>
                      </div>
                      <div className="w-full h-1.5 bg-fuchsia-950/50 mt-1.5 rounded-full overflow-hidden border border-fuchsia-900/50">
                        <motion.div 
                          initial={{ width: 0 }}
                          animate={{ width: `${((pastSpend % 11000) / 11000) * 100}%` }}
                          transition={{ duration: 1, ease: easeOut }}
                          className="h-full bg-fuchsia-500" 
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex justify-between items-end">
                  <div>
                    <span className="text-[10px] text-neutral-500 font-mono uppercase block">Gross Value</span>
                    {baseAmount > 0 && (
                      <span className="text-[11px] text-neutral-600 line-through font-mono tracking-widest block mt-0.5">
                        ₹{regularAmount}
                      </span>
                    )}
                  </div>
                  <span className="text-2xl font-black text-white leading-none opacity-60">
                    ₹{baseAmount}
                  </span>
                </div>

                {/* 🏷️ Special Percentage Offer Badge */}
                {isSpecialOfferValid && specialOffer && (
                  <motion.div 
                    initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}
                    className="flex justify-between items-center p-3 bg-emerald-500/10 border border-emerald-500/30"
                  >
                    <div>
                      <span className="text-[10px] font-mono font-black text-emerald-400 uppercase tracking-widest block">
                        🏷️ {specialOffer.discount_percent}% Special Offer Applied
                      </span>
                      <span className="text-[9px] font-mono text-emerald-500 mt-0.5 block">
                        {specialOffer.reason || "Practice Discount"} (Valid till {new Date(specialOffer.end_date).toLocaleDateString("en-GB")})
                      </span>
                    </div>
                    <span className="text-xl font-black text-emerald-400 leading-none">
                      -₹{specialDiscountAmount}
                    </span>
                  </motion.div>
                )}

                {/* 🏆 Loyalty Discount Milestone Badge */}
                {isLoyaltyDiscount && (
                  <motion.div 
                    initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}
                    className="flex justify-between items-center p-3 bg-fuchsia-500/10 border border-fuchsia-500/30"
                  >
                    <div>
                      <span className="text-[10px] font-mono font-black text-fuchsia-400 uppercase tracking-widest block">🎉 Loyalty Reward Applied</span>
                      <span className="text-[9px] font-mono text-fuchsia-500 mt-0.5 block">₹11,000 Spend Milestone Unlocked!</span>
                    </div>
                    <span className="text-xl font-black text-fuchsia-400 leading-none">-₹1000</span>
                  </motion.div>
                )}

                {/* Final Target Total */}
                <div className="flex justify-between items-end border-t border-neutral-800 pt-3">
                  <span className="text-[10px] text-neutral-500 font-mono uppercase block font-black">Final Total</span>
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={totalAmount}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.2 }}
                      className="text-3xl font-black text-lime-400 leading-none drop-shadow-[0_0_12px_rgba(163,230,53,0.3)]"
                    >
                      ₹{totalAmount}
                    </motion.span>
                  </AnimatePresence>
                </div>

                <div className="p-3 bg-lime-400/5 border border-lime-400/20 flex justify-between items-center">
                  <div>
                    <span className="text-[10px] font-mono font-bold text-lime-400 uppercase tracking-widest block">Lockdown Advance</span>
                    <span className="text-[9px] font-mono text-neutral-500 mt-0.5 block hidden sm:block">Reserves slot instantly</span>
                  </div>
                  <div className="text-right">
                    <span className="text-lg font-black text-white block leading-none">₹{advanceAmount}</span>
                    <span className="text-[8px] font-mono text-neutral-500 uppercase tracking-widest mt-1 block">
                      {advanceAmount > 0 ? "+ Convenience Fee" : "Fully Covered"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Barcode Graphic */}
              <div className="px-5 sm:px-6 pt-4 pb-6 flex flex-col items-center opacity-30">
                <div className="w-full h-8 flex justify-between items-end gap-[2px]">
                  {Array.from({ length: 35 }).map((_, i) => {
                    const deterministicWidth = (i % 4) + 1.5;
                    const combinedString = `${name}${phone}${sport}${bookingType}${bookingDate}${startTime}${duration}`;
                    let charSum = 0;
                    for (let j = 0; j < combinedString.length; j++) {
                      charSum += combinedString.charCodeAt(j);
                    }
                    const dynamicHeight = 20 + (((i * 41) + (charSum * 17)) % 80);

                    return (
                      <motion.div 
                        key={i} 
                        className="bg-white rounded-t-sm" 
                        initial={false}
                        animate={{ height: `${dynamicHeight}%` }}
                        transition={{ type: "spring", stiffness: 400, damping: 25 }}
                        style={{ width: `${deterministicWidth}px` }} 
                      />
                    );
                  })}
                </div>
                <span className="text-[8px] font-mono text-white tracking-[0.3em] mt-2">
                  SMES-{bookingDate ? bookingDate.replace(/-/g, "") : "XXXXXXXX"}-{startTime ? startTime.substring(0, 5).replace(":", "") : "XXXX"}
                </span>
              </div>
            </div>

            <motion.button
              whileHover={startTime && name && email && phone.length === 10 && sport && bookingType ?
                { y: -2, boxShadow: "0 12px 30px rgba(163,230,53,0.35)" } : {}}
              whileTap={startTime && name && email && phone.length === 10 && sport && bookingType ?
                { scale: 0.97 } : {}}
              type="button"
              onClick={() => setShowConfirmModal(true)}
              disabled={!startTime || !name || !email || phone.length !== 10 || !sport || !bookingType}
              className={`w-full mt-4 font-mono text-xs sm:text-sm uppercase tracking-widest py-4 sm:py-5 transition-all font-black shadow-lg flex items-center justify-center gap-3 ${
                !startTime || !name || !email || phone.length !== 10 || !sport || !bookingType
                  ? "bg-neutral-900 border border-neutral-800 text-neutral-600 cursor-not-allowed"
                  : "bg-lime-400 hover:bg-lime-300 text-black border border-lime-400 shadow-lime-400/20"
              }`}
            >
              {!name || !email || phone.length !== 10 
                ? "Enter Phone Number to Begin" 
                : !sport || !bookingType
                ? "Select Sport & Scale"
                : !startTime 
                ? "Select Kickoff Time" 
                : "⚡ Confirm Match Slot"}
            </motion.button>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <motion.footer
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
        className="w-full border-t border-neutral-900 pt-8 pb-32 px-4 sm:px-6 relative z-10"
      >
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center md:items-start gap-6 text-center md:text-left">
          <div className="space-y-1.5">
            <p className="text-[10px] font-mono text-neutral-400 uppercase tracking-widest">
              SMES Sports Academy Ground Hub
            </p>
            <p className="text-[9px] text-neutral-600 font-mono">
              © 2026 Built for competitive team sports action and weekend fun.
            </p>
          </div>

          <div className="flex flex-col items-center md:items-end gap-2 font-mono text-[9px] sm:text-[10px] text-neutral-400 uppercase tracking-widest">
            <div className="flex flex-wrap justify-center md:justify-end gap-x-6 gap-y-2">
              <div><span className="text-lime-500">P:</span> +91 8073064676</div>
              <div><span className="text-lime-500">E:</span> smesturf@gmail.com</div>
              <div><span className="text-lime-500">L:</span> Mysuru, Karnataka</div>
            </div>

            <Link
              href="/terms"
              className="text-[9px] sm:text-[10px] text-neutral-500 hover:text-lime-400 uppercase tracking-widest transition-colors pt-1 underline underline-offset-4 decoration-neutral-800 hover:decoration-lime-400"
            >
              Terms & Conditions
            </Link>
          </div>
        </div>
      </motion.footer>

      {/* Floating CTA */}
      <motion.button
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.2, duration: 0.5, ease: easeOut }}
        whileHover={{ scale: 1.05, boxShadow: startTime && name && phone.length === 10 && sport && bookingType ? "0 0 20px rgba(163,230,53,0.4)" : "0 0 20px rgba(163,230,53,0.2)" }}
        whileTap={{ scale: 0.95 }}
        onClick={() => {
          if (startTime && name && phone.length === 10 && sport && bookingType) {
            setShowConfirmModal(true);
          } else {
            scrollToBooking();
          }
        }}
        className={`fixed bottom-6 right-4 md:bottom-8 md:right-8 z-[9000] backdrop-blur-md px-5 py-3 rounded-full transition-all duration-300 shadow-xl cursor-pointer flex items-center gap-2 text-[11px] md:text-[12px] font-mono font-bold uppercase tracking-widest ${
          startTime && name && phone.length === 10 && sport && bookingType
            ? "bg-lime-400 text-black border border-lime-400 hover:bg-lime-300"
            : "bg-neutral-900/95 border border-neutral-700 hover:border-lime-400/50 text-white"
        }`}
        title={startTime && name && phone.length === 10 && sport && bookingType ? "Confirm Match Slot" : "Book Here"}
      >
        <motion.span
          className={startTime && name && phone.length === 10 && sport && bookingType ? "text-black" : "text-lime-400"}
          animate={{ rotate: [0, 15, -10, 0] }}
          transition={{ duration: 2, repeat: Infinity, repeatDelay: 3 }}
        >
          {startTime && name && phone.length === 10 && sport && bookingType ? "🔒" : "⚡"}
        </motion.span>
        <span>{startTime && name && phone.length === 10 && sport && bookingType ? "Confirm Slot" : "Book Here"}</span>
      </motion.button>

      {/* Arena Pass Confirmation Modal */}
      <AnimatePresence>
        {showConfirmModal && (
          <motion.div
            initial={{ opacity: 0 }} 
            animate={{ opacity: 1 }} 
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-[99999]"
            onClick={() => setShowConfirmModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-neutral-900 border border-neutral-800 p-6 sm:p-8 w-full max-w-md shadow-2xl space-y-6 relative overflow-hidden"
            >
               <div className="border-b border-neutral-800 pb-4">
                  <h3 className="text-xl font-black uppercase text-white tracking-tight">Are you confirm?</h3>
                  <p className="text-neutral-400 text-xs font-mono uppercase mt-1">Please verify your Arena Pass details</p>
               </div>

               <div className="grid grid-cols-2 gap-4 bg-black/50 p-4 border border-neutral-800/50">
                  <div>
                     <span className="text-[10px] text-neutral-500 font-mono uppercase block mb-1">Sport & Scale</span>
                     <span className="text-sm font-bold text-white uppercase tracking-wider">{sport} <span className="text-lime-400">({bookingType})</span></span>
                  </div>
                  <div>
                     <span className="text-[10px] text-neutral-500 font-mono uppercase block mb-1">Date</span>
                     <span className="text-sm font-bold text-white uppercase tracking-wider">{new Date(bookingDate).toLocaleDateString("en-GB")}</span>
                  </div>
                  <div>
                     <span className="text-[10px] text-neutral-500 font-mono uppercase block mb-1">Kick-off</span>
                     <span className="text-sm font-bold text-lime-400 uppercase tracking-wider">{getSessionRange(startTime, duration)}</span>
                  </div>
                  <div>
                     <span className="text-[10px] text-neutral-500 font-mono uppercase block mb-1">Timeframe</span>
                     <span className="text-sm font-bold text-lime-400 uppercase tracking-wider">{formatDurationLabel(duration)}</span>
                  </div>
               </div>

               <div className="space-y-3">
                  <div className="flex justify-between items-center text-neutral-400 px-1">
                     <span className="text-xs font-mono uppercase">Gross Value</span>
                     <span className="font-bold font-mono">₹{totalAmount}</span>
                  </div>
                  
                  <div className="bg-lime-400/10 border border-lime-400/30 p-4 flex justify-between items-center relative overflow-hidden">
                     <div className="absolute top-0 left-0 w-1 h-full bg-lime-400"></div>
                     <div>
                       <span className="text-[11px] font-mono font-bold text-lime-400 uppercase tracking-widest block">Advance Payable Now</span>
                       <span className="text-[9px] font-mono text-neutral-400 mt-1 block">{advanceAmount > 0 ? "Includes ₹5 Convenience Fee" : "Fully Covered"}</span>
                     </div>
                     <span className="text-2xl font-black text-white">₹{advanceWithFee}</span>
                  </div>
               </div>

               <div className="flex gap-3 pt-2">
                  <button 
                    onClick={() => setShowConfirmModal(false)}
                    className="flex-1 bg-transparent border border-neutral-700 hover:bg-neutral-800 text-white font-mono text-xs uppercase tracking-wider py-3.5 transition-colors"
                  >
                     Edit Details
                  </button>
                  <button
                    onClick={() => {
                      setShowConfirmModal(false);
                      openRazorpay();
                    }}
                    className="flex-1 bg-lime-400 hover:bg-lime-300 text-black font-black font-mono text-xs uppercase tracking-wider py-3.5 shadow-[0_0_15px_rgba(163,230,53,0.3)] transition-colors flex items-center justify-center gap-2"
                  >
                     Proceed To Pay
                  </button>
               </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Payment Loading Overlay */}
      <AnimatePresence>
        {isPaymentLoading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center z-[999999]"
          >
            <div className="relative w-24 h-24 flex items-center justify-center mb-8">
              <div className="absolute inset-0 border-t-2 border-l-2 border-lime-400 rounded-full animate-spin" />
              <div className="absolute inset-3 border-r-2 border-b-2 border-emerald-400 rounded-full animate-[spin_1.5s_reverse_infinite]" />
              <span className="text-3xl animate-pulse">{sport === "Cricket" ? "🏏" : "⚽"}</span>
            </div>
            
            <h2 className="text-lime-400 font-mono font-black uppercase tracking-[0.2em] mb-3 text-center px-4 text-sm sm:text-base drop-shadow-[0_0_10px_rgba(163,230,53,0.5)]">
              Connecting to Secure Gateway
            </h2>
            
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
              </span>
              <p className="text-neutral-400 font-mono text-[10px] sm:text-xs uppercase tracking-widest">
                Please do not close or refresh
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Switch to Half Court Confirmation */}
      <AnimatePresence>
        {pendingHalfSlot && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 z-[999998]"
            onClick={() => setPendingHalfSlot(null)}
          >
            <motion.div
              initial={{ scale: 0.92, y: 16, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.92, y: 16, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-neutral-900 border border-neutral-800 p-6 w-full max-w-sm shadow-2xl relative overflow-hidden space-y-5"
            >
              <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-amber-400 to-lime-400" />
              <div className="space-y-2 pt-1">
                <h3 className="text-lg font-black uppercase tracking-tight text-white">
                  Only Half Court Available
                </h3>
                <p className="text-xs font-mono text-neutral-400 leading-relaxed">
                  Full Court is not available at <span className="text-amber-400 font-bold">{pendingHalfSlot}</span> because
                  one half is already booked. Do you want to change from Full Court to Half Court?
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPendingHalfSlot(null)}
                  className="py-3 border border-neutral-700 text-neutral-300 hover:bg-neutral-800 font-mono font-black text-xs uppercase tracking-widest transition-colors"
                >
                  No, Keep Full
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBookingType("Half Court");
                    setStartTime("");
                    setPendingHalfSlot(null);
                  }}
                  className="py-3 bg-lime-400 hover:bg-lime-300 text-black font-mono font-black text-xs uppercase tracking-widest transition-colors"
                >
                  Yes, Half Court
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Processing Loader */}
      <AnimatePresence>
        {isProcessingBooking && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/95 backdrop-blur-md flex flex-col items-center justify-center z-[999999]"
          >
            <div className="relative w-24 h-24 flex items-center justify-center mb-8">
              <div className="absolute inset-0 border-t-2 border-l-2 border-lime-400 rounded-full animate-spin" />
              <div className="absolute inset-3 border-r-2 border-b-2 border-white rounded-full animate-[spin_1.2s_reverse_infinite]" />
              <span className="text-3xl animate-pulse">🔒</span>
            </div>
            
            <h2 className="text-lime-400 font-mono font-black uppercase tracking-[0.2em] mb-3 text-center px-4 text-sm sm:text-base drop-shadow-[0_0_10px_rgba(163,230,53,0.5)]">
              Securing Your Slot
            </h2>
            
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-lime-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-lime-500"></span>
              </span>
              <p className="text-neutral-400 font-mono text-[10px] sm:text-xs uppercase tracking-widest">
                Verifying Payment & Dispatching Tickets...
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Final Pass Confirmation Modal */}
      <AnimatePresence>
        {successData && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 z-[999999] overflow-y-auto"
          >
            <motion.div
              initial={{ scale: 0.9, y: 20, opacity: 0 }}
              animate={{ scale: 1, y: 0, opacity: 1 }}
              exit={{ scale: 0.9, y: 20, opacity: 0 }}
              transition={{ type: "spring", stiffness: 300, damping: 25 }}
              className="bg-[#0a0a0a] border border-neutral-800 p-6 sm:p-8 w-full max-w-md shadow-2xl relative overflow-hidden my-8"
            >
              <div className="absolute top-0 inset-x-0 h-2 bg-gradient-to-r from-lime-400 to-emerald-500" />
              <div className="absolute top-[-50px] left-1/2 -translate-x-1/2 w-[200px] h-[100px] bg-lime-500/20 blur-[60px] rounded-full pointer-events-none" />

              <div className="flex flex-col items-center text-center space-y-4 relative z-10">
                <motion.div 
                  initial={{ scale: 0 }} 
                  animate={{ scale: 1, rotate: 360 }} 
                  transition={{ type: "spring", delay: 0.2 }}
                  className="w-16 h-16 bg-lime-400/10 border-2 border-lime-400 rounded-full flex items-center justify-center shadow-[0_0_30px_rgba(163,230,53,0.3)] mb-1"
                >
                  <span className="text-3xl drop-shadow-[0_0_10px_rgba(163,230,53,0.8)]">✅</span>
                </motion.div>

                <div>
                  <h2 className="text-2xl font-black uppercase tracking-tight text-white mb-1">Slot Confirmed!</h2>
                  <p className="text-[10px] font-mono uppercase tracking-widest text-lime-400 flex items-center justify-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-lime-400 animate-ping" />
                    Auto-downloading Arena Pass to device...
                  </p>
                </div>

                <div
                  ref={autoPassRef}
                  className="w-full bg-[#0a0a0a] border border-neutral-800 p-5 text-left space-y-3 relative overflow-hidden shadow-xl"
                >
                  <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-lime-400 to-emerald-500" />
                  
                  <div className="flex justify-between items-start border-b border-neutral-800 pb-3">
                    <div>
                      <span className="text-[9px] font-mono text-lime-400 uppercase font-bold tracking-widest block">Official Arena Pass</span>
                      <h3 className="text-base font-black text-white uppercase tracking-tight">SMES Sports Turf</h3>
                      <p className="text-[9px] font-mono text-neutral-400 mt-0.5">
                        Ref: <strong className="text-lime-400">{successData.referenceId}</strong>
                      </p>
                    </div>
                    <div className="w-8 h-8 bg-neutral-900 border border-neutral-800 flex items-center justify-center">
                      <span className="text-base">{successData.sport === "Cricket" ? "🏏" : "⚽"}</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 border-b border-neutral-800 pb-3 text-xs font-mono">
                    <div>
                      <span className="text-[8px] text-neutral-500 uppercase block">Booking ID</span>
                      <span className="font-bold text-white uppercase">{successData.bookingId}</span>
                    </div>
                    <div>
                      <span className="text-[8px] text-neutral-500 uppercase block">Player</span>
                      <span className="font-bold text-white uppercase truncate block">{successData.name}</span>
                    </div>
                    <div>
                      <span className="text-[8px] text-neutral-500 uppercase block">Schedule</span>
                      <span className="font-bold text-lime-400 uppercase">
                        {new Date(successData.date).toLocaleDateString("en-GB")}<br/>
                        {getTimeRangeLabel(successData.time, successData.duration)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[8px] text-neutral-500 uppercase block">Scale</span>
                      <span className="font-bold text-white uppercase">{successData.bookingType}</span>
                    </div>
                  </div>

                  <div className="space-y-1 pt-1 text-xs font-mono">
                    <div className="flex justify-between">
                      <span className="text-[9px] text-neutral-500 uppercase">Advance Paid</span>
                      <span className="font-bold text-emerald-400">₹{successData.advancePaid}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[9px] text-neutral-500 uppercase">Balance Due at Venue</span>
                      <span className="font-bold text-red-400">₹{successData.balance}</span>
                    </div>
                  </div>
                </div>

                <p className="text-[10px] text-neutral-500 font-mono mt-2 leading-relaxed">
                  A confirmation message has been sent to your EMAIL. Please arrive 10 minutes prior to kickoff.
                </p>

                <motion.button
                  whileHover={{ y: -2, boxShadow: "0 10px 25px rgba(163,230,53,0.2)" }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setSuccessData(null)}
                  className="w-full mt-2 bg-lime-400 hover:bg-lime-300 text-black font-black font-mono text-xs uppercase tracking-widest py-4 transition-all"
                >
                  Done
                </motion.button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}