import { Pool } from "pg";
import { env } from "@/lib/env";

let pool: Pool | null = null;

function getPool(): Pool {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set — the Dialer tab needs it.");
  if (!pool) pool = new Pool({ connectionString: env.DATABASE_URL });
  return pool;
}

export type DialerLead = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  status: string;
  notes: string | null;
  createdAt: string;
};

function rowToLead(row: Record<string, unknown>): DialerLead {
  return {
    id: row.id as string,
    name: row.name as string,
    email: (row.email as string | null) ?? null,
    phone: (row.phone as string | null) ?? null,
    address: (row.address as string | null) ?? null,
    city: (row.city as string | null) ?? null,
    state: (row.state as string | null) ?? null,
    status: row.status as string,
    notes: (row.notes as string | null) ?? null,
    createdAt: (row.created_at as Date).toISOString(),
  };
}

export async function getAllDialerLeads(): Promise<DialerLead[]> {
  const { rows } = await getPool().query(
    "SELECT * FROM dialer_leads ORDER BY created_at DESC"
  );
  return rows.map(rowToLead);
}

export async function createDialerLead(input: {
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  status: string;
}): Promise<DialerLead> {
  const { rows } = await getPool().query(
    `INSERT INTO dialer_leads (name, email, phone, address, city, state, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [input.name, input.email, input.phone, input.address, input.city, input.state, input.status]
  );
  return rowToLead(rows[0]);
}

export async function updateDialerLead(
  id: string,
  patch: { status?: string; notes?: string }
): Promise<void> {
  if (patch.status !== undefined) {
    await getPool().query(
      "UPDATE dialer_leads SET status = $2, updated_at = now() WHERE id = $1",
      [id, patch.status]
    );
  }
  if (patch.notes !== undefined) {
    await getPool().query(
      "UPDATE dialer_leads SET notes = $2, updated_at = now() WHERE id = $1",
      [id, patch.notes]
    );
  }
}
