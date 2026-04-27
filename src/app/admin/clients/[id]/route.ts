import { auth } from "@/lib/auth";
import {
  getLeadById,
  getReportsByLead,
  getAccountsByIds,
  type Account,
  type CreditReport,
} from "@/lib/airtable";

const BUREAUS = ["Equifax", "Experian", "TransUnion"] as const;
type Bureau = (typeof BUREAUS)[number];

const STATUS_BUCKETS = [
  "Unspecified",
  "Positive",
  "Deleted",
  "Repaired",
  "In Dispute",
  "Verified",
  "Negative",
  "Updated",
] as const;

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch { return iso; }
}

function fmtDateUS(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}/${String(d.getFullYear()).slice(-2)}`;
  } catch { return iso; }
}

function nextImportDue(latestPullIso: string | null): string {
  if (!latestPullIso) return "—";
  try {
    const d = new Date(latestPullIso);
    d.setDate(d.getDate() + 30);
    return fmtDateUS(d.toISOString());
  } catch { return "—"; }
}

function scoreColor(score: number | null): string {
  if (!score) return "#8a8a8a";
  if (score >= 750) return "#4ade80";
  if (score >= 700) return "#c8f135";
  if (score >= 650) return "#fbbf24";
  if (score >= 600) return "#f97316";
  return "#ef4444";
}

function bucketize(account: Account): typeof STATUS_BUCKETS[number] {
  const round = (account.roundStatus ?? "").toLowerCase().trim();
  if (round === "verified") return "Verified";
  if (round === "updated") return "Updated";
  if (round === "removed" || round === "deleted") return "Deleted";
  if (round === "repaired") return "Repaired";
  if (round === "in dispute" || round === "active dispute") return "In Dispute";
  if (account.negativeReason) return "Negative";
  const s = (account.accountStatus ?? "").toLowerCase();
  if (!s) return "Unspecified";
  return "Positive";
}

function isNegative(a: Account): boolean { return Boolean(a.negativeReason); }

// Account fingerprint used for cross-pull diffing.
// Same fingerprint across two pulls = "same account, observed twice."
function acctKey(a: Account): string {
  return `${(a.creditorName ?? a.accountName ?? "").toLowerCase()}|${a.accountNumber ?? ""}|${a.bureau ?? ""}`;
}

type RoundCounts = {
  verifiedUpdated: number; // present in both pulls, still negative both times (held / verified)
  removedRepaired: number; // gone from latest OR went negative→positive
  recentlyAdded: number;   // in latest, not in initial
};

// Computes the four round-aware counts entirely from the diff between the
// initial pull and the latest pull. No Airtable Round Status field required —
// if the user later wires that field via n8n, the per-account display can use
// roundStatus directly; the dashboard counts stay correct either way.
function computeRoundCounts(latest: Account[], initial: Account[]): RoundCounts {
  if (!initial.length) {
    return { verifiedUpdated: 0, removedRepaired: 0, recentlyAdded: 0 };
  }
  const initMap = new Map(initial.map((a) => [acctKey(a), a]));
  const latestMap = new Map(latest.map((a) => [acctKey(a), a]));

  let verifiedUpdated = 0;
  let removedRepaired = 0;
  let recentlyAdded = 0;

  for (const [k, init] of initMap) {
    const cur = latestMap.get(k);
    if (!cur) {
      // Account is gone from the latest pull — counts as a win regardless of
      // whether it was negative or just closed.
      removedRepaired++;
    } else if (init.negativeReason && !cur.negativeReason) {
      removedRepaired++;
    } else if (init.negativeReason && cur.negativeReason) {
      verifiedUpdated++;
    }
  }
  for (const k of latestMap.keys()) {
    if (!initMap.has(k)) recentlyAdded++;
  }
  return { verifiedUpdated, removedRepaired, recentlyAdded };
}

function gaugeSvg(score: number | null, label: Bureau, dateLabel: string): string {
  const min = 300, max = 850;
  const cx = 90, cy = 95, r = 70;
  const startAngle = 180, endAngle = 360, sweep = 0;

  const segments = [
    { from: 300, to: 580, color: "#ef4444" },
    { from: 580, to: 670, color: "#f97316" },
    { from: 670, to: 740, color: "#fbbf24" },
    { from: 740, to: 800, color: "#4ade80" },
    { from: 800, to: 850, color: "#3b82f6" },
  ];

  const scoreToAngle = (s: number) => startAngle + ((s - min) / (max - min)) * (endAngle - startAngle);
  const point = (a: number): [number, number] => {
    const rad = (a * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  };
  const arc = (a1: number, a2: number) => {
    const [x1, y1] = point(a1), [x2, y2] = point(a2);
    const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };

  const segPaths = segments.map((s) =>
    `<path d="${arc(scoreToAngle(s.from), scoreToAngle(s.to))}" stroke="${s.color}" stroke-width="9" fill="none" stroke-linecap="round" />`
  ).join("");

  let dot = "";
  if (score) {
    const [dx, dy] = point(scoreToAngle(Math.max(min, Math.min(max, score))));
    dot = `<circle cx="${dx.toFixed(2)}" cy="${dy.toFixed(2)}" r="6" fill="#0a0a0a" stroke="${scoreColor(score)}" stroke-width="2.5" />`;
  }

  const colors: Record<Bureau, string> = { Equifax: "#c8102e", Experian: "#0066cc", TransUnion: "#008566" };

  return `
    <div class="gauge-card">
      <svg viewBox="0 0 180 110" class="gauge-svg" xmlns="http://www.w3.org/2000/svg">${segPaths}${dot}</svg>
      <div class="gauge-score">${score ?? "—"}</div>
      <div class="gauge-bureau" style="color:${colors[label]}">${label}</div>
      <div class="gauge-date">${dateLabel}</div>
      <div class="gauge-range"><span>300</span><span>850</span></div>
    </div>
  `;
}

function countBox(value: number, label: string, accent?: string): string {
  return `
    <div class="count-box">
      <div class="count-num"${accent ? ` style="color:${accent}"` : ""}>${value}</div>
      <div class="count-label">${label}</div>
    </div>
  `;
}

function disputeOverviewRows(accounts: Account[]): string {
  const totals: Record<string, Record<Bureau, number>> = {};
  for (const b of STATUS_BUCKETS) totals[b] = { Equifax: 0, Experian: 0, TransUnion: 0 };
  for (const acct of accounts) {
    const bucket = bucketize(acct);
    const bureau = acct.bureau as Bureau | null;
    if (bureau && BUREAUS.includes(bureau)) totals[bucket][bureau] += 1;
  }
  return STATUS_BUCKETS.map((bucket) => {
    const all = totals[bucket].Equifax + totals[bucket].Experian + totals[bucket].TransUnion;
    return `
      <tr class="${all === 0 ? "row-dim" : ""}">
        <td class="td-status"><strong>${bucket}</strong> <span class="td-paren">(${all})</span></td>
        <td class="td-num">${totals[bucket].Equifax}</td>
        <td class="td-num">${totals[bucket].Experian}</td>
        <td class="td-num">${totals[bucket].TransUnion}</td>
      </tr>
    `;
  }).join("");
}

function scoresHistoryRows(reports: CreditReport[]): string {
  if (!reports.length) return `<tr><td colspan="4" class="td-empty">No pulls on file</td></tr>`;
  return reports.map((r) => `
    <tr>
      <td class="td-status">${fmtDateUS(r.pullDate)}</td>
      <td class="td-num">${r.eqScore ?? "—"}</td>
      <td class="td-num">${r.exScore ?? "—"}</td>
      <td class="td-num">${r.tuScore ?? "—"}</td>
    </tr>
  `).join("");
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.email) return Response.redirect(new URL("/login", request.url));
  if (session.user.role !== "admin") return Response.redirect(new URL("/portal", request.url));

  const { id } = await params;
  const lead = await getLeadById(id);
  if (!lead) return new Response("Client not found", { status: 404 });

  const reports = await getReportsByLead(lead.id);
  const latest = reports[0] ?? null;
  const initial = reports[reports.length - 1] ?? null;

  const [latestAccounts, initialAccounts] = await Promise.all([
    latest ? getAccountsByIds(latest.accountIds).catch(() => [] as Account[]) : Promise.resolve([] as Account[]),
    initial && initial.id !== latest?.id
      ? getAccountsByIds(initial.accountIds).catch(() => [] as Account[])
      : Promise.resolve([] as Account[]),
  ]);

  const accountsForCounts = initialAccounts.length > 0 ? initialAccounts : latestAccounts;
  const initialNegative = accountsForCounts.filter(isNegative).length;
  const initialPositive = accountsForCounts.length - initialNegative;
  const remainingItems = latestAccounts.filter(isNegative).length;

  const { verifiedUpdated, removedRepaired, recentlyAdded } = computeRoundCounts(latestAccounts, initialAccounts);

  const ghlContactSearch = lead.email
    ? `https://app.gohighlevel.com/v2/location/JIlTVRKFYNiqmZJ6oXfh/contacts/smart_list/all?search=${encodeURIComponent(lead.email)}`
    : "https://app.gohighlevel.com/v2/location/JIlTVRKFYNiqmZJ6oXfh/contacts/smart_list/all";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${lead.leadName ?? lead.email ?? "Client"} — Equilance Admin</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:wght@400;500&family=Syne:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --black: #0a0a0a; --white: #f5f2eb; --acid: #c8f135;
      --border: rgba(255,255,255,0.08);
      --text-mid: rgba(245,242,235,0.55);
      --text-dim: rgba(245,242,235,0.28);
      --text-ghost: rgba(245,242,235,0.12);
      --surface: rgba(255,255,255,0.025);
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: var(--black); color: var(--white); font-family: 'Syne', sans-serif; min-height: 100vh; }
    a { color: inherit; text-decoration: none; }

    .wrap { max-width: 1100px; margin: 0 auto; padding: 32px 36px 80px; }
    .back-link { display: inline-flex; align-items: center; gap: 6px; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--text-dim); margin-bottom: 24px; }
    .back-link:hover { color: var(--white); }

    .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; margin-bottom: 32px; }
    .eyebrow { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.28em; color: var(--acid); text-transform: uppercase; opacity: 0.65; margin-bottom: 8px; }
    .header h1 { font-family: 'Bebas Neue', sans-serif; font-size: 40px; letter-spacing: 1.5px; line-height: 1; }
    .meta { font-family: 'DM Mono', monospace; font-size: 10px; letter-spacing: 0.06em; color: var(--text-mid); margin-top: 8px; display: flex; gap: 16px; flex-wrap: wrap; }
    .ghl-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid rgba(200,241,53,0.3); border-radius: 6px; background: rgba(200,241,53,0.06); font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; text-transform: uppercase; color: var(--acid); }
    .ghl-btn:hover { background: rgba(200,241,53,0.12); }

    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 28px; margin-bottom: 20px; }
    .card-title { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
    .card-title h2 { font-family: 'Bebas Neue', sans-serif; font-size: 22px; letter-spacing: 1.2px; }
    .card-title .sub { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.16em; color: var(--text-dim); text-transform: uppercase; }
    .card-sub { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-dim); margin-bottom: 24px; }

    .gauge-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 32px; }
    .gauge-card { display: flex; flex-direction: column; align-items: center; padding: 12px; }
    .gauge-svg { width: 100%; max-width: 180px; height: 110px; }
    .gauge-score { font-family: 'Bebas Neue', sans-serif; font-size: 38px; line-height: 1; margin-top: -28px; }
    .gauge-bureau { font-family: 'Bebas Neue', sans-serif; font-size: 14px; letter-spacing: 1.2px; margin-top: 6px; }
    .gauge-date { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.12em; color: var(--text-dim); text-transform: uppercase; margin-top: 4px; }
    .gauge-range { display: flex; justify-content: space-between; width: 100%; max-width: 180px; font-family: 'DM Mono', monospace; font-size: 8px; color: var(--text-ghost); margin-top: 6px; }

    .count-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; }
    .count-box { background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 8px; padding: 18px 14px; text-align: center; }
    .count-num { font-family: 'Bebas Neue', sans-serif; font-size: 36px; line-height: 1; }
    .count-label { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.16em; color: var(--text-dim); text-transform: uppercase; line-height: 1.4; margin-top: 8px; }

    .grid-2 { display: grid; grid-template-columns: 2fr 1fr; gap: 20px; }
    @media (max-width: 900px) { .grid-2 { grid-template-columns: 1fr; } .count-row { grid-template-columns: repeat(3, 1fr); } .gauge-row { grid-template-columns: 1fr; } }

    table { width: 100%; border-collapse: collapse; }
    th { background: rgba(255,255,255,0.03); padding: 10px 12px; text-align: left; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.14em; color: var(--text-mid); text-transform: uppercase; border-bottom: 1px solid var(--border); }
    td { padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.04); font-family: 'Syne', sans-serif; font-size: 13px; color: var(--white); }
    .td-status { font-weight: 600; }
    .td-paren { font-weight: 400; color: var(--acid); opacity: 0.8; font-size: 11px; }
    .td-num { font-family: 'DM Mono', monospace; font-size: 12px; text-align: center; color: var(--text-mid); width: 90px; }
    .td-empty { padding: 20px; text-align: center; color: var(--text-ghost); font-family: 'DM Mono', monospace; font-size: 9px; }
    .row-dim td { color: var(--text-dim); }

    .next-import { text-align: center; padding: 28px 20px; }
    .next-import .label { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; color: var(--text-dim); text-transform: uppercase; margin-bottom: 8px; }
    .next-import .date { font-family: 'Bebas Neue', sans-serif; font-size: 36px; color: var(--acid); letter-spacing: 1px; }

    .empty-state { padding: 48px 20px; text-align: center; font-family: 'DM Mono', monospace; font-size: 10px; letter-spacing: 0.06em; color: var(--text-dim); }
    .phase-note { padding: 10px 14px; background: rgba(200,241,53,0.04); border: 1px solid rgba(200,241,53,0.18); border-left: 2px solid var(--acid); border-radius: 0 8px 8px 0; font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.06em; color: var(--text-dim); margin-bottom: 16px; line-height: 1.7; }
  </style>
