import { auth } from "@/lib/auth";
import { NextRequest } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import {
  getLeadByEmail,
  getReportsByLead,
  getAccountsByIds,
  getInquiriesByIds,
  type Account,
  type Inquiry,
} from "@/lib/airtable";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});

async function fetchR2Report(email: string, pullDate: string | null): Promise<string | null> {
  if (!pullDate) return null;
  try {
    const res = await r2.send(new GetObjectCommand({
      Bucket: process.env.R2_BUCKET!,
      Key: `reports/${email}/${pullDate}.html`,
    }));
    return res.Body ? await res.Body.transformToString() : null;
  } catch (err) {
    const code = (err as { name?: string })?.name;
    if (code !== "NoSuchKey") {
      console.error("[r2] fetch failed:", err);
    }
    return null;
  }
}

// ─── HELPERS ────────────────────────────────────────────────────────────────

function scoreColor(score: number | null) {
  if (!score) return "#8a8a8a";
  if (score >= 720) return "#4ade80";
  if (score >= 680) return "#c8f135";
  if (score >= 650) return "#f97316";
  return "#ef4444";
}

function scoreBand(score: number | null) {
  if (!score) return "—";
  if (score >= 800) return "Exceptional";
  if (score >= 740) return "Very Good";
  if (score >= 670) return "Good";
  if (score >= 580) return "Fair";
  return "Poor";
}

