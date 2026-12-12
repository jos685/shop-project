import { useEffect, useState } from "react";
import { getHoliday } from "./holidays";

export type SceneId = "duka" | "balloons" | "market" | "coast" | "savanna" | "city" | "holiday";

/** Which morning artwork to use: "duka" | "balloons" | "market" */
const MORNING: SceneId = "duka";

export interface Palette {
  page: string; bg: string; text: string; muted: string; field: string; border: string;
  badge: string; accent: string; accentText: string;
}

export interface LoginTheme {
  id: SceneId;
  icon: string;
  title: string;
  sub: string;
  tagline: [string, string?];
  /** Colour of the tagline that sits on the artwork */
  artText: string;
  radius: number;
  alwaysDark?: boolean;
  light: Palette;
  dark: Palette;
}

const night: Palette = {
  page: "#080a16", bg: "#10142a", text: "#f4f4fb", muted: "#a6a9c8", field: "#1b1f42",
  border: "#2d3263", badge: "#262c58", accent: "#fbbf24", accentText: "#17132b",
};

const morning = {
  icon: "☀️",
  title: "Habari za asubuhi!",
  sub: "Good morning. Sign in to open your shop.",
  artText: "#3a1d0b",
  radius: 12,
  light: { page: "#fff1dc", bg: "#fffaf3", text: "#2d1a0c", muted: "#7a6555", field: "#ffffff", border: "#efe0cc", badge: "#faecd8", accent: "#b45309", accentText: "#ffffff" },
  dark:  { page: "#100b07", bg: "#19120c", text: "#fbf0e2", muted: "#b5a08c", field: "#261b12", border: "#413022", badge: "#312317", accent: "#d97706", accentText: "#1c1004" },
};

export const LOGIN_THEMES: Record<SceneId, LoginTheme> = {
  duka:     { ...morning, id: "duka",     tagline: ["Open early.", "Sell all day."] },
  balloons: { ...morning, id: "balloons", tagline: ["A new day.", "Rise with your sales."] },
  market:   { ...morning, id: "market",   tagline: ["Soko iko wazi.", "Let's sell."] },
  coast: {
    id: "coast", icon: "🌤️", title: "Karibu tena!", sub: "Good afternoon. Sign in to get started.",
    tagline: ["Biashara poa,", "mauzo sawa."], artText: "#0c2a2f", radius: 999,
    light: { page: "#e3f1f0", bg: "#f4f8f7", text: "#0c2a2f", muted: "#58706f", field: "#ffffff", border: "#d6e6e4", badge: "#dff0ee", accent: "#0f5e6b", accentText: "#ffffff" },
    dark:  { page: "#061113", bg: "#0b1a1d", text: "#eaf6f5", muted: "#93b0b0", field: "#12282c", border: "#234146", badge: "#183438", accent: "#2aa3ad", accentText: "#04181b" },
  },
  savanna: {
    id: "savanna", icon: "🌇", title: "Habari za jioni!", sub: "Good evening. Sign in to open your shop.",
    tagline: ["Every sale counts.", "Every agent matters."], artText: "#ffffff", radius: 12,
    light: { page: "#fef3e2", bg: "#fffbf4", text: "#2a150a", muted: "#76635a", field: "#ffffff", border: "#eee0d0", badge: "#f7ebe0", accent: "#c2410c", accentText: "#ffffff" },
    dark:  { page: "#0f0805", bg: "#170d08", text: "#fbeee4", muted: "#b49a8a", field: "#23150e", border: "#3d271b", badge: "#2e1c12", accent: "#ea580c", accentText: "#ffffff" },
  },
  city: {
    id: "city", icon: "🌙", title: "Niaje! Good evening.", sub: "Sign in and close the day strong.",
    tagline: ["The city moves fast.", "So do your sales."], artText: "#ffffff", radius: 12,
    alwaysDark: true, light: night, dark: night,
  },
  holiday: {
    id: "holiday", icon: "🇰🇪", title: "Heri ya Jamhuri!", sub: "Happy Jamhuri Day. Sign in to get started.",
    tagline: ["Proudly Kenyan.", "Built for our dukas."], artText: "#ffffff", radius: 10,
    light: { page: "#f1f0ee", bg: "#ffffff", text: "#141414", muted: "#666666", field: "#ffffff", border: "#dddddd", badge: "#f0f0f0", accent: "#b91c1c", accentText: "#ffffff" },
    dark:  { page: "#070707", bg: "#161616", text: "#f5f5f5", muted: "#a3a3a3", field: "#222222", border: "#383838", badge: "#2c2c2c", accent: "#dc2626", accentText: "#ffffff" },
  },
};

export function getLoginTheme(now: Date = new Date()): LoginTheme {
  // Holidays win over the time of day, from midnight to midnight.
  const holiday = getHoliday(now);
  if (holiday) {
    return { ...LOGIN_THEMES.holiday, title: holiday.title, sub: `${holiday.name}. Sign in to get started.` };
  }

  const h = now.getHours();
  if (h >= 5 && h < 12) return LOGIN_THEMES[MORNING];  // 05:00 - 11:59
  if (h >= 12 && h < 16) return LOGIN_THEMES.coast;    // 12:00 - 15:59
  if (h >= 16 && h < 19) return LOGIN_THEMES.savanna;  // 16:00 - 18:59
  return LOGIN_THEMES.city;                            // 19:00 - 04:59
}

/** Preview with ?theme=duka (or any SceneId), or ?date=2026-12-25 */
function resolveTheme(): LoginTheme {
  const q = new URLSearchParams(window.location.search);
  const forced = q.get("theme") as SceneId | null;
  if (forced && Object.prototype.hasOwnProperty.call(LOGIN_THEMES, forced)) return LOGIN_THEMES[forced];
  const date = q.get("date");
  const preview = date ? new Date(`${date}T10:00`) : null;
  return getLoginTheme(preview && !isNaN(preview.getTime()) ? preview : new Date());
}

export function useLoginTheme(): LoginTheme {
  const [theme, setTheme] = useState(resolveTheme);

  // Switch over while the page is left open, and when the app is reopened.
  useEffect(() => {
    const refresh = () => setTheme(resolveTheme());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return theme;
}
