import type { SceneId } from "../lib/loginThemes";

/* Inline SVG so the artwork loads instantly and works offline. */

function Duka() {
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#ffe2ae" />
      <circle cx="330" cy="232" r="62" fill="#ffc15e" />
      <rect x="-2000" y="420" width="4400" height="2000" fill="#b8734a" />
      {/* shop */}
      <rect x="48" y="238" width="304" height="182" fill="#0f766e" />
      <rect x="40" y="222" width="320" height="30" rx="4" fill="#115e59" />
      <text x="200" y="243" textAnchor="middle" fontSize="18" fontWeight="800" fill="#fff7e6" letterSpacing="4">DUKA</text>
      <rect x="72" y="284" width="256" height="136" fill="#4a2c1a" />
      {/* shelves and goods */}
      <path d="M72 346 H328 M72 386 H328" stroke="#8a5a34" strokeWidth="5" />
      {[84, 112, 140, 168, 196, 224, 252, 280, 304].map((x, i) => (
        <g key={x}>
          <rect x={x} y={320 + (i % 3) * 3} width="18" height={24 - (i % 3) * 3} rx="3" fill={["#fbbf24", "#ef4444", "#f8fafc"][i % 3]} />
          <rect x={x + 2} y={366 + (i % 2) * 4} width="15" height={18 - (i % 2) * 4} rx="3" fill={["#38bdf8", "#f97316"][i % 2]} />
        </g>
      ))}
      {/* shutter, half rolled up */}
      <rect x="72" y="284" width="256" height="28" fill="#cbd5e1" />
      <path d="M72 291 H328 M72 298 H328 M72 305 H328" stroke="#94a3b8" strokeWidth="2" />
      {/* awning */}
      {Array.from({ length: 10 }, (_, i) => (
        <path key={i} d={`M${50 + i * 30} 252 h30 v28 a15 11 0 0 1 -30 0 Z`} fill={i % 2 ? "#fff7e6" : "#ea580c"} />
      ))}
      {/* counter and crates */}
      <rect x="64" y="396" width="272" height="30" rx="3" fill="#d99a5b" />
      <g fill="#a15c2f" stroke="#7c4320" strokeWidth="2">
        <rect x="18" y="396" width="52" height="34" />
        <rect x="334" y="404" width="46" height="28" />
      </g>
      <g fill="#84cc16">
        {[28, 42, 56].map(x => <circle key={x} cx={x} cy="392" r="8" />)}
      </g>
      <g fill="#f97316">
        {[345, 358, 370].map(x => <circle key={x} cx={x} cy="400" r="7" />)}
      </g>
    </>
  );
}

function Balloon({ x, y, s, a, b }: { x: number; y: number; s: number; a: string; b: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M0 -50 C34 -50 48 -24 40 0 C34 20 14 32 9 44 H-9 C-14 32 -34 20 -40 0 C-48 -24 -34 -50 0 -50 Z" fill={a} />
      <path d="M0 -50 C16 -40 20 -10 6 44 H-6 C-20 -10 -16 -40 0 -50 Z" fill={b} />
      <path d="M-8 44 L-6 58 M8 44 L6 58" stroke="#5b3418" strokeWidth="2" />
      <rect x="-8" y="57" width="16" height="12" rx="2" fill="#7c4a21" />
    </g>
  );
}

function Balloons() {
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#ffd9b0" />
      <rect x="-2000" y="300" width="4400" height="2000" fill="#ffc48f" />
      <circle cx="92" cy="356" r="50" fill="#ffe08a" />
      <Balloon x={280} y={262} s={1.15} a="#c2410c" b="#fbbf24" />
      <Balloon x={150} y={282} s={0.7} a="#0f766e" b="#fff1d6" />
      <Balloon x={362} y={338} s={0.45} a="#9f1239" b="#fda4af" />
      <path d="M-100 378 C40 340 150 360 240 376 S370 366 500 350 V900 H-100 Z" fill="#d99a2b" />
      <path d="M-100 420 C60 392 180 408 270 420 S400 408 500 400 V900 H-100 Z" fill="#a86a1a" />
      <g fill="#4a2c0e" stroke="#4a2c0e">
        <path d="M262 372 Q282 350 318 354 Q360 350 372 374 Q318 366 262 372 Z" />
        <path d="M316 420 L318 380 L300 366 M318 384 L338 366" fill="none" strokeWidth="6" />
      </g>
    </>
  );
}

