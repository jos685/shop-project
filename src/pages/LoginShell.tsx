import type { CSSProperties, ReactNode } from "react";
import type { LoginTheme } from "../lib/loginThemes";
import LoginScene from "./LoginScene";
import "./LoginShell.css";

interface Props {
  look: LoginTheme;
  isDark: boolean;
  children: ReactNode;
}

/** CSS variables for a theme, shared by the login and PIN screens. */
export function themeVars(look: LoginTheme, isDark: boolean): CSSProperties {
  const p = isDark ? look.dark : look.light;
  return {
    "--page": p.page, "--bg": p.bg, "--text": p.text, "--muted": p.muted, "--field": p.field,
    "--border": p.border, "--badge": p.badge, "--accent": p.accent,
    "--accent-text": p.accentText, "--art-text": look.artText,
    "--radius": `${look.radius}px`,
  } as CSSProperties;
}

/** Themed frame. Any login page can wrap its form in this. */
export default function LoginShell({ look, isDark, children }: Props) {
  const vars = themeVars(look, isDark);

  return (
    <div className={`ls-page ls-theme-${look.id}`} style={vars}>
      <div className="ls-card">
        <div className="ls-art">
          <LoginScene id={look.id} />
          <div className="ls-head">
            <div className="ls-logo"><img src="/Qash.png" alt="Qash" /></div>
            <div className="ls-tagline">
              {look.tagline[0]}
              {look.tagline[1] && <><br />{look.tagline[1]}</>}
            </div>
            <div className="ls-label-small">QashUp · POS Terminal</div>
          </div>
        </div>
        <main className="ls-side">
          <div className="ls-form">{children}</div>
        </main>
      </div>
    </div>
  );
}
