import { auth } from "@/lib/auth";
import {
  getAllLeads,
  getAllCreditReports,
  getAllPurchases,
  isClientStatus,
  type Lead,
  type CreditReport,
  type Purchase,
} from "@/lib/airtable";
import { AGENTS, getAgentStatus } from "@/lib/n8n";
import { listMemories, type MemoryNote } from "@/lib/memory";
import { EMAIL_TEMPLATES } from "@/lib/emailTemplates";
import { getAllDialerLeads, type DialerLead } from "@/lib/dialerDb";

const GHL_LOC           = "JIlTVRKFYNiqmZJ6oXfh";
const GHL_CONTACTS      = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/contacts/smart_list/all`;
const GHL_CONVERSATIONS = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/conversations/conversations`;
const GHL_TASKS         = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/contacts/manage/tasks`;
const GHL_CALENDARS     = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/calendars`;
const GHL_PIPELINES     = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/opportunities`;
const GHL_PAYMENTS      = `https://app.gohighlevel.com/v2/location/${GHL_LOC}/payments/orders`;

// ─── HELPERS ────────────────────────────────────────────────────────────────

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch { return iso; }
}

function fmtRelative(iso: string | null): string {
  if (!iso) return "—";
  try {
    const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days === 0) return "Today";
    if (days === 1) return "1 day ago";
    if (days < 30) return `${days} days ago`;
    if (days < 365) return `${Math.floor(days / 30)} mo ago`;
    return `${Math.floor(days / 365)} yr ago`;
  } catch { return iso; }
}

function fmtMoney(cents: number): string {
  return "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function daysBetween(from: string, to: string): number {
  return Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 86400000);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function statusBadge(status: string | null): string {
  if (!status) return `<span class="badge badge-dim">—</span>`;
  const s = status.toLowerCase();
  const cls = ["active", "service started"].includes(s) ? "badge-green"
    : ["onboarding", "active dispute"].includes(s) ? "badge-blue"
    : ["new", "qualified", "hot"].includes(s) ? "badge-acid"
    : ["completed"].includes(s) ? "badge-green"
    : ["unqualified", "in-active", "archived"].includes(s) ? "badge-red"
    : "badge-dim";
  return `<span class="badge ${cls}">${status}</span>`;
}

function stageBar(status: string | null): string {
  const stages = ["Intake", "Onboarding", "File Review", "Active Dispute", "Awaiting Response", "Completed"];
  const idx = stages.findIndex((s) => s.toLowerCase() === (status ?? "").toLowerCase());
  const pct = idx >= 0 ? Math.round(((idx + 1) / stages.length) * 100) : 0;
  const cls = pct >= 80 ? "bar-green" : pct >= 40 ? "bar-blue" : "bar-dim";
  return `
    <div class="stage-wrap">
      <div class="stage-bar"><div class="stage-fill ${cls}" style="width:${pct}%"></div></div>
      <span class="stage-label">${status ?? "—"}</span>
    </div>
  `;
}

function flameIcons(level: number | null): string {
  if (!level) return `<span class="td-empty-mark">—</span>`;
  const filled = Math.min(5, Math.max(0, Math.round(level)));
  return Array.from({ length: 5 }).map((_, i) =>
    `<span class="flame ${i < filled ? "lit" : ""}">🔥</span>`
  ).join("");
}

function reImportsDueLabel(latestPullIso: string | null): string {
  if (!latestPullIso) return `<span class="reimport overdue">No pulls yet</span>`;
  try {
    const due = new Date(latestPullIso);
    due.setDate(due.getDate() + 30);
    const days = daysBetween(new Date().toISOString(), due.toISOString());
    if (days < 0) return `<span class="reimport overdue">${Math.abs(days)} days overdue</span>`;
    if (days <= 5) return `<span class="reimport soon">${days} days</span>`;
    return `<span class="reimport">${days} days</span>`;
  } catch { return "—"; }
}

function isReImportsDue(latestPullIso: string | null): boolean {
  if (!latestPullIso) return true;
  try {
    const due = new Date(latestPullIso);
    due.setDate(due.getDate() + 30);
    return daysBetween(new Date().toISOString(), due.toISOString()) <= 5;
  } catch { return false; }
}

// ─── DATA SHAPING ───────────────────────────────────────────────────────────

type EnrichedLead = Lead & {
  latestPullDate: string | null;
  reportPulled: boolean;
};

function enrichLeads(leads: Lead[], reports: CreditReport[]): EnrichedLead[] {
  // Build leadId → most-recent pull date (reports already sorted desc)
  const latestByLead = new Map<string, string | null>();
  for (const r of reports) {
    for (const lid of r.leadIds) {
      if (!latestByLead.has(lid)) latestByLead.set(lid, r.pullDate);
    }
  }
  return leads.map((l) => ({
    ...l,
    latestPullDate: latestByLead.get(l.id) ?? null,
    reportPulled: latestByLead.has(l.id),
  }));
}

// ─── ROW RENDERERS ──────────────────────────────────────────────────────────

function clientRow(lead: EnrichedLead): string {
  return `
    <tr class="row-link" data-search="${(lead.leadName ?? "").toLowerCase()} ${(lead.email ?? "").toLowerCase()}">
      <td><input type="checkbox" class="row-check" /></td>
      <td>
        <a href="/admin/clients/${lead.id}" class="td-link">
          <div class="td-name">${lead.leadName ?? lead.email ?? "—"}</div>
          <div class="td-email">${lead.email ?? ""}</div>
        </a>
      </td>
      <td>${statusBadge(lead.leadStatus)}</td>
      <td>${stageBar(lead.leadStatus)}</td>
      <td>${reImportsDueLabel(lead.latestPullDate)}</td>
      <td class="td-mono">${fmtDate(lead.latestPullDate)}</td>
      <td>${lead.phone ?? "—"}</td>
      <td><a href="/admin/clients/${lead.id}" class="action-btn">Open File →</a></td>
    </tr>
  `;
}

function leadRow(lead: EnrichedLead): string {
  // Interest level not on Leads schema yet — placeholder dim
  return `
    <tr class="row-link" data-search="${(lead.leadName ?? "").toLowerCase()} ${(lead.email ?? "").toLowerCase()}">
      <td><input type="checkbox" class="row-check" /></td>
      <td>
        <a href="/admin/clients/${lead.id}" class="td-link">
          <div class="td-name">${lead.leadName ?? lead.email ?? "—"}</div>
          <div class="td-email">${lead.email ?? ""}</div>
        </a>
      </td>
      <td>${flameIcons(null)}</td>
      <td>${statusBadge(lead.leadStatus)}</td>
      <td>${lead.reportPulled ? `<span class="badge badge-green">Yes</span>` : `<span class="badge badge-dim">No</span>`}</td>
      <td>${stageBar(lead.leadStatus)}</td>
      <td>${lead.phone ?? "—"}</td>
      <td><a href="/admin/clients/${lead.id}" class="action-btn">Open File →</a></td>
    </tr>
  `;
}

