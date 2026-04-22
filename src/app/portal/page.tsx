export const dynamic = 'force-dynamic';

import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getLeadByEmail, getReportsByLead } from "@/lib/airtable";
import Link from "next/link";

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

  return (
    <main className="min-h-screen px-4 py-12 max-w-3xl mx-auto">
      <header className="mb-12">
        <p className="font-mono text-xs text-muted tracking-widest uppercase mb-2">Equilance Portal</p>
        <h1 className="font-headline text-5xl text-fg">
          Welcome, <span className="text-accent">{lead.leadName ?? session.user.email}</span>
        </h1>
      </header>

      <section>
        <h2 className="font-mono text-xs text-muted tracking-widest uppercase mb-6">Credit Reports</h2>
        {reports.length === 0 ? (
          <div className="bg-surface rounded-lg p-8 text-center">
            <p className="text-muted font-body text-sm">No reports on file yet.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reports.map((report) => (
              <Link
                key={report.id}
                href={`/portal/report/${report.id}/visual`}
                className="block bg-surface rounded-lg px-6 py-5 hover:border-accent border border-transparent transition-colors"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-mono text-xs text-muted uppercase mb-1">{report.reportSource}</p>
                    <p className="font-headline text-2xl text-fg">{report.pullDate ?? "Report"}</p>
                  </div>
                  <div className="flex gap-6 text-right">
                    {[
                      { label: "TU", score: report.tuScore },
                      { label: "EX", score: report.exScore },
                      { label: "EQ", score: report.eqScore },
                    ].map(({ label, score }) => (
                      <div key={label}>
                        <p className="font-mono text-xs text-muted">{label}</p>
                        <p className="font-headline text-2xl text-accent">{score ?? "—"}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
