export const dynamic = 'force-dynamic';

import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getLeadByEmail, getReportsByLead } from "@/lib/airtable";
import Link from "next/link";
import { ScoreDashboard } from "@/components/ScoreDashboard";
import { RoundHistory } from "@/components/RoundHistory";
import { FileUploadSection } from "@/components/FileUploadSection";

export default async function PortalHome() {
  const session = await auth();
  if (!session?.user?.email) redirect("/login");

  const lead = await getLeadByEmail(session.user.email);
  if (!lead) {
    return (
      <main className="min-h-screen flex items-center justify-center px-4">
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

  return (
    <main className="min-h-screen bg-bg">
      {/* Top Nav */}
      <nav className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-6 py-4 bg-bg/90 backdrop-blur-md border-b border-white/5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex flex-col gap-[3px]">
              <div className="w-[3px] h-[18px] bg-accent/30 skew-x-[-12deg]" />
              <div className="w-[3px] h-[12px] bg-accent skew-x-[-12deg]" />
            </div>
            <span className="font-headline text-xl tracking-[0.22em] text-fg">
              EQUIL<span className="text-accent">A</span>NCE
            </span>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <span className="font-mono text-xs text-muted tracking-widest hidden sm:block">
            {lead.leadName ?? session.user.email}
          </span>
          <form
            action={async () => {
              "use server";
              const { signOut } = await import("@/lib/auth");
              await signOut({ redirectTo: "/login" });
            }}
          >
            <button type="submit" className="font-mono text-xs text-muted/60 tracking-widest uppercase hover:text-muted transition-colors">
              Sign out
            </button>
          </form>
        </div>
      </nav>

      <div className="pt-20 px-4 pb-16 max-w-4xl mx-auto">
        {/* Header */}
        <header className="mb-10 pt-6">
          <p className="font-mono text-xs text-accent/60 tracking-widest uppercase mb-2">Credit Repair Portal</p>
          <h1 className="font-headline text-5xl sm:text-6xl text-fg leading-none">
            Welcome back,{" "}
            <span className="text-accent">{(lead.leadName ?? session.user.email ?? "").split(" ")[0]}</span>
          </h1>
          {latest && (
            <p className="font-mono text-xs text-muted mt-3 tracking-wide">
              Last report pulled{" "}
              <span className="text-fg/70">{latest.pullDate ?? "—"}</span>
              {" · "}
              <span className="text-accent/70">{latest.reportSource ?? "MyScoreIQ"}</span>
            </p>
          )}
        </header>

        {/* Animated Score Dashboard */}
        {latest ? (
          <ScoreDashboard report={latest} previousReport={previous} />
        ) : (
          <div className="bg-surface/60 border border-white/8 rounded-xl p-10 text-center mb-8">
            <p className="font-mono text-xs text-muted tracking-widest uppercase mb-3">No reports yet</p>
            <p className="font-body text-sm text-muted/70">
              Upload your MyScoreIQ report below to get started.
            </p>
          </div>
        )}

        {/* Round History */}
        {reports.length > 1 && (
          <RoundHistory reports={reports} />
        )}

        {/* All Reports Archive */}
        {reports.length > 0 && (
          <section className="mb-10">
            <div className="flex items-center gap-3 mb-4">
              <p className="font-mono text-xs text-accent/50 tracking-widest uppercase">Report Archive</p>
              <div className="flex-1 h-px bg-white/5" />
            </div>
            <div className="space-y-2">
              {reports.map((report, i) => (
                <Link
                  key={report.id}
                  href={`/portal/report/${report.id}/visual`}
                  className="flex items-center justify-between px-5 py-4 bg-surface/40 border border-white/8 rounded-xl hover:border-accent/30 hover:bg-surface/60 transition-all group"
                >
                  <div>
                    <p className="font-mono text-xs text-muted uppercase mb-1">
                      {report.reportSource ?? "MyScoreIQ"} · Round {reports.length - i}
                    </p>
                    <p className="font-headline text-xl text-fg">{report.pullDate ?? "Report"}</p>
                  </div>
                  <div className="flex gap-5 items-center">
                    {[
                      { label: "TU", score: report.tuScore },
                      { label: "EX", score: report.exScore },
                      { label: "EQ", score: report.eqScore },
                    ].map(({ label, score }) => (
                      <div key={label} className="text-right">
                        <p className="font-mono text-xs text-muted">{label}</p>
                        <p className="font-headline text-2xl text-accent">{score ?? "—"}</p>
                      </div>
                    ))}
                    <svg className="w-4 h-4 text-muted/30 group-hover:text-accent/50 transition-colors ml-2" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M6 3l5 5-5 5" />
                    </svg>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* File Upload & Report Import */}
        <FileUploadSection leadId={lead.id} leadEmail={session.user.email ?? ""} />
      </div>
    </main>
  );
}
