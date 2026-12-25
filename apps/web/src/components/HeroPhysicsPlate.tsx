"use client";

import { useState } from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { useShowUsage, withUsageParam } from "@/lib/usageMetrics";

type SpecimenKey = "mechanics" | "em" | "optics" | "kinematics";

interface Specimen {
  key: SpecimenKey;
  label: string;
  lessonId: string;
  question: string;
  equations: string[];
}

const SPECIMENS: Specimen[] = [
  {
    key: "mechanics",
    label: "斜面受力",
    lessonId: "incline-static-01",
    question: "物块为什么没滑下去？",
    equations: ["N = mg cos θ", "f = mg sin θ"],
  },
  {
    key: "em",
    label: "磁场偏转",
    lessonId: "magnetic-deflection-09",
    question: "带电粒子为什么会转弯？",
    equations: ["qvB = mv² / R", "R = mv / qB"],
  },
  {
    key: "optics",
    label: "透镜成像",
    lessonId: "convex-lens-imaging-10",
    question: "蜡烛的像会落在哪里？",
    equations: ["1/u + 1/v = 1/f", "m = −v / u"],
  },
  {
    key: "kinematics",
    label: "平抛运动",
    lessonId: "projectile-motion-06",
    question: "小球落地时有多快？",
    equations: ["x = v₀t", "y = ½gt²"],
  },
];

