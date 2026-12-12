/* Kenyan public holidays. Returns the greeting for a holiday, or null. */

export interface Holiday { title: string; name: string }

const FIXED: Record<string, Holiday> = {
  "01-01": { name: "Happy New Year", title: "Happy New Year" },
  "05-01": { name: "Happy Labour Day", title: "Happy Labour Day" },
  "06-01": { name: "Happy Madaraka Day", title: "Happy Madaraka Day" },
  "10-10": { name: "Happy Mazingira Day", title: "Happy Mazingira Day" },
  "10-20": { name: "Happy Mashujaa Day", title: "Happy Mashujaa Day" },
  "12-12": { name: "Happy Jamhuri Day", title: "Happy Jamhuri Day" },
  "12-25": { name: "Merry Christmas", title: "Merry Christmas" },
  "12-26": { name: "Happy Boxing Day", title: "Happy Boxing Day" },
};

/*
 * UPDATE YEARLY. Idd depends on the moon and is confirmed by gazette notice,
 * so it cannot be calculated. Also add any one-off holiday declared by government.
 */
const ANNOUNCED: Record<string, Holiday> = {
  "2027-03-09": { name: "Happy Idd-ul-Fitr", title: "Eid Mubarak!" },  // expected date
  "2027-05-16": { name: "Happy Idd-ul-Adha", title: "Eid Mubarak!" },  // expected date
};

const pad = (n: number) => String(n).padStart(2, "0");
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Easter Sunday (Gregorian calendar) */
function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

function onThatDay(d: Date): Holiday | null {
  const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const same = (x: Date) => x.getMonth() === d.getMonth() && x.getDate() === d.getDate();
  const e = easter(d.getFullYear());
  if (same(addDays(e, -2))) return { title: "Ijumaa Kuu njema!", name: "A blessed Good Friday" };
  if (same(addDays(e, 1))) return { title: "Heri ya Pasaka!", name: "Happy Easter Monday" };
  return ANNOUNCED[`${d.getFullYear()}-${md}`] ?? FIXED[md] ?? null;
}

export function getHoliday(date: Date): Holiday | null {
  const today = onThatDay(date);
  if (today) return today;
  // A holiday falling on a Sunday is also observed on the next free day.
  for (let d = addDays(date, -1), h = onThatDay(d); h; d = addDays(d, -1), h = onThatDay(d)) {
    if (d.getDay() === 0) return h;
  }
  return null;
}
