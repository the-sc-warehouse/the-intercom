export const dynamic = 'force-dynamic';

import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getLeadByEmail, getReportsByLead } from "@/lib/airtable";
import Link from "next/link";
import { ScoreDashboard } from "@/components/ScoreDashboard";
import { RoundHistory } from "@/components/RoundHistory";
import { FileUploadSection } from "@/components/FileUploadSection";
import { PortalShell } from "@/components/PortalShell";

export default async function PortalHome() {
  const session = await auth();
  if (!session?.user?.email) redirect("/login");

  const lead = await getLeadByEmail(session.user.email);
  if (!lead) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4 bg-bg">
        <div className="max-w-sm text-center">
          <p className="font-mono text-xs text-muted tracking-widest mb-6 uppercase">Equilance Portal</p>
          <h1 className="font-headline text-4xl mb-4">No account found</h1>
          <p className="text-muted text-sm font-body">
            We don&apos;t have a record on file for {session.user.email}. Contact your advisor.
          </p>
        </div>
      </main>
    );
  }

  const reports = await getReportsByLead(lead.id);
  const latest = reports[0] ?? null;
  const previous = reports[1] ?? null;

  // Compute path badge from latest report
  const middle = latest ? (() => {
    const scores = [latest.tuScore, latest.exScore, latest.eqScore].filter((s): s is number => s !== null).sort((a, b) => a - b);
    return scores.length ? scores[Math.floor(scores.length / 2)] : null;
  })() : null;
  const gapT1 = middle ? Math.max(0, 680 - middle) : null;
  const pathBadge = middle
    ? (gapT1 ? `Path B · ${gapT1} pts below T1` : "Path A · Fundable")
    : null;

  return (
    <PortalShell
      clientName={lead.leadName ?? ""}
      clientEmail={session.user.email ?? ""}
      pathBadge={pathBadge}
    >
      {/* Header */}
      <header className="pt-8 mb-8">
        <p className="font-mono text-xs mb-2" style={{ color: "rgba(200,241,53,0.6)", letterSpacing: "0.22em", textTransform: "uppercase" }}>
          Credit Repair Portal
        </p>
        <h1 className="font-headline leading-none" style={{ fontSize: "clamp(40px, 5vw, 60px)", color: "#f5f2eb" }}>
          Welcome back,{" "}
          <span style={{ color: "#c8f135" }}>
            {(lead.leadName ?? session.user.email ?? "").split(" ")[0]}
          </span>
        </h1>
        {latest && (
          <p className="font-mono text-xs mt-3" style={{ color: "rgba(245,242,235,0.28)", letterSpacing: "0.12em" }}>
            Last report pulled{" "}
            <span style={{ color: "rgba(245,242,235,0.7)" }}>{latest.pullDate ?? "—"}</span>
            {" · "}
            <span style={{ color: "rgba(200,241,53,0.7)" }}>{latest.reportSource ?? "MyScoreIQ"}</span>
          </p>
        )}
      </header>

      {/* Animated Score Dashboard */}
      {latest ? (
        <ScoreDashboard report={latest} previousReport={previous} />
      ) : (
        <div
          className="rounded-xl p-10 text-center mb-8"
          style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)" }}
        >
          <p className="font-mono text-xs mb-3" style={{ color: "rgba(245,242,235,0.28)", letterSpacing: "0.22em", textTransform: "uppercase" }}>
            No reports yet
          </p>
          <p className="font-body text-sm" style={{ color: "rgba(245,242,235,0.4)" }}>
            Upload your MyScoreIQ report below to get started.
          </p>
        </div>
      )}

      {/* Round History */}
      {reports.length > 1 && (
        <RoundHistory reports={reports} />
      )}

      {/* Report Archive */}
      {reports.length > 0 && (
        <section id="reports" className="mb-10">
          <div className="flex items-center gap-3 mb-4">
            <p className="font-mono text-xs" style={{ color: "rgba(200,241,53,0.5)", letterSpacing: "0.22em", textTransform: "uppercase" }}>
              Report Archive
            </p>
            <div className="flex-1" style={{ height: "1px", background: "rgba(255,255,255,0.05)" }} />
          </div>
          <div className="space-y-2">
            {reports.map((report, i) => (
              <Link
                key={report.id}
                href={`/portal/report/${report.id}/visual`}
                className="flex items-center justify-between rounded-xl transition-all group no-underline"
                style={{
                  padding: "16px 20px",
                  background: "rgba(255,255,255,0.025)",
                  border: "1px solid rgba(255,255,255,0.08)",
                }}
              >
                <div>
                  <p className="font-mono text-xs mb-1" style={{ color: "rgba(245,242,235,0.28)", textTransform: "uppercase" }}>
                    {report.reportSource ?? "MyScoreIQ"} · Round {reports.length - i}
                  </p>
                  <p className="font-headline text-xl" style={{ color: "#f5f2eb" }}>
                    {report.pullDate ?? "Report"}
                  </p>
                </div>
                <div className="flex gap-5 items-center">
                  {[
                    { label: "TU", score: report.tuScore },
                    { label: "EX", score: report.exScore },
                    { label: "EQ", score: report.eqScore },
                  ].map(({ label, score }) => (
                    <div key={label} className="text-right">
                      <p className="font-mono text-xs" style={{ color: "rgba(245,242,235,0.28)" }}>{label}</p>
                      <p className="font-headline text-2xl" style={{ color: "#c8f135" }}>{score ?? "—"}</p>
                    </div>
                  ))}
                  <svg className="w-4 h-4 ml-2" style={{ color: "rgba(245,242,235,0.2)" }} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M6 3l5 5-5 5" />
                  </svg>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* File Upload */}
      <div id="documents">
        <FileUploadSection leadId={lead.id} leadEmail={session.user.email ?? ""} />
      </div>
    </PortalShell>
  );
}
