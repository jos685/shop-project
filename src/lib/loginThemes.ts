import { useEffect, useState } from "react";

export type SceneId = "highlands" | "coast" | "savanna" | "city";

export interface Palette {
  bg: string; text: string; muted: string; field: string; border: string;
  badge: string; accent: string; accentText: string;
}

export interface LoginTheme {
  id: SceneId;
  title: string;
  sub: string;
  tagline: [string, string?];
  footnote?: string;
  /** Colour of the brand + tagline that sit on top of the artwork */
  artText: string;
  /** "card" = full-screen artwork with a floating form (highlands) */
  layout: "split" | "card";
  radius: number;
  light: Palette;
  dark: Palette;
}

const night: Palette = {
  bg: "#10142a", text: "#f4f4fb", muted: "#a6a9c8", field: "#1b1f42",
  border: "#2d3263", badge: "#262c58", accent: "#fbbf24", accentText: "#17132b",
};

export const LOGIN_THEMES: Record<SceneId, LoginTheme> = {
  highlands: {
    id: "highlands",
    title: "Habari za asubuhi!",
    sub: "Good morning. Sign in to open your shop.",
    tagline: ["Grow your business to new heights."],
    artText: "#14291c",
    layout: "card",
    radius: 10,
    light: { bg: "#ffffff", text: "#14291c", muted: "#5f6f64", field: "#ffffff", border: "#dde5df", badge: "#e8f0e6", accent: "#1e5b36", accentText: "#ffffff" },
    dark:  { bg: "#101c15", text: "#eef6f0", muted: "#9bb0a2", field: "#17281e", border: "#2a4034", badge: "#1f3528", accent: "#3f9a5f", accentText: "#06130b" },
  },
  coast: {
    id: "coast",
    title: "Karibu tena!",
    sub: "Good afternoon. Sign in to get started.",
    tagline: ["Biashara poa,", "mauzo sawa."],
    artText: "#0c2a2f",
    layout: "split",
    radius: 999,
    light: { bg: "#f4f8f7", text: "#0c2a2f", muted: "#58706f", field: "#ffffff", border: "#d6e6e4", badge: "#dff0ee", accent: "#0f5e6b", accentText: "#ffffff" },
    dark:  { bg: "#0b1a1d", text: "#eaf6f5", muted: "#93b0b0", field: "#12282c", border: "#234146", badge: "#183438", accent: "#2aa3ad", accentText: "#04181b" },
  },
  savanna: {
    id: "savanna",
    title: "Habari za jioni!",
    sub: "Good evening. Sign in to open your shop.",
    tagline: ["Every sale counts.", "Every agent matters."],
    footnote: "Real-time sales · Team management · Live stock",
    artText: "#ffffff",
    layout: "split",
    radius: 10,
    light: { bg: "#fdf8f2", text: "#2a150a", muted: "#76635a", field: "#ffffff", border: "#eee0d0", badge: "#f7ebe0", accent: "#c2410c", accentText: "#ffffff" },
    dark:  { bg: "#170d08", text: "#fbeee4", muted: "#b49a8a", field: "#23150e", border: "#3d271b", badge: "#2e1c12", accent: "#ea580c", accentText: "#ffffff" },
  },
  city: {
    id: "city",
    title: "Niaje! Good evening.",
    sub: "Sign in and close the day strong.",
    tagline: ["The city moves fast.", "So do your sales."],
    artText: "#ffffff",
    layout: "split",
    radius: 10,
    light: night, // the night theme is always dark
    dark: night,
  },
};

/** Public holidays, keyed "MM-DD". Empty for now: add entries here later. */
const HOLIDAY_THEMES: Record<string, LoginTheme> = {};

export function getLoginTheme(now: Date = new Date()): LoginTheme {
  const key = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (HOLIDAY_THEMES[key]) return HOLIDAY_THEMES[key];

  const h = now.getHours();
  if (h >= 5 && h < 12) return LOGIN_THEMES.highlands; // 05:00 - 11:59
  if (h >= 12 && h < 16) return LOGIN_THEMES.coast;    // 12:00 - 15:59
  if (h >= 16 && h < 19) return LOGIN_THEMES.savanna;  // 16:00 - 18:59
  return LOGIN_THEMES.city;                            // 19:00 - 04:59
}

/** Add ?theme=coast (highlands | coast | savanna | city) to the URL to preview. */
function resolveTheme(): LoginTheme {
  const forced = new URLSearchParams(window.location.search).get("theme") as SceneId | null;
  return forced && Object.prototype.hasOwnProperty.call(LOGIN_THEMES, forced)
    ? LOGIN_THEMES[forced]
    : getLoginTheme();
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