export function HeroPhysicsPlate() {
  const showUsage = useShowUsage();
  const [active, setActive] = useState<SpecimenKey>("mechanics");
  const current = SPECIMENS.find((s) => s.key === active) ?? SPECIMENS[0];

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-[#16262e]/15 bg-[#16262e] text-[#eef3f4] shadow-[0_18px_42px_-20px_rgba(22,38,46,0.45)]">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#101c22] px-2 py-2 sm:px-4">
        <div className="flex w-full justify-between sm:w-auto sm:gap-1" role="group" aria-label="选择示范课">
          {SPECIMENS.map((item) => {
            const selected = item.key === active;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={selected}
                onClick={() => setActive(item.key)}
                className={`rounded-md px-1.5 py-1.5 text-xs font-medium transition lg:px-3 lg:text-sm ${
                  selected
                    ? "bg-white/14 text-white"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
        <span className="hidden shrink-0 text-xs text-emerald-200 lg:inline">
          无需设置
        </span>
      </div>

      <Link
        href={withUsageParam(`/lesson/${current.lessonId}`, showUsage)}
        aria-label={`播放示范课 · ${current.label}`}
        className="group rounded-b-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-300"
      >
        <svg
          key={active}
          viewBox="0 0 480 300"
          className="bg-chalk-grid block aspect-[2/1] w-full select-none sm:aspect-[16/9] md:aspect-[16/10] lg:aspect-[2/1]"
          style={{ textRendering: "geometricPrecision" }}
          role="img"
          aria-label={current.label}
        >
          {/* Subtle coordinate corner ticks */}
          <g stroke="rgba(226,236,240,0.22)" strokeWidth="1">
            <line x1="16" y1="28" x2="16" y2="16" />
            <line x1="16" y1="16" x2="28" y2="16" />
            <line x1="464" y1="272" x2="464" y2="284" />
            <line x1="464" y1="284" x2="452" y2="284" />
          </g>

          {active === "mechanics" && (
            <g>
              {/* Incline plane (30 deg exact) */}
              <polygon
                pathLength={360}
                points="68,242 308,242 308,104"
                fill="rgba(255,255,255,0.035)"
                stroke="#d6e2e6"
                strokeWidth="2"
                strokeLinejoin="round"
                className="animate-chalk-draw"
              />
              {/* Angle arc */}
              <path
                d="M114,242 A46,46 0 0,0 107.8,219"
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.3"
              />
              <text x="122" y="235" fill="#cbd5e1" fontSize="13" className="font-math italic">
                θ = 30°
              </text>

              {/* Block centered on incline at (204, 163), rotated -30 deg */}
              <g transform="translate(204,163) rotate(-30)">
                <rect
                  x="-24"
                  y="-30"
                  width="48"
                  height="30"
                  rx="2"
                  fill="rgba(255,255,255,0.08)"
                  stroke="#eef3f4"
                  strokeWidth="2"
                />
                <text
                  x="0"
                  y="-11"
                  textAnchor="middle"
                  fill="#eef3f4"
                  fontSize="14"
                  className="font-math italic"
                >
                  m
                </text>
              </g>

              {/* Block center in world coords: (196.5, 150) */}
              {/* Normal force N (perp to 30deg incline: dir (-0.5, -0.866)) */}
              <g className="animate-chalk-draw">
                <line
                  x1="196.5"
                  y1="150"
                  x2="161.5"
                  y2="89.4"
                  stroke="#60a5fa"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <polygon points="158,83.4 168,90.5 160,95.2" fill="#60a5fa" />
                <text x="145" y="84" fill="#93c5fd" fontSize="15" className="font-math italic">
                  N
                </text>
              </g>

              {/* Friction f (up incline: dir (0.866, -0.5)) */}
              <g className="animate-chalk-draw">
                <line
                  x1="196.5"
                  y1="150"
                  x2="248.5"
                  y2="120"
                  stroke="#34d399"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <polygon points="254.5,116.5 244,117.5 248.5,125.2" fill="#34d399" />
                <text x="258" y="114" fill="#6ee7b7" fontSize="15" className="font-math italic">
                  f
                </text>
              </g>

              {/* Gravity mg (straight down) */}
              <g className="animate-chalk-draw">
                <line
                  x1="196.5"
                  y1="150"
                  x2="196.5"
                  y2="226"
                  stroke="#f87171"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <polygon points="196.5,233 192,222 201,222" fill="#f87171" />
                <text x="205" y="232" fill="#fca5a5" fontSize="15" className="font-math italic">
                  mg
                </text>
              </g>

              {/* Orthogonal decomposition dashed projections */}
              <g stroke="rgba(248,113,113,0.45)" strokeWidth="1.2" strokeDasharray="4 4">
                <line x1="196.5" y1="150" x2="227.5" y2="203.7" />
                <line x1="227.5" y1="203.7" x2="196.5" y2="226" />
              </g>
              <circle cx="196.5" cy="150" r="3.2" fill="#ffffff" />
            </g>
          )}

          {active === "em" && (
            <g>
              {/* Uniform B-field box */}
              <rect
                x="56"
                y="42"
                width="244"
                height="208"
                rx="4"
                fill="rgba(96,165,250,0.05)"
                stroke="rgba(147,197,253,0.45)"
                strokeWidth="1.4"
                strokeDasharray="6 4"
              />
              {/* Crosses for B into page */}
              {[96, 152, 208, 264].map((x) =>
                [76, 130, 184, 224].map((y) => (
                  <g key={`${x}-${y}`} stroke="rgba(147,197,253,0.38)" strokeWidth="1.3">
                    <line x1={x - 4} y1={y - 4} x2={x + 4} y2={y + 4} />
                    <line x1={x + 4} y1={y - 4} x2={x - 4} y2={y + 4} />
                  </g>
                ))
              )}
              <text x="282" y="64" fill="#93c5fd" fontSize="14" className="font-math italic">
                B
              </text>

              {/* Circular deflection arc centered at (168, 224), R=112 */}
              <path
                d="M56,224 A112,112 0 0,1 168,112"
                fill="none"
                stroke="#f59e0b"
                strokeWidth="2.6"
                className="animate-chalk-draw"
              />
              {/* Radius vector R */}
              <line
                x1="168"
                y1="224"
                x2="88.8"
                y2="144.8"
                stroke="rgba(226,236,240,0.5)"
                strokeWidth="1.3"
                strokeDasharray="4 4"
              />
              <circle cx="168" cy="224" r="3" fill="#cbd5e1" />
              <text x="174" y="236" fill="#cbd5e1" fontSize="13" className="font-math italic">
                O
              </text>
              <text x="132" y="176" fill="#cbd5e1" fontSize="13" className="font-math italic">
                R
              </text>

              {/* Entry velocity v0 */}
              <line x1="56" y1="224" x2="56" y2="168" stroke="#34d399" strokeWidth="2.2" />
              <polygon points="56,161 52,171 60,171" fill="#34d399" />
              <text x="34" y="182" fill="#6ee7b7" fontSize="14" className="font-math italic">
                v₀
              </text>

              {/* Lorentz force F_B pointing to O */}
              <line x1="88.8" y1="144.8" x2="128" y2="184" stroke="#f87171" strokeWidth="2.3" />
              <polygon points="133,189 123,185 129,179" fill="#f87171" />
              <text x="106" y="196" fill="#fca5a5" fontSize="13" className="font-math italic">
                F
              </text>
              <circle cx="88.8" cy="144.8" r="5" fill="#fbbf24" />
              <text x="86" y="148.5" fill="#16262e" fontSize="10" fontWeight="700">
                +
              </text>
            </g>
          )}

          {active === "optics" && (
            <g>
              {/* Principal optical axis */}
              <line
                x1="28"
                y1="158"
                x2="332"
                y2="158"
                stroke="rgba(226,236,240,0.45)"
                strokeWidth="1.2"
                strokeDasharray="5 4"
              />
              {/* Convex lens at x=182 */}
              <path
                d="M182,66 Q196,158 182,250 Q168,158 182,66 Z"
                fill="rgba(147,197,253,0.14)"
                stroke="#93c5fd"
                strokeWidth="1.8"
              />
              {/* Focal points F at 122 and 242 */}
              <circle cx="122" cy="158" r="2.8" fill="#cbd5e1" />
              <circle cx="242" cy="158" r="2.8" fill="#cbd5e1" />
              <text x="118" y="176" fill="#cbd5e1" fontSize="12" className="font-math italic">
                F
              </text>
              <text x="238" y="176" fill="#cbd5e1" fontSize="12" className="font-math italic">
                F&apos;
              </text>

              {/* Object at x=76 (u=106, f=60 -> v=138.3 -> x=320.3) */}
              <line x1="76" y1="158" x2="76" y2="104" stroke="#34d399" strokeWidth="2.6" />
              <polygon points="76,97 72,107 80,107" fill="#34d399" />

              {/* Ray 1: parallel then through F' */}
              <polyline
                points="76,104 182,104 316,225"
                fill="none"
                stroke="#fbbf24"
                strokeWidth="1.8"
                className="animate-chalk-draw"
              />
              {/* Ray 2: through optical center O */}
              <line
                x1="76"
                y1="104"
                x2="316"
                y2="225"
                stroke="#f59e0b"
                strokeWidth="1.8"
                className="animate-chalk-draw"
              />
              {/* Inverted real image */}
              <line x1="316" y1="158" x2="316" y2="219" stroke="#f87171" strokeWidth="2.6" />
              <polygon points="316,226 312,216 320,216" fill="#f87171" />
            </g>
          )}

          {active === "kinematics" && (
            <g>
              {/* Platform */}
              <polyline
                points="32,110 88,110 88,248 318,248"
                fill="none"
                stroke="#cbd5e1"
                strokeWidth="2"
              />
              {/* Parabolic trajectory y = 110 + 138 * t^2, x = 88 + 200 * t */}
              <path
                d="M88,110 Q188,110 288,248"
                fill="none"
                stroke="#fbbf24"
                strokeWidth="2.4"
                className="animate-chalk-draw"
              />
              {/* Initial v0 */}
              <line x1="88" y1="110" x2="148" y2="110" stroke="#34d399" strokeWidth="2.3" />
              <polygon points="155,110 145,106 145,114" fill="#34d399" />
              <text x="150" y="100" fill="#6ee7b7" fontSize="14" className="font-math italic">
                v₀
              </text>

              {/* Mid-flight ball at t=0.55 => x=198, y=151.7 */}
              <circle cx="198" cy="152" r="5" fill="#ffffff" />
              {/* vx & vy & v */}
              <line x1="198" y1="152" x2="248" y2="152" stroke="#34d399" strokeWidth="1.8" />
              <line x1="198" y1="152" x2="198" y2="202" stroke="#60a5fa" strokeWidth="1.8" />
              <line x1="198" y1="152" x2="248" y2="202" stroke="#f87171" strokeWidth="2.2" />
              <polygon points="253,207 243,203 249,197" fill="#f87171" />
              <text x="252" y="150" fill="#6ee7b7" fontSize="12" className="font-math italic">
                vₓ
              </text>
              <text x="180" y="206" fill="#93c5fd" fontSize="12" className="font-math italic">
                vᵧ
              </text>
              <text x="254" y="212" fill="#fca5a5" fontSize="13" className="font-math italic">
                v
              </text>
            </g>
          )}

          {/* Right-side Equation Column (like the actual whiteboard derivation area) */}
          <g>
            <line
              x1="340"
              y1="36"
              x2="340"
              y2="262"
              stroke="rgba(226,236,240,0.12)"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            {current.equations.map((eq, idx) => (
              <text
                key={eq}
                x="354"
                y={128 + idx * 42}
                fill="#eef3f4"
                fontSize="16"
                className="font-math italic"
              >
                {eq}
              </text>
            ))}
          </g>
        </svg>
        <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#101c22] px-3 py-3 sm:px-5 sm:py-4">
          <div>
            <span className="mb-1 block text-xs text-emerald-200 lg:hidden">无需设置</span>
            <span className="font-academic text-sm font-semibold lg:text-lg">{current.question}</span>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-2.5 text-sm font-semibold text-[#16262e] transition group-hover:bg-emerald-100 lg:px-5">
            <Play size={14} className="fill-current" />
            播放示范课
          </span>
        </div>
      </Link>
    </div>
  );
}
