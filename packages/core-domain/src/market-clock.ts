/** NYSE full-day closures (YYYY-MM-DD, Eastern). Extend yearly. */
const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03",
  "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05",
  "2027-09-06", "2027-11-25", "2027-12-24",
]);

/** 1:00 pm Eastern closes. */
const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;
const EARLY_CLOSE_MIN = 13 * 60;

export type MarketClock = {
  isOpen: boolean;
  /** Eastern calendar date. */
  date: string;
  minutesToClose: number;
  minutesSinceOpen: number;
  isTradingDay: boolean;
  calendarKnown: boolean;
};

function easternParts(now: Date): { date: string; weekday: string; minutes: number; year: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    year: Number(get("year")),
  };
}

/** US equities core session (9:30–16:00 ET, 13:00 on early-close days). */
/** ALPHABOT_CLOCK_NOW (ISO time) pins the market clock for integration tests; ignored in production. */
function clockNow(): Date {
  const env = typeof process !== "undefined" ? process.env : undefined;
  const pinned = env?.NODE_ENV !== "production" ? env?.ALPHABOT_CLOCK_NOW : undefined;
  return pinned ? new Date(pinned) : new Date();
}

export function usEquityMarketClock(now = clockNow()): MarketClock {
  const { date, weekday, minutes, year } = easternParts(now);
  const isTradingDay = weekday !== "Sat" && weekday !== "Sun" && !HOLIDAYS.has(date);
  const close = EARLY_CLOSES.has(date) ? EARLY_CLOSE_MIN : CLOSE_MIN;
  const isOpen = isTradingDay && minutes >= OPEN_MIN && minutes < close;
  return {
    isOpen,
    date,
    minutesToClose: isOpen ? close - minutes : 0,
    minutesSinceOpen: isOpen ? minutes - OPEN_MIN : 0,
    isTradingDay,
    calendarKnown: year >= 2026 && year <= 2027,
  };
}

/**
 * Start of the US Eastern calendar day (00:00:00.000 America/New_York) as a UTC Date.
 * DST-safe across EST (UTC-5) and EDT (UTC-4).
 */
export function easternDayStart(now = clockNow()): Date {
  const { date } = easternParts(now);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  for (const offsetHours of [4, 5]) {
    const candidate = new Date(Date.UTC(y, m - 1, d, offsetHours, 0, 0, 0));
    const p = easternParts(candidate);
    if (p.date === date && p.minutes === 0) return candidate;
  }
  return new Date(Date.UTC(y, m - 1, d, 5, 0, 0, 0));
}