</head>
<body>
  <div class="wrap">
    <a class="back-link" href="/admin?tab=clients">← Back to clients</a>

    <div class="header">
      <div>
        <div class="eyebrow">Client File</div>
        <h1>${lead.leadName ?? lead.email ?? "Unnamed Client"}</h1>
        <div class="meta">
          ${lead.email ? `<span>${lead.email}</span>` : ""}
          ${lead.phone ? `<span>${lead.phone}</span>` : ""}
          ${lead.leadStatus ? `<span>${lead.leadStatus}</span>` : ""}
        </div>
      </div>
      <a class="ghl-btn" href="${ghlContactSearch}" target="_blank" rel="noopener">Open in GHL ↗</a>
    </div>

    ${reports.length === 0 ? `
      <div class="card"><div class="empty-state">No credit reports on file for this client yet.<br>Reports will appear here once n8n parses a MyScoreIQ pull.</div></div>
    ` : `
      <div class="card">
        <div class="card-title">
          <h2>Client Credit Scores</h2>
          <span class="sub">Latest pull · ${fmtDate(latest?.pullDate ?? null)}</span>
        </div>
        <p class="card-sub">Latest tri-bureau scores and dispute pipeline progress</p>

        <div class="gauge-row">
          ${gaugeSvg(latest?.eqScore ?? null, "Equifax", fmtDate(latest?.pullDate ?? null))}
          ${gaugeSvg(latest?.exScore ?? null, "Experian", fmtDate(latest?.pullDate ?? null))}
          ${gaugeSvg(latest?.tuScore ?? null, "TransUnion", fmtDate(latest?.pullDate ?? null))}
        </div>

        <div class="count-row">
          ${countBox(initialNegative, "Initial Negative Items")}
          ${countBox(initialPositive, "Initial Positive Items")}
          ${countBox(verifiedUpdated, "Verified & Updated")}
          ${countBox(removedRepaired, "Removed or Repaired", "#4ade80")}
          ${countBox(recentlyAdded, "Recently Added")}
          ${countBox(remainingItems, "Remaining Items", "#fbbf24")}
        </div>
      </div>

      <div class="phase-note">
        Verified &amp; Updated · Removed or Repaired · Recently Added counters compute live from the diff between this client's first pull and latest pull. They start populating the moment a second report is ingested.
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-title">
            <h2>Dispute Overview</h2>
            <span class="sub">Status × Bureau</span>
          </div>
          <table>
            <thead><tr><th>Status</th><th class="td-num">Equifax</th><th class="td-num">Experian</th><th class="td-num">TransUnion</th></tr></thead>
            <tbody>${disputeOverviewRows(latestAccounts)}</tbody>
          </table>
        </div>

        <div>
          <div class="card">
            <div class="card-title">
              <h2>Scores History</h2>
              <span class="sub">${reports.length} pull${reports.length === 1 ? "" : "s"}</span>
            </div>
            <table>
              <thead><tr><th>Date</th><th class="td-num">Equi</th><th class="td-num">Exp</th><th class="td-num">Trans</th></tr></thead>
              <tbody>${scoresHistoryRows(reports)}</tbody>
            </table>
          </div>
          <div class="card">
            <div class="next-import">
              <div class="label">Next Import Due</div>
              <div class="date">${nextImportDue(latest?.pullDate ?? null)}</div>
            </div>
          </div>
        </div>
      </div>
    `}
  </div>
</body>
</html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