function medianScore(tu: number | null, ex: number | null, eq: number | null) {
  const scores = [tu, ex, eq].filter((s): s is number => s !== null).sort((a, b) => a - b);
  if (!scores.length) return null;
  return scores[Math.floor(scores.length / 2)];
}

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function fmtMoney(n: number | null) {
  if (n === null) return "—";
  return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function bureauDot(bureaus: string[], bureau: string) {
  return bureaus.includes(bureau)
    ? `<span style="color:#4ade80;font-size:14px;">✓</span>`
    : `<span style="color:rgba(245,242,235,0.12);font-size:14px;">—</span>`;
}

// ─── RENDER FUNCTIONS ────────────────────────────────────────────────────────

function renderAccountRows(accounts: Account[]) {
  // Group by creditor
  const map = new Map<string, Account[]>();
  for (const a of accounts) {
    const key = a.creditorName ?? a.accountName ?? "Unknown";
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(a);
  }

  const rows: string[] = [];
  for (const [creditor, accts] of map) {
    const sample = accts[0];
    const bureaus = accts.map(a => a.bureau ?? "").filter(Boolean);
    const isNeg = accts.some(a => a.negativeReason);
    const statusColor = isNeg ? "#e84040" : sample.accountStatus === "Closed" ? "#8a8a8a" : "#4ade80";
    const statusLabel = isNeg ? (sample.negativeReason ?? "Negative") : (sample.accountStatus ?? "Current");
    const balance = Math.max(...accts.map(a => a.balance ?? 0));

    rows.push(`
      <tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
        <td style="padding:14px 16px;">
          <div style="font-family:'Syne',sans-serif;font-size:13px;font-weight:700;color:#f5f2eb;">${creditor}</div>
          <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:rgba(245,242,235,0.28);text-transform:uppercase;margin-top:3px;">${sample.accountType ?? "Account"} · Opened ${fmtDate(sample.dateOpened)}</div>
          ${sample.accountNumber ? `<div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:rgba(245,242,235,0.2);margin-top:2px;">Acct #${sample.accountNumber}</div>` : ""}
        </td>
        <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:10px;color:rgba(245,242,235,0.55);">${fmtMoney(balance)}</td>
        <td style="padding:14px 16px;text-align:center;">
          <span style="font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.1em;text-transform:uppercase;color:${statusColor};padding:3px 8px;border-radius:4px;border:1px solid ${statusColor}40;background:${statusColor}08;">${statusLabel}</span>
        </td>
        <td style="padding:14px 16px;text-align:center;">${bureauDot(bureaus, "Equifax")}</td>
        <td style="padding:14px 16px;text-align:center;">${bureauDot(bureaus, "Experian")}</td>
        <td style="padding:14px 16px;text-align:center;">${bureauDot(bureaus, "TransUnion")}</td>
        <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:10px;color:rgba(245,242,235,0.28);">${fmtDate(sample.dateLastActivity)}</td>
      </tr>`);
  }

  return rows.join("\n") || `<tr><td colspan="7" style="padding:24px;text-align:center;font-family:'DM Mono',monospace;font-size:9px;color:rgba(245,242,235,0.12);">No accounts found</td></tr>`;
}

function renderInquiryRows(inquiries: Inquiry[]) {
  if (!inquiries.length) {
    return `<tr><td colspan="5" style="padding:24px;text-align:center;font-family:'DM Mono',monospace;font-size:9px;color:rgba(245,242,235,0.12);">No hard inquiries on file</td></tr>`;
  }
  return inquiries.map(inq => `
    <tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
      <td style="padding:14px 16px;">
        <div style="font-family:'Syne',sans-serif;font-size:13px;font-weight:700;color:#f5f2eb;">${inq.creditorName ?? inq.inquiryName ?? "Unknown"}</div>
        <div style="font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.1em;color:rgba(245,242,235,0.28);text-transform:uppercase;margin-top:3px;">${inq.inquiryType ?? "Hard Inquiry"}</div>
      </td>
      <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:10px;color:rgba(245,242,235,0.55);">${fmtDate(inq.inquiryDate)}</td>
      <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:12px;color:${inq.bureau === "Equifax" ? "#4ade80" : "rgba(245,242,235,0.12)"};">${inq.bureau === "Equifax" ? "✓" : "—"}</td>
      <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:12px;color:${inq.bureau === "Experian" ? "#4ade80" : "rgba(245,242,235,0.12)"};">${inq.bureau === "Experian" ? "✓" : "—"}</td>
      <td style="padding:14px 16px;text-align:center;font-family:'DM Mono',monospace;font-size:12px;color:${inq.bureau === "TransUnion" ? "#4ade80" : "rgba(245,242,235,0.12)"};">${inq.bureau === "TransUnion" ? "✓" : "—"}</td>
    </tr>`).join("\n");
}

// ─── HTML GENERATOR ──────────────────────────────────────────────────────────

function generateReportHTML(data: {
  clientName: string;
  pullDate: string;
  reportSource: string;
  tuScore: number | null;
  exScore: number | null;
  eqScore: number | null;
  accountRows: string;
  inquiryRows: string;
  accountCount: number;
  inquiryCount: number;
  negativeCount: number;
}) {
  const { clientName, pullDate, reportSource, tuScore, exScore, eqScore } = data;
  const middle = medianScore(tuScore, exScore, eqScore);
  const eqColor = scoreColor(eqScore);
  const exColor = scoreColor(exScore);
  const tuColor = scoreColor(tuScore);
  const middleColor = scoreColor(middle);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${clientName} · Credit Report · ${pullDate}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:ital,wght@0,400;0,500;1,400&family=Syne:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}
html{background:#0a0a0a;color:#f5f2eb;font-family:'Syne',sans-serif;}
body{min-height:100vh;padding:0;overflow-x:hidden;}
body::before{content:'';position:fixed;inset:0;z-index:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.038'/%3E%3C/svg%3E");background-size:180px 180px;}
.wrap{position:relative;z-index:1;max-width:900px;margin:0 auto;padding:40px 24px 80px;}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px);}to{opacity:1;transform:translateY(0);}}

/* HEADER */
.report-header{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin-bottom:40px;padding-bottom:32px;border-bottom:1px solid rgba(255,255,255,0.08);animation:fadeUp 0.4s ease both;}
.report-brand{display:flex;align-items:center;gap:12px;}
.brand-logo{width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);display:flex;align-items:center;justify-content:center;flex-shrink:0;}
.brand-logo span{font-family:'Bebas Neue',sans-serif;font-size:18px;color:#c8f135;letter-spacing:1px;}
.brand-name{font-family:'Bebas Neue',sans-serif;font-size:18px;letter-spacing:0.26em;color:#f5f2eb;line-height:1;}
.brand-name .a{color:#c8f135;}
.brand-sub{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.28em;color:rgba(245,242,235,0.12);text-transform:uppercase;margin-top:4px;}
.report-meta{text-align:right;}
.report-meta-label{font-family:'DM Mono',monospace;font-size:7px;letter-spacing:0.26em;color:rgba(200,241,53,0.6);text-transform:uppercase;margin-bottom:6px;}
.report-meta-name{font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:0.08em;color:#f5f2eb;line-height:1.1;}
.report-meta-date{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.12em;color:rgba(245,242,235,0.28);text-transform:uppercase;margin-top:4px;}
.back-btn{display:inline-flex;align-items:center;gap:6px;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.18em;text-transform:uppercase;color:rgba(245,242,235,0.28);text-decoration:none;padding:8px 12px;border:1px solid rgba(255,255,255,0.08);border-radius:6px;transition:color 0.2s,border-color 0.2s;margin-bottom:24px;display:inline-flex;}
.back-btn:hover{color:rgba(245,242,235,0.55);border-color:rgba(255,255,255,0.14);}

/* SCORE SECTION */
.score-section{margin-bottom:40px;animation:fadeUp 0.4s 0.05s ease both;}
.score-header{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;color:rgba(200,241,53,0.55);text-transform:uppercase;margin-bottom:16px;display:flex;align-items:center;gap:12px;}
.score-header::after{content:'';flex:1;height:1px;background:rgba(255,255,255,0.05);}
.score-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);border-radius:12px;overflow:hidden;}
.score-bureau{background:#0a0a0a;padding:28px 20px;text-align:center;position:relative;}
.score-bureau::before{content:'';position:absolute;top:0;left:50%;transform:translateX(-50%);width:200px;height:100px;background:radial-gradient(ellipse,rgba(255,255,255,0.04) 0%,transparent 70%);pointer-events:none;}
.bureau-label{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.22em;color:rgba(245,242,235,0.28);text-transform:uppercase;margin-bottom:12px;}
.bureau-num{font-family:'Bebas Neue',sans-serif;font-size:80px;line-height:0.85;letter-spacing:2px;}
.bureau-band-label{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.18em;text-transform:uppercase;margin-top:10px;}
.middle-score-row{display:flex;align-items:center;justify-content:space-between;margin-top:16px;padding:16px 20px;background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:8px;}
.middle-label{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.18em;color:rgba(245,242,235,0.28);text-transform:uppercase;}
.middle-val{font-family:'Bebas Neue',sans-serif;font-size:36px;letter-spacing:1px;}
.middle-meta{font-family:'DM Mono',monospace;font-size:9px;letter-spacing:0.12em;color:rgba(245,242,235,0.28);text-transform:uppercase;}

/* SUMMARY CARDS */
.summary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:40px;animation:fadeUp 0.4s 0.1s ease both;}
.summary-card{background:rgba(255,255,255,0.025);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:16px 18px;position:relative;overflow:hidden;}
.summary-card::before{content:'';position:absolute;top:0;left:0;right:0;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.10) 50%,transparent);}
.summary-card-label{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.18em;color:rgba(245,242,235,0.28);text-transform:uppercase;margin-bottom:8px;}
.summary-card-val{font-family:'Bebas Neue',sans-serif;font-size:36px;letter-spacing:1px;line-height:1;color:#f5f2eb;}
.summary-card-val.red{color:#e84040;}
.summary-card-val.orange{color:#f97316;}
.summary-card-val.green{color:#4ade80;}
.summary-card-val.acid{color:#c8f135;}

/* TABLE SECTION */
.section{margin-bottom:40px;animation:fadeUp 0.4s 0.15s ease both;}
.section-header{font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.24em;color:rgba(200,241,53,0.55);text-transform:uppercase;margin-bottom:14px;display:flex;align-items:center;gap:12px;}
.section-header::after{content:'';flex:1;height:1px;background:rgba(255,255,255,0.05);}
.report-table{width:100%;border-collapse:collapse;background:rgba(255,255,255,0.015);border:1px solid rgba(255,255,255,0.08);border-radius:10px;overflow:hidden;}
.report-table thead th{padding:12px 16px;text-align:left;font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.18em;color:rgba(245,242,235,0.28);text-transform:uppercase;font-weight:400;border-bottom:1px solid rgba(255,255,255,0.05);background:rgba(255,255,255,0.02);}
.report-table thead th:not(:first-child){text-align:center;}
.report-table tbody tr:last-child td{border-bottom:none;}
.report-table tbody tr:hover{background:rgba(255,255,255,0.02);}

/* FOOTER */
.report-footer{margin-top:48px;padding-top:24px;border-top:1px solid rgba(255,255,255,0.05);font-family:'DM Mono',monospace;font-size:8px;letter-spacing:0.12em;color:rgba(245,242,235,0.12);text-transform:uppercase;text-align:center;line-height:2.2;}

@media (max-width:640px){
  .score-grid{grid-template-columns:1fr;}
  .report-header{flex-direction:column;}
  .report-meta{text-align:left;}
  .middle-score-row{flex-direction:column;gap:8px;text-align:center;}
}
</style>
</head>
<body>
<div class="wrap">

  <a class="back-btn" href="/portal">← Back to Portal</a>

  <!-- REPORT HEADER -->
  <div class="report-header">
    <div class="report-brand">
      <div class="brand-logo"><span>E</span></div>
      <div>
        <div class="brand-name">Equil<span class="a">a</span>nce</div>
        <div class="brand-sub">EQL · Credit Report</div>
      </div>
    </div>
    <div class="report-meta">
      <div class="report-meta-label">Client File</div>
      <div class="report-meta-name">${clientName}</div>
      <div class="report-meta-date">${reportSource} · Pulled ${pullDate}</div>
    </div>
  </div>

  <!-- SCORES -->
  <div class="score-section">
    <div class="score-header">FICO 8 Scores · Tri-Bureau</div>
    <div class="score-grid">
      <div class="score-bureau">
        <div class="bureau-label">Equifax</div>
        <div class="bureau-num" style="color:${eqColor}">${eqScore ?? "—"}</div>
        <div class="bureau-band-label" style="color:${eqColor}">${scoreBand(eqScore)}</div>
      </div>
      <div class="score-bureau">
        <div class="bureau-label">Experian</div>
        <div class="bureau-num" style="color:${exColor}">${exScore ?? "—"}</div>
        <div class="bureau-band-label" style="color:${exColor}">${scoreBand(exScore)}</div>
      </div>
      <div class="score-bureau">
        <div class="bureau-label">TransUnion</div>
        <div class="bureau-num" style="color:${tuColor}">${tuScore ?? "—"}</div>
        <div class="bureau-band-label" style="color:${tuColor}">${scoreBand(tuScore)}</div>
      </div>
    </div>
    <div class="middle-score-row">
      <div class="middle-label">Middle Score</div>
      <div class="middle-val" style="color:${middleColor}">${middle ?? "—"}</div>
      <div class="middle-meta">${middle ? scoreBand(middle) + " · " + (middle >= 680 ? "T1 Fundable" : `${680 - middle} pts below T1`) : "No score data"}</div>
    </div>
  </div>

  <!-- SUMMARY -->
  <div class="summary-grid">
    <div class="summary-card">
      <div class="summary-card-label">Total Accounts</div>
      <div class="summary-card-val">${data.accountCount}</div>
    </div>
    <div class="summary-card">
      <div class="summary-card-label">Negative Items</div>
      <div class="summary-card-val red">${data.negativeCount}</div>
    </div>
    <div class="summary-card">
      <div class="summary-card-label">Hard Inquiries</div>
      <div class="summary-card-val orange">${data.inquiryCount}</div>
    </div>
    <div class="summary-card">
      <div class="summary-card-label">Report Source</div>
      <div style="font-family:'Bebas Neue',sans-serif;font-size:20px;letter-spacing:1px;color:#c8f135;margin-top:4px;">${reportSource}</div>
    </div>
  </div>

  <!-- ACCOUNT HISTORY -->
  <div class="section">
    <div class="section-header">Account History · ${data.accountCount} Accounts</div>
    <table class="report-table">
      <thead>
        <tr>
          <th>Creditor / Account</th>
          <th style="text-align:center;">Balance</th>
          <th style="text-align:center;">Status</th>
          <th style="text-align:center;">EQ</th>
          <th style="text-align:center;">EX</th>
          <th style="text-align:center;">TU</th>
          <th style="text-align:center;">Last Activity</th>
        </tr>
      </thead>
      <tbody>
        ${data.accountRows}
      </tbody>
    </table>
  </div>

  <!-- INQUIRIES -->
  <div class="section">
    <div class="section-header">Hard Inquiries · ${data.inquiryCount} Inquiries</div>
    <table class="report-table">
      <thead>
        <tr>
          <th>Inquirer</th>
          <th style="text-align:center;">Date</th>
          <th style="text-align:center;">EQ</th>
          <th style="text-align:center;">EX</th>
          <th style="text-align:center;">TU</th>
        </tr>
      </thead>
      <tbody>
        ${data.inquiryRows}
      </tbody>
    </table>
  </div>

  <!-- FOOTER -->
  <div class="report-footer">
    <div>Equilance · EQL Credit Report · ${pullDate}</div>
    <div style="margin-top:4px;">This report is generated from data imported via ${reportSource}. For full analysis, return to your portal.</div>
    <div style="margin-top:8px;"><a href="/portal" style="color:#c8f135;text-decoration:none;opacity:0.7;">← Return to Portal Dashboard</a></div>
  </div>

</div>
</body>
</html>`;
}

// ─── GET HANDLER ─────────────────────────────────────────────────────────────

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

  const r2Html = await fetchR2Report(session.user.email!, report.pullDate);
  if (r2Html) {
    return new Response(r2Html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  const [accounts, inquiries] = await Promise.all([
    getAccountsByIds(report.accountIds),
    getInquiriesByIds(report.inquiryIds),
  ]);

  // Count unique creditors
  const creditorSet = new Set(accounts.map(a => a.creditorName ?? a.accountName ?? "Unknown"));
  const negativeCount = accounts.filter(a => a.negativeReason).length;

  const html = generateReportHTML({
    clientName: lead.leadName ?? session.user.email ?? "Client",
    pullDate: report.pullDate ?? "—",
    reportSource: report.reportSource ?? "MyScoreIQ",
    tuScore: report.tuScore,
    exScore: report.exScore,
    eqScore: report.eqScore,
    accountRows: renderAccountRows(accounts),
    inquiryRows: renderInquiryRows(inquiries),
    accountCount: creditorSet.size,
    inquiryCount: inquiries.length,
    negativeCount,
  });

  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