// ─── TAB RENDERERS ──────────────────────────────────────────────────────────

function renderDashboard(opts: {
  clients: EnrichedLead[];
  leads: EnrichedLead[];
  totalRevenueCents: number;
  monthRevenueCents: number;
  purchasesThisMonth: number;
  reImportsDueCount: number;
}): string {
  const { clients, leads, totalRevenueCents, monthRevenueCents, purchasesThisMonth, reImportsDueCount } = opts;
  const activeClients = clients.filter((c) => c.leadStatus === "Active" || c.leadStatus === "Service Started");
  const newLeads = leads.filter((l) => l.leadStatus === "New");

  return `
    <div class="kpi-row">
      <div class="kpi-card highlight">
        <div class="kpi-label">Total Revenue</div>
        <div class="kpi-value">${fmtMoney(totalRevenueCents)}</div>
        <div class="kpi-sub">All-time · ebooks</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Month-to-Date</div>
        <div class="kpi-value">${fmtMoney(monthRevenueCents)}</div>
        <div class="kpi-sub">${purchasesThisMonth} order${purchasesThisMonth === 1 ? "" : "s"}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Affiliate Sales</div>
        <div class="kpi-value">$0</div>
        <div class="kpi-sub">Pending integration</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Invoices Due</div>
        <div class="kpi-value">$0</div>
        <div class="kpi-sub"><a href="${GHL_PAYMENTS}" target="_blank" rel="noopener" class="kpi-link">View in GHL ↗</a></div>
      </div>
    </div>

    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label">Active Clients</div>
        <div class="kpi-value">${activeClients.length}</div>
        <div class="kpi-sub">of ${clients.length} total</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">New Leads</div>
        <div class="kpi-value">${newLeads.length}</div>
        <div class="kpi-sub">in queue</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Re-Imports Due</div>
        <div class="kpi-value">${reImportsDueCount}</div>
        <div class="kpi-sub">in next 5 days</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Records on file</div>
        <div class="kpi-value">${clients.length + leads.length}</div>
        <div class="kpi-sub">across Airtable</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="section">
        <div class="section-head">
          <div class="section-title">New Clients</div>
          <a href="/admin?tab=clients" class="section-meta">View all (${clients.length}) →</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th></th><th>Name</th><th>Status</th><th>Re-Import</th><th></th></tr></thead>
            <tbody>
              ${clients.slice(0, 6).map((c) => `
                <tr>
                  <td></td>
                  <td>
                    <a href="/admin/clients/${c.id}" class="td-link">
                      <div class="td-name">${c.leadName ?? c.email ?? "—"}</div>
                      <div class="td-email">${c.email ?? ""}</div>
                    </a>
                  </td>
                  <td>${statusBadge(c.leadStatus)}</td>
                  <td>${reImportsDueLabel(c.latestPullDate)}</td>
                  <td><a href="/admin/clients/${c.id}" class="action-btn">Open →</a></td>
                </tr>
              `).join("") || `<tr><td colspan="5" class="empty">No clients yet</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="section">
        <div class="section-head">
          <div class="section-title">Active Leads</div>
          <a href="/admin?tab=leads" class="section-meta">View all (${leads.length}) →</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th></th><th>Name</th><th>Interest</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${newLeads.slice(0, 6).map((l) => `
                <tr>
                  <td></td>
                  <td>
                    <a href="/admin/clients/${l.id}" class="td-link">
                      <div class="td-name">${l.leadName ?? l.email ?? "—"}</div>
                      <div class="td-email">${l.email ?? ""}</div>
                    </a>
                  </td>
                  <td>${flameIcons(null)}</td>
                  <td>${statusBadge(l.leadStatus)}</td>
                  <td><a href="/admin/clients/${l.id}" class="action-btn">Open →</a></td>
                </tr>
              `).join("") || `<tr><td colspan="5" class="empty">No active leads</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="section">
        <div class="section-head"><div class="section-title">Reminders</div><span class="section-meta">${reImportsDueCount} alert${reImportsDueCount === 1 ? "" : "s"}</span></div>
        <div class="alert-list">
          ${clients.filter((c) => isReImportsDue(c.latestPullDate)).slice(0, 5).map((c) => `
            <div class="alert-item">
              <div class="alert-dot orange"></div>
              <div class="alert-text"><strong>${c.leadName ?? c.email}</strong> — re-import due ${reImportsDueLabel(c.latestPullDate).replace(/<[^>]+>/g, "")}</div>
              <a href="/admin/clients/${c.id}" class="alert-link">Open</a>
            </div>
          `).join("") || `<div class="empty">No reminders</div>`}
        </div>
      </div>

      <div class="section">
        <div class="section-head"><div class="section-title">Recent Messages</div><a href="${GHL_CONVERSATIONS}" target="_blank" rel="noopener" class="section-meta">Open in GHL ↗</a></div>
        <div class="empty">Live messages stream from GHL Conversations API.<br>Pending integration — open GHL for now.</div>
      </div>
    </div>
  `;
}

function filterCard(label: string, value: number, href: string, active: boolean): string {
  return `
    <a href="${href}" class="filter-card ${active ? "active" : ""}">
      <div class="filter-value">${value}</div>
      <div class="filter-label">${label}</div>
    </a>
  `;
}

function renderClients(clients: EnrichedLead[], filter: string): string {
  const filtered = clients.filter((c) => {
    if (filter === "active") return c.leadStatus === "Active" || c.leadStatus === "Service Started";
    if (filter === "new30") return c.leadStatus === "New" || c.leadStatus === "Onboarding";
    if (filter === "reimport") return isReImportsDue(c.latestPullDate);
    if (filter === "completed") return c.leadStatus === "Completed";
    if (filter === "onhold") return c.leadStatus === "On Hold";
    if (filter === "archived") return c.leadStatus === "Archived";
    return true;
  });

  return `
    <div class="filter-row">
      ${filterCard("All Clients",     clients.length,                                                        `/admin?tab=clients`,                  filter === "all" || !filter)}
      ${filterCard("Active",          clients.filter((c) => c.leadStatus === "Active" || c.leadStatus === "Service Started").length, `/admin?tab=clients&filter=active`, filter === "active")}
      ${filterCard("Onboarding",      clients.filter((c) => c.leadStatus === "Onboarding").length,           `/admin?tab=clients&filter=new30`,    filter === "new30")}
      ${filterCard("Re-Imports Due",  clients.filter((c) => isReImportsDue(c.latestPullDate)).length,        `/admin?tab=clients&filter=reimport`, filter === "reimport")}
      ${filterCard("Completed",       clients.filter((c) => c.leadStatus === "Completed").length,            `/admin?tab=clients&filter=completed`, filter === "completed")}
      ${filterCard("On Hold",         clients.filter((c) => c.leadStatus === "On Hold").length,              `/admin?tab=clients&filter=onhold`,    filter === "onhold")}
    </div>

    <div class="toolbar">
      <input type="search" id="search-input" class="search-input" placeholder="Search by name or email..." />
      <div class="toolbar-actions">
        <button class="action-btn" onclick="openAddModal('client')">+ Add Client</button>
        <button class="action-btn ghost" disabled title="Phase C">Mass Update</button>
        <button class="action-btn ghost" disabled title="Phase C">Quick Email</button>
        <button class="action-btn ghost" disabled title="Phase C">Export XLS</button>
      </div>
    </div>

    <div class="section">
      <table id="clients-table">
        <thead>
          <tr>
            <th><input type="checkbox" class="row-check" disabled /></th>
            <th>Name</th>
            <th>Status</th>
            <th>Stage in Process</th>
            <th>Re-Import</th>
            <th>Last Pull</th>
            <th>Phone</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${filtered.map(clientRow).join("") || `<tr><td colspan="8" class="empty">No clients matching this filter</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

function renderLeads(leads: EnrichedLead[], filter: string): string {
  const filtered = leads.filter((l) => {
    if (filter === "new") return l.leadStatus === "New";
    if (filter === "hot") return l.leadStatus === "Hot" || (l.reportPulled && l.leadStatus === "Qualified");
    if (filter === "converted") return l.leadStatus === "Converted";
    if (filter === "inactive") return l.leadStatus === "In-Active" || l.leadStatus === "Unqualified";
    if (filter === "archived") return l.leadStatus === "Archived";
    return true;
  });

  return `
    <div class="filter-row">
      ${filterCard("All Leads",   leads.length,                                                                `/admin?tab=leads`,                       filter === "all" || !filter)}
      ${filterCard("New",         leads.filter((l) => l.leadStatus === "New").length,                          `/admin?tab=leads&filter=new`,            filter === "new")}
      ${filterCard("Hot",         leads.filter((l) => l.leadStatus === "Hot").length,                          `/admin?tab=leads&filter=hot`,            filter === "hot")}
      ${filterCard("Converted",   leads.filter((l) => l.leadStatus === "Converted").length,                    `/admin?tab=leads&filter=converted`,      filter === "converted")}
      ${filterCard("In-Active",   leads.filter((l) => l.leadStatus === "In-Active" || l.leadStatus === "Unqualified").length, `/admin?tab=leads&filter=inactive`, filter === "inactive")}
      ${filterCard("Archived",    leads.filter((l) => l.leadStatus === "Archived").length,                     `/admin?tab=leads&filter=archived`,       filter === "archived")}
    </div>

    <div class="toolbar">
      <input type="search" id="search-input" class="search-input" placeholder="Search by name or email..." />
      <div class="toolbar-actions">
        <button class="action-btn" onclick="openAddModal('lead')">+ Add Lead</button>
        <button class="action-btn ghost" disabled title="Phase C">Mass Update</button>
        <button class="action-btn ghost" disabled title="Phase C">Quick Email</button>
        <button class="action-btn ghost" disabled title="Phase C">Export XLS</button>
      </div>
    </div>

    <div class="section">
      <table id="leads-table">
        <thead>
          <tr>
            <th><input type="checkbox" class="row-check" disabled /></th>
            <th>Name</th>
            <th>Interest</th>
            <th>Status</th>
            <th>Report Pulled</th>
            <th>Current Stage</th>
            <th>Phone</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${filtered.map(leadRow).join("") || `<tr><td colspan="8" class="empty">No leads matching this filter</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

function renderMessages(subTab: string): string {
  const tabs = [
    { id: "all",       label: "All Messages" },
    { id: "portal",    label: "Portal Messages" },
    { id: "affiliate", label: "Affiliate Messages" },
    { id: "sms",       label: "SMS Messages" },
    { id: "emails",    label: "Sent Emails" },
    { id: "leads",     label: "Lead Chats" },
    { id: "alerts",    label: "Alert Notifications" },
  ];

  return `
    <div class="comms-tabs">
      ${tabs.map((t) =>
        `<a href="/admin?tab=messages&sub=${t.id}" class="comms-tab ${subTab === t.id ? "active" : ""}">${t.label}</a>`
      ).join("")}
    </div>
    <div class="section">
      <div class="empty-state">
        <div class="empty-eyebrow">Pending GHL Conversations API integration</div>
        <h3>${tabs.find((t) => t.id === subTab)?.label ?? "All Messages"}</h3>
        <p>Live messages stream from GHL once the API is wired up (Phase E).<br>For now, open GHL Conversations to manage threads:</p>
        <a href="${GHL_CONVERSATIONS}" target="_blank" rel="noopener" class="empty-cta">Open GHL Conversations ↗</a>
      </div>
    </div>
  `;
}

function renderTasks(): string {
  return `
    <div class="section">
      <div class="empty-state">
        <div class="empty-eyebrow">Source of truth: GHL</div>
        <h3>Tasks &amp; Reminders</h3>
        <p>Tasks are managed in GHL where they tie into Contacts, Pipelines, and Calendar events.<br>Open GHL Tasks to triage today's queue:</p>
        <a href="${GHL_TASKS}" target="_blank" rel="noopener" class="empty-cta">Open GHL Tasks ↗</a>
      </div>
    </div>
  `;
}

function renderAlerts(opts: {
  clients: EnrichedLead[];
  leads: EnrichedLead[];
}): string {
  const { clients, leads } = opts;
  const reimportAlerts = clients.filter((c) => isReImportsDue(c.latestPullDate));
  const noPullAlerts = clients.filter((c) => !c.reportPulled);
  const staleNew = leads.filter((l) => l.leadStatus === "New").slice(0, 10);

  const items: Array<{ color: string; label: string; href: string }> = [];
  for (const c of reimportAlerts.slice(0, 8)) {
    items.push({
      color: "orange",
      label: `<strong>${c.leadName ?? c.email}</strong> — re-import due ${reImportsDueLabel(c.latestPullDate).replace(/<[^>]+>/g, "")}`,
      href: `/admin/clients/${c.id}`,
    });
  }
  for (const c of noPullAlerts.slice(0, 5)) {
    items.push({
      color: "red",
      label: `<strong>${c.leadName ?? c.email}</strong> — no credit report on file`,
      href: `/admin/clients/${c.id}`,
    });
  }
  for (const l of staleNew) {
    items.push({
      color: "blue",
      label: `New lead: <strong>${l.leadName ?? l.email}</strong> needs follow-up`,
      href: `/admin/clients/${l.id}`,
    });
  }

  return `
    <div class="section">
      <div class="section-head"><div class="section-title">Alert Notifications</div><span class="section-meta">${items.length} active</span></div>
      <div class="alert-list">
        ${items.length === 0 ? `<div class="empty">No alerts — looking good.</div>` : items.map((i) => `
          <div class="alert-item">
            <div class="alert-dot ${i.color}"></div>
            <div class="alert-text">${i.label}</div>
            <a href="${i.href}" class="alert-link">Open</a>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderAgents(statuses: Map<string, { active: boolean; systemMessage: string | null }>): string {
  return `
    <div class="section">
      <div class="section-head"><div class="section-title">eVA Agents</div><span class="section-meta">${AGENTS.length} specialists</span></div>
      <p class="section-blurb">What each automation specialist does and, for the ones that run on AI, the exact instructions it's using right now. Saving here writes straight back to n8n.</p>
      <div class="agent-grid">
        ${AGENTS.map((a) => {
          const status = statuses.get(a.id);
          const live = status?.active ?? false;
          return `
          <div class="agent-card">
            <div class="agent-head">
              <span class="agent-label">${a.label}</span>
              <span class="badge ${live ? "badge-green" : "badge-dim"}">${live ? "Live" : "Off / Unreachable"}</span>
            </div>
            <div class="agent-blurb">${a.blurb}</div>
            ${a.hasPrompt ? `
              <form action="/api/admin/agents" method="POST" class="agent-form">
                <input type="hidden" name="agentId" value="${a.id}" />
                <textarea name="systemMessage" class="agent-textarea" rows="8">${escapeHtml(status?.systemMessage ?? "")}</textarea>
                <div class="modal-actions" style="margin-top:10px;justify-content:flex-end;">
                  <button type="submit" class="action-btn">Save</button>
                </div>
              </form>
            ` : `<div class="agent-fixed">Fixed logic — no prompt to edit.</div>`}
          </div>
        `;
        }).join("")}
      </div>
    </div>
  `;
}

function renderMemory(notes: MemoryNote[]): string {
  const typeBadge: Record<string, string> = { user: "badge-blue", feedback: "badge-orange", project: "badge-acid", reference: "badge-green" };
  return `
    <div class="section">
      <div class="section-head"><div class="section-title">eVA Memory</div><span class="section-meta">${notes.length} notes</span></div>
      <p class="section-blurb">Everything Claude has saved about your business across sessions — read-only here. There's no "session ID" stored in these files, only name, description, type, and when it was last touched, so that's all that's shown.</p>
      <div class="mem-grid">
        ${notes.length === 0 ? `<div class="empty">No memory notes found.</div>` : notes.map((n) => `
          <div class="mem-card" id="mem-${n.slug}">
            <div class="mem-card-head">
              <span class="badge ${typeBadge[n.type] ?? "badge-dim"}">${n.type || "—"}</span>
              <span class="mem-modified">${n.modified ? n.modified.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—"}</span>
            </div>
            <div class="mem-name">${n.name}</div>
            <div class="mem-desc">${n.description}</div>
            <div class="mem-body">${n.bodyHtml}</div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderEmailTemplates(): string {
  return `
    <div class="section">
      <div class="section-head"><div class="section-title">Client Email Templates</div><span class="section-meta">${EMAIL_TEMPLATES.length} templates · credit repair</span></div>
      <p class="section-blurb">Branded HTML emails for GHL automation, stored on the K: drive at <code class="td-mono">lib/email-templates/</code>. This app doesn't send these — paste the raw HTML into the matching GHL email template.</p>
      <div class="tmpl-grid">
        ${EMAIL_TEMPLATES.map((t) => `
          <div class="tmpl-card">
            <div class="tmpl-head">
              <span class="tmpl-id">${t.id}</span>
              <span class="tmpl-subject">${t.subject}</span>
            </div>
            <div class="tmpl-heading">${t.heading}</div>
            <div class="tmpl-trigger">${t.trigger}</div>
            <details class="tmpl-preview">
              <summary>Preview</summary>
              <iframe src="/admin/email-templates/${t.file}" loading="lazy"></iframe>
            </details>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function dialerStatusBadge(status: string): string {
  const s = status.toLowerCase();
  const cls = s === "contacted" ? "badge-blue"
    : s === "interested" ? "badge-acid"
    : s === "converted" ? "badge-green"
    : s === "no answer" || s === "callback" ? "badge-orange"
    : s === "dead" ? "badge-red"
    : "badge-dim";
  return `<span class="badge ${cls}">${status}</span>`;
}

function renderDialer(leads: DialerLead[]): string {
  return `
    <p class="section-blurb">Leads to call, stored separately from the Airtable Leads/Clients tabs on purpose — this console isn't on Airtable or GHL. Calls place through your desktop softphone; "Call" just hands it the number.</p>
    <div class="toolbar">
      <input type="search" id="search-input" class="search-input" placeholder="Search by name, email, or phone..." />
      <div class="toolbar-actions">
        <button class="action-btn" onclick="openDialerModal()">+ Add Lead</button>
      </div>
    </div>
    <div class="section">
      <table id="dialer-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Phone</th>
            <th>Email</th>
            <th>Address</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${leads.map((l) => `
          <tr data-search="${l.name.toLowerCase()} ${(l.email ?? "").toLowerCase()} ${(l.phone ?? "").toLowerCase()}">
            <td><div class="td-name">${l.name}</div>${l.notes ? `<div class="td-email">${l.notes}</div>` : ""}</td>
            <td class="td-mono">${l.phone ?? "—"}</td>
            <td class="td-mono">${l.email ?? "—"}</td>
            <td>${[l.address, l.city, l.state].filter(Boolean).join(", ") || "—"}</td>
            <td>${dialerStatusBadge(l.status)}</td>
            <td>${l.phone ? `<a href="tel:${l.phone.replace(/[^+\d]/g, "")}" class="action-btn">Call →</a>` : ""}</td>
          </tr>
        `).join("") || `<tr><td colspan="6" class="empty">No leads in the dialer yet</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

// ─── MAIN ROUTE ─────────────────────────────────────────────────────────────

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.email) return Response.redirect(new URL("/login", request.url));
  if (session.user.role !== "admin") return Response.redirect(new URL("/portal", request.url));

  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") ?? "dashboard";
  const filter = url.searchParams.get("filter") ?? "all";
  const subTab = url.searchParams.get("sub") ?? "all";

  const [allLeadsRaw, reports, purchases, agentStatuses, memoryNotes, dialerLeads] = await Promise.all([
    getAllLeads().catch((err) => { console.error("[admin] getAllLeads:", err); return [] as Lead[]; }),
    getAllCreditReports().catch((err) => { console.error("[admin] getAllCreditReports:", err); return [] as CreditReport[]; }),
    getAllPurchases().catch((err) => { console.error("[admin] getAllPurchases:", err); return [] as Purchase[]; }),
    tab === "agents" ? getAgentStatus() : Promise.resolve(new Map()),
    tab === "memory" ? listMemories() : Promise.resolve([] as MemoryNote[]),
    tab === "dialer" ? getAllDialerLeads().catch((err) => { console.error("[admin] getAllDialerLeads:", err); return [] as DialerLead[]; }) : Promise.resolve([] as DialerLead[]),
  ]);

  const allLeads = enrichLeads(allLeadsRaw, reports);
  const clients = allLeads.filter((l) => isClientStatus(l.leadStatus));
  const leads = allLeads.filter((l) => !isClientStatus(l.leadStatus));

  // Revenue
  const totalRevenueCents = purchases.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
  const monthAgo = new Date();
  monthAgo.setMonth(monthAgo.getMonth() - 1);
  const monthPurchases = purchases.filter((p) => p.paidAt && new Date(p.paidAt) >= monthAgo);
  const monthRevenueCents = monthPurchases.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);

  const reImportsDueCount = clients.filter((c) => isReImportsDue(c.latestPullDate)).length;
  const sidebarCounts = { reImportsDue: reImportsDueCount, alerts: reImportsDueCount + clients.filter((c) => !c.reportPulled).length };

  let body: string;
  if      (tab === "clients")  body = renderClients(clients, filter);
  else if (tab === "leads")    body = renderLeads(leads, filter);
  else if (tab === "messages") body = renderMessages(subTab);
  else if (tab === "tasks")    body = renderTasks();
  else if (tab === "alerts")   body = renderAlerts({ clients, leads });
  else if (tab === "agents")   body = renderAgents(agentStatuses as Map<string, { active: boolean; systemMessage: string | null }>);
  else if (tab === "memory")   body = renderMemory(memoryNotes as MemoryNote[]);
  else if (tab === "templates") body = renderEmailTemplates();
  else if (tab === "dialer")   body = renderDialer(dialerLeads);
  else                         body = renderDashboard({ clients, leads, totalRevenueCents, monthRevenueCents, purchasesThisMonth: monthPurchases.length, reImportsDueCount });

  const tabTitle = tab === "clients" ? "Clients"
    : tab === "leads" ? "Leads"
    : tab === "messages" ? "Communications Center"
    : tab === "tasks" ? "Tasks & Reminders"
    : tab === "alerts" ? "Alert Notifications"
    : tab === "agents" ? "eVA Agents"
    : tab === "memory" ? "eVA Memory"
    : tab === "templates" ? "Email Templates"
    : tab === "dialer" ? "Dialer"
    : "Dashboard";

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${tabTitle} — Equilance Admin</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Mono:wght@400;500&family=Syne:wght@400;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --black: #0a0a0a; --white: #f5f2eb; --acid: #c8f135;
      --orange: #f97316; --green: #4ade80; --blue: #60a5fa; --red: #ef4444;
      --border: rgba(255,255,255,0.08);
      --text-mid: rgba(245,242,235,0.55);
      --text-dim: rgba(245,242,235,0.28);
      --text-ghost: rgba(245,242,235,0.12);
      --surface: rgba(255,255,255,0.025);
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: var(--black); color: var(--white); font-family: 'Syne', sans-serif; min-height: 100vh; }
    a { color: inherit; text-decoration: none; }

    .layout { display: grid; grid-template-columns: 240px 1fr 240px; min-height: 100vh; }
    @media (max-width: 1280px) { .layout { grid-template-columns: 240px 1fr; } .rsidebar { display: none; } }
    @media (max-width: 900px) { .layout { grid-template-columns: 1fr; } .lsidebar { display: none; } }

    .lsidebar { position: fixed; top: 0; left: 0; bottom: 0; width: 240px; background: rgba(255,255,255,0.02); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 24px 0; z-index: 10; }
    .sb-brand { padding: 0 22px 22px; border-bottom: 1px solid var(--border); }
    .sb-logo { font-family: 'Bebas Neue', sans-serif; font-size: 20px; letter-spacing: 0.2em; }
    .sb-logo span { color: var(--acid); }
    .sb-badge { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--acid); text-transform: uppercase; margin-top: 6px; opacity: 0.7; }
    .sb-nav { padding: 16px 0; flex: 1; overflow-y: auto; }
    .sb-section { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--text-ghost); text-transform: uppercase; padding: 12px 22px 6px; }
    .sb-link { display: flex; align-items: center; justify-content: space-between; padding: 9px 22px; font-family: 'Syne', sans-serif; font-size: 13px; color: var(--text-mid); transition: background 0.15s, color 0.15s; }
    .sb-link:hover { background: rgba(255,255,255,0.04); color: var(--white); }
    .sb-link.active { color: var(--acid); background: rgba(200,241,53,0.06); }
    .sb-count { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-ghost); }
    .sb-arrow { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-ghost); }
    .sb-footer { padding: 14px 22px; border-top: 1px solid var(--border); }
    .sb-user { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-dim); margin-bottom: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sb-signout { background: transparent; border: 1px solid rgba(255,255,255,0.1); color: var(--text-mid); font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; padding: 6px 12px; border-radius: 6px; cursor: pointer; text-transform: uppercase; }
    .sb-signout:hover { color: var(--white); border-color: rgba(255,255,255,0.2); }

    .rsidebar { position: fixed; top: 0; right: 0; bottom: 0; width: 240px; background: rgba(255,255,255,0.015); border-left: 1px solid var(--border); padding: 24px 22px; overflow-y: auto; z-index: 5; }
    .rs-section { margin-bottom: 22px; }
    .rs-title { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--text-ghost); text-transform: uppercase; margin-bottom: 10px; }
    .rs-stat { display: flex; justify-content: space-between; padding: 8px 10px; border-radius: 6px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); margin-bottom: 6px; font-family: 'DM Mono', monospace; font-size: 11px; color: var(--text-mid); }
    .rs-stat strong { color: var(--white); }
    .rs-stat.alert { border-color: rgba(249,115,22,0.3); background: rgba(249,115,22,0.06); color: var(--orange); }
    .rs-stat.alert strong { color: var(--orange); }
    .rs-link { display: block; padding: 8px 10px; border-radius: 6px; font-family: 'DM Mono', monospace; font-size: 10px; letter-spacing: 0.1em; color: var(--text-mid); transition: background 0.15s; }
    .rs-link:hover { background: rgba(255,255,255,0.04); color: var(--acid); }

    .main { grid-column: 2; padding: 28px 32px 80px; max-width: 1200px; }
    @media (max-width: 900px) { .main { padding: 20px; } }
    .topbar { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 28px; }
    .topbar-title { font-family: 'Bebas Neue', sans-serif; font-size: 32px; letter-spacing: 1.5px; }
    .topbar-meta { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-dim); letter-spacing: 0.06em; }

    .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 16px; }
    @media (max-width: 1100px) { .kpi-row { grid-template-columns: repeat(2, 1fr); } }
    .kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 18px; }
    .kpi-card.highlight { border-color: rgba(200,241,53,0.25); background: rgba(200,241,53,0.04); }
    .kpi-label { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.22em; color: var(--text-dim); text-transform: uppercase; margin-bottom: 8px; }
    .kpi-value { font-family: 'Bebas Neue', sans-serif; font-size: 32px; line-height: 1; }
    .kpi-sub { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-ghost); margin-top: 6px; letter-spacing: 0.06em; }
    .kpi-link { color: var(--acid); }

    .filter-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; margin-bottom: 18px; }
    @media (max-width: 1100px) { .filter-row { grid-template-columns: repeat(3, 1fr); } }
    .filter-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 12px; text-align: center; transition: border-color 0.15s, background 0.15s; }
    .filter-card:hover { border-color: rgba(255,255,255,0.18); }
    .filter-card.active { border-color: var(--acid); background: rgba(200,241,53,0.06); }
    .filter-value { font-family: 'Bebas Neue', sans-serif; font-size: 24px; }
    .filter-card.active .filter-value { color: var(--acid); }
    .filter-label { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.18em; color: var(--text-dim); text-transform: uppercase; margin-top: 4px; }

    .toolbar { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
    .search-input { flex: 1; max-width: 360px; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 8px 12px; color: var(--white); font-family: 'DM Mono', monospace; font-size: 11px; }
    .search-input:focus { outline: none; border-color: rgba(200,241,53,0.4); }
    .toolbar-actions { display: flex; gap: 6px; flex-wrap: wrap; }

    .section { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 22px; margin-bottom: 16px; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 16px; }
    .section-title { font-family: 'Bebas Neue', sans-serif; font-size: 20px; letter-spacing: 1.2px; }
    .section-meta { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; color: var(--text-dim); text-transform: uppercase; }
    .section-meta:hover { color: var(--acid); }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    @media (max-width: 1100px) { .grid-2 { grid-template-columns: 1fr; } }

    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; }
    th { background: rgba(255,255,255,0.03); padding: 10px 12px; text-align: left; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; color: var(--text-mid); text-transform: uppercase; border-bottom: 1px solid var(--border); white-space: nowrap; }
    td { padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.04); font-family: 'Syne', sans-serif; font-size: 13px; }
    .td-link { display: block; }
    .td-link:hover .td-name { color: var(--acid); }
    .td-name { font-weight: 600; color: var(--white); }
    .td-email { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-dim); margin-top: 2px; }
    .td-mono { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-mid); }
    .td-empty-mark { color: var(--text-ghost); font-family: 'DM Mono', monospace; }
    .empty { padding: 20px; text-align: center; color: var(--text-ghost); font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.1em; }
    .row-check { width: 13px; height: 13px; }

    .badge { display: inline-block; padding: 3px 8px; border-radius: 4px; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.1em; text-transform: uppercase; border: 1px solid; white-space: nowrap; }
    .badge-green { color: var(--green); border-color: rgba(74,222,128,0.4); background: rgba(74,222,128,0.06); }
    .badge-blue  { color: var(--blue); border-color: rgba(96,165,250,0.4); background: rgba(96,165,250,0.06); }
    .badge-acid  { color: var(--acid); border-color: rgba(200,241,53,0.4); background: rgba(200,241,53,0.06); }
    .badge-red   { color: var(--red); border-color: rgba(239,68,68,0.4); background: rgba(239,68,68,0.06); }
    .badge-dim   { color: var(--text-mid); border-color: var(--border); }
    .badge-orange { color: var(--orange); border-color: rgba(249,115,22,0.4); background: rgba(249,115,22,0.06); }

    .section-blurb { color: var(--text-mid); font-size: 13px; line-height: 1.7; margin-bottom: 18px; }

    .agent-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
    .agent-card { background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
    .agent-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .agent-label { font-family: 'Bebas Neue', sans-serif; font-size: 18px; letter-spacing: 1px; }
    .agent-blurb { font-size: 12px; color: var(--text-mid); line-height: 1.6; margin-bottom: 12px; }
    .agent-fixed { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-ghost); letter-spacing: 0.08em; padding: 8px 0; }
    .agent-textarea { width: 100%; background: rgba(0,0,0,0.3); border: 1px solid var(--border); border-radius: 6px; padding: 10px; color: var(--white); font-family: 'DM Mono', monospace; font-size: 11px; line-height: 1.6; resize: vertical; }
    .agent-textarea:focus { outline: none; border-color: rgba(200,241,53,0.4); }

    .mem-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
    .mem-card { background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 10px; padding: 16px; scroll-margin-top: 24px; }
    .mem-card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .mem-modified { font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-ghost); letter-spacing: 0.08em; }
    .mem-name { font-family: 'Bebas Neue', sans-serif; font-size: 18px; letter-spacing: 1px; margin-bottom: 4px; }
    .mem-desc { font-size: 11px; color: var(--text-dim); margin-bottom: 10px; line-height: 1.5; }
    .mem-body { font-size: 12px; color: var(--text-mid); line-height: 1.7; }
    .mem-body p { margin-bottom: 8px; }
    .mem-list { margin: 0 0 8px 16px; }
    .mem-list li { margin-bottom: 4px; }
    .wiki-link { color: var(--acid); opacity: 0.8; }
    .md-link-dead { color: var(--text-dim); }

    .tmpl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; }
    .tmpl-card { background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 10px; padding: 16px; }
    .tmpl-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .tmpl-id { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--acid); border: 1px solid rgba(200,241,53,0.3); border-radius: 4px; padding: 2px 6px; }
    .tmpl-subject { font-family: 'DM Mono', monospace; font-size: 10px; color: var(--text-dim); }
    .tmpl-heading { font-family: 'Bebas Neue', sans-serif; font-size: 18px; letter-spacing: 1px; margin-bottom: 4px; }
    .tmpl-trigger { font-size: 11px; color: var(--text-mid); margin-bottom: 10px; line-height: 1.5; }
    .tmpl-preview summary { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--acid); cursor: pointer; }
    .tmpl-preview iframe { width: 100%; height: 420px; border: 1px solid var(--border); border-radius: 8px; margin-top: 10px; background: #0a0a0a; }

    .stage-wrap { min-width: 140px; }
    .stage-bar { height: 4px; background: rgba(255,255,255,0.06); border-radius: 2px; overflow: hidden; }
    .stage-fill { height: 100%; transition: width 0.3s; }
    .bar-green { background: var(--green); }
    .bar-blue  { background: var(--blue); }
    .bar-dim   { background: rgba(255,255,255,0.18); }
    .stage-label { display: block; font-family: 'DM Mono', monospace; font-size: 9px; color: var(--text-dim); margin-top: 4px; letter-spacing: 0.06em; }

    .reimport { font-family: 'DM Mono', monospace; font-size: 11px; color: var(--text-mid); }
    .reimport.soon { color: var(--orange); font-weight: 700; }
    .reimport.overdue { color: var(--red); font-weight: 700; }

    .flame { opacity: 0.18; font-size: 12px; }
    .flame.lit { opacity: 1; }

    .action-btn { display: inline-flex; align-items: center; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.16em; text-transform: uppercase; padding: 6px 10px; border: 1px solid rgba(200,241,53,0.3); color: var(--acid); border-radius: 4px; background: transparent; cursor: pointer; }
    .action-btn:hover { background: rgba(200,241,53,0.08); }
    .action-btn.ghost { color: var(--text-dim); border-color: var(--border); }
    .action-btn.ghost:hover { background: transparent; cursor: not-allowed; }
    .action-btn[disabled] { opacity: 0.5; cursor: not-allowed; }

    .comms-tabs { display: flex; gap: 0; border-bottom: 1px solid var(--border); margin-bottom: 18px; flex-wrap: wrap; }
    .comms-tab { padding: 9px 16px; font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--text-dim); border-bottom: 2px solid transparent; }
    .comms-tab:hover { color: var(--white); }
    .comms-tab.active { color: var(--acid); border-bottom-color: var(--acid); }

    .empty-state { padding: 48px 24px; text-align: center; }
    .empty-eyebrow { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--acid); text-transform: uppercase; opacity: 0.6; margin-bottom: 12px; }
    .empty-state h3 { font-family: 'Bebas Neue', sans-serif; font-size: 22px; letter-spacing: 1.2px; margin-bottom: 12px; }
    .empty-state p { color: var(--text-mid); font-size: 13px; line-height: 1.7; margin-bottom: 20px; }
    .empty-cta { display: inline-block; padding: 10px 18px; border: 1px solid rgba(200,241,53,0.4); border-radius: 6px; color: var(--acid); font-family: 'DM Mono', monospace; font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; }
    .empty-cta:hover { background: rgba(200,241,53,0.08); }

    .alert-list { display: flex; flex-direction: column; gap: 4px; }
    .alert-item { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 6px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); }
    .alert-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .alert-dot.orange { background: var(--orange); }
    .alert-dot.red    { background: var(--red); }
    .alert-dot.blue   { background: var(--blue); }
    .alert-dot.green  { background: var(--green); }
    .alert-text { flex: 1; font-size: 12px; color: var(--text-mid); }
    .alert-text strong { color: var(--white); }
    .alert-link { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.16em; color: var(--acid); text-transform: uppercase; }

    /* ── ADD MODAL ── */
    .modal { position: fixed; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center; }
    .modal[hidden] { display: none; }
    .modal-overlay { position: absolute; inset: 0; background: rgba(0,0,0,0.7); backdrop-filter: blur(8px); }
    .modal-card { position: relative; background: #131313; border: 1px solid var(--border); border-radius: 12px; padding: 28px; width: 100%; max-width: 460px; box-shadow: 0 24px 60px rgba(0,0,0,0.6); }
    .modal-eyebrow { font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.28em; color: var(--acid); text-transform: uppercase; opacity: 0.65; margin-bottom: 8px; }
    .modal-title { font-family: 'Bebas Neue', sans-serif; font-size: 26px; letter-spacing: 1.4px; margin-bottom: 4px; }
    .modal-sub { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.06em; color: var(--text-dim); margin-bottom: 22px; line-height: 1.6; }
    .modal-close { position: absolute; top: 14px; right: 14px; background: transparent; border: none; color: var(--text-dim); font-size: 22px; cursor: pointer; line-height: 1; }
    .modal-close:hover { color: var(--white); }
    .form-grid { display: flex; flex-direction: column; gap: 14px; }
    .form-row label { display: block; font-family: 'DM Mono', monospace; font-size: 8px; letter-spacing: 0.22em; color: var(--text-dim); text-transform: uppercase; margin-bottom: 6px; }
    .form-row input, .form-row select { width: 100%; background: rgba(255,255,255,0.03); border: 1px solid var(--border); border-radius: 6px; padding: 10px 12px; color: var(--white); font-family: 'Syne', sans-serif; font-size: 13px; }
    .form-row input:focus, .form-row select:focus { outline: none; border-color: rgba(200,241,53,0.4); }
    .form-row select { color-scheme: dark; }
    .modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
    .modal-btn { font-family: 'DM Mono', monospace; font-size: 9px; letter-spacing: 0.18em; text-transform: uppercase; padding: 9px 16px; border-radius: 6px; cursor: pointer; }
    .modal-btn.cancel { background: transparent; border: 1px solid var(--border); color: var(--text-mid); }
    .modal-btn.cancel:hover { color: var(--white); border-color: rgba(255,255,255,0.2); }
    .modal-btn.submit { background: var(--acid); border: 1px solid var(--acid); color: var(--black); font-weight: 700; }
    .modal-btn.submit:hover { opacity: 0.9; }
  </style>
</head>
<body>
  <div class="layout">
    <nav class="lsidebar">
      <div class="sb-brand">
        <div class="sb-logo">EQUIL<span>A</span>NCE</div>
        <div class="sb-badge">Admin Panel</div>
      </div>
      <div class="sb-nav">
        <div class="sb-section">Operations</div>
        <a href="/admin?tab=dashboard" class="sb-link ${tab === "dashboard" ? "active" : ""}">Dashboard</a>
        <a href="/admin?tab=clients"   class="sb-link ${tab === "clients" ? "active" : ""}">Clients <span class="sb-count">${clients.length}</span></a>
        <a href="/admin?tab=leads"     class="sb-link ${tab === "leads" ? "active" : ""}">Leads <span class="sb-count">${leads.length}</span></a>

        <div class="sb-section">Calling</div>
        <a href="/admin?tab=dialer"    class="sb-link ${tab === "dialer" ? "active" : ""}">Dialer <span class="sb-count">${dialerLeads.length}</span></a>

        <div class="sb-section">Communications</div>
        <a href="/admin?tab=messages"  class="sb-link ${tab === "messages" ? "active" : ""}">Messages</a>
        <a href="/admin?tab=tasks"     class="sb-link ${tab === "tasks" ? "active" : ""}">Tasks &amp; Reminders</a>
        <a href="/admin?tab=alerts"    class="sb-link ${tab === "alerts" ? "active" : ""}">Alerts <span class="sb-count">${sidebarCounts.alerts}</span></a>

        <div class="sb-section">eVA</div>
        <a href="/admin?tab=agents"   class="sb-link ${tab === "agents" ? "active" : ""}">Agents <span class="sb-count">${AGENTS.length}</span></a>
        <a href="/admin?tab=memory"   class="sb-link ${tab === "memory" ? "active" : ""}">Memory</a>
        <a href="/admin?tab=templates" class="sb-link ${tab === "templates" ? "active" : ""}">Email Templates</a>

        <div class="sb-section">External (GHL)</div>
        <a href="${GHL_CONTACTS}"      target="_blank" rel="noopener" class="sb-link">Contacts <span class="sb-arrow">↗</span></a>
        <a href="${GHL_CONVERSATIONS}" target="_blank" rel="noopener" class="sb-link">Conversations <span class="sb-arrow">↗</span></a>
        <a href="${GHL_PIPELINES}"     target="_blank" rel="noopener" class="sb-link">Pipelines <span class="sb-arrow">↗</span></a>
        <a href="${GHL_CALENDARS}"     target="_blank" rel="noopener" class="sb-link">Calendar <span class="sb-arrow">↗</span></a>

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
        <div class="topbar-title">${tabTitle}</div>
        <div class="topbar-meta">${new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</div>
      </div>
      ${body}
    </main>

    <aside class="rsidebar">
      <div class="rs-section">
        <div class="rs-title">Today</div>
        <div class="rs-stat ${reImportsDueCount > 0 ? "alert" : ""}"><span>Re-imports due</span><strong>${reImportsDueCount}</strong></div>
        <div class="rs-stat"><span>Active alerts</span><strong>${sidebarCounts.alerts}</strong></div>
        <div class="rs-stat"><span>New leads</span><strong>${leads.filter((l) => l.leadStatus === "New").length}</strong></div>
      </div>
      <div class="rs-section">
        <div class="rs-title">Revenue</div>
        <div class="rs-stat"><span>This month</span><strong>${fmtMoney(monthRevenueCents)}</strong></div>
        <div class="rs-stat"><span>All-time</span><strong>${fmtMoney(totalRevenueCents)}</strong></div>
      </div>
      <div class="rs-section">
        <div class="rs-title">Quick Links</div>
        <a class="rs-link" href="${GHL_CONVERSATIONS}" target="_blank" rel="noopener">SMS &amp; Email Inbox ↗</a>
        <a class="rs-link" href="${GHL_TASKS}" target="_blank" rel="noopener">Tasks ↗</a>
        <a class="rs-link" href="${GHL_CALENDARS}" target="_blank" rel="noopener">Calendar ↗</a>
        <a class="rs-link" href="${GHL_PAYMENTS}" target="_blank" rel="noopener">Payments ↗</a>
      </div>
    </aside>
  </div>

  <div id="add-modal" class="modal" hidden>
    <div class="modal-overlay" onclick="closeAddModal()"></div>
    <div class="modal-card">
      <button type="button" class="modal-close" onclick="closeAddModal()" aria-label="Close">×</button>
      <div class="modal-eyebrow" id="modal-eyebrow">New Record</div>
      <h2 class="modal-title" id="modal-title">Add New Lead</h2>
      <p class="modal-sub">Creates a record in Airtable. Status defaults to <span id="modal-default-status-label">New</span> — change below if needed.</p>
      <form action="/api/admin/leads" method="POST" class="form-grid">
        <div class="form-row">
          <label for="form-name">Name</label>
          <input type="text" id="form-name" name="name" required placeholder="First Last" autocomplete="name" />
        </div>
        <div class="form-row">
          <label for="form-email">Email</label>
          <input type="email" id="form-email" name="email" placeholder="name@example.com" autocomplete="email" />
        </div>
        <div class="form-row">
          <label for="form-phone">Phone</label>
          <input type="tel" id="form-phone" name="phone" placeholder="(555) 555-5555" autocomplete="tel" />
        </div>
        <div class="form-row">
          <label for="form-status">Status</label>
          <select id="form-status" name="status">
            <optgroup label="Lead">
              <option value="New">New</option>
              <option value="Qualified">Qualified</option>
              <option value="Hot">Hot</option>
              <option value="Attempting Contact">Attempting Contact</option>
              <option value="Unqualified">Unqualified</option>
              <option value="Converted">Converted</option>
            </optgroup>
            <optgroup label="Client">
              <option value="Onboarding">Onboarding</option>
              <option value="Active">Active</option>
              <option value="Service Started">Service Started</option>
              <option value="Active Dispute">Active Dispute</option>
              <option value="Completed">Completed</option>
              <option value="On Hold">On Hold</option>
            </optgroup>
          </select>
        </div>
        <div class="form-row">
          <label for="form-source">Source <span style="opacity:0.5;">— optional</span></label>
          <input type="text" id="form-source" name="source" placeholder="Referral, Instagram, GHL form, etc." />
        </div>
        <div class="modal-actions">
          <button type="button" class="modal-btn cancel" onclick="closeAddModal()">Cancel</button>
          <button type="submit" class="modal-btn submit">Create Record</button>
        </div>
      </form>
    </div>
  </div>

  <div id="dialer-modal" class="modal" hidden>
    <div class="modal-overlay" onclick="closeDialerModal()"></div>
    <div class="modal-card">
      <button type="button" class="modal-close" onclick="closeDialerModal()" aria-label="Close">×</button>
      <div class="modal-eyebrow">New Dialer Lead</div>
      <h2 class="modal-title">Add Lead</h2>
      <p class="modal-sub">Creates a record in the Dialer's own database (not Airtable).</p>
      <form action="/api/admin/dialer-leads" method="POST" class="form-grid">
        <div class="form-row">
          <label for="dl-name">Name</label>
          <input type="text" id="dl-name" name="name" required placeholder="First Last" autocomplete="name" />
        </div>
        <div class="form-row">
          <label for="dl-phone">Phone</label>
          <input type="tel" id="dl-phone" name="phone" placeholder="(555) 555-5555" autocomplete="tel" />
        </div>
        <div class="form-row">
          <label for="dl-email">Email</label>
          <input type="email" id="dl-email" name="email" placeholder="name@example.com" autocomplete="email" />
        </div>
        <div class="form-row">
          <label for="dl-address">Address</label>
          <input type="text" id="dl-address" name="address" placeholder="123 Main St" autocomplete="street-address" />
        </div>
        <div class="form-row">
          <label for="dl-city">City</label>
          <input type="text" id="dl-city" name="city" placeholder="Detroit" autocomplete="address-level2" />
        </div>
        <div class="form-row">
          <label for="dl-state">State</label>
          <input type="text" id="dl-state" name="state" placeholder="MI" autocomplete="address-level1" />
        </div>
        <div class="modal-actions">
          <button type="button" class="modal-btn cancel" onclick="closeDialerModal()">Cancel</button>
          <button type="submit" class="modal-btn submit">Create Record</button>
        </div>
      </form>
    </div>
  </div>

  <script>
    // Client-side search filter (operates on rows with data-search attribute)
    document.addEventListener("input", (e) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement) || t.id !== "search-input") return;
      const q = t.value.trim().toLowerCase();
      document.querySelectorAll("tr[data-search]").forEach((r) => {
        const haystack = r.getAttribute("data-search") || "";
        r.style.display = !q || haystack.includes(q) ? "" : "none";
      });
    });

    // Add Lead / Add Client modal
    function openAddModal(kind) {
      const modal = document.getElementById("add-modal");
      const title = document.getElementById("modal-title");
      const eyebrow = document.getElementById("modal-eyebrow");
      const status = document.getElementById("form-status");
      const defaultLabel = document.getElementById("modal-default-status-label");
      if (kind === "client") {
        title.textContent = "Add New Client";
        eyebrow.textContent = "New Client";
        status.value = "Onboarding";
        defaultLabel.textContent = "Onboarding";
      } else {
        title.textContent = "Add New Lead";
        eyebrow.textContent = "New Lead";
        status.value = "New";
        defaultLabel.textContent = "New";
      }
      modal.hidden = false;
      setTimeout(() => document.getElementById("form-name").focus(), 50);
    }
    function closeAddModal() {
      document.getElementById("add-modal").hidden = true;
    }
    function openDialerModal() {
      document.getElementById("dialer-modal").hidden = false;
      setTimeout(() => document.getElementById("dl-name").focus(), 50);
    }
    function closeDialerModal() {
      document.getElementById("dialer-modal").hidden = true;
    }
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { closeAddModal(); closeDialerModal(); }
    });
  </script>
</body>
</html>`;

  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