function Market() {
  const stall = (x: number, canopy: string, fruit: string) => (
    <g key={x}>
      <path d={`M${x + 55} 292 V402`} stroke="#5b3418" strokeWidth="5" />
      <path d={`M${x} 306 Q${x + 55} 236 ${x + 110} 306 Z`} fill={canopy} />
      <path d={`M${x + 36} 306 Q${x + 55} 238 ${x + 74} 306 Z`} fill="#fff7e6" />
      <rect x={x + 8} y="384" width="94" height="38" rx="3" fill="#a15c2f" />
      <g fill={fruit}>
        {[22, 39, 56, 73, 88].map(dx => <circle key={dx} cx={x + dx} cy="379" r="9" />)}
        {[31, 48, 64, 80].map(dx => <circle key={dx} cx={x + dx} cy="365" r="9" />)}
      </g>
    </g>
  );
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#cfeaf2" />
      <circle cx="326" cy="212" r="36" fill="#ffcf5c" />
      <path d="M-100 352 C60 296 160 330 250 346 S390 316 500 326 V900 H-100 Z" fill="#86b36a" />
      <rect x="-2000" y="404" width="4400" height="2000" fill="#d9a066" />
      {stall(10, "#dc2626", "#f97316")}
      {stall(145, "#0f766e", "#84cc16")}
      {stall(280, "#7c3aed", "#ef4444")}
    </>
  );
}

function Holiday() {
  const rings = [
    { r: 140, w: 22, c: "#b91c1c", d: 5, gap: 16, dot: "#fff" },
    { r: 114, w: 0, c: "", d: 7, gap: 21, dot: "#fff" },
    { r: 90, w: 20, c: "#15803d", d: 5, gap: 15, dot: "#facc15" },
    { r: 64, w: 0, c: "", d: 7, gap: 19, dot: "#f97316" },
    { r: 40, w: 14, c: "#1d4ed8", d: 3, gap: 11, dot: "#fff" },
  ];
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#141414" />
      <g transform="translate(200 330)" fill="none">
        {rings.map(k => (
          <g key={k.r}>
            {k.w > 0 && <circle r={k.r} stroke={k.c} strokeWidth={k.w} />}
            <circle r={k.r} stroke={k.dot} strokeWidth={k.d * 2} strokeLinecap="round" strokeDasharray={`0.1 ${k.gap}`} />
          </g>
        ))}
      </g>
    </>
  );
}

function Coast() {
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#bde7ee" />
      <circle cx="313" cy="188" r="39" fill="#ffd066" />
      <rect x="-2000" y="269" width="4400" height="2000" fill="#14808b" />
      <path d="M-20 316 q35 -12 70 0 t70 0 t70 0 t70 0 t70 0 t90 0 V900 H-20 Z" fill="#0e6874" />
      <path d="M-20 392 C80 372 200 398 420 440 V900 H-20 Z" fill="#f2d49f" />
      <path d="M206 157 L213 292" stroke="#4a2a18" strokeWidth="4" />
      <path d="M203 157 L122 282 L204 291 Z" fill="#fdf9ee" />
      <path d="M113 290 L275 293 L252 320 Q195 326 135 318 Z" fill="#6b3f24" />
      <path d="M53 426 Q62 340 44 258" fill="none" stroke="#6b4a2b" strokeWidth="11" />
      <g fill="#1f6b45">
        <path d="M44 258 Q55 205 88 191 Q82 232 44 258" />
        <path d="M44 258 Q95 225 128 253 Q85 248 44 258" />
        <path d="M44 258 Q92 262 108 308 Q70 276 44 258" />
        <path d="M44 258 Q20 220 -18 234 Q15 244 44 258" />
        <path d="M44 258 Q5 262 2 308 Q22 276 44 258" />
      </g>
    </>
  );
}

