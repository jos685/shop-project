import type { CSSProperties, ReactNode } from "react";
import type { LoginTheme } from "../lib/loginThemes";
import LoginScene from "./LoginScene";
import "./LoginShell.css";

interface Props {
  look: LoginTheme;
  isDark: boolean;
  children: ReactNode;
}

/** Themed frame. Any login page can wrap its form in this. */
export default function LoginShell({ look, isDark, children }: Props) {
  const p = isDark ? look.dark : look.light;
  const vars = {
    "--bg": p.bg, "--text": p.text, "--muted": p.muted, "--field": p.field,
    "--border": p.border, "--badge": p.badge, "--accent": p.accent,
    "--accent-text": p.accentText, "--art-text": look.artText,
    "--radius": `${look.radius}px`,
  } as CSSProperties;

  return (
    <div className={`ls-page ls-${look.layout}`} style={vars}>
      <div className="ls-art">
        <LoginScene id={look.id} />
        <div className="ls-brand">QashUp</div>
        <div className="ls-tagline">
          {look.tagline[0]}
          {look.tagline[1] && <><br />{look.tagline[1]}</>}
        </div>
        {look.footnote && <div className="ls-footnote">{look.footnote}</div>}
      </div>
      <main className="ls-side">
        <div className="ls-form">{children}</div>
      </main>
    </div>
  );
}
