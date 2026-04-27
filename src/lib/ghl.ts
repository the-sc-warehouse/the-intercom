// Minimal GHL REST client. Uses Private Integration Token auth.
// All calls noop-return null when GHL_API_KEY isn't set so the app degrades
// gracefully on environments without GHL credentials.

const BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";

function ghlEnabled(): boolean {
  return Boolean(process.env.GHL_API_KEY);
}

function locationId(): string {
  return process.env.GHL_LOCATION_ID ?? "JIlTVRKFYNiqmZJ6oXfh";
}

async function ghlFetch<T>(path: string, init?: RequestInit): Promise<T | null> {
  if (!ghlEnabled()) return null;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GHL_API_KEY}`,
      Version: VERSION,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    console.error(`[ghl] ${init?.method ?? "GET"} ${path} → ${res.status}`, text.slice(0, 300));
    return null;
  }
  return (await res.json()) as T;
}

// ─── CONTACTS ────────────────────────────────────────────────────────────────

export type GhlContact = {
  id: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  contactName?: string;
  phone?: string;
  source?: string;
  tags?: string[];
};

type ContactsSearchResponse = { contacts?: GhlContact[]; total?: number };
type SingleContactResponse = { contact?: GhlContact };

export async function findContactByEmail(email: string): Promise<GhlContact | null> {
  if (!email) return null;
  const data = await ghlFetch<ContactsSearchResponse>(
    `/contacts/search/duplicate?locationId=${locationId()}&email=${encodeURIComponent(email)}`
  );
  return data?.contacts?.[0] ?? null;
}

export async function createContact(input: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  source?: string | null;
  tags?: string[];
}): Promise<GhlContact | null> {
  const body: Record<string, unknown> = { locationId: locationId() };
  if (input.firstName) body.firstName = input.firstName;
  if (input.lastName)  body.lastName  = input.lastName;
  if (input.email)     body.email     = input.email;
  if (input.phone)     body.phone     = input.phone;
  if (input.source)    body.source    = input.source;
  if (input.tags?.length) body.tags = input.tags;

  const data = await ghlFetch<SingleContactResponse>(`/contacts/`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return data?.contact ?? null;
}

export async function upsertContact(input: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  source?: string | null;
  tags?: string[];
}): Promise<GhlContact | null> {
  // GHL has a dedicated /contacts/upsert endpoint that's idempotent on
  // (locationId + email/phone). Prefer it over manual lookup-then-create.
  const body: Record<string, unknown> = { locationId: locationId() };
  if (input.firstName) body.firstName = input.firstName;
  if (input.lastName)  body.lastName  = input.lastName;
  if (input.email)     body.email     = input.email;
  if (input.phone)     body.phone     = input.phone;
  if (input.source)    body.source    = input.source;
  if (input.tags?.length) body.tags = input.tags;

  const data = await ghlFetch<SingleContactResponse>(`/contacts/upsert`, {
    method: "POST",
    body: JSON.stringify(body),
  });
  return data?.contact ?? null;
}

export async function addTagsToContact(contactId: string, tags: string[]): Promise<boolean> {
  if (!contactId || !tags.length) return false;
  const data = await ghlFetch<{ tags?: string[] }>(`/contacts/${contactId}/tags`, {
    method: "POST",
    body: JSON.stringify({ tags }),
  });
  return Boolean(data);
}

// ─── URL HELPERS (no API call needed) ────────────────────────────────────────

export function ghlContactDetailUrl(contactId: string): string {
  return `https://app.gohighlevel.com/v2/location/${locationId()}/contacts/detail/${contactId}`;
}

export function ghlConversationUrl(contactId: string): string {
  return `https://app.gohighlevel.com/v2/location/${locationId()}/conversations/conversations/${contactId}`;
}
