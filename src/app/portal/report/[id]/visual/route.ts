import { auth } from "@/lib/auth";
import { NextRequest } from "next/server";
import {
  getLeadByEmail,
  getReportsByLead,
  getAccountsByIds,
  getInquiriesByIds,
  getAllViolations,
  type Account,
  type Violation,
} from "@/lib/airtable";

// Group accounts by creditor name
function groupByCreditor(accounts: Account[]) {
  const map = new Map<string, Account[]>();
  for (const a of accounts) {
    const key = a.creditorName ?? a.accountName ?? "Unknown";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a);
  }
  return map;
}

function bureauCell(bureaus: string[], bureau: string) {
  return bureaus.includes(bureau)
    ? `<td class="bureau-cell y">✓</td>`
    : `<td class="bureau-cell n">—</td>`;
}

function scoreColor(score: number | null) {
  if (!score) return "var(--text-mid)";
  if (score >= 720) return "var(--green)";
  if (score >= 680) return "var(--acid)";
  if (score >= 650) return "var(--orange)";
  return "var(--red)";
}

function medianScore(tu: number | null, ex: number | null, eq: number | null) {
  const scores = [tu, ex, eq].filter((s): s is number => s !== null).sort((a, b) => a - b);
  if (!scores.length) return null;
  return scores[Math.floor(scores.length / 2)];
}

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtMoney(n: number | null) {
  if (n === null) return "—";
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function renderOpenAccountsRows(groups: Map<string, Account[]>) {
  const rows: string[] = [];
  for (const [creditor, accts] of groups) {
    if (accts.some(a => a.negativeReason)) continue; // skip derogatory
    const bureaus = accts.map(a => a.bureau ?? "").filter(Boolean);
    const sample = accts[0];
    const bal = sample.balance;
    const isAU = (sample.accountNotes ?? "").includes("Authorized User");
    const sig = `<span class="dot dot-green"></span>`;
    rows.push(`<tr data-sig="green">
      <td class="sig">${sig}</td>
      <td class="creditor">${creditor}${isAU ? `<small>Authorized User</small>` : ""}</td>
      <td>${sample.accountType ?? "—"}</td>
      <td class="c num">—</td>
      <td class="c num">${fmtMoney(bal)}</td>
      <td class="c">—</td>
      ${bureauCell(bureaus, "Equifax")}
      ${bureauCell(bureaus, "Experian")}
      ${bureauCell(bureaus, "TransUnion")}
      <td class="impact lo">—</td>
    </tr>`);
  }
  return rows.join("\n");
}

function getViolationForCreditor(creditor: string, violations: Violation[]) {
  const c = creditor.toLowerCase();
  return violations.find(v => (v.violatingParty ?? "").toLowerCase().includes(c.slice(0, 8)));
}

function violationImpact(v: Violation | undefined, balance: number): number {
  if (!v) return 25;
  const desc = v.violationDescription ?? "";
  const isP1 = desc.includes("/P1]");
  const isP3 = desc.includes("/P3]");
  const base = isP1 ? 70 : isP3 ? 15 : 40;
  const balBonus = balance > 10000 ? 25 : balance > 3000 ? 15 : balance > 500 ? 5 : 0;
  return Math.min(95, base + balBonus);
}

function renderDerogatoryBars(groups: Map<string, Account[]>, violations: Violation[]) {
  const bars: string[] = [];
  const derog: Array<{ creditor: string; accts: Account[]; impact: number }> = [];
  for (const [creditor, accts] of groups) {
    if (!accts.some(a => a.negativeReason && a.negativeReason !== "Collection")) continue;
    const balance = Math.max(...accts.map(a => a.balance ?? 0));
    const v = getViolationForCreditor(creditor, violations);
    derog.push({ creditor, accts, impact: violationImpact(v, balance) });
  }
  derog.sort((a, b) => b.impact - a.impact);
  for (const { creditor, accts, impact } of derog) {
    const sample = accts[0];
    const reason = sample.negativeReason ?? "Derogatory";
    const balance = Math.max(...accts.map(a => a.balance ?? 0));
    const v = getViolationForCreditor(creditor, violations);
    const note = v ? (v.violationDescription ?? "").split("\n\n")[1] ?? v.violationDescription ?? "" : `Opened ${fmtDate(sample.dateOpened)}.`;
    const cls = impact >= 70 ? "hi" : "md";
    bars.push(`<div class="impact-bar">
      <div class="impact-bar-head">
        <div class="impact-bar-title">${creditor}<small>${reason} · ${fmtMoney(balance)} balance</small></div>
        <div class="impact-bar-num ${cls}">${impact}</div>
      </div>
      <div class="impact-bar-track"><div class="impact-bar-fill ${cls}" style="width:${impact}%;"></div></div>
      <div class="impact-bar-note">${note}</div>
    </div>`);
  }
  return bars.join("\n") || `<div class="impact-bar"><div class="impact-bar-note">No derogatory accounts detected.</div></div>`;
}

function renderWorkOrder(violations: Violation[]) {
  const p1 = violations.filter(v => (v.violationDescription ?? "").includes("/P1]"));
  const p2 = violations.filter(v => (v.violationDescription ?? "").includes("/P2]"));
  const p3 = violations.filter(v => (v.violationDescription ?? "").includes("/P3]"));
  const renderPhase = (label: string, color: string, items: Violation[], startNum: number) => {
    if (!items.length) return "";
    const rows = items.map((v, i) => {
      const title = (v.violationDescription ?? "").split("\n\n")[0]?.replace(/\[\w+\/P\d\]\s*/, "") ?? v.violationId ?? "Action";
      const isCollection = (v.violatingParty ?? "").toLowerCase().includes("system") ||
        (v.violationDescription ?? "").toLowerCase().includes("collection") ||
        (v.violationDescription ?? "").toLowerCase().includes("debt buyer");
      const statute = v.statuteReference ?? "FCRA";
      const fdcpaNote = isCollection ? " · FDCPA §809 (debt validation)" : "";
      const note = v.violatingParty ? `${v.violatingParty} · ${statute}${fdcpaNote}` : `${statute}${fdcpaNote}`;
      return `<div class="work-item">
        <div class="work-num">${String(startNum + i).padStart(2, "0")}</div>
        <div class="work-body">${title}<small>${note}</small></div>
        <div class="work-pts"><b>—</b><small>pts</small></div>
      </div>`;
    }).join("\n");
    return `<div class="work-phase">
      <div class="work-phase-h ${color}">${label}</div>
      ${rows}
    </div>`;
  };
  return (
    renderPhase("Phase I · Immediate · Biggest Bang", "red", p1, 1) +
    renderPhase("Phase II · Short-Term", "orange", p2, p1.length + 1) +
    renderPhase("Phase III · Medium-Term", "green", p3, p1.length + p2.length + 1)
  ) || `<p style="font-family:'DM Mono',monospace;font-size:9px;color:var(--text-ghost);">No violations detected — no work order generated.</p>`;
}

function renderPath(tu: number | null, ex: number | null, eq: number | null, violations: Violation[]) {
  const middle = medianScore(tu, ex, eq);
  const gapT1 = middle ? Math.max(0, 680 - middle) : null;
  const gapT2 = middle ? Math.max(0, 720 - middle) : null;
  const isT1 = middle !== null && middle >= 680;
  const p1Count = violations.filter(v => (v.violationDescription ?? "").includes("/P1]")).length;
  const runway1 = gapT1 === 0 ? "Already T1" : p1Count > 0 ? "3–6 months" : "1–2 months";
  const runway2 = gapT2 === 0 ? "Already T2" : "6–9 months";
  return `<div class="path-card">
    <div class="path-badge-lg">${isT1 ? "✓ Path A · Fundable" : "↓ Path B · Credit Repair"}</div>
    <div class="path-h">${isT1 ? "You meet T1 threshold" : "Below T1 funding threshold"}</div>
    <div class="path-desc">
      Middle score <b>${middle ?? "—"}</b>${gapT1 ? ` · <b style="color:var(--red)">${gapT1} pts below T1</b>` : ""}.
      ${p1Count} critical violation${p1Count !== 1 ? "s" : ""} to resolve before funding access.
    </div>
    <div class="path-target">
      <div class="path-target-lbl">Graduation Target</div>
      <div class="path-target-h">Path A · T1 Fundable · 680+ · &lt;30% util · &lt;3 inquiries · clean derogs</div>
    </div>
    <div class="path-timeline">
      <div class="tl-cell">
        <div class="tl-month">Month 1–2</div>
        <div class="tl-miles">Utilization + collections resolved</div>
        <div class="tl-score">${middle ? middle + 20 : "—"}+</div>
      </div>
      <div class="tl-cell">
        <div class="tl-month">Month 3–6</div>
        <div class="tl-miles">Derogatory disputes resolved</div>
        <div class="tl-score">${middle ? Math.min(720, middle + 60) : "—"}+</div>
      </div>
      <div class="tl-cell">
        <div class="tl-month">Month 6–9</div>
        <div class="tl-miles">T2 target · tradeline build</div>
        <div class="tl-score">720+</div>
      </div>
    </div>
    <div class="note-inline">
      <b>Estimated runway to T1: ${runway1} · T2: ${runway2}.</b>
      Contingent on dispute resolution and paydown execution.
    </div>
  </div>`;
}

function renderCollectionsRows(groups: Map<string, Account[]>) {
  const rows: string[] = [];
  for (const [creditor, accts] of groups) {
    if (!accts.some(a => a.negativeReason === "Collection" || a.accountType === "Collection")) continue;
    const bureaus = accts.map(a => a.bureau ?? "").filter(Boolean);
    const sample = accts[0];
    rows.push(`<tr>
      <td class="sig"><span class="dot dot-red"></span></td>
      <td class="creditor">${creditor}</td>
      <td>${sample.accountNotes?.replace("Original Creditor: ", "") ?? "—"}</td>
      <td class="c num">${fmtMoney(sample.balance)}</td>
      <td class="c num">${fmtDate(sample.dateOpened)}</td>
      ${bureauCell(bureaus, "Equifax")}
      ${bureauCell(bureaus, "Experian")}
      ${bureauCell(bureaus, "TransUnion")}
      <td class="impact md">—</td>
      <td>${bureaus.length < 3 ? `<span class="tag tag-orange">Missing ${["Equifax","Experian","TransUnion"].filter(b => !bureaus.includes(b)).join(", ")}</span>` : `<span class="tag tag-red">All 3</span>`}</td>
    </tr>`);
  }
  return rows.join("\n") || `<tr><td colspan="10" style="padding:16px;text-align:center;color:var(--text-ghost);font-family:'DM Mono',monospace;font-size:9px;">No collections detected.</td></tr>`;
}

function renderInquiriesRows(inquiries: Awaited<ReturnType<typeof getInquiriesByIds>>) {
  return inquiries.map(inq => {
    const isRecent = inq.inquiryDate && new Date(inq.inquiryDate) > new Date(Date.now() - 180 * 86400000);
    const dot = isRecent ? "dot-red" : "dot-orange";
    const impact = isRecent ? "md" : "lo";
    return `<tr>
      <td class="sig"><span class="dot ${dot}"></span></td>
      <td class="creditor">${inq.creditorName ?? inq.inquiryName ?? "—"}<small>${inq.inquiryNotes ?? ""}</small></td>
      <td class="c num">${fmtDate(inq.inquiryDate)}</td>
      ${bureauCell([inq.bureau ?? ""], "Equifax")}
      ${bureauCell([inq.bureau ?? ""], "Experian")}
      ${bureauCell([inq.bureau ?? ""], "TransUnion")}
      <td class="impact ${impact}">${isRecent ? "5" : "2"}</td>
    </tr>`;
  }).join("\n") || `<tr><td colspan="7" style="padding:16px;text-align:center;color:var(--text-ghost);font-family:'DM Mono',monospace;font-size:9px;">No inquiries on file.</td></tr>`;
}

function renderViolationRows(violations: Violation[]) {
  const priorityMap: Record<string, string> = { P1: "tag-red", P2: "tag-orange", P3: "tag-green" };
  const dotMap: Record<string, string> = { P1: "dot-red", P2: "dot-orange", P3: "dot-green" };
  return violations.map((v, i) => {
    const desc = v.violationDescription ?? "";
    const priMatch = desc.match(/\[(\w+)\/(P\d)\]/);
    const severity = priMatch?.[2] ?? "P2";
    const title = desc.split("\n\n")[0]?.replace(/\[\w+\/P\d\]\s*/, "") ?? v.violationId ?? "Error";
    const body = desc.split("\n\n")[1] ?? "";
    return `<div class="err-row" data-err="${severity}">
      <div class="err-num">${String(i + 1).padStart(2, "0")}</div>
      <div class="err-sig"><span class="dot ${dotMap[severity] ?? "dot-orange"}"></span></div>
      <div class="err-body">${title}<small>${v.violatingParty ?? ""}</small></div>
      <div class="err-bureau">${(v.violationNotes ?? "").replace("Bureaus affected: ", "")}</div>
      <div class="err-fcra">${v.statuteReference ?? "FCRA"}</div>
      <div class="err-pri"><span class="tag ${priorityMap[severity] ?? "tag-orange"}">${severity}</span></div>
    </div>`;
  }).join("\n") || `<div class="err-row"><div class="err-num">—</div><div class="err-sig"></div><div class="err-body">No violations detected.</div><div class="err-bureau"></div><div class="err-fcra"></div><div class="err-pri"></div></div>`;
}

function generateHTML(data: {
  clientName: string;
  pullDate: string;
  tuScore: number | null;
  exScore: number | null;
  eqScore: number | null;
  openRows: string;
  openCount: number;
  derogBars: string;
  derogCount: number;
  collRows: string;
  collCount: number;
  inqRows: string;
  inqCount: number;
  errorRows: string;
  errorCount: number;
  p1Count: number;
  p2Count: number;
  p3Count: number;
  workOrder: string;
  pathSection: string;
}) {
  const {
    clientName, pullDate, tuScore, exScore, eqScore,
    openRows, openCount, derogBars, derogCount,
    collRows, collCount, inqRows, inqCount,
    errorRows, errorCount, p1Count, p2Count, p3Count,
    workOrder, pathSection,
  } = data;
  const middle = medianScore(tuScore, exScore, eqScore);
  const tuColor = scoreColor(tuScore);
  const exColor = scoreColor(exScore);
  const eqColor = scoreColor(eqScore);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>EQL · ${clientName} · Tri-Bureau Comparison</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:ital,wght@0,400;0,500;1,400&family=Syne:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}
:root{
  --black:#0a0a0a;--white:#f5f2eb;--acid:#c8f135;
  --steel:#1c1c1c;--mid:#2e2e2e;--ghost:#3d3d3d;
  --red:#e84040;--orange:#f97316;--green:#4ade80;--blue:#60a5fa;--purple:#c084fc;
  --border-glow:rgba(255,255,255,0.08);--border-dim:rgba(255,255,255,0.05);
  --text-bright:#f5f2eb;--text-mid:rgba(245,242,235,0.55);
  --text-dim:rgba(245,242,235,0.28);--text-ghost:rgba(245,242,235,0.12);
  --sidebar-w:260px;--topbar-h:64px;
}
html,body{height:100%;}
html{background:var(--black);color:var(--white);font-family:'Syne',sans-serif;}
body{min-height:100vh;overflow-x:hidden;}
body::before{content:'';position:fixed;inset:0;z-index:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.038'/%3E%3C/svg%3E");background-size:180px 180px;}
.glow-field{position:fixed;inset:0;z-index:0;pointer-events:none;}
.glow-field::before{content:'';position:absolute;width:900px;height:700px;top:-280px;left:60%;transform:translateX(-50%);background:radial-gradient(ellipse at center,rgba(255,255,255,0.07) 0%,rgba(255,255,255,0.02) 38%,transparent 68%);filter:blur(35px);animation:breathe 14s ease-in-out infinite alternate;}
.glow-field::after{content:'';position:absolute;width:700px;height:500px;bottom:-200px;left:70%;transform:translateX(-50%);background:radial-gradient(ellipse at center,rgba(200,241,53,0.02) 0%,transparent 65%);filter:blur(60px);animation:breathe 18s ease-in-out infinite alternate-reverse;}
@keyframes breathe{0%{opacity:0.6;}100%{opacity:1;}}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:translateY(0);}}
.sidebar{position:fixed;top:0;left:0;bottom:0;width:var(--sidebar-w);background:rgba(10,10,10,0.85);backdrop-filter:blur(24px);border-right:1px solid var(--border-glow);z-index:10;display:flex;flex-direction:column;padding:22px 0;}
.sidebar-brand{padding:0 22px 24px;border-bottom:1px solid var(--border-dim);}
.sb-brand-row{display:flex;align-items:center;gap:12px;}
.sb-logo{width:40px;height:40px;border-radius:50%;border:1px solid var(--border-glow);background:rgba(255,255,255,0.03);display:flex;align-items:center;justify-content:center;position:relative;box-shadow:0 0 24px rgba(255,255,255,0.04);flex-shrink:0;}
.sb-logo::before{content:'';position:absolute;top:0;left:0;right:0;height:50%;border-radius:50% 50% 0 0;background:radial-gradient(ellipse at 50% -20%,rgba(255,255,255,0.10) 0%,transparent 70%);}
.sb-logo span{font-family:'Bebas Neue',sans-serif;font-size:18px;color:var(--acid);letter-spacing:1px;position:relative;z-index:1;}
.sb-brand-text{flex:1;}
.sb-brand-name{font-family:'Bebas Neue',sans-serif;font-size:18px;letter-spacing:0.26em;color:var(--text-bright);line-height:1;}
.sb-brand-name .a{color:var(--acid);}
.sb-brand-sub{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;color:var(--text-ghost);text-transform:uppercase;margin-top:4px;}
.sb-client{padding:18px 22px;border-bottom:1px solid var(--border-dim);}
.sb-client-lbl{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.26em;color:var(--acid);text-transform:uppercase;opacity:0.6;margin-bottom:6px;}
.sb-client-name{font-family:'Bebas Neue',sans-serif;font-size:20px;letter-spacing:0.08em;color:var(--text-bright);line-height:1.1;margin-bottom:4px;}
.sb-client-meta{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.12em;color:var(--text-dim);text-transform:uppercase;}
.sb-path-badge{display:inline-block;margin-top:10px;padding:4px 8px;border:1px solid rgba(232,64,64,0.3);border-radius:4px;font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.22em;color:var(--red);text-transform:uppercase;}
.sb-nav{flex:1;padding:18px 12px;overflow-y:auto;}
.sb-nav-lbl{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;color:var(--text-ghost);text-transform:uppercase;padding:8px 10px;margin-top:10px;}
.sb-nav-lbl:first-child{margin-top:0;}
.sb-link{display:flex;align-items:center;gap:11px;padding:10px 10px;border-radius:7px;font-family:'Syne',sans-serif;font-size:12px;font-weight:600;color:var(--text-mid);cursor:pointer;transition:background 0.18s,color 0.18s;text-decoration:none;position:relative;}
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
.kpi-val.red{color:var(--red);}
.kpi-val.acid{color:var(--acid);}
.kpi-val.orange{color:var(--orange);}
.kpi-sub{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.1em;color:var(--text-dim);margin-top:8px;text-transform:uppercase;}
.kpi-trend{display:inline-flex;align-items:center;gap:4px;font-family:'DM Mono',monospace;font-size:8px;padding:3px 7px;margin-top:10px;border-radius:4px;letter-spacing:0.1em;}
.kpi-trend.up{background:rgba(74,222,128,0.08);color:var(--green);border:1px solid rgba(74,222,128,0.2);}
.kpi-trend.down{background:rgba(232,64,64,0.08);color:var(--red);border:1px solid rgba(232,64,64,0.2);}
.bureau-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:var(--border-dim);border:1px solid var(--border-glow);border-radius:10px;overflow:hidden;margin-bottom:22px;}
.bureau{background:rgba(255,255,255,0.025);padding:26px 20px;text-align:center;position:relative;overflow:hidden;}
.bureau::before{content:'';position:absolute;top:0;left:50%;transform:translateX(-50%);width:220px;height:120px;background:radial-gradient(ellipse,rgba(255,255,255,0.04) 0%,transparent 70%);pointer-events:none;}
.bureau-name{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.22em;color:var(--text-ghost);text-transform:uppercase;margin-bottom:10px;}
.bureau-score{font-family:'Bebas Neue',sans-serif;font-size:72px;line-height:0.9;color:var(--text-bright);}
.bureau-band{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.2em;color:var(--orange);text-transform:uppercase;margin-top:6px;}
.filter-bar{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap;align-items:center;}
.chip{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.2em;text-transform:uppercase;padding:8px 12px;border-radius:6px;border:1px solid var(--border-glow);background:rgba(255,255,255,0.02);color:var(--text-mid);cursor:pointer;transition:background 0.18s,color 0.18s,border-color 0.18s;display:flex;align-items:center;gap:6px;}
.chip:hover{color:var(--text-bright);background:rgba(255,255,255,0.04);border-color:rgba(255,255,255,0.14);}
.chip.active{background:rgba(200,241,53,0.06);border-color:rgba(200,241,53,0.2);color:var(--acid);}
.chip .d{width:6px;height:6px;border-radius:50%;}
.chip-count{margin-left:2px;opacity:0.6;font-size:8px;}
.chip-sep{width:1px;height:20px;background:var(--border-dim);margin:0 4px;}
.search{background:rgba(255,255,255,0.02);border:1px solid var(--border-glow);border-radius:6px;padding:8px 12px;color:var(--text-bright);font-family:'Syne',sans-serif;font-size:12px;outline:none;transition:border-color 0.2s;width:220px;}
.search::placeholder{color:var(--text-ghost);}
.search:focus{border-color:rgba(255,255,255,0.2);}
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
.tbl .bureau-cell.y{color:var(--green);}
.tbl .bureau-cell.n{color:var(--text-ghost);}
.tbl .impact{text-align:center;font-family:'Bebas Neue',sans-serif;font-size:22px;letter-spacing:1px;}
.tbl .impact.hi{color:var(--red);}
.tbl .impact.md{color:var(--orange);}
.tbl .impact.lo{color:var(--text-mid);}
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
.impact-bar-num.hi{color:var(--red);}
.impact-bar-track{height:4px;background:rgba(255,255,255,0.05);border-radius:2px;overflow:hidden;margin-bottom:12px;}
.impact-bar-fill{height:100%;border-radius:2px;}
.impact-bar-fill.hi{background:linear-gradient(90deg,rgba(232,64,64,0.3),var(--red));}
.impact-bar-fill.md{background:linear-gradient(90deg,rgba(249,115,22,0.3),var(--orange));}
.impact-bar-note{font-family:'DM Mono',monospace;font-size:9px;color:var(--text-dim);line-height:1.7;letter-spacing:0.04em;}
.err-grid{display:flex;flex-direction:column;gap:10px;}
.err-row{display:grid;grid-template-columns:40px 40px 1fr 150px 150px 80px;gap:14px;align-items:center;padding:16px 20px;background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;transition:background 0.2s,border-color 0.2s;animation:fadeUp 0.3s ease both;}
.err-row:hover{background:rgba(255,255,255,0.04);border-color:rgba(255,255,255,0.14);}
.err-num{font-family:'Bebas Neue',sans-serif;font-size:22px;color:var(--text-ghost);letter-spacing:1px;text-align:center;}
.err-sig{text-align:center;}
.err-body{font-family:'Syne',sans-serif;font-size:12px;color:var(--text-bright);font-weight:600;line-height:1.4;}
.err-body small{display:block;margin-top:4px;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:var(--text-dim);font-weight:400;text-transform:uppercase;}
.err-bureau,.err-fcra{font-family:'DM Mono',monospace;font-size:8px;color:var(--text-mid);letter-spacing:0.08em;line-height:1.5;text-transform:uppercase;}
.err-pri{text-align:center;}
.callout{background:rgba(255,255,255,0.02);border:1px solid rgba(255,255,255,0.08);border-left:2px solid var(--acid);border-radius:0 10px 10px 0;padding:18px 22px;margin:14px 0;}
.callout-title{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.22em;color:var(--acid);text-transform:uppercase;margin-bottom:10px;opacity:0.75;}
.callout-body{font-family:'DM Mono',monospace;font-size:10px;color:var(--text-dim);line-height:1.8;letter-spacing:0.04em;}
.callout-body b{color:var(--text-bright);font-weight:400;}
.person-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;}
.person-card{background:rgba(255,255,255,0.025);border:1px solid var(--border-glow);border-radius:10px;padding:20px;position:relative;overflow:hidden;}
.person-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12) 50%,transparent);}
.person-card .bureau-lbl{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.24em;color:var(--acid);text-transform:uppercase;margin-bottom:14px;opacity:0.75;}
.person-field{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--border-dim);font-family:'DM Mono',monospace;font-size:9px;gap:10px;}
.person-field:last-of-type{border-bottom:none;}
.person-field .k{color:var(--text-ghost);letter-spacing:0.12em;text-transform:uppercase;flex-shrink:0;}
.person-field .v{color:var(--text-mid);text-align:right;max-width:65%;}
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
</style>
</head>
<body>
<div class="glow-field"></div>
<aside class="sidebar" id="sidebar">
  <div class="sidebar-brand">
    <div class="sb-brand-row">
      <div class="sb-logo"><span>E</span></div>
      <div class="sb-brand-text">
        <div class="sb-brand-name">Equil<span class="a">a</span>nce</div>
        <div class="sb-brand-sub">EQL · Client Portal</div>
      </div>
    </div>
  </div>
  <div class="sb-client">
    <div class="sb-client-lbl">Client File</div>
    <div class="sb-client-name">${clientName}</div>
    <div class="sb-client-meta">Pull · ${pullDate}</div>
    <div class="sb-path-badge">↓ Path B · Credit Repair</div>
  </div>
  <nav class="sb-nav">
    <div class="sb-nav-lbl">Overview</div>
    <a class="sb-link active" data-view="dashboard"><svg viewBox="0 0 16 16"><rect x="2" y="2" width="5" height="5"/><rect x="9" y="2" width="5" height="5"/><rect x="2" y="9" width="5" height="5"/><rect x="9" y="9" width="5" height="5"/></svg>Dashboard</a>
    <a class="sb-link" data-view="scores"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 4v4l2 2"/></svg>Scores<span class="count">3</span></a>
    <a class="sb-link" data-view="identity"><svg viewBox="0 0 16 16"><circle cx="8" cy="5" r="3"/><path d="M2 14c0-3 3-5 6-5s6 2 6 5"/></svg>Identity</a>
    <div class="sb-nav-lbl">Accounts</div>
    <a class="sb-link" data-view="open"><svg viewBox="0 0 16 16"><rect x="2" y="5" width="12" height="9" rx="1"/><path d="M5 5V3a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>Open<span class="count green">${openCount}</span></a>
    <a class="sb-link" data-view="derogatory"><svg viewBox="0 0 16 16"><path d="M8 2l6 12H2z"/><line x1="8" y1="6" x2="8" y2="10"/><circle cx="8" cy="12" r="0.5" fill="currentColor"/></svg>Derogatory<span class="count red">${derogCount}</span></a>
    <a class="sb-link" data-view="collections"><svg viewBox="0 0 16 16"><path d="M2 6h12M2 10h12"/><rect x="2" y="3" width="12" height="10" rx="1"/></svg>Collections<span class="count red">${collCount}</span></a>
    <a class="sb-link" data-view="inquiries"><svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4"/><path d="M13 13l-3-3"/></svg>Inquiries<span class="count orange">${inqCount}</span></a>
    <div class="sb-nav-lbl">Analysis</div>
    <a class="sb-link" data-view="errors"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M8 5v4M8 11v0.5"/></svg>Errors<span class="count red">${errorCount}</span></a>
    <a class="sb-link" data-view="work-order"><svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6"/><circle cx="14" cy="12" r="1.5"/></svg>Work Order</a>
    <div class="sb-nav-lbl">Program</div>
    <a class="sb-link" data-view="path"><svg viewBox="0 0 16 16"><path d="M2 13l5-10 2 4 5-5"/><circle cx="14" cy="2" r="1"/></svg>Path &amp; Runway</a>
  </nav>
  <div class="sb-footer">Funding isn't luck.<br>It's engineering.</div>
