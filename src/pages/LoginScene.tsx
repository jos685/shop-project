import type { SceneId } from "../lib/loginThemes";

/* Inline SVG so the artwork loads instantly and works offline. */

function Highlands() {
  return (
    <>
      <rect x="-2000" y="-2000" width="4800" height="4600" fill="#cde5f4" />
      <path d="M-10 322 L169 156 L207 172 L241 95 L256 122 L271 88 L308 169 L341 160 L530 322 Z" fill="#4c6078" />
      <path d="M214 156 L241 95 L256 122 L271 88 L302 156 L282 146 L268 164 L252 145 L236 162 Z" fill="#fff" />
      <path d="M-600 330 L0 312 C150 270 300 288 450 320 S700 352 800 308 L1400 290 V2000 H-600 Z" fill="#6ea356" />
      <path d="M-600 370 L0 358 C160 318 320 345 470 370 S700 390 800 352 L1400 340 V2000 H-600 Z" fill="#3f7d3a" />
      <path d="M-600 410 L0 398 C160 362 320 388 470 408 S700 428 800 392 L1400 380 V2000 H-600 Z" fill="#2c6330" />
      <path d="M-600 448 L0 436 C160 404 320 428 470 446 S700 464 800 432 L1400 420 V2000 H-600 Z" fill="#234f28" />
      <g fill="none" stroke="#8fc46f" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="0.1 11" opacity="0.9">
        <path d="M0 380 C160 340 320 367 470 392 S700 412 800 374" />
        <path d="M0 420 C160 384 320 410 470 430 S700 450 800 414" />
        <path d="M0 458 C160 426 320 450 470 468 S700 486 800 454" />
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

const VIEWS: Record<SceneId, { wide: string; compact: string }> = {
  highlands: { wide: "0 0 800 475",  compact: "15 68 490 285" },
  coast:     { wide: "0 0 400 475",  compact: "0 145 400 215" },
  savanna:   { wide: "0 0 400 475",  compact: "0 190 400 215" },
  city:      { wide: "0 0 400 475",  compact: "0 190 400 255" },
};

export default function LoginScene({ id }: { id: SceneId }) {
  const art = (compact: boolean) => (
    <svg
      className={compact ? "ls-scene ls-scene-compact" : "ls-scene ls-scene-wide"}
      viewBox={compact ? VIEWS[id].compact : VIEWS[id].wide}
      preserveAspectRatio={id === "highlands" && !compact ? "xMinYMax slice" : "xMidYMax slice"}
      aria-hidden="true"
    >
      {id === "highlands" && <Highlands />}
      {id === "coast" && <Coast />}
      {id === "savanna" && <Savanna />}
      {id === "city" && <City compact={compact} />}
    </svg>
  );
  return <>{art(false)}{art(true)}</>;
}
