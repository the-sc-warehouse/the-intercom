"use client";

import { useEffect, useRef, useState } from "react";
import type { CreditReport } from "@/lib/airtable";

function getScoreColor(score: number | null): string {
  if (!score) return "#8a8a8a";
  if (score >= 750) return "#4ade80";
  if (score >= 700) return "#c8f135";
  if (score >= 650) return "#f97316";
  if (score >= 600) return "#fb923c";
  return "#ef4444";
}

function getScoreBand(score: number | null): string {
  if (!score) return "—";
  if (score >= 800) return "Exceptional";
  if (score >= 740) return "Very Good";
  if (score >= 670) return "Good";
  if (score >= 580) return "Fair";
  return "Poor";
}

function getMiddleScore(tu: number | null, ex: number | null, eq: number | null): number | null {
  const scores = [tu, ex, eq].filter((s): s is number => s !== null);
  if (!scores.length) return null;
  scores.sort((a, b) => a - b);
  return scores[Math.floor(scores.length / 2)];
}

function AnimatedScore({ target, color, delay = 0 }: { target: number | null; color: string; delay?: number }) {
  const [displayed, setDisplayed] = useState(300);
  const frameRef = useRef<number>(0);
  const startRef = useRef<number | null>(null);

  useEffect(() => {
    if (!target) return;
    const duration = 1400;
    const startVal = 300;

    const animate = (timestamp: number) => {
      if (!startRef.current) startRef.current = timestamp + delay;
      const elapsed = timestamp - startRef.current;
      if (elapsed < 0) {
        frameRef.current = requestAnimationFrame(animate);
        return;
      }
      const progress = Math.min(elapsed / duration, 1);
      // Ease out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayed(Math.round(startVal + (target - startVal) * eased));
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(animate);
      }
    };

    frameRef.current = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frameRef.current);
  }, [target, delay]);

  return (
    <span style={{ color }} className="font-headline text-6xl sm:text-7xl leading-none tabular-nums">
      {target ? displayed : "—"}
    </span>
  );
}

interface Props {
  report: CreditReport;
  previousReport: CreditReport | null;
}

export function ScoreDashboard({ report, previousReport }: Props) {
  const middle = getMiddleScore(report.tuScore, report.exScore, report.eqScore);
  const prevMiddle = previousReport ? getMiddleScore(previousReport.tuScore, previousReport.exScore, previousReport.eqScore) : null;
  const middleDelta = middle && prevMiddle ? middle - prevMiddle : null;

  const bureaus = [
    { label: "Equifax", code: "EQ", score: report.eqScore, prev: previousReport?.eqScore ?? null },
    { label: "Experian", code: "EX", score: report.exScore, prev: previousReport?.exScore ?? null },
    { label: "TransUnion", code: "TU", score: report.tuScore, prev: previousReport?.tuScore ?? null },
  ];

  return (
    <div className="mb-10">
      {/* Middle Score Hero */}
      <div className="bg-surface/40 border border-white/8 rounded-2xl p-6 sm:p-8 mb-4 relative overflow-hidden">
        {/* Glow */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background: `radial-gradient(ellipse at 50% 0%, ${getScoreColor(middle)}18 0%, transparent 65%)`,
          }}
        />
        <div className="relative z-10">
          <div className="flex items-start justify-between mb-6">
            <div>
              <p className="font-mono text-xs text-accent/50 tracking-widest uppercase mb-1">Middle Score</p>
              <p className="font-mono text-xs text-muted/50 tracking-wide">{report.pullDate ?? "—"} · {report.reportSource ?? "MyScoreIQ"}</p>
            </div>
            {middleDelta !== null && (
              <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${middleDelta >= 0 ? "border-green-500/30 bg-green-500/8 text-green-400" : "border-red-500/30 bg-red-500/8 text-red-400"}`}>
                <span className="font-headline text-lg">{middleDelta >= 0 ? "+" : ""}{middleDelta}</span>
                <span className="font-mono text-xs opacity-70">pts</span>
              </div>
            )}
          </div>

          <div className="flex items-end gap-4 mb-4">
            <AnimatedScore target={middle} color={getScoreColor(middle)} delay={0} />
            <div className="mb-2">
              <p className="font-mono text-xs tracking-widest uppercase" style={{ color: getScoreColor(middle) }}>
                {getScoreBand(middle)}
              </p>
              {middle && (
                <p className="font-mono text-xs text-muted/50 mt-1">
                  {middle >= 680 ? "✓ T1 Fundable" : `${680 - middle} pts below T1`}
                </p>
              )}
            </div>
          </div>

          {/* Score bar */}
          {middle && (
            <div className="relative h-1.5 bg-white/5 rounded-full overflow-hidden">
              <div
                className="absolute left-0 top-0 h-full rounded-full transition-all duration-1000"
                style={{
                  width: `${Math.min(100, ((middle - 300) / (850 - 300)) * 100)}%`,
                  background: `linear-gradient(90deg, #ef4444, ${getScoreColor(middle)})`,
                }}
              />
              {/* T1 marker at 680 */}
              <div
                className="absolute top-0 w-px h-full bg-accent/40"
                style={{ left: `${((680 - 300) / (850 - 300)) * 100}%` }}
              />
            </div>
          )}
          {middle && (
            <div className="flex justify-between mt-1">
              <span className="font-mono text-xs text-muted/30">300</span>
              <span className="font-mono text-xs text-accent/40">T1 680</span>
              <span className="font-mono text-xs text-muted/30">850</span>
            </div>
          )}
        </div>
      </div>

      {/* Bureau Score Cards */}
      <div className="grid grid-cols-3 gap-3">
        {bureaus.map(({ label, code, score, prev }, i) => {
          const delta = score && prev ? score - prev : null;
          return (
            <div
              key={code}
              className="bg-surface/40 border border-white/8 rounded-xl p-4 sm:p-5 relative overflow-hidden"
            >
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: `radial-gradient(ellipse at 50% 0%, ${getScoreColor(score)}12 0%, transparent 70%)`,
                }}
              />
              <div className="relative z-10">
                <p className="font-mono text-xs text-muted/50 tracking-widest uppercase mb-3">{label}</p>
                <AnimatedScore target={score} color={getScoreColor(score)} delay={i * 120} />
                <p className="font-mono text-xs mt-2" style={{ color: getScoreColor(score) }}>
                  {getScoreBand(score)}
                </p>
                {delta !== null && (
                  <p className={`font-mono text-xs mt-1 ${delta >= 0 ? "text-green-400" : "text-red-400"}`}>
                    {delta >= 0 ? "+" : ""}{delta} pts
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
