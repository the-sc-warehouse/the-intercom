"use client";

import type { CreditReport } from "@/lib/airtable";

function getMiddleScore(tu: number | null, ex: number | null, eq: number | null): number | null {
  const scores = [tu, ex, eq].filter((s): s is number => s !== null);
  if (!scores.length) return null;
  scores.sort((a, b) => a - b);
  return scores[Math.floor(scores.length / 2)];
}

interface Props {
  reports: CreditReport[];
}

export function RoundHistory({ reports }: Props) {
  if (reports.length < 2) return null;

  // Build round comparison data (newest first)
  const rounds = reports.map((report, i) => {
    const prev = reports[i + 1] ?? null;
    const middle = getMiddleScore(report.tuScore, report.exScore, report.eqScore);
    const prevMiddle = prev ? getMiddleScore(prev.tuScore, prev.exScore, prev.eqScore) : null;
    const delta = middle && prevMiddle ? middle - prevMiddle : null;

    return {
      report,
      roundNum: reports.length - i,
      middle,
      prevMiddle,
      delta,
      eq: report.eqScore,
      ex: report.exScore,
      tu: report.tuScore,
      prevEq: prev?.eqScore ?? null,
      prevEx: prev?.exScore ?? null,
      prevTu: prev?.tuScore ?? null,
    };
  });

  return (
    <section className="mb-10">
      <div className="flex items-center gap-3 mb-5">
        <p className="font-mono text-xs text-accent/50 tracking-widest uppercase">Round Progress</p>
        <div className="flex-1 h-px bg-white/5" />
        <p className="font-mono text-xs text-muted/30">{reports.length} reports</p>
      </div>

      {/* Score trend line */}
      <div className="bg-surface/40 border border-white/8 rounded-xl p-5 mb-4">
        <p className="font-mono text-xs text-muted/50 tracking-widest uppercase mb-4">Score Trajectory</p>
        <div className="flex items-end gap-2 h-16">
          {[...rounds].reverse().map(({ report, roundNum, middle }) => {
            const maxScore = 850;
            const minScore = 300;
            const heightPct = middle ? ((middle - minScore) / (maxScore - minScore)) * 100 : 10;
            return (
              <div key={report.id} className="flex-1 flex flex-col items-center gap-1">
                <div
                  className="w-full rounded-sm transition-all duration-700"
                  style={{
                    height: `${Math.max(8, heightPct * 0.64)}px`,
                    background: middle && middle >= 680
                      ? "linear-gradient(180deg, #4ade80, #4ade8060)"
                      : middle && middle >= 620
                      ? "linear-gradient(180deg, #c8f135, #c8f13560)"
                      : "linear-gradient(180deg, #f97316, #f9731660)",
                  }}
                />
                <span className="font-mono text-xs text-muted/40">R{roundNum}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Round cards */}
      <div className="space-y-3">
        {rounds.map(({ report, roundNum, middle, delta, eq, ex, tu, prevEq, prevEx, prevTu }) => (
          <div
            key={report.id}
            className="bg-surface/40 border border-white/8 rounded-xl overflow-hidden"
          >
            {/* Round header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/5">
              <div className="flex items-center gap-3">
                <div className="w-6 h-6 rounded-full bg-accent/10 border border-accent/20 flex items-center justify-center">
                  <span className="font-mono text-xs text-accent">{roundNum}</span>
                </div>
                <div>
                  <p className="font-headline text-base text-fg">Round {roundNum}</p>
                  <p className="font-mono text-xs text-muted/50">{report.pullDate ?? "—"} · {report.reportSource ?? "MyScoreIQ"}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {middle && (
                  <span className="font-headline text-2xl text-fg">{middle}</span>
                )}
                {delta !== null && (
                  <span className={`font-mono text-xs px-2 py-1 rounded border ${delta >= 0 ? "text-green-400 border-green-500/25 bg-green-500/8" : "text-red-400 border-red-500/25 bg-red-500/8"}`}>
                    {delta >= 0 ? "+" : ""}{delta}
                  </span>
                )}
              </div>
            </div>

            {/* Bureau breakdown */}
            <div className="grid grid-cols-3 divide-x divide-white/5">
              {[
                { label: "EQ", score: eq, prev: prevEq },
                { label: "EX", score: ex, prev: prevEx },
                { label: "TU", score: tu, prev: prevTu },
              ].map(({ label, score, prev }) => {
                const d = score && prev ? score - prev : null;
                return (
                  <div key={label} className="px-4 py-3 text-center">
                    <p className="font-mono text-xs text-muted/40 mb-1">{label}</p>
                    <p className="font-headline text-xl text-fg">{score ?? "—"}</p>
                    {d !== null && (
                      <p className={`font-mono text-xs mt-0.5 ${d >= 0 ? "text-green-400" : "text-red-400"}`}>
                        {d >= 0 ? "+" : ""}{d}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
