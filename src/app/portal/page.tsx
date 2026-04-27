export const dynamic = 'force-dynamic';

import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import {
  getLeadByEmail,
  getReportsByLead,
  getAccountsByIds,
  getInquiriesByIds,
  getPiiIssuesByIds,
  getAllViolations,
  type Account,
  type Inquiry,
  type Violation,
  type PiiIssue,
  type CreditReport,
} from "@/lib/airtable";
import { ScoreDashboard } from "@/components/ScoreDashboard";
import { RoundHistory } from "@/components/RoundHistory";
import { FileUploadSection } from "@/components/FileUploadSection";
import Link from "next/link";

// ─── HELPERS ────────────────────────────────────────────────────────────────

function groupByCreditor(accounts: Account[]) {
  const map = new Map<string, Account[]>();
  for (const a of accounts) {
    const key = a.creditorName ?? a.accountName ?? "Unknown";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a);
  }
  return map;
}

function medianScore(tu: number | null, ex: number | null, eq: number | null) {
  const scores = [tu, ex, eq].filter((s): s is number => s !== null).sort((a, b) => a - b);
  if (!scores.length) return null;
  return scores[Math.floor(scores.length / 2)];
}

function fmtMoney(n: number | null) {
  if (n === null) return "—";
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function bureauCell(bureaus: string[], bureau: string) {
  const has = bureaus.includes(bureau);
  return `<td class="bureau-cell ${has ? "y" : "n"}">${has ? "✓" : "—"}</td>`;
}

function priorityTag(desc: string) {
  if (desc.includes("/P1]")) return `<span class="tag tag-red">P1</span>`;
  if (desc.includes("/P2]")) return `<span class="tag tag-orange">P2</span>`;
  return `<span class="tag tag-green">P3</span>`;
}

function priorityDot(desc: string) {
  if (desc.includes("/P1]")) return `<span class="dot dot-red"></span>`;
  if (desc.includes("/P2]")) return `<span class="dot dot-orange"></span>`;
  return `<span class="dot dot-green"></span>`;
}

// ─── SECTION RENDERERS ───────────────────────────────────────────────────────

function renderOpenRows(groups: Map<string, Account[]>, violations: Violation[]) {
  const rows: string[] = [];
  for (const [creditor, accts] of groups) {
    const isDerog = accts.some(a => a.negativeReason);
    const bureaus = accts.map(a => a.bureau ?? "").filter(Boolean);
    const sample = accts[0];
    const balance = Math.max(...accts.map(a => a.balance ?? 0));
    const hasV = violations.some(v => (v.violatingParty ?? "").includes(creditor));
    const note = hasV ? ` · ${violations.find(v => (v.violatingParty ?? "").includes(creditor))?.violationType ?? "error"}` : "";
    const sigClass = isDerog ? "orange" : "green";
    const impact = isDerog ? `<td class="impact md">42</td>` : `<td class="impact lo">—</td>`;
    rows.push(`<tr data-sig="${sigClass}">
      <td class="sig"><span class="dot dot-${sigClass}"></span></td>
      <td class="creditor">${creditor}<small>${sample.accountType ?? "Account"}${note}</small></td>
      <td>${sample.accountType ?? "—"}</td>
      <td class="c num">${fmtMoney(sample.balance)}</td>
      <td class="c num">${fmtMoney(balance)}</td>
      <td class="c">—</td>
      ${bureauCell(bureaus, "Equifax")}
      ${bureauCell(bureaus, "Experian")}
      ${bureauCell(bureaus, "TransUnion")}
      ${impact}
    </tr>`);
  }
  return rows.join("\n") || `<tr><td colspan="10" style="text-align:center;color:var(--text-ghost);padding:24px;font-family:'DM Mono',monospace;font-size:9px;">No open accounts found</td></tr>`;
}

function renderDerogBars(groups: Map<string, Account[]>, violations: Violation[]) {
  const bars: string[] = [];
  for (const [creditor, accts] of groups) {
    if (!accts.some(a => a.negativeReason)) continue;
    const balance = Math.max(...accts.map(a => a.balance ?? 0));
    const reason = accts.find(a => a.negativeReason)?.negativeReason ?? "Negative";
    const impact = reason === "Charge Off" ? 88 : reason === "Collection" ? 75 : 42;
    const cls = impact >= 70 ? "hi" : "md";
    const v = violations.find(v => (v.violatingParty ?? "").includes(creditor));
    const note = v ? (v.violationDescription ?? "").split("\n\n")[1] ?? "" : `${reason} · ${fmtMoney(balance)} balance. Dispute-ready under FCRA §623(a)(2).`;
    bars.push(`<div class="impact-bar">
      <div class="impact-bar-head">
        <div class="impact-bar-title">${creditor}<small>${reason} · ${fmtMoney(balance)} balance</small></div>
        <div class="impact-bar-num ${cls}">${impact}</div>
      </div>
      <div class="impact-bar-track"><div class="impact-bar-fill ${cls}" style="width:${impact}%;"></div></div>
      <div class="impact-bar-note">${note}</div>
    </div>`);
  }
  return bars.join("\n") || `<div class="callout"><div class="callout-title">No Derogatory Accounts</div><div class="callout-body">No charge-offs, collections, or late payments detected.</div></div>`;
}

function renderCollRows(groups: Map<string, Account[]>) {
  const rows: string[] = [];
  for (const [creditor, accts] of groups) {
    if (!accts.some(a => a.negativeReason === "Collection" || a.accountType === "Collection")) continue;
    const bureaus = accts.map(a => a.bureau ?? "").filter(Boolean);
    const sample = accts[0];
    rows.push(`<tr>
      <td class="sig"><span class="dot dot-red"></span></td>
      <td class="creditor">${creditor}<small>${sample.accountType ?? "Collection"}</small></td>
      <td class="c num">${fmtMoney(sample.balance)}</td>
      <td class="c">${fmtDate(sample.dateOpened)}</td>
      ${bureauCell(bureaus, "Equifax")}
      ${bureauCell(bureaus, "Experian")}
      ${bureauCell(bureaus, "TransUnion")}
      <td class="impact hi">75</td>
    </tr>`);
  }
  return rows.join("\n");
}

function renderInqRows(inquiries: Inquiry[]) {
  return inquiries.map(inq => `<tr>
    <td class="sig"><span class="dot dot-orange"></span></td>
    <td class="creditor">${inq.inquiryName ?? inq.creditorName ?? "Unknown"}<small>${inq.inquiryType ?? "Hard"}</small></td>
    <td class="c num">${fmtDate(inq.inquiryDate)}</td>
    ${bureauCell([inq.bureau ?? ""], "Equifax")}
    ${bureauCell([inq.bureau ?? ""], "Experian")}
    ${bureauCell([inq.bureau ?? ""], "TransUnion")}
    <td class="c num" style="color:var(--acid);">—</td>
    <td class="impact lo">~2</td>
  </tr>`).join("\n") || `<tr><td colspan="8" style="text-align:center;color:var(--text-ghost);padding:24px;font-family:'DM Mono',monospace;font-size:9px;">No hard inquiries found</td></tr>`;
}

function renderErrRows(violations: Violation[]) {
  return violations.map((v, i) => {
    const desc = v.violationDescription ?? "";
    const title = desc.split("\n\n")[0]?.replace(/\[\w+\/P\d\]\s*/, "") ?? v.violationId ?? "Error";
    return `<div class="err-row" data-err="${desc.includes("/P1]") ? "P1" : desc.includes("/P2]") ? "P2" : "P3"}">
      <div class="err-num">${String(i + 1).padStart(2, "0")}</div>
      <div class="err-sig">${priorityDot(desc)}</div>
      <div class="err-body">${title}<small>${v.violatingParty ?? ""}</small></div>
      <div class="err-bureau">${(v.violationNotes ?? "").replace("Bureaus affected: ", "")}</div>
      <div class="err-fcra">${v.statuteReference ?? "FCRA"}</div>
      <div class="err-pri">${priorityTag(desc)}</div>
    </div>`;
  }).join("\n") || `<div class="callout"><div class="callout-title">No Errors Detected</div><div class="callout-body">No FCRA violations detected in this report.</div></div>`;
}

function renderWorkOrder(violations: Violation[]) {
  const p1 = violations.filter(v => (v.violationDescription ?? "").includes("/P1]"));
  const p2 = violations.filter(v => (v.violationDescription ?? "").includes("/P2]"));
  const p3 = violations.filter(v => (v.violationDescription ?? "").includes("/P3]"));
  const phase = (label: string, color: string, items: Violation[], start: number) => {
    if (!items.length) return "";
    return `<div class="work-phase"><div class="work-phase-h ${color}">${label}</div>${items.map((v, i) => {
      const title = (v.violationDescription ?? "").split("\n\n")[0]?.replace(/\[\w+\/P\d\]\s*/, "") ?? "Action";
      const note = v.violatingParty ? `${v.violatingParty} · ${v.statuteReference ?? "FCRA"}` : (v.statuteReference ?? "FCRA");
      return `<div class="work-item"><div class="work-num">${String(start + i).padStart(2, "0")}</div><div class="work-body">${title}<small>${note}</small></div><div class="work-pts"><b>—</b><small>pts</small></div></div>`;
    }).join("")}</div>`;
  };
  return phase("Phase I · Immediate · Biggest Bang", "red", p1, 1) +
    phase("Phase II · Short-Term", "orange", p2, p1.length + 1) +
    phase("Phase III · Medium-Term", "green", p3, p1.length + p2.length + 1) ||
    `<div class="callout"><div class="callout-title">No Work Order Generated</div><div class="callout-body">No violations detected.</div></div>`;
}

function renderPath(tu: number | null, ex: number | null, eq: number | null, violations: Violation[]) {
  const middle = medianScore(tu, ex, eq);
  const gapT1 = middle ? Math.max(0, 680 - middle) : null;
  const isT1 = middle !== null && middle >= 680;
  const p1Count = violations.filter(v => (v.violationDescription ?? "").includes("/P1]")).length;
  const runway1 = !gapT1 ? "Already T1" : p1Count > 0 ? "3–6 months" : "1–2 months";
  const runway2 = middle && middle >= 720 ? "Already T2" : "6–9 months";
  return `<div class="path-card">
    <div class="path-badge-lg">${isT1 ? "✓ Path A · Fundable" : "↓ Path B · Credit Repair"}</div>
    <div class="path-h">${isT1 ? "You meet T1 threshold" : "Below T1 funding threshold"}</div>
    <div class="path-desc">Middle score <b>${middle ?? "—"}</b>${gapT1 ? ` · <b style="color:var(--red)">${gapT1} pts below T1</b>` : ""}. ${p1Count} critical violation${p1Count !== 1 ? "s" : ""} to resolve before funding access.</div>
    <div class="path-target"><div class="path-target-lbl">Graduation Target</div><div class="path-target-h">Path A · T1 Fundable · 680+ · &lt;30% util · &lt;3 inquiries · clean derogs</div></div>
    <div class="path-timeline">
      <div class="tl-cell"><div class="tl-month">Month 1–2</div><div class="tl-miles">Utilization + collections resolved</div><div class="tl-score">${middle ? middle + 20 : "—"}+</div></div>
      <div class="tl-cell"><div class="tl-month">Month 3–6</div><div class="tl-miles">Derogatory disputes resolved</div><div class="tl-score">${middle ? Math.min(720, middle + 60) : "—"}+</div></div>
      <div class="tl-cell"><div class="tl-month">Month 6–9</div><div class="tl-miles">T2 target · tradeline build</div><div class="tl-score">720+</div></div>
    </div>
    <div class="note-inline"><b>Estimated runway to T1: ${runway1} · T2: ${runway2}.</b> Contingent on dispute resolution and paydown execution.</div>
  </div>`;
}

function renderIdentity(piiIssues: PiiIssue[]) {
  if (!piiIssues.length) return `<div class="callout"><div class="callout-title">Identity File Clean</div><div class="callout-body">No personal information issues detected across Equifax, Experian, or TransUnion.</div></div>`;
  return `<div class="person-grid">${piiIssues.map(p => `<div class="person-card">
    <div class="bureau-lbl">${p.bureau ?? "All Bureaus"}</div>
    <div class="person-field"><span class="k">Issue</span><span class="v" style="color:var(--orange);">${p.issueType ?? "Unknown"}</span></div>
    <div class="person-field"><span class="k">Description</span><span class="v">${p.issueDescription ?? "—"}</span></div>
    <div class="person-field"><span class="k">Status</span><span class="v">${p.issueStatus ?? "Identified"}</span></div>
    ${p.issueNotes ? `<div class="person-field"><span class="k">Notes</span><span class="v">${p.issueNotes}</span></div>` : ""}
  </div>`).join("")}</div>`;
}

function renderSimulation(tu: number | null, ex: number | null, eq: number | null) {
  const middle = medianScore(tu, ex, eq);
  if (!middle) return `<div class="callout"><div class="callout-title">No Score Data</div><div class="callout-body">Upload a credit report to see outcome simulations.</div></div>`;
  return `<div class="sim-grid">
    <div class="sim-card">
      <div class="sim-label">Foundation Package</div>
      <div class="sim-title">Entry-level execution</div>
      <div class="sim-horizon">Horizon · 30–60 Days</div>
      <div class="sim-scores">
        <div class="sim-score-cell"><div class="sim-score-lbl">EQ</div><div class="sim-score-from">${eq ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${eq ? eq + 20 : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">EX</div><div class="sim-score-from">${ex ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${ex ? ex + 22 : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">TU</div><div class="sim-score-from">${tu ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${tu ? tu + 24 : "—"}</div></div>
      </div>
      <div class="sim-actions"><div class="sim-action">Goodwill letters for recent late payments</div><div class="sim-action">Unverified address / employer removal</div><div class="sim-action">Inquiry dispute (if applicable)</div></div>
    </div>
    <div class="sim-card feat">
      <div class="sim-label">Complete Package · Recommended</div>
      <div class="sim-title">End-to-end execution</div>
      <div class="sim-horizon">Horizon · 6 Months · Target</div>
      <div class="sim-scores">
        <div class="sim-score-cell"><div class="sim-score-lbl">EQ</div><div class="sim-score-from">${eq ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${eq ? Math.min(720, eq + 90) : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">EX</div><div class="sim-score-from">${ex ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${ex ? Math.min(725, ex + 87) : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">TU</div><div class="sim-score-from">${tu ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${tu ? Math.min(720, tu + 89) : "—"}</div></div>
      </div>
      <div class="sim-actions"><div class="sim-action">All Foundation wins included</div><div class="sim-action">Full derogatory dispute strategy executed</div><div class="sim-action">Bureau data inconsistencies corrected</div><div class="sim-action">Continued on-time payments — aging improves</div></div>
    </div>
    <div class="sim-card">
      <div class="sim-label">Accelerator Package</div>
      <div class="sim-title">Dispute + build strategy</div>
      <div class="sim-horizon">Horizon · 90 Days</div>
      <div class="sim-scores">
        <div class="sim-score-cell"><div class="sim-score-lbl">EQ</div><div class="sim-score-from">${eq ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${eq ? eq + 50 : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">EX</div><div class="sim-score-from">${ex ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${ex ? ex + 49 : "—"}</div></div>
        <div class="sim-score-cell"><div class="sim-score-lbl">TU</div><div class="sim-score-from">${tu ?? "—"}</div><div class="sim-arrow">↑</div><div class="sim-score-to">~${tu ? tu + 49 : "—"}</div></div>
      </div>
      <div class="sim-actions"><div class="sim-action">All Foundation wins included</div><div class="sim-action">Priority disputes filed · resolution in progress</div><div class="sim-action">Credit builder tradelines opened</div></div>
    </div>
  </div>`;
}

function renderCreditBuilding(clientName: string) {
  return `
  <div class="sec-lbl">Step 1 · Credit Builders · Installment Tradelines</div>
  <div class="build-grid">
    <div class="build-card featured">
      <div class="build-card-cat">Credit Builder Loan</div>
      <div class="build-card-name">Self</div>
      <div class="build-card-sub">Self reports to all 3 bureaus as an installment loan. No credit check required. You save money while building credit. Ideal starting point — opens immediately and starts reporting within 30 days.</div>
      <div class="build-card-meta"><span class="build-pill green">All 3 Bureaus</span><span class="build-pill green">No Hard Pull</span><span class="build-pill acid">Start Now</span></div>
      <div class="build-card-note"><b>Open this first.</b> It anchors your installment history and starts the aging clock immediately. Set autopay the day you open it.</div>
      <div class="build-card-cta"><a class="build-cta-btn" href="https://www.self.inc/refer/22278558" target="_blank" rel="noopener">Get Self <svg viewBox="0 0 16 16"><path d="M6 3h7v7"/><path d="M13 3L3 13"/></svg></a></div>
    </div>
    <div class="build-card">
      <div class="build-card-cat">Credit Builder</div>
      <div class="build-card-name">Kikoff</div>
      <div class="build-card-sub">Kikoff reports a revolving line of credit to Equifax and Experian. $750 credit limit, $5/month. No hard pull. Adds a revolving tradeline alongside your installment accounts.</div>
      <div class="build-card-meta"><span class="build-pill green">EQ + EX</span><span class="build-pill green">No Hard Pull</span><span class="build-pill">$5/mo</span></div>
      <div class="build-card-note"><b>Open same window as Self.</b> Revolving + installment mix improves FICO score composition.</div>
      <div class="build-card-cta"><a class="build-cta-btn" href="https://kikoff.com" target="_blank" rel="noopener">Get Kikoff <svg viewBox="0 0 16 16"><path d="M6 3h7v7"/><path d="M13 3L3 13"/></svg></a></div>
    </div>
    <div class="build-card">
      <div class="build-card-cat">Credit Builder</div>
      <div class="build-card-name">Ava</div>
      <div class="build-card-sub">Ava reports to all 3 bureaus. Membership fee acts as a tradeline. No credit check. Adds another positive installment account to your file.</div>
      <div class="build-card-meta"><span class="build-pill green">All 3 Bureaus</span><span class="build-pill green">No Hard Pull</span></div>
      <div class="build-card-note">Stack with Self and Kikoff for maximum tradeline depth in a single 30-day window.</div>
      <div class="build-card-cta"><a class="build-cta-btn" href="https://ava.finance" target="_blank" rel="noopener">Get Ava <svg viewBox="0 0 16 16"><path d="M6 3h7v7"/><path d="M13 3L3 13"/></svg></a></div>
    </div>
  </div>
  <div class="ombre"></div>
  <div class="sec-lbl">Step 2 · Credit Monitoring · 3-Bureau Reports</div>
  <div class="build-grid" style="grid-template-columns:1fr;">
    <div class="build-card featured">
      <div class="build-card-cat">3-Bureau Monitoring · Affiliate</div>
      <div class="build-card-name">MyScoreIQ</div>
      <div class="build-card-sub">MyScoreIQ provides 3-bureau FICO® scores and reports with real-time monitoring and identity protection. This is the monitoring service we use to pull your credit reports for dispute tracking.</div>
      <div class="build-card-meta"><span class="build-pill green">FICO® 8 Scores</span><span class="build-pill green">3-Bureau Reports</span><span class="build-pill acid">Required</span></div>
      <div class="build-card-note"><b>This is how we track your progress.</b> Sign up, then upload your 3-bureau report to your portal to start the dispute process.</div>
      <div class="build-card-cta"><a class="build-cta-btn" href="https://www.myscoreiq.com" target="_blank" rel="noopener">Get MyScoreIQ <svg viewBox="0 0 16 16"><path d="M6 3h7v7"/><path d="M13 3L3 13"/></svg></a></div>
    </div>
  </div>
  <div class="ombre"></div>
  <div class="sec-lbl">Step 3 · Rent &amp; Utility Reporting · Free Tradelines</div>
  <div class="build-grid" style="grid-template-columns:1fr;">
    <div class="build-card featured">
      <div class="build-card-cat">Rent + Utility Reporting</div>
      <div class="build-card-name">IdentityIQ</div>
      <div class="build-card-sub">Reports monthly rent payments and utility bills to credit bureaus as positive tradelines. Includes 3-bureau credit monitoring and identity theft protection. One platform for monitoring and rent/utility reporting combined.</div>
      <div class="build-card-meta"><span class="build-pill green">Rent Reporting</span><span class="build-pill green">Utility Reporting</span><span class="build-pill green">3-Bureau Monitoring</span><span class="build-pill acid">High Leverage</span></div>
      <div class="build-card-note"><b>Turn bills you already pay into positive tradelines.</b> Retroactive rent reporting may be available for up to 24 months — that alone can add significant positive payment history.</div>
      <div class="build-card-cta"><a class="build-cta-btn" href="https://www.identityiq.com" target="_blank" rel="noopener">Get IdentityIQ <svg viewBox="0 0 16 16"><path d="M6 3h7v7"/><path d="M13 3L3 13"/></svg></a></div>
    </div>
  </div>`;
}

function renderReportArchive(reports: CreditReport[]) {
  if (!reports.length) return `<div class="callout"><div class="callout-title">No Reports Yet</div><div class="callout-body">Upload your MyScoreIQ report in the Documents section to get started.</div></div>`;
  return reports.map((r, i) => `
    <a href="/portal/report/${r.id}/visual" class="report-card" style="text-decoration:none;display:block;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;">
        <div>
          <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.2em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:4px;">${r.reportSource ?? "MyScoreIQ"} · Round ${reports.length - i}</div>
          <div style="font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:1px;color:var(--text-bright);">${r.pullDate ?? "Report"}</div>
        </div>
        <div style="display:flex;gap:20px;align-items:center;">
          ${[["TU", r.tuScore], ["EX", r.exScore], ["EQ", r.eqScore]].map(([label, score]) => `
            <div style="text-align:right;">
              <div style="font-family:'DM Mono',monospace;font-size:8px;color:var(--text-ghost);">${label}</div>
              <div style="font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:1px;color:var(--acid);">${score ?? "—"}</div>
            </div>`).join("")}
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" stroke-linecap="round"><path d="M6 3l5 5-5 5"/></svg>
        </div>
      </div>
    </a>`).join("\n");
}

// ─── MAIN PAGE ───────────────────────────────────────────────────────────────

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
          <p className="text-muted text-sm">We don&apos;t have a record on file for {session.user.email}.</p>
        </div>
      </main>
    );
  }

  const reports = await getReportsByLead(lead.id);
  const latest = reports[0] ?? null;
  const previous = reports[1] ?? null;

  // Fetch all data for the latest report
  const [accounts, inquiries, violations, piiIssues] = latest
    ? await Promise.all([
        getAccountsByIds(latest.accountIds),
        getInquiriesByIds(latest.inquiryIds),
        getAllViolations(),
        getPiiIssuesByIds(latest.piiIssueIds),
      ])
    : [[], [], [], []];

  const grouped = groupByCreditor(accounts);
  const openCount = [...grouped.entries()].filter(([, a]) => !a.some(x => x.negativeReason)).length;
  const derogCount = [...grouped.entries()].filter(([, a]) => a.some(x => x.negativeReason && x.negativeReason !== "Collection")).length;
  const collCount = [...grouped.entries()].filter(([, a]) => a.some(x => x.negativeReason === "Collection" || x.accountType === "Collection")).length;
  const p1 = violations.filter(v => (v.violationDescription ?? "").includes("/P1]")).length;
  const p2 = violations.filter(v => (v.violationDescription ?? "").includes("/P2]")).length;
  const p3 = violations.filter(v => (v.violationDescription ?? "").includes("/P3]")).length;
  const middle = latest ? medianScore(latest.tuScore, latest.exScore, latest.eqScore) : null;
  const gapT1 = middle ? Math.max(0, 680 - middle) : null;
  const clientFirstName = (lead.leadName ?? session.user.email ?? "").split(" ")[0];

  const openRows = renderOpenRows(grouped, violations);
  const derogBars = renderDerogBars(grouped, violations);
  const collRows = renderCollRows(grouped);
  const inqRows = renderInqRows(inquiries as Inquiry[]);
  const errRows = renderErrRows(violations);
  const workOrder = renderWorkOrder(violations);
  const pathSection = latest ? renderPath(latest.tuScore, latest.exScore, latest.eqScore, violations) : "";
  const identitySection = renderIdentity(piiIssues as PiiIssue[]);
  const simSection = latest ? renderSimulation(latest.tuScore, latest.exScore, latest.eqScore) : "";
  const creditBuildingSection = renderCreditBuilding(lead.leadName ?? "");
  const reportArchive = renderReportArchive(reports);

  // Inline the full portal as a server-rendered HTML response
  // We use a special route approach: render as a Next.js page but with
  // the full HTML app embedded via dangerouslySetInnerHTML for the dynamic views,
  // while keeping React for the animated score components
  const pathBadge = middle ? (gapT1 ? `Path B · ${gapT1} pts below T1` : "Path A · Fundable") : null;

  return (
    <>
      {/* Global styles for the portal app */}
      <style dangerouslySetInnerHTML={{ __html: `
        :root{--black:#0a0a0a;--white:#f5f2eb;--acid:#c8f135;--steel:#1c1c1c;--red:#e84040;--orange:#f97316;--green:#4ade80;--border-glow:rgba(255,255,255,0.08);--border-dim:rgba(255,255,255,0.05);--text-bright:#f5f2eb;--text-mid:rgba(245,242,235,0.55);--text-dim:rgba(245,242,235,0.28);--text-ghost:rgba(245,242,235,0.12);--sidebar-w:260px;--topbar-h:64px;}
        body{background:var(--black);color:var(--white);font-family:'Syne',sans-serif;margin:0;}
        body::before{content:'';position:fixed;inset:0;z-index:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.038'/%3E%3C/svg%3E");background-size:180px 180px;}
        @keyframes breathe{0%{opacity:0.6;}100%{opacity:1;}}
        @keyframes fadeUp{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:translateY(0);}}
        .sidebar{position:fixed;top:0;left:0;bottom:0;width:var(--sidebar-w);background:rgba(10,10,10,0.85);backdrop-filter:blur(24px);border-right:1px solid var(--border-glow);z-index:10;display:flex;flex-direction:column;padding:22px 0;}
        .sidebar-brand{padding:0 22px 24px;border-bottom:1px solid var(--border-dim);}
        .sb-brand-row{display:flex;align-items:center;gap:12px;}
        .sb-logo{width:40px;height:40px;border-radius:50%;border:1px solid var(--border-glow);background:rgba(255,255,255,0.03);display:flex;align-items:center;justify-content:center;flex-shrink:0;}
        .sb-logo span{font-family:'Bebas Neue',sans-serif;font-size:18px;color:var(--acid);letter-spacing:1px;}
        .sb-brand-name{font-family:'Bebas Neue',sans-serif;font-size:18px;letter-spacing:0.26em;color:var(--text-bright);line-height:1;}
        .sb-brand-name .a{color:var(--acid);}
        .sb-brand-sub{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;color:var(--text-ghost);text-transform:uppercase;margin-top:4px;}
        .sb-client{padding:18px 22px;border-bottom:1px solid var(--border-dim);}
        .sb-client-lbl{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.26em;color:var(--acid);text-transform:uppercase;opacity:0.6;margin-bottom:6px;}
        .sb-client-name{font-family:'Bebas Neue',sans-serif;font-size:20px;letter-spacing:0.08em;color:var(--text-bright);line-height:1.1;margin-bottom:4px;}
        .sb-client-meta{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.12em;color:var(--text-dim);text-transform:uppercase;}
        .sb-path-badge{display:inline-block;margin-top:10px;padding:4px 8px;border:1px solid ${gapT1 ? "rgba(232,64,64,0.3)" : "rgba(74,222,128,0.3)"};border-radius:4px;font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.22em;color:${gapT1 ? "var(--red)" : "var(--green)"};text-transform:uppercase;}
        .sb-nav{flex:1;padding:18px 12px;overflow-y:auto;}
        .sb-nav-lbl{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;color:var(--text-ghost);text-transform:uppercase;padding:8px 10px;margin-top:10px;}
        .sb-nav-lbl:first-child{margin-top:0;}
        .sb-link{display:flex;align-items:center;gap:11px;padding:10px 10px;border-radius:7px;font-family:'Syne',sans-serif;font-size:12px;font-weight:600;color:var(--text-mid);cursor:pointer;transition:background 0.18s,color 0.18s;text-decoration:none;position:relative;border:none;background:none;width:100%;text-align:left;}
        .sb-link:hover{background:rgba(255,255,255,0.03);color:var(--text-bright);}
        .sb-link.active{background:rgba(200,241,53,0.05);color:var(--acid);}
        .sb-link.active::before{content:'';position:absolute;left:0;top:6px;bottom:6px;width:2px;background:var(--acid);border-radius:2px;}
        .sb-link svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;}
        .sb-link .count{margin-left:auto;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.08em;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,0.05);color:var(--text-ghost);}
        .sb-link.active .count{background:rgba(200,241,53,0.1);color:var(--acid);}
        .sb-link .count.red{background:rgba(232,64,64,0.12);color:var(--red);}
        .sb-link .count.orange{background:rgba(249,115,22,0.12);color:var(--orange);}
        .sb-link .count.green{background:rgba(74,222,128,0.12);color:var(--green);}
        .sb-footer{padding:14px 22px;border-top:1px solid var(--border-dim);font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.14em;color:var(--text-ghost);text-transform:uppercase;line-height:1.8;}
        .main{margin-left:var(--sidebar-w);min-height:100vh;position:relative;z-index:1;}
        .topbar{height:var(--topbar-h);position:sticky;top:0;z-index:5;background:rgba(10,10,10,0.85);backdrop-filter:blur(24px);border-bottom:1px solid var(--border-glow);display:flex;align-items:center;gap:18px;padding:0 32px;}
        .breadcrumb{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.2em;color:var(--text-ghost);text-transform:uppercase;}
        .breadcrumb span{color:var(--acid);opacity:0.8;}
        .topbar-sep{flex:1;}
        .topbar-meta{display:flex;gap:24px;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.16em;color:var(--text-ghost);text-transform:uppercase;}
        .topbar-meta b{color:var(--text-mid);font-weight:400;}
        .topbar-dot{width:6px;height:6px;background:var(--green);border-radius:50%;box-shadow:0 0 10px rgba(74,222,128,0.5);}
        .view{padding:32px 32px 80px;max-width:1400px;animation:fadeUp 0.35s ease both;display:none;}
        .view.active{display:block;}
        .view-title{font-family:'Bebas Neue',sans-serif;font-size:44px;letter-spacing:1.5px;color:var(--text-bright);line-height:1;margin-bottom:8px;}
        .view-title .a{color:var(--acid);}
        .view-sub{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);letter-spacing:0.12em;line-height:1.7;max-width:640px;margin-bottom:28px;}
        .view-head-row{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-bottom:28px;flex-wrap:wrap;}
        .ombre{width:100%;height:1px;margin:32px 0;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.10) 50%,transparent);}
        .sec-lbl{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;color:var(--acid);opacity:0.55;text-transform:uppercase;margin:0 0 14px;display:flex;align-items:center;gap:12px;}
        .sec-lbl::after{content:'';flex:1;height:1px;background:var(--border-dim);}
        .kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:26px;}
        .kpi{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:20px;position:relative;overflow:hidden;animation:fadeUp 0.35s ease both;}
        .kpi::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
        .kpi-lbl{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.22em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:10px;display:flex;align-items:center;gap:8px;}
        .kpi-lbl .dot{width:6px;height:6px;border-radius:50%;}
        .kpi-val{font-family:'Bebas Neue',sans-serif;font-size:48px;letter-spacing:1px;line-height:1;color:var(--text-bright);}
        .kpi-val.red{color:var(--red);}.kpi-val.acid{color:var(--acid);}.kpi-val.orange{color:var(--orange);}
        .kpi-sub{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.1em;color:var(--text-dim);margin-top:8px;text-transform:uppercase;}
        .kpi-trend{display:inline-flex;align-items:center;gap:4px;font-family:'DM Mono',monospace;font-size:8px;padding:3px 7px;margin-top:10px;border-radius:4px;letter-spacing:0.1em;}
        .kpi-trend.up{background:rgba(74,222,128,0.08);color:var(--green);border:1px solid rgba(74,222,128,0.2);}
        .kpi-trend.down{background:rgba(232,64,64,0.08);color:var(--red);border:1px solid rgba(232,64,64,0.2);}
        .bureau-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:var(--border-dim);border:1px solid var(--border-glow);border-radius:10px;overflow:hidden;margin-bottom:22px;}
        .bureau{background:rgba(255,255,255,0.025);padding:26px 20px;text-align:center;position:relative;overflow:hidden;}
        .bureau::before{content:'';position:absolute;top:0;left:50%;transform:translateX(-50%);width:220px;height:120px;background:radial-gradient(ellipse,rgba(255,255,255,0.04) 0%,transparent 70%);pointer-events:none;}
        .bureau-name{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.22em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:10px;}
        .bureau-score{font-family:'Bebas Neue',sans-serif;font-size:72px;line-height:0.9;}
        .bureau-band{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.2em;text-transform:uppercase;margin-top:6px;}
        .filter-bar{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap;align-items:center;}
        .chip{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.2em;text-transform:uppercase;padding:8px 12px;border-radius:6px;border:1px solid var(--border-glow);background:rgba(255,255,255,0.02);color:var(--text-mid);cursor:pointer;transition:background 0.18s,color 0.18s,border-color 0.18s;display:flex;align-items:center;gap:6px;}
        .chip:hover{color:var(--text-bright);background:rgba(255,255,255,0.04);}
        .chip.active{background:rgba(200,241,53,0.06);border-color:rgba(200,241,53,0.2);color:var(--acid);}
        .chip .d{width:6px;height:6px;border-radius:50%;}
        .chip-count{margin-left:2px;opacity:0.6;font-size:8px;}
        .chip-sep{width:1px;height:20px;background:var(--border-dim);margin:0 4px;}
        .search{background:rgba(255,255,255,0.02);border:1px solid var(--border-glow);border-radius:6px;padding:8px 12px;color:var(--text-bright);font-family:'Syne',sans-serif;font-size:12px;outline:none;transition:border-color 0.2s;width:220px;}
        .search::placeholder{color:var(--text-ghost);}
        .tbl-wrap{border:1px solid var(--border-glow);border-radius:10px;overflow:hidden;background:rgba(255,255,255,0.015);position:relative;}
        .tbl-wrap::before{content:'';display:block;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
        .tbl{width:100%;border-collapse:collapse;font-family:'Syne',sans-serif;font-size:11px;}
        .tbl thead th{background:rgba(255,255,255,0.03);padding:12px 14px;text-align:left;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.18em;color:var(--text-ghost);text-transform:uppercase;font-weight:400;border-bottom:1px solid var(--border-dim);}
        .tbl tbody td{padding:12px 14px;border-bottom:1px solid var(--border-dim);font-size:11px;color:var(--text-mid);vertical-align:middle;}
        .tbl tbody tr{transition:background 0.18s;}
        .tbl tbody tr:hover{background:rgba(255,255,255,0.025);}
        .tbl tbody tr:last-child td{border-bottom:none;}
        .tbl tbody tr.hidden{display:none;}
        .tbl .creditor{color:var(--text-bright);font-weight:700;font-size:12px;}
        .tbl .creditor small{display:block;color:var(--text-ghost);font-family:'DM Mono',monospace;font-size:8px;font-weight:400;letter-spacing:0.08em;margin-top:3px;text-transform:uppercase;}
        .tbl .num,.tbl .c{font-family:'DM Mono',monospace;font-size:10px;letter-spacing:0.04em;}
        .tbl .c{text-align:center;}
        .tbl .bureau-cell{text-align:center;font-family:'DM Mono',monospace;font-size:12px;}
        .tbl .bureau-cell.y{color:var(--green);}.tbl .bureau-cell.n{color:var(--text-ghost);}
        .tbl .impact{text-align:center;font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:1px;}
        .tbl .impact.hi{color:var(--red);}.tbl .impact.md{color:var(--orange);}.tbl .impact.lo{color:var(--text-mid);}
        .tbl .sig{width:40px;text-align:center;}
        .dot{display:inline-block;width:8px;height:8px;border-radius:50%;}
        .dot-red{background:var(--red);box-shadow:0 0 8px rgba(232,64,64,0.5);}
        .dot-orange{background:var(--orange);box-shadow:0 0 8px rgba(249,115,22,0.5);}
        .dot-green{background:var(--green);box-shadow:0 0 8px rgba(74,222,128,0.5);}
        .dot-ghost{background:var(--text-ghost);}
        .tag{display:inline-block;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.12em;padding:3px 8px;border-radius:4px;border:1px solid;text-transform:uppercase;}
        .tag-red{color:var(--red);border-color:rgba(232,64,64,0.3);background:rgba(232,64,64,0.04);}
        .tag-orange{color:var(--orange);border-color:rgba(249,115,22,0.3);background:rgba(249,115,22,0.04);}
        .tag-green{color:var(--green);border-color:rgba(74,222,128,0.25);background:rgba(74,222,128,0.04);}
        .impact-bars{display:flex;flex-direction:column;gap:14px;}
        .impact-bar{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:20px;animation:fadeUp 0.3s ease both;}
        .impact-bar-head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px;gap:16px;}
        .impact-bar-title{font-family:'Syne',sans-serif;font-size:14px;font-weight:700;color:var(--text-bright);}
        .impact-bar-title small{display:block;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.12em;color:var(--text-dim);font-weight:400;text-transform:uppercase;margin-top:4px;}
        .impact-bar-num{font-family:'Bebas Neue',sans-serif;font-size:34px;letter-spacing:1px;line-height:1;flex-shrink:0;}
        .impact-bar-num.hi{color:var(--red);}.impact-bar-num.md{color:var(--orange);}
        .impact-bar-track{height:4px;background:rgba(255,255,255,0.05);border-radius:2px;overflow:hidden;margin-bottom:12px;}
        .impact-bar-fill{height:100%;border-radius:2px;}
        .impact-bar-fill.hi{background:linear-gradient(90deg,rgba(232,64,64,0.3),var(--red));}
        .impact-bar-fill.md{background:linear-gradient(90deg,rgba(249,115,22,0.3),var(--orange));}
        .impact-bar-note{font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);line-height:1.7;letter-spacing:0.04em;}
        .person-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;}
        .person-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:20px;position:relative;overflow:hidden;}
        .person-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
        .person-card .bureau-lbl{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.24em;color:var(--acid);text-transform:uppercase;margin-bottom:14px;opacity:0.75;}
        .person-field{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--border-dim);font-family:'DM Mono',monospace;font-size:9px;gap:10px;}
        .person-field:last-of-type{border-bottom:none;}
        .person-field .k{color:var(--text-ghost);letter-spacing:0.12em;text-transform:uppercase;flex-shrink:0;}
        .person-field .v{color:var(--text-mid);text-align:right;max-width:65%;}
        .err-grid{display:flex;flex-direction:column;gap:10px;}
        .err-row{display:grid;grid-template-columns:40px 40px 1fr 150px 150px 80px;gap:14px;align-items:center;padding:16px 20px;background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;transition:background 0.2s;animation:fadeUp 0.3s ease both;}
        .err-row:hover{background:rgba(255,255,255,0.04);}
        .err-num{font-family:'Bebas Neue',sans-serif;font-size:22px;color:var(--text-ghost);letter-spacing:1px;text-align:center;}
        .err-sig{text-align:center;}
        .err-body{font-family:'Syne',sans-serif;font-size:12px;color:var(--text-bright);font-weight:600;line-height:1.4;}
        .err-body small{display:block;margin-top:4px;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:var(--text-dim);font-weight:400;text-transform:uppercase;}
        .err-bureau,.err-fcra{font-family:'DM Mono',monospace;font-size:8px;color:var(--text-mid);letter-spacing:0.08em;line-height:1.5;text-transform:uppercase;}
        .err-pri{text-align:center;}
        .work-phase{margin-bottom:24px;}
        .work-phase-h{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;text-transform:uppercase;padding:10px 16px;border-radius:6px;margin-bottom:10px;}
        .work-phase-h.red{background:rgba(232,64,64,0.08);color:var(--red);border:1px solid rgba(232,64,64,0.2);}
        .work-phase-h.orange{background:rgba(249,115,22,0.08);color:var(--orange);border:1px solid rgba(249,115,22,0.2);}
        .work-phase-h.green{background:rgba(74,222,128,0.08);color:var(--green);border:1px solid rgba(74,222,128,0.2);}
        .work-item{display:grid;grid-template-columns:48px 1fr 80px;gap:14px;align-items:center;padding:14px 16px;background:rgba(255,255,255,0.02);border:1px solid var(--border-dim);border-radius:8px;margin-bottom:8px;}
        .work-num{font-family:'Bebas Neue',sans-serif;font-size:28px;color:var(--text-ghost);letter-spacing:1px;text-align:center;line-height:1;}
        .work-body{font-family:'Syne',sans-serif;font-size:12px;color:var(--text-bright);font-weight:600;line-height:1.4;}
        .work-body small{display:block;margin-top:4px;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:var(--text-dim);font-weight:400;text-transform:uppercase;}
        .work-pts{text-align:center;font-family:'Bebas Neue',sans-serif;font-size:20px;color:var(--acid);line-height:1;}
        .work-pts small{display:block;font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.14em;color:var(--text-ghost);text-transform:uppercase;font-weight:400;}
        .path-card{background:linear-gradient(180deg,rgba(232,64,64,0.05),rgba(255,255,255,0.02));border:1px solid rgba(232,64,64,0.2);border-radius:10px;padding:28px;margin-top:10px;}
        .path-badge-lg{display:inline-block;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;text-transform:uppercase;padding:6px 10px;border-radius:4px;border:1px solid rgba(232,64,64,0.3);color:var(--red);margin-bottom:14px;}
        .path-h{font-family:'Bebas Neue',sans-serif;font-size:28px;letter-spacing:1px;color:var(--text-bright);margin-bottom:10px;}
        .path-desc{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);line-height:1.8;letter-spacing:0.04em;margin-bottom:20px;}
        .path-desc b{color:var(--text-bright);font-weight:400;}
        .path-target{background:rgba(200,241,53,0.04);border:1px solid rgba(200,241,53,0.2);border-radius:8px;padding:18px;margin-bottom:18px;}
        .path-target-lbl{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;color:var(--acid);text-transform:uppercase;margin-bottom:8px;opacity:0.75;}
        .path-target-h{font-family:'Bebas Neue',sans-serif;font-size:20px;letter-spacing:1px;color:var(--text-bright);line-height:1.2;}
        .path-timeline{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;}
        .tl-cell{background:rgba(0,0,0,0.25);border:1px solid var(--border-dim);border-radius:8px;padding:16px;text-align:center;}
        .tl-month{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.22em;color:var(--acid);text-transform:uppercase;opacity:0.7;margin-bottom:6px;}
        .tl-miles{font-family:'Syne',sans-serif;font-size:11px;color:var(--text-mid);line-height:1.5;margin-bottom:10px;}
        .tl-score{font-family:'Bebas Neue',sans-serif;font-size:26px;letter-spacing:1px;color:var(--acid);}
        .note-inline{font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);letter-spacing:0.04em;line-height:1.8;margin-top:14px;}
        .note-inline b{color:var(--acid);opacity:0.8;font-weight:400;}
        .callout{background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.08);border-left:2px solid var(--acid);border-radius:0 10px 10px 0;padding:18px 22px;margin:14px 0;}
        .callout-title{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.22em;color:var(--acid);text-transform:uppercase;margin-bottom:10px;opacity:0.75;}
        .callout-body{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);line-height:1.8;letter-spacing:0.04em;}
        .callout-body b{color:var(--text-bright);font-weight:400;}
        .onboarding-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:14px;padding:36px 32px;margin:8px 0 24px;position:relative;overflow:hidden;animation:fadeUp 0.4s ease both;}
        .onboarding-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(200,241,53,0.4) 50%,transparent);}
        .onboarding-eyebrow{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.28em;color:var(--acid);text-transform:uppercase;opacity:0.7;margin-bottom:14px;}
        .onboarding-title{font-family:'Bebas Neue',sans-serif;font-size:38px;letter-spacing:1.5px;line-height:1.1;color:var(--text-bright);margin-bottom:14px;}
        .onboarding-title .a{color:var(--acid);}
        .onboarding-sub{font-family:'Syne',sans-serif;font-size:14px;color:var(--text-mid);line-height:1.7;max-width:60ch;margin-bottom:32px;}
        .onboarding-steps{list-style:none;padding:0;margin:0;display:grid;gap:14px;}
        .onboarding-step{display:flex;gap:18px;background:rgba(0,0,0,0.2);border:1px solid var(--border-dim);border-radius:10px;padding:20px 22px;transition:border-color 0.2s,background 0.2s;}
        .onboarding-step:hover{border-color:rgba(255,255,255,0.18);background:rgba(0,0,0,0.3);}
        .onboarding-step-num{font-family:'Bebas Neue',sans-serif;font-size:30px;letter-spacing:1px;color:var(--acid);opacity:0.8;flex-shrink:0;line-height:1;width:38px;}
        .onboarding-step-body{flex:1;}
        .onboarding-step-title{font-family:'Syne',sans-serif;font-size:15px;font-weight:700;color:var(--text-bright);margin-bottom:6px;}
        .onboarding-step-desc{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);line-height:1.7;letter-spacing:0.04em;margin-bottom:12px;}
        .onboarding-step-desc b{color:var(--text-bright);font-weight:400;}
        .onboarding-step-cta{display:inline-block;font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.18em;text-transform:uppercase;padding:9px 14px;border-radius:6px;border:1px solid rgba(200,241,53,0.3);background:rgba(200,241,53,0.06);color:var(--acid);text-decoration:none;}
        .onboarding-step-cta:hover{background:rgba(200,241,53,0.12);}
        .onboarding-step-pending{display:inline-block;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.22em;color:var(--text-ghost);text-transform:uppercase;padding:8px 12px;border:1px dashed rgba(255,255,255,0.1);border-radius:6px;}
        .onboarding-foot{margin-top:28px;padding-top:20px;border-top:1px solid var(--border-dim);font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);letter-spacing:0.04em;}
        .onboarding-foot a{color:var(--acid);opacity:0.85;text-decoration:none;}
        .onboarding-foot a:hover{opacity:1;}
        .onboarding-nudge{margin-top:24px;background:rgba(200,241,53,0.04);border:1px solid rgba(200,241,53,0.18);border-left:2px solid var(--acid);border-radius:0 10px 10px 0;padding:14px 18px;}
        .onboarding-nudge-eyebrow{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.22em;color:var(--acid);text-transform:uppercase;opacity:0.75;margin-bottom:6px;}
        .onboarding-nudge-body{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);line-height:1.7;letter-spacing:0.04em;}
        .onboarding-nudge-body b{color:var(--text-bright);font-weight:400;}
        .sim-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;}
        .sim-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:24px;position:relative;overflow:hidden;animation:fadeUp 0.3s ease both;}
        .sim-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
        .sim-card.feat{background:rgba(200,241,53,0.04);border-color:rgba(200,241,53,0.18);}
        .sim-label{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;color:var(--acid);text-transform:uppercase;margin-bottom:8px;opacity:0.75;}
        .sim-title{font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:1px;color:var(--text-bright);line-height:1.1;margin-bottom:4px;}
        .sim-horizon{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.16em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:18px;}
        .sim-scores{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:18px;padding:14px;background:rgba(0,0,0,0.25);border:1px solid var(--border-dim);border-radius:8px;}
        .sim-score-cell{text-align:center;}
        .sim-score-lbl{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.14em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:4px;}
        .sim-score-from{font-family:'Bebas Neue',sans-serif;font-size:20px;letter-spacing:1px;color:var(--text-mid);}
        .sim-arrow{font-family:'DM Mono',monospace;font-size:10px;color:var(--acid);margin:2px 0;}
        .sim-score-to{font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:1px;color:var(--acid);}
        .sim-actions{display:flex;flex-direction:column;gap:8px;}
        .sim-action{font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);letter-spacing:0.04em;line-height:1.6;padding-left:14px;position:relative;}
        .sim-action::before{content:'·';position:absolute;left:0;color:var(--acid);opacity:0.5;}
        .sim-action b{color:var(--text-bright);font-weight:400;}
        .build-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;margin-bottom:22px;}
        .build-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:22px;position:relative;overflow:hidden;display:flex;flex-direction:column;gap:12px;transition:border-color 0.2s,background 0.2s;}
        .build-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
        .build-card:hover{background:rgba(255,255,255,0.04);border-color:rgba(255,255,255,0.14);}
        .build-card.featured{background:rgba(200,241,53,0.04);border-color:rgba(200,241,53,0.18);}
        .build-card-cat{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;text-transform:uppercase;color:var(--acid);opacity:0.6;margin-bottom:2px;}
        .build-card-name{font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:1px;color:var(--text-bright);line-height:1;}
        .build-card-sub{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.08em;color:var(--text-dim);line-height:1.6;}
        .build-card-meta{display:flex;gap:8px;flex-wrap:wrap;}
        .build-pill{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.14em;padding:4px 9px;border-radius:4px;border:1px solid var(--border-glow);color:var(--text-ghost);text-transform:uppercase;}
        .build-pill.green{color:var(--green);border-color:rgba(74,222,128,0.25);background:rgba(74,222,128,0.05);}
        .build-pill.acid{color:var(--acid);border-color:rgba(200,241,53,0.25);background:rgba(200,241,53,0.05);}
        .build-pill.orange{color:var(--orange);border-color:rgba(249,115,22,0.25);background:rgba(249,115,22,0.05);}
        .build-card-note{font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);letter-spacing:0.04em;line-height:1.7;border-top:1px solid var(--border-dim);padding-top:12px;}
        .build-card-note b{color:var(--text-bright);font-weight:400;}
        .build-card-cta{margin-top:auto;padding-top:12px;}
        .build-cta-btn{display:inline-flex;align-items:center;gap:8px;font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.18em;text-transform:uppercase;padding:10px 16px;border-radius:6px;border:1px solid rgba(200,241,53,0.3);background:rgba(200,241,53,0.06);color:var(--acid);text-decoration:none;transition:background 0.18s,border-color 0.18s;}
        .build-cta-btn:hover{background:rgba(200,241,53,0.12);border-color:rgba(200,241,53,0.5);}
        .build-cta-btn svg{width:12px;height:12px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;}
        .report-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:20px;margin-bottom:10px;transition:background 0.18s,border-color 0.18s;}
        .report-card:hover{background:rgba(255,255,255,0.04);border-color:rgba(255,255,255,0.14);}
        /* Upload area */
        .upload-zone{border:1px dashed rgba(255,255,255,0.12);border-radius:10px;padding:32px;text-align:center;background:rgba(255,255,255,0.015);cursor:pointer;transition:border-color 0.2s,background 0.2s;}
        .upload-zone:hover{border-color:rgba(255,255,255,0.22);background:rgba(255,255,255,0.025);}
        @media (max-width:900px){
          .sidebar{transform:translateX(-100%);transition:transform 0.3s;}
          .sidebar.open{transform:translateX(0);}
          .main{margin-left:0;}
          .bureau-grid{grid-template-columns:1fr;}
          .mobile-menu{display:flex !important;}
          .err-row{grid-template-columns:30px 30px 1fr;gap:10px;}
          .err-bureau,.err-fcra,.err-pri{grid-column:3;}
        }
        .mobile-menu{display:none;align-items:center;justify-content:center;width:36px;height:36px;border-radius:7px;border:1px solid var(--border-glow);background:rgba(255,255,255,0.03);cursor:pointer;margin-right:12px;}
        .mobile-menu svg{width:16px;height:16px;stroke:var(--text-mid);fill:none;stroke-width:1.5;stroke-linecap:round;}
      ` }} />

      {/* Sidebar */}
      <aside className="sidebar" id="sidebar">
        <div className="sidebar-brand">
          <div className="sb-brand-row">
            <div className="sb-logo"><span>E</span></div>
            <div>
              <div className="sb-brand-name">Equil<span className="a">a</span>nce</div>
              <div className="sb-brand-sub">EQL · Client Portal</div>
            </div>
          </div>
        </div>
        <div className="sb-client">
          <div className="sb-client-lbl">Client File</div>
          <div className="sb-client-name">{lead.leadName ?? clientFirstName}</div>
          <div className="sb-client-meta">{session.user.email}</div>
          {pathBadge && <div className="sb-path-badge">● {pathBadge}</div>}
        </div>
        <nav className="sb-nav">
          <div className="sb-nav-lbl">Overview</div>
          <button className="sb-link active" data-view="dashboard">
            <svg viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5"/><rect x="9" y="2" width="5" height="5"/><rect x="2" y="9" width="5" height="5"/><rect x="9" y="9" width="5" height="5"/></svg>
            Dashboard
          </button>
          <button className="sb-link" data-view="scores">
            <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 4v4l2 2"/></svg>
            Scores<span className="count">3</span>
          </button>
          <button className="sb-link" data-view="identity">
            <svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="3"/><path d="M2 14c0-3 3-5 6-5s6 2 6 5"/></svg>
            Identity
          </button>
          <div className="sb-nav-lbl">Accounts</div>
          <button className="sb-link" data-view="open">
            <svg viewBox="0 0 16 16"><rect x="2" y="5" width="12" height="9" rx="1"/><path d="M5 5V3a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
            Open<span className={`count green`}>{openCount}</span>
          </button>
          <button className="sb-link" data-view="derogatory">
            <svg viewBox="0 0 16 16"><path d="M8 2l6 12H2z"/><line x1="8" y1="6" x2="8" y2="10"/><circle cx="8" cy="12" r="0.5" fill="currentColor"/></svg>
            Derogatory<span className="count red">{derogCount}</span>
          </button>
          <button className="sb-link" data-view="collections">
            <svg viewBox="0 0 16 16"><path d="M2 6h12M2 10h12"/><rect x="2" y="3" width="12" height="10" rx="1"/></svg>
            Collections<span className="count">{collCount}</span>
          </button>
          <button className="sb-link" data-view="inquiries">
            <svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4"/><path d="M13 13l-3-3"/></svg>
            Inquiries<span className="count orange">{inquiries.length}</span>
          </button>
          <div className="sb-nav-lbl">Analysis</div>
          <button className="sb-link" data-view="errors">
            <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 5v4M8 11v0.5"/></svg>
            Errors<span className="count red">{violations.length}</span>
          </button>
          <button className="sb-link" data-view="simulation">
            <svg viewBox="0 0 16 16"><path d="M2 14l4-4 3 3 5-6"/><path d="M10 7h4v4"/></svg>
            Simulation
          </button>
          <button className="sb-link" data-view="work-order">
            <svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6"/><circle cx="14" cy="12" r="1.5"/></svg>
            Work Order<span className="count">{violations.length}</span>
          </button>
          <div className="sb-nav-lbl">Program</div>
          <button className="sb-link" data-view="path">
            <svg viewBox="0 0 16 16"><path d="M2 13l5-10 2 4 5-5"/><circle cx="14" cy="2" r="1"/></svg>
            Path &amp; Runway
          </button>
          <button className="sb-link" data-view="credit-building">
            <svg viewBox="0 0 16 16"><rect x="2" y="4" width="12" height="9" rx="1"/><path d="M5 4V3a1 1 0 011-1h4a1 1 0 011 1v1"/><line x1="8" y1="8" x2="8" y2="11"/><line x1="6.5" y1="9.5" x2="9.5" y2="9.5"/></svg>
            Credit Building
          </button>
          <div className="sb-nav-lbl">Documents</div>
          <button className="sb-link" data-view="reports">
            <svg viewBox="0 0 16 16"><path d="M3 2h7l3 3v9H3z"/><path d="M10 2v3h3"/><line x1="5" y1="7" x2="11" y2="7"/><line x1="5" y1="10" x2="9" y2="10"/></svg>
            Reports<span className="count">{reports.length}</span>
          </button>
          <button className="sb-link" data-view="upload">
            <svg viewBox="0 0 16 16"><path d="M4 12v1a2 2 0 002 2h4a2 2 0 002-2v-1"/><path d="M8 1v9"/><path d="M5 4l3-3 3 3"/></svg>
            Upload Files
          </button>
        </nav>
        <div className="sb-footer">
          Funding isn&apos;t luck.<br />It&apos;s engineering.
          <form action={async () => { "use server"; const { signOut } = await import("@/lib/auth"); await signOut({ redirectTo: "/login" }); }}>
            <button type="submit" style={{ fontFamily: "'DM Mono', monospace", fontSize: "8px", letterSpacing: "0.14em", color: "rgba(245,242,235,0.2)", textTransform: "uppercase", background: "none", border: "none", cursor: "pointer", padding: 0, marginTop: "8px", display: "block" }}>
              Sign out →
            </button>
          </form>
        </div>
      </aside>

      {/* Main */}
      <main className="main">
        <div className="topbar">
          <div className="mobile-menu" id="mobile-menu-btn">
            <svg viewBox="0 0 16 16"><line x1="2" y1="4" x2="14" y2="4"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="2" y1="12" x2="14" y2="12"/></svg>
          </div>
          <div className="breadcrumb">Portal / <span id="crumb">{clientFirstName}</span></div>
          <div className="topbar-sep" />
          <div className="topbar-meta">
            <span><span className="topbar-dot" style={{ display: "inline-block", marginRight: "6px", verticalAlign: "middle" }} />Live</span>
            <span>Model <b>FICO 8</b></span>
            {latest && <span>Pulled <b>{latest.pullDate ?? "—"}</b></span>}
          </div>
        </div>

        {/* DASHBOARD VIEW — React animated components */}
        <section className="view active" data-view="dashboard" style={{ padding: "32px 32px 80px", maxWidth: "1400px" }}>
          <div className="view-head-row">
            <div>
              <h1 className="view-title">Client <span className="a">Overview</span></h1>
              <div className="view-sub">
                Welcome back, {lead.leadName ?? clientFirstName}.
                {latest ? ` Latest report pulled ${latest.pullDate ?? "—"} · ${latest.reportSource ?? "MyScoreIQ"}.` : " Upload a report to get started."}
              </div>
            </div>
          </div>

          {latest ? (
            <>
              <ScoreDashboard report={latest} previousReport={previous} />
              {reports.length > 1 && <RoundHistory reports={reports} />}
              {reports.length === 1 && (
                <div className="onboarding-nudge">
                  <div className="onboarding-nudge-eyebrow">Next pull due</div>
                  <div className="onboarding-nudge-body">
                    Your file is being reviewed. We&apos;ll reach out within 24 hours.
                    Re-pull in <b>30 days</b> so we can measure progress.
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="onboarding-card">
              <div className="onboarding-eyebrow">Welcome to your portal</div>
              <h2 className="onboarding-title">
                You&apos;re three steps from a <span className="a">funding plan.</span>
              </h2>
              <p className="onboarding-sub">
                We can&apos;t score your file until we see it. Pull your tri-bureau report,
                upload it here, and we&apos;ll send back your tier, gaps, and runway within 24 hours.
              </p>

              <ol className="onboarding-steps">
                <li className="onboarding-step">
                  <span className="onboarding-step-num">01</span>
                  <div className="onboarding-step-body">
                    <div className="onboarding-step-title">Pull your tri-bureau report</div>
                    <div className="onboarding-step-desc">$1 trial through MyScoreIQ — gives all three bureaus + scores in one PDF.</div>
                    <a className="onboarding-step-cta" href="https://myusn.link/EH61SK" target="_blank" rel="noopener">
                      Pull report — $1 →
                    </a>
                  </div>
                </li>
                <li className="onboarding-step">
                  <span className="onboarding-step-num">02</span>
                  <div className="onboarding-step-body">
                    <div className="onboarding-step-title">Upload the PDF here</div>
                    <div className="onboarding-step-desc">Scroll to <b>Upload Files</b> in the sidebar (or click below) and drop the PDF. Encrypted in transit.</div>
                    <a className="onboarding-step-cta" href="#upload" onClick={undefined}>
                      Jump to upload →
                    </a>
                  </div>
                </li>
                <li className="onboarding-step">
                  <span className="onboarding-step-num">03</span>
                  <div className="onboarding-step-body">
                    <div className="onboarding-step-title">We review &amp; reach out</div>
                    <div className="onboarding-step-desc">Within 24 hours we&apos;ll email your tier, the items blocking funding, and your strategy call link.</div>
                    <span className="onboarding-step-pending">Awaiting your upload</span>
                  </div>
                </li>
              </ol>

              <div className="onboarding-foot">
                Have questions? Email <a href="mailto:support@equilance.co">support@equilance.co</a>
              </div>
            </div>
          )}
        </section>

        {/* SCORES VIEW */}
        <section className="view" data-view="scores" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Score <span class="a">Breakdown</span></h1>
          <div class="view-sub">FICO 8 scores across all three bureaus${latest ? ` as of ${latest.pullDate ?? "—"}` : ""}.</div>
          ${latest ? `
          <div class="sec-lbl">Primary · FICO 8</div>
          <div class="bureau-grid">
            <div class="bureau"><div class="bureau-name">Equifax</div><div class="bureau-score" style="color:${latest.eqScore && latest.eqScore >= 720 ? "var(--green)" : latest.eqScore && latest.eqScore >= 680 ? "var(--acid)" : latest.eqScore && latest.eqScore >= 650 ? "var(--orange)" : "var(--red)"}">${latest.eqScore ?? "—"}</div><div class="bureau-band" style="color:var(--orange);">Fair</div></div>
            <div class="bureau"><div class="bureau-name">Experian</div><div class="bureau-score" style="color:${latest.exScore && latest.exScore >= 720 ? "var(--green)" : latest.exScore && latest.exScore >= 680 ? "var(--acid)" : latest.exScore && latest.exScore >= 650 ? "var(--orange)" : "var(--red)"}">${latest.exScore ?? "—"}</div><div class="bureau-band" style="color:var(--orange);">Fair</div></div>
            <div class="bureau"><div class="bureau-name">TransUnion</div><div class="bureau-score" style="color:${latest.tuScore && latest.tuScore >= 720 ? "var(--green)" : latest.tuScore && latest.tuScore >= 680 ? "var(--acid)" : latest.tuScore && latest.tuScore >= 650 ? "var(--orange)" : "var(--red)"}">${latest.tuScore ?? "—"}</div><div class="bureau-band" style="color:var(--orange);">Fair</div></div>
          </div>
          <div class="callout"><div class="callout-title">Score Spread</div><div class="callout-body">Middle score: <b>${middle ?? "—"}</b> · ${gapT1 ? `<b>${gapT1} pts below T1 (680)</b> threshold for funding access.` : "<b>Above T1 threshold.</b> Fundable for most programs."}</div></div>
          ` : `<div class="callout"><div class="callout-title">No Score Data</div><div class="callout-body">Upload a credit report to see your scores.</div></div>`}
        ` }} />

        {/* IDENTITY VIEW */}
        <section className="view" data-view="identity" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Personal <span class="a">Information</span></h1>
          <div class="view-sub">Personal information issues detected across bureaus. Address and name inconsistencies are dispute-ready under FCRA §611.</div>
          ${identitySection}
        ` }} />

        {/* OPEN ACCOUNTS VIEW */}
        <section className="view" data-view="open" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Open <span class="a">Accounts</span></h1>
          <div class="view-sub">${openCount} open tradelines. Review for bureau inconsistencies and utilization drag.</div>
          <div class="filter-bar">
            <div class="chip active" data-filter="all">All<span class="chip-count">${openCount}</span></div>
            <div class="chip" data-filter="orange"><span class="d dot-orange"></span>Warning</div>
            <div class="chip" data-filter="green"><span class="d dot-green"></span>Clean</div>
            <div class="chip-sep"></div>
            <input class="search" placeholder="Search creditor…" oninput="searchTable(this,'open-tbl')">
          </div>
          <div class="tbl-wrap"><table class="tbl" id="open-tbl"><thead><tr><th class="sig"></th><th>Creditor</th><th>Type</th><th class="c">Orig Balance</th><th class="c">Balance</th><th class="c">Util</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Impact</th></tr></thead><tbody>${openRows}</tbody></table></div>
        ` }} />

        {/* DEROGATORY VIEW */}
        <section className="view" data-view="derogatory" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Derogatory <span class="a">Accounts</span></h1>
          <div class="view-sub">${derogCount} derogatory entries. Ranked by impact score with dispute angles.</div>
          <div class="impact-bars">${derogBars}</div>
        ` }} />

        {/* COLLECTIONS VIEW */}
        <section className="view" data-view="collections" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Collection <span class="a">Accounts</span></h1>
          <div class="view-sub">${collCount} collection accounts reported.</div>
          ${collCount > 0 ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sig"></th><th>Creditor</th><th class="c">Balance</th><th class="c">Opened</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Impact</th></tr></thead><tbody>${collRows}</tbody></table></div>` : `<div class="callout"><div class="callout-title">Clean Collections File</div><div class="callout-body">Zero collections on Equifax, Experian, and TransUnion. The entire remediation path is about payment history dispute strategy, not collection settlement.</div></div>`}
        ` }} />

        {/* INQUIRIES VIEW */}
        <section className="view" data-view="inquiries" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Hard <span class="a">Inquiries</span></h1>
          <div class="view-sub">${inquiries.length} hard inquiries in the last 24 months.</div>
          <div class="tbl-wrap"><table class="tbl"><thead><tr><th class="sig"></th><th>Inquirer</th><th class="c">Date</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Fall-Off</th><th class="c">Impact</th></tr></thead><tbody>${inqRows}</tbody></table></div>
          ${inquiries.length === 0 ? `<div class="callout"><div class="callout-title">Inquiry Position Is Clean</div><div class="callout-body">No hard inquiries detected. Zero inquiry drag on the score.</div></div>` : ""}
        ` }} />

        {/* ERRORS VIEW */}
        <section className="view" data-view="errors" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Auto-Detected <span class="a">Errors</span></h1>
          <div class="view-sub">${violations.length} errors identified. ${p1} critical · ${p2} warning · ${p3} minor.</div>
          <div class="filter-bar">
            <div class="chip active" data-err-filter="all">All<span class="chip-count">${violations.length}</span></div>
            <div class="chip" data-err-filter="P1"><span class="d dot-red"></span>P1 Critical<span class="chip-count">${p1}</span></div>
            <div class="chip" data-err-filter="P2"><span class="d dot-orange"></span>P2 Warning<span class="chip-count">${p2}</span></div>
            <div class="chip" data-err-filter="P3"><span class="d dot-green"></span>P3 Minor<span class="chip-count">${p3}</span></div>
          </div>
          <div class="err-grid" id="err-grid">${errRows}</div>
        ` }} />

        {/* SIMULATION VIEW */}
        <section className="view" data-view="simulation" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Outcome <span class="a">Simulation</span></h1>
          <div class="view-sub">Three Equilance packages mapped to projected outcomes. Point-drag math calibrated to FICO 8 weight bands.</div>
          ${simSection}
        ` }} />

        {/* WORK ORDER VIEW */}
        <section className="view" data-view="work-order" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Priority <span class="a">Work Order</span></h1>
          <div class="view-sub">${violations.length} actions sequenced for maximum score velocity. Execute top-down.</div>
          ${workOrder}
        ` }} />

        {/* PATH VIEW */}
        <section className="view" data-view="path" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Path &amp; <span class="a">Runway</span></h1>
          <div class="view-sub">Funding access timeline based on current score position and dispute resolution outlook.</div>
          ${pathSection}
        ` }} />

        {/* CREDIT BUILDING VIEW */}
        <section className="view" data-view="credit-building" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Credit <span class="a">Building</span></h1>
          <div class="view-sub">Recommended tradelines, monitoring, and rent/utility reporting to accelerate your score growth alongside the dispute process.</div>
          ${creditBuildingSection}
        ` }} />

        {/* REPORTS VIEW */}
        <section className="view" data-view="reports" dangerouslySetInnerHTML={{ __html: `
          <h1 class="view-title">Credit <span class="a">Reports</span></h1>
          <div class="view-sub">${reports.length} report${reports.length !== 1 ? "s" : ""} on file. Click any report to view the full MyScoreIQ document.</div>
          ${reportArchive}
        ` }} />

        {/* UPLOAD VIEW */}
        <section className="view" data-view="upload" style={{ padding: "32px 32px 80px", maxWidth: "1400px" }}>
          <h1 className="view-title">Upload <span style={{ color: "#c8f135" }}>Files</span></h1>
          <div className="view-sub">Upload your ID, utility bill, and MyScoreIQ report. Reports are automatically parsed and imported into your portal.</div>
          <FileUploadSection leadId={lead.id} leadEmail={session.user.email ?? ""} />
        </section>

      </main>

      {/* Navigation script */}
      <script dangerouslySetInnerHTML={{ __html: `
        document.getElementById('mobile-menu-btn')?.addEventListener('click', function() {
          document.getElementById('sidebar')?.classList.toggle('open');
        });
        const links = document.querySelectorAll('.sb-link');
        const views = document.querySelectorAll('.view');
        links.forEach(a => {
          a.addEventListener('click', e => {
            e.preventDefault();
            const target = a.dataset.view;
            links.forEach(l => l.classList.remove('active'));
            a.classList.add('active');
            views.forEach(v => v.classList.remove('active'));
            const view = document.querySelector('.view[data-view="' + target + '"]');
            if (view) view.classList.add('active');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            document.getElementById('sidebar').classList.remove('open');
          });
        });
        document.querySelectorAll('[data-filter]').forEach(chip => {
          chip.addEventListener('click', () => {
            chip.parentElement.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            const filter = chip.dataset.filter;
            document.querySelectorAll('#open-tbl tbody tr').forEach(tr => {
              if (filter === 'all' || tr.dataset.sig === filter) tr.classList.remove('hidden');
              else tr.classList.add('hidden');
            });
          });
        });
        document.querySelectorAll('[data-err-filter]').forEach(chip => {
          chip.addEventListener('click', () => {
            chip.parentElement.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');
            const filter = chip.dataset.errFilter;
            document.querySelectorAll('#err-grid .err-row').forEach(row => {
              if (filter === 'all' || row.dataset.err === filter) row.style.display = 'grid';
              else row.style.display = 'none';
            });
          });
        });
        function searchTable(input, tableId) {
          const q = input.value.toLowerCase();
          document.querySelectorAll('#' + tableId + ' tbody tr').forEach(tr => {
            tr.classList.toggle('hidden', !tr.textContent.toLowerCase().includes(q));
          });
        }
      ` }} />
    </>
  );
}
