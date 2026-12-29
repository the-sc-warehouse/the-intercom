// Thin client for reading/editing eVA specialist system prompts that live as
// n8n workflow nodes. n8n is self-hosted on the same machine as this app in
// dev; there's no remote n8n reachable yet, so these calls simply no-op with
// a clear error if N8N_BASE_URL/N8N_API_KEY aren't set.

type AgentNode = {
  id: string;
  name: string;
  type: string;
  parameters: Record<string, unknown>;
};

type Workflow = {
  id: string;
  name: string;
  active: boolean;
  nodes: AgentNode[];
  connections: unknown;
  settings?: unknown;
};

function n8nConfigured(): boolean {
  return Boolean(process.env.N8N_BASE_URL && process.env.N8N_API_KEY);
}

async function n8nFetch(path: string, init?: RequestInit) {
  const base = process.env.N8N_BASE_URL;
  const key = process.env.N8N_API_KEY;
  if (!base || !key) throw new Error("N8N_BASE_URL / N8N_API_KEY not configured");
  const res = await fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: { "X-N8N-API-KEY": key, "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`n8n ${path} -> ${res.status} ${await res.text()}`);
  return res.json();
}

export type AgentSpec = {
  id: string; // stable key used in the UI / form, e.g. "dispute-writer"
  workflowId: string;
  nodeName: string; // name of the langchain.agent node inside the workflow, if any
  label: string;
  blurb: string; // plain-language description of what it does
  hasPrompt: boolean; // false for pure-logic specialists (Tracker, Notifier)
};

export const AGENTS: AgentSpec[] = [
  {
    id: "report-reader",
    workflowId: "SwKUfHpUmIwYgL9S",
    nodeName: "Report Reader",
    label: "Report Reader",
    blurb: "Reads a raw credit report and extracts every account and inquiry into structured data for the rest of the system to use.",
    hasPrompt: true,
  },
  {
    id: "dispute-writer",
    workflowId: "wfoAH7GIaOugvPtG",
    nodeName: "Dispute Writer",
    label: "Dispute Writer",
    blurb: "Drafts exactly one dispute, pay-to-delete, or identity-theft-block letter per account, based on the facts it's given. Never sends anything.",
    hasPrompt: true,
  },
  {
    id: "email-agent",
    workflowId: "kPGb6xMzbqJdjiGQ",
    nodeName: "Email Agent",
    label: "Email Agent",
    blurb: "Drafts one client-facing email (welcome, status update, missing documents, etc.) from the case facts it's given. Never sends anything.",
    hasPrompt: true,
  },
  {
    id: "tracker",
    workflowId: "AmiWWszOzlUC3hwP",
    nodeName: "",
    label: "Tracker",
    blurb: "Fixed logic, not an AI prompt: checks whether a round's response window has elapsed (30 days for a standard dispute, 4 business days for an identity theft block).",
    hasPrompt: false,
  },
  {
    id: "notifier",
    workflowId: "EmXTr9esK41bER2t",
    nodeName: "",
    label: "Notifier",
    blurb: "Fixed logic, not an AI prompt: sends a Telegram message to the founder when a draft needs review.",
    hasPrompt: false,
  },
];

export async function getAgentStatus(): Promise<Map<string, { active: boolean; systemMessage: string | null }>> {
  const result = new Map<string, { active: boolean; systemMessage: string | null }>();
  if (!n8nConfigured()) return result;
  await Promise.all(
    AGENTS.map(async (agent) => {
      try {
        const wf: Workflow = await n8nFetch(`/workflows/${agent.workflowId}`);
        let systemMessage: string | null = null;
        if (agent.hasPrompt) {
          const node = wf.nodes.find((n) => n.name === agent.nodeName);
          const options = node?.parameters?.options as { systemMessage?: string } | undefined;
          systemMessage = options?.systemMessage ?? null;
        }
        result.set(agent.id, { active: wf.active, systemMessage });
      } catch (err) {
        console.error(`[n8n] failed to load ${agent.label}:`, err);
      }
    })
  );
  return result;
}

export async function setAgentSystemMessage(agentId: string, newSystemMessage: string): Promise<void> {
  const agent = AGENTS.find((a) => a.id === agentId);
  if (!agent) throw new Error(`Unknown agent: ${agentId}`);
  if (!agent.hasPrompt) throw new Error(`${agent.label} has no editable prompt`);

  const wf: Workflow = await n8nFetch(`/workflows/${agent.workflowId}`);
  const node = wf.nodes.find((n) => n.name === agent.nodeName);
  if (!node) throw new Error(`Node "${agent.nodeName}" not found in workflow ${agent.workflowId}`);

  const options = (node.parameters.options ?? {}) as Record<string, unknown>;
  node.parameters = { ...node.parameters, options: { ...options, systemMessage: newSystemMessage } };

  // n8n's PUT /workflows/:id only accepts name/nodes/connections/settings —
  // echoing back extra read-only fields (active, id, tags, etc.) causes a 400.
  await n8nFetch(`/workflows/${agent.workflowId}`, {
    method: "PUT",
    body: JSON.stringify({
      name: wf.name,
      nodes: wf.nodes,
      connections: wf.connections,
      settings: wf.settings ?? {},
    }),
  });
}