</aside>

<main class="main">
  <div class="topbar">
    <div class="mobile-menu" onclick="document.getElementById('sidebar').classList.toggle('open')">
      <svg viewBox="0 0 16 16"><line x1="2" y1="4" x2="14" y2="4"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="2" y1="12" x2="14" y2="12"/></svg>
    </div>
    <div class="breadcrumb">Portal / ${clientName} / <span id="crumb">Dashboard</span></div>
    <div class="topbar-sep"></div>
    <div class="topbar-meta">
      <span><span class="topbar-dot" style="display:inline-block;margin-right:6px;vertical-align:middle;"></span>Live</span>
      <span>Model <b>FICO 8</b></span>
      <span>Pulled <b>${pullDate}</b></span>
    </div>
  </div>

  <!-- DASHBOARD -->
  <section class="view active" data-view="dashboard">
    <div class="view-head-row">
      <div>
        <h1 class="view-title">Client <span class="a">Overview</span></h1>
        <div class="view-sub">Tri-bureau snapshot for ${clientName} as of ${pullDate}. ${errorCount} detected errors. ${derogCount} derogatory accounts.</div>
      </div>
    </div>
    <div class="kpi-grid">
      <div class="kpi">
        <div class="kpi-lbl"><span class="dot dot-orange"></span>Middle Score</div>
        <div class="kpi-val orange">${middle ?? "—"}</div>
        <div class="kpi-sub">Fair band</div>
        <div class="kpi-trend down">${middle && middle < 680 ? `${680 - middle} pts below T1` : "Above T1 threshold"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-lbl"><span class="dot dot-red"></span>Derogatory Accounts</div>
        <div class="kpi-val red">${derogCount}</div>
        <div class="kpi-sub">Charge-offs & negatives</div>
        <div class="kpi-trend down">Dispute-ready</div>
      </div>
      <div class="kpi">
        <div class="kpi-lbl"><span class="dot dot-orange"></span>Hard Inquiries</div>
        <div class="kpi-val orange">${inqCount}</div>
        <div class="kpi-sub">Last 24 months</div>
        <div class="kpi-trend down">${inqCount > 3 ? "Exceeds T1 limit" : "Within range"}</div>
      </div>
      <div class="kpi">
        <div class="kpi-lbl"><span class="dot dot-orange"></span>Detected Errors</div>
        <div class="kpi-val acid">${errorCount}</div>
        <div class="kpi-sub">${p1Count} critical · ${p2Count} warning · ${p3Count} minor</div>
        <div class="kpi-trend up">Dispute ready</div>
      </div>
    </div>
    <div class="sec-lbl">Score Snapshot</div>
    <div class="bureau-grid">
      <div class="bureau">
        <div class="bureau-name">Equifax</div>
        <div class="bureau-score" style="color:${eqColor}">${eqScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
      <div class="bureau">
        <div class="bureau-name">Experian</div>
        <div class="bureau-score" style="color:${exColor}">${exScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
      <div class="bureau">
        <div class="bureau-name">TransUnion</div>
        <div class="bureau-score" style="color:${tuColor}">${tuScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
    </div>
  </section>

  <!-- SCORES -->
  <section class="view" data-view="scores">
    <h1 class="view-title">Score <span class="a">Breakdown</span></h1>
    <div class="view-sub">FICO 8 scores across all three bureaus.</div>
    <div class="sec-lbl">Primary · FICO 8</div>
    <div class="bureau-grid">
      <div class="bureau">
        <div class="bureau-name">Equifax</div>
        <div class="bureau-score" style="color:${eqColor}">${eqScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
      <div class="bureau">
        <div class="bureau-name">Experian</div>
        <div class="bureau-score" style="color:${exColor}">${exScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
      <div class="bureau">
        <div class="bureau-name">TransUnion</div>
        <div class="bureau-score" style="color:${tuColor}">${tuScore ?? "—"}</div>
        <div class="bureau-band">Fair</div>
      </div>
    </div>
    <div class="callout">
      <div class="callout-title">Score Spread</div>
      <div class="callout-body">
        ${tuScore && exScore ? `<b>${Math.abs(tuScore - exScore)}-point spread</b> between highest and lowest bureau. Inconsistent furnisher reporting is the primary driver — each gap is a dispute lever.` : "Score data from your credit report pull."}
      </div>
    </div>
  </section>

  <!-- IDENTITY -->
  <section class="view" data-view="identity">
    <h1 class="view-title">Personal <span class="a">Information</span></h1>
    <div class="view-sub">Identity information as reported across bureaus.</div>
    <div class="person-grid">
      <div class="person-card">
        <div class="bureau-lbl">Equifax</div>
        <div class="person-field"><span class="k">Name</span><span class="v">${clientName}</span></div>
        <div class="person-field"><span class="k">Status</span><span class="v">On file</span></div>
      </div>
      <div class="person-card">
        <div class="bureau-lbl">Experian</div>
        <div class="person-field"><span class="k">Name</span><span class="v">${clientName}</span></div>
        <div class="person-field"><span class="k">Status</span><span class="v">On file</span></div>
      </div>
      <div class="person-card">
        <div class="bureau-lbl">TransUnion</div>
        <div class="person-field"><span class="k">Name</span><span class="v">${clientName}</span></div>
        <div class="person-field"><span class="k">Status</span><span class="v">On file</span></div>
      </div>
    </div>
  </section>

  <!-- OPEN ACCOUNTS -->
  <section class="view" data-view="open">
    <h1 class="view-title">Open <span class="a">Accounts</span></h1>
    <div class="view-sub">Currently open tradelines across all three bureaus.</div>
    <div class="filter-bar">
      <input class="search" placeholder="Search creditor…" oninput="searchTable(this,'open-tbl')">
    </div>
    <div class="tbl-wrap">
      <table class="tbl" id="open-tbl">
        <thead><tr><th class="sig"></th><th>Creditor</th><th>Type</th><th class="c">Limit</th><th class="c">Balance</th><th class="c">Util</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Impact</th></tr></thead>
        <tbody>${openRows || `<tr><td colspan="10" style="padding:16px;text-align:center;color:var(--text-ghost);font-family:'DM Mono',monospace;font-size:9px;">No open accounts detected.</td></tr>`}</tbody>
      </table>
    </div>
  </section>

  <!-- DEROGATORY -->
  <section class="view" data-view="derogatory">
    <h1 class="view-title">Derogatory <span class="a">Accounts</span></h1>
    <div class="view-sub">Negative accounts ranked by impact. Each carries dispute leverage rooted in reporting inconsistencies.</div>
    <div class="impact-bars">${derogBars}</div>
  </section>

  <!-- COLLECTIONS -->
  <section class="view" data-view="collections">
    <h1 class="view-title">Collection <span class="a">Accounts</span></h1>
    <div class="view-sub">Collection accounts by bureau. Missing bureaus = dispute leverage.</div>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead><tr><th class="sig"></th><th>Agency</th><th>Original Creditor</th><th class="c">Amount</th><th class="c">Opened</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Impact</th><th>Error</th></tr></thead>
        <tbody>${collRows}</tbody>
      </table>
    </div>
  </section>

  <!-- INQUIRIES -->
  <section class="view" data-view="inquiries">
    <h1 class="view-title">Hard <span class="a">Inquiries</span></h1>
    <div class="view-sub">${inqCount} hard pull${inqCount !== 1 ? "s" : ""} on file across bureaus.</div>
    <div class="tbl-wrap">
      <table class="tbl">
        <thead><tr><th class="sig"></th><th>Inquirer</th><th class="c">Date</th><th class="c">EQ</th><th class="c">EX</th><th class="c">TU</th><th class="c">Impact</th></tr></thead>
        <tbody>${inqRows}</tbody>
      </table>
    </div>
  </section>

  <!-- ERRORS -->
  <section class="view" data-view="errors">
    <h1 class="view-title">Auto-Detected <span class="a">Errors</span></h1>
    <div class="view-sub">${errorCount} error${errorCount !== 1 ? "s" : ""} identified. ${p1Count} critical · ${p2Count} warning · ${p3Count} minor. Each flag is dispute-ready.</div>
    <div class="filter-bar">
      <div class="chip active" data-err-filter="all">All<span class="chip-count">${errorCount}</span></div>
      <div class="chip" data-err-filter="P1"><span class="d dot-red"></span>P1 Critical<span class="chip-count">${p1Count}</span></div>
      <div class="chip" data-err-filter="P2"><span class="d dot-orange"></span>P2 Warning<span class="chip-count">${p2Count}</span></div>
      <div class="chip" data-err-filter="P3"><span class="d dot-green"></span>P3 Minor<span class="chip-count">${p3Count}</span></div>
    </div>
    <div class="err-grid" id="err-grid">${errorRows}</div>
  </section>

  <!-- WORK ORDER -->
  <section class="view" data-view="work-order">
    <h1 class="view-title">Priority <span class="a">Work Order</span></h1>
    <div class="view-sub">Actions sequenced for maximum score velocity. Execute top-down — Phase I first.</div>
    ${workOrder}
  </section>

  <!-- PATH -->
  <section class="view" data-view="path">
    <h1 class="view-title">Path &amp; <span class="a">Runway</span></h1>
    <div class="view-sub">Current designation and engineered route to fundable status.</div>
    ${pathSection}
  </section>

</main>
<script>
const links=document.querySelectorAll('.sb-link');
const views=document.querySelectorAll('.view');
const crumb=document.getElementById('crumb');
links.forEach(a=>{
  a.addEventListener('click',e=>{
    e.preventDefault();
    const target=a.dataset.view;
    links.forEach(l=>l.classList.remove('active'));
    a.classList.add('active');
    views.forEach(v=>v.classList.remove('active'));
    const view=document.querySelector('.view[data-view="'+target+'"]');
    if(view)view.classList.add('active');
    crumb.textContent=a.textContent.replace(/\\d+$/,'').trim();
    window.scrollTo({top:0,behavior:'smooth'});
    document.getElementById('sidebar').classList.remove('open');
  });
});
document.querySelectorAll('[data-err-filter]').forEach(chip=>{
  chip.addEventListener('click',()=>{
    chip.parentElement.querySelectorAll('.chip').forEach(c=>c.classList.remove('active'));
    chip.classList.add('active');
    const filter=chip.dataset.errFilter;
    document.querySelectorAll('#err-grid .err-row').forEach(row=>{
      if(filter==='all'||row.dataset.err===filter)row.style.display='grid';
      else row.style.display='none';
    });
  });
});
function searchTable(input,tableId){
  const q=input.value.toLowerCase();
  document.querySelectorAll('#'+tableId+' tbody tr').forEach(tr=>{
    tr.classList.toggle('hidden',!tr.textContent.toLowerCase().includes(q));
  });
}
</script>
</body>
</html>`;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.email) {
    return Response.redirect(new URL("/login", request.url));
  }

  const { id } = await params;
  const lead = await getLeadByEmail(session.user.email);
  if (!lead) return Response.redirect(new URL("/portal", request.url));

  const reports = await getReportsByLead(lead.id);
  const report = reports.find((r) => r.id === id);
  if (!report) return new Response("Report not found", { status: 404 });

  const [accounts, inquiries, violations] = await Promise.all([
    getAccountsByIds(report.accountIds),
    getInquiriesByIds(report.inquiryIds),
    getAllViolations(),
  ]);

  const grouped = groupByCreditor(accounts);
  const openCount = [...grouped.entries()].filter(([, a]) => !a.some(x => x.negativeReason)).length;
  const derogCount = [...grouped.entries()].filter(([, a]) => a.some(x => x.negativeReason && x.negativeReason !== "Collection")).length;
  const collCount = [...grouped.entries()].filter(([, a]) => a.some(x => x.negativeReason === "Collection" || x.accountType === "Collection")).length;

  const p1 = violations.filter(v => (v.violationDescription ?? "").includes("/P1]")).length;
  const p2 = violations.filter(v => (v.violationDescription ?? "").includes("/P2]")).length;
  const p3 = violations.filter(v => (v.violationDescription ?? "").includes("/P3]")).length;

  const html = generateHTML({
    clientName: lead.leadName ?? session.user.email ?? "Client",
    pullDate: report.pullDate ?? "—",
    tuScore: report.tuScore,
    exScore: report.exScore,
    eqScore: report.eqScore,
    openRows: renderOpenAccountsRows(grouped),
    openCount,
    derogBars: renderDerogatoryBars(grouped, violations),
    derogCount,
    collRows: renderCollectionsRows(grouped),
    collCount,
    inqRows: renderInquiriesRows(inquiries),
    inqCount: inquiries.length,
    errorRows: renderViolationRows(violations),
    errorCount: violations.length,
    p1Count: p1,
    p2Count: p2,
    p3Count: p3,
    workOrder: renderWorkOrder(violations),
    pathSection: renderPath(report.tuScore, report.exScore, report.eqScore, violations),
  });

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
