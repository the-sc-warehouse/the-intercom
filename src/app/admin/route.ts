import { auth } from "@/lib/auth";
import {
  getAllLeads,
  isClientStatus,
  type Lead,
} from "@/lib/airtable";

const GHL_LOC = "JIlTVRKFYNiqmZJ6oXfh";
const GHL_CONTACTS      = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/contacts/smart_list/all`;
const GHL_CONVERSATIONS = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/conversations/conversations`;
const GHL_TASKS         = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/contacts/manage/tasks`;
const GHL_CALENDARS     = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/calendars`;
const GHL_PIPELINES     = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/opportunities`;

function statusBadge(status: string | null): string {
  if (!status) return `<span class="badge badge-dim">—</span>`;
  const s = status.toLowerCase();
  const cls = ["active", "service started"].includes(s) ? "badge-green"
    : ["onboarding", "active dispute"].includes(s) ? "badge-blue"
    : ["new", "qualified"].includes(s) ? "badge-acid"
    : "badge-dim";
  return `<span class="badge ${cls}">${status}</span>`;
}

function clientRow(lead: Lead): string {
  return `
    <tr>
      <td>
        <a href="/admin/clients/${lead.id}" class="td-link">
          <div class="td-name">${lead.leadName ?? lead.email ?? "—"}</div>
          <div class="td-email">${lead.email ?? ""}</div>
        </a>
      </td>
      <td>${statusBadge(lead.leadStatus)}</td>
      <td>${lead.phone ?? "—"}</td>
      <td><a href="/admin/clients/${lead.id}" class="action-btn">Open File →</a></td>
    </tr>
  `;
}

function leadRow(lead: Lead): string {
  return `
    <tr>
      <td>
        <div class="td-name">${lead.leadName ?? lead.email ?? "—"}</div>
        <div class="td-email">${lead.email ?? ""}</div>
      </td>
      <td>${statusBadge(lead.leadStatus)}</td>
      <td>${lead.phone ?? "—"}</td>
      <td><a href="/admin/clients/${lead.id}" class="action-btn">Open File →</a></td>
    </tr>
  `;
}

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.email) return Response.redirect(new URL("/login", request.url));
  if (session.user.role !== "admin") return Response.redirect(new URL("/portal", request.url));

  const tab = new URL(request.url).searchParams.get("tab") ?? "dashboard";

  const allLeads = await getAllLeads().catch((err) => {
    console.error("[admin] getAllLeads failed:", err);
    return [] as Lead[];
  });

  const clients = allLeads.filter((l) => isClientStatus(l.leadStatus));
  const leads = allLeads.filter((l) => !isClientStatus(l.leadStatus));
  const activeClients = clients.filter((c) => c.leadStatus === "Active" || c.leadStatus === "Service Started");
  const newLeads = leads.filter((l) => l.leadStatus === "New");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Admin — Equilance</title>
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

    .layout { display: flex; min-height: 100vh; }
    .sidebar { width: 260px; flex-shrink: 0; background: rgba(255,255,255,0.02); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 28px 0; position: fixed; top: 0; left: 0; bottom: 0; z-index: 10; }
    .sb-brand { padding: 0 24px 24px; border-bottom: 1px solid var(--border); }
    .sb-logo { font-family: 'Bebas Neue', sans-serif; font-size: 20px; letter-spacing: 0.2em; }
    .sb-logo span { color: var(--acid); }
    .sb-badge { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--acid); text-transform: uppercase; margin-top: 6px; opacity: 0.7; }
    .sb-nav { padding: 18px 0; flex: 1; overflow-y: auto; }
    .sb-section { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--text-ghost); text-transform: uppercase; padding: 12px 24px 6px; }
    .sb-link { display: flex; align-items: center; justify-content: space-between; padding: 10px 24px; font-family: 'Syne', sans-serif; font-size: 13px; color: var(--text-mid); transition: background 0.15s, color 0.15s; }
    .sb-link:hover { background: rgba(255,255,255,0.04); color: var(--white); }
    .sb-link.active { color: var(--acid); background: rgba(200,241,53,0.06); }
    .sb-count { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-ghost); }
    .sb-arrow { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-ghost); }
    .sb-footer { padding: 16px 24px; border-top: 1px solid var(--border); }
    .sb-user { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-dim); margin-bottom: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sb-signout { background: transparent; border: 1px solid rgba(255,255,255,0.1); color: var(--text-mid); font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; padding: 6px 12px; border-radius: 6px; cursor: pointer; text-transform: uppercase; }
    .sb-signout:hover { color: var(--white); border-color: rgba(255,255,255,0.2); }

    .main { margin-left: 260px; padding: 32px 36px 80px; max-width: 1200px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 32px; }
    .topbar-title { font-family: 'Bebas Neue', sans-serif; font-size: 32px; letter-spacing: 1.5px; }

    .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 32px; }
    .kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 20px; }
    .kpi-card.highlight { border-color: rgba(200,241,53,0.25); background: rgba(200,241,53,0.04); }
    .kpi-label { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.22em; color: var(--text-dim); text-transform: uppercase; margin-bottom: 8px; }
    .kpi-value { font-family: 'Bebas Neue', sans-serif; font-size: 36px; line-height: 1; }
    .kpi-sub { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-ghost); margin-top: 6px; letter-spacing: 0.06em; }

    .section { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 24px; margin-bottom: 20px; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 18px; }
    .section-title { font-family: 'Bebas Neue', sans-serif; font-size: 22px; letter-spacing: 1.2px; }
    .section-meta { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; color: var(--text-dim); text-transform: uppercase; }
    .section-meta:hover { color: var(--acid); }

    table { width: 100%; border-collapse: collapse; }
    th { background: rgba(255,255,255,0.03); padding: 10px 14px; text-align: left; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; color: var(--text-mid); text-transform: uppercase; border-bottom: 1px solid var(--border); }
    td { padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,0.04); font-family: 'Syne', sans-serif; font-size: 13px; }
    .td-link { display: block; }
    .td-link:hover .td-name { color: var(--acid); }
    .td-name { font-weight: 600; color: var(--white); }
    .td-email { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-dim); margin-top: 2px; }
    .empty { padding: 28px; text-align: center; color: var(--text-ghost); font-family: 'DM Mono', monospace; font-size: 10px; letter-spacing: 0.06em; }

    .badge { display: inline-block; padding: 3px 8px; border-radius: 4px; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; border: 1px solid; }
    .badge-green  { color: #4ade80; border-color: rgba(74,222,128,0.4); background: rgba(74,222,128,0.06); }
    .badge-blue   { color: #60a5fa; border-color: rgba(96,165,250,0.4); background: rgba(96,165,250,0.06); }
    .badge-acid   { color: var(--acid); border-color: rgba(200,241,53,0.4); background: rgba(200,241,53,0.06); }
    .badge-dim    { color: var(--text-mid); border-color: var(--border); }

    .action-btn { display: inline-block; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.16em; text-transform: uppercase; padding: 6px 10px; border: 1px solid rgba(200,241,53,0.3); color: var(--acid); border-radius: 4px; }
    .action-btn:hover { background: rgba(200,241,53,0.08); }

    @media (max-width: 900px) {
      .sidebar { display: none; }
      .main { margin-left: 0; }
      .kpi-row { grid-template-columns: repeat(2, 1fr); }
    }
  </style>
</head>
<body>
  <div class="layout">
    <nav class="sidebar">
      <div class="sb-brand">
        <div class="sb-logo">EQUIL<span>A</span>NCE</div>
        <div class="sb-badge">Admin Panel</div>
      </div>
      <div class="sb-nav">
        <div class="sb-section">Operations</div>
        <a href="/admin?tab=dashboard" class="sb-link ${tab === "dashboard" ? "active" : ""}">Dashboard</a>
        <a href="/admin?tab=clients" class="sb-link ${tab === "clients" ? "active" : ""}">
          Clients <span class="sb-count">${clients.length}</span>
        </a>
        <a href="/admin?tab=leads" class="sb-link ${tab === "leads" ? "active" : ""}">
          Leads <span class="sb-count">${leads.length}</span>
        </a>

        <div class="sb-section">External (GHL)</div>
        <a href="${GHL_CONTACTS}" target="_blank" rel="noopener" class="sb-link">Contacts <span class="sb-arrow">↗</span></a>
        <a href="${GHL_CONVERSATIONS}" target="_blank" rel="noopener" class="sb-link">Conversations <span class="sb-arrow">↗</span></a>
        <a href="${GHL_PIPELINES}" target="_blank" rel="noopener" class="sb-link">Pipelines <span class="sb-arrow">↗</span></a>
        <a href="${GHL_TASKS}" target="_blank" rel="noopener" class="sb-link">Tasks <span class="sb-arrow">↗</span></a>
        <a href="${GHL_CALENDARS}" target="_blank" rel="noopener" class="sb-link">Calendar <span class="sb-arrow">↗</span></a>

        <div class="sb-section">Portal</div>
        <a href="/portal" class="sb-link">← Client Portal</a>
      </div>
      <div class="sb-footer">
        <div class="sb-user">${session.user.email}</div>
        <form action="/api/auth/signout" method="POST">
          <button type="submit" class="sb-signout">Sign Out</button>
        </form>
      </div>
    </nav>

    <main class="main">
      <div class="topbar">
        <div class="topbar-title">${tab === "dashboard" ? "Dashboard" : tab === "clients" ? "Clients" : tab === "leads" ? "Leads" : "Admin"}</div>
      </div>

      ${tab === "dashboard" ? `
        <div class="kpi-row">
          <div class="kpi-card highlight">
            <div class="kpi-label">Active Clients</div>
            <div class="kpi-value">${activeClients.length}</div>
            <div class="kpi-sub">of ${clients.length} total</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">All Clients</div>
            <div class="kpi-value">${clients.length}</div>
            <div class="kpi-sub">past intake</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">New Leads</div>
            <div class="kpi-value">${newLeads.length}</div>
            <div class="kpi-sub">${leads.length} total in queue</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Records on file</div>
            <div class="kpi-value">${allLeads.length}</div>
            <div class="kpi-sub">across Airtable</div>
          </div>
        </div>

        <div class="section">
          <div class="section-head">
            <div class="section-title">Recent Clients</div>
            <a href="/admin?tab=clients" class="section-meta">View all (${clients.length}) →</a>
          </div>
          <table>
            <thead><tr><th>Name</th><th>Status</th><th>Phone</th><th></th></tr></thead>
            <tbody>${clients.slice(0, 8).map(clientRow).join("") || `<tr><td colspan="4" class="empty">No clients yet</td></tr>`}</tbody>
          </table>
        </div>

        <div class="section">
          <div class="section-head">
            <div class="section-title">Recent Leads</div>
            <a href="/admin?tab=leads" class="section-meta">View all (${leads.length}) →</a>
          </div>
          <table>
            <thead><tr><th>Name</th><th>Status</th><th>Phone</th><th></th></tr></thead>
            <tbody>${leads.slice(0, 8).map(leadRow).join("") || `<tr><td colspan="4" class="empty">No leads in queue</td></tr>`}</tbody>
          </table>
        </div>
      ` : tab === "clients" ? `
        <div class="kpi-row">
          <div class="kpi-card highlight"><div class="kpi-label">Total</div><div class="kpi-value">${clients.length}</div></div>
          <div class="kpi-card"><div class="kpi-label">Active</div><div class="kpi-value">${activeClients.length}</div></div>
          <div class="kpi-card"><div class="kpi-label">Onboarding</div><div class="kpi-value">${clients.filter(c => c.leadStatus === "Onboarding").length}</div></div>
          <div class="kpi-card"><div class="kpi-label">Completed</div><div class="kpi-value">${clients.filter(c => c.leadStatus === "Completed").length}</div></div>
        </div>
        <div class="section">
          <table>
            <thead><tr><th>Name</th><th>Status</th><th>Phone</th><th></th></tr></thead>
            <tbody>${clients.map(clientRow).join("") || `<tr><td colspan="4" class="empty">No clients yet</td></tr>`}</tbody>
          </table>
        </div>
      ` : tab === "leads" ? `
        <div class="kpi-row">
          <div class="kpi-card highlight"><div class="kpi-label">Total</div><div class="kpi-value">${leads.length}</div></div>
          <div class="kpi-card"><div class="kpi-label">New</div><div class="kpi-value">${newLeads.length}</div></div>
          <div class="kpi-card"><div class="kpi-label">Qualified</div><div class="kpi-value">${leads.filter(l => l.leadStatus === "Qualified").length}</div></div>
          <div class="kpi-card"><div class="kpi-label">Converted</div><div class="kpi-value">${leads.filter(l => l.leadStatus === "Converted").length}</div></div>
        </div>
        <div class="section">
          <table>
            <thead><tr><th>Name</th><th>Status</th><th>Phone</th><th></th></tr></thead>
            <tbody>${leads.map(leadRow).join("") || `<tr><td colspan="4" class="empty">No leads in queue</td></tr>`}</tbody>
          </table>
        </div>
      ` : ""}
    </main>
  </div>
</body>
</html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