function Savanna() {
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#c2410c" />
      <rect x="-2000" y="144" width="4400" height="2000" fill="#ea580c" />
      <rect x="-2000" y="219" width="4400" height="2000" fill="#f97316" />
      <rect x="-2000" y="282" width="4400" height="2000" fill="#fbaa3c" />
      <circle cx="256" cy="294" r="78" fill="#ffd978" />
      <path d="M-100 345 C40 305 110 325 190 348 S330 368 420 318 V900 H-100 Z" fill="#7c2d12" />
      <path d="M-100 405 C40 365 140 378 220 392 S350 400 500 412 V900 H-100 Z" fill="#3b1408" />
      <g fill="#2a0e05" stroke="#2a0e05" strokeLinejoin="round">
        <path d="M12 292 Q35 266 80 268 Q135 266 153 293 Q90 284 12 292 Z" />
        <path d="M71 400 L77 318 L56 288 M77 322 L100 286" fill="none" strokeWidth="9" />
        <path d="M313 330 Q328 316 355 318 Q385 316 397 331 Q355 326 313 330 Z" />
        <path d="M352 376 V328 M352 345 L340 327" fill="none" strokeWidth="6" />
        {/* giraffe */}
        <path d="M233 313 L251 316 L248 324 L240 323 L222 368 L233 401 H228 L216 374 L205 376 L197 401 H192 L196 372 L190 400 L190 360 L196 361 L197 368 Q208 360 219 358 L232 322 Z" strokeWidth="2" />
      </g>
    </>
  );
}

function City({ compact }: { compact: boolean }) {
  const towers = [
    [13, 244, 50, 150], [69, 200, 39, 194], [114, 275, 44, 119], [183, 195, 40, 199],
    [248, 250, 56, 144], [313, 219, 44, 175], [362, 282, 38, 112],
  ];
  return (
    <>
      <rect x="-2000" y="-2000" width="4400" height="4600" fill="#1c2350" />
      <circle cx={compact ? 352 : 325} cy={compact ? 212 : 88} r={compact ? 20 : 29} fill="#fbe7a8" />
      <g fill="#0a0d20">
        {towers.map(([x, y, w, h]) => <rect key={x} x={x} y={y} width={w} height={h} />)}
        <path d="M164 187 L203 169 L242 187 V195 H164 Z" />
        <path d="M313 219 L335 194 L357 219 Z" />
      </g>
      <g fill="#fbbf24">
        {towers.flatMap(([x, y, w, h]) =>
          Array.from({ length: Math.min(9, Math.floor((h - 30) / 14)) }, (_, row) =>
            [0.25, 0.65].map(col => (
              <rect key={`${x}-${row}-${col}`} x={x + w * col} y={y + 15 + row * 14} width="4" height="6" />
            ))
          )
        )}
      </g>
      <rect x="-2000" y="394" width="4400" height="2000" fill="#05060f" />
      <path d="M-200 446 H600" stroke="#fde68a" strokeWidth="2.5" strokeDasharray="20 14" />
      <rect x="119" y="375" width="119" height="51" rx="10" fill="#f97316" />
      <g fill="#d6ecfb">
        {[129, 155, 181, 207].map(x => <rect key={x} x={x} y="382" width="21" height="18" rx="2" />)}
      </g>
      <rect x="119" y="407" width="119" height="5" fill="#fff" />
      <g fill="#111" stroke="#cbd5e1" strokeWidth="4">
        <circle cx="144" cy="428" r="10" />
        <circle cx="213" cy="428" r="10" />
      </g>
    </>
  );
}

const SCENES: Record<SceneId, { compact: string }> = {
  duka:     { compact: "0 215 400 220" },
  balloons: { compact: "0 205 400 225" },
  market:   { compact: "0 205 400 225" },
  coast:    { compact: "0 150 400 200" },
  savanna:  { compact: "0 200 400 200" },
  city:     { compact: "0 195 400 250" },
  holiday:  { compact: "0 180 400 300" },
};

export default function LoginScene({ id }: { id: SceneId }) {
  const art = (compact: boolean) => (
    <svg
      className={compact ? "ls-scene ls-scene-compact" : "ls-scene ls-scene-wide"}
      viewBox={compact ? SCENES[id].compact : "0 0 400 475"}
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      {id === "duka" && <Duka />}
      {id === "balloons" && <Balloons />}
      {id === "market" && <Market />}
      {id === "coast" && <Coast />}
      {id === "savanna" && <Savanna />}
      {id === "city" && <City compact={compact} />}
      {id === "holiday" && <Holiday />}
    </svg>
  );
  return <>{art(false)}{art(true)}</>;
}
