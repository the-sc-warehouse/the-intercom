-- Dialer tab's lead list. Deliberately separate from Airtable's Leads table —
-- the admin panel's Clients/Leads tabs stay on Airtable for now; only the new
-- agent console/dialer uses Postgres, per the founder's call to migrate this
-- piece first and leave the rest of the portal alone.
CREATE TABLE IF NOT EXISTS dialer_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  status TEXT NOT NULL DEFAULT 'New',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
