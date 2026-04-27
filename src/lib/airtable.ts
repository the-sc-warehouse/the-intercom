import Airtable, { FieldSet } from "airtable";

function getBase() {
  return new Airtable({ apiKey: process.env.AIRTABLE_API_KEY }).base(
    process.env.AIRTABLE_BASE_ID ?? "appwQ6HmmDCoPZzgw"
  );
}

export type CreditReport = {
  id: string;
  pullDate: string | null;
  reportSource: string | null;
  tuScore: number | null;
  exScore: number | null;
  eqScore: number | null;
  reportStatus: string | null;
  reportNotes: string | null;
  leadIds: string[];
  accountIds: string[];
  piiIssueIds: string[];
  inquiryIds: string[];
};

export type Account = {
  id: string;
  accountName: string | null;
  creditorName: string | null;
  accountNumber: string | null;
  accountType: string | null;
  accountStatus: string | null;
  balance: number | null;
  dateOpened: string | null;
  dateLastActivity: string | null;
  bureau: string | null;
  negativeReason: string | null;
  accountNotes: string | null;
  creditReportIds: string[];
  // Optional round-aware status populated by n8n diff-and-tag step.
  // Drives the Verified/Updated/Removed/Repaired buckets in admin views.
  roundStatus: string | null;
};

export type Inquiry = {
  id: string;
  inquiryName: string | null;
  creditorName: string | null;
  inquiryDate: string | null;
  bureau: string | null;
  inquiryType: string | null;
  inquiryStatus: string | null;
  inquiryNotes: string | null;
  creditReportIds: string[];
};

export type Violation = {
  id: string;
  violationId: string | null;
  violationType: string | null;
  violationDescription: string | null;
  violatingParty: string | null;
  violationStatus: string | null;
  dateIdentified: string | null;
  statuteReference: string | null;
  violationNotes: string | null;
};

export type PiiIssue = {
  id: string;
  issueDescription: string | null;
  issueType: string | null;
  bureau: string | null;
  issueStatus: string | null;
  issueNotes: string | null;
  creditReportIds: string[];
};

function str(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  return String(v);
}
function num(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
function ids(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => typeof x === "string");
}

export async function getReportsByLead(leadId: string): Promise<CreditReport[]> {
  const records = await getBase()("Credit Reports")
    .select({ sort: [{ field: "Pull Date", direction: "desc" }] })
    .all();

  return records
    .filter(r => (r.get("Lead") as string[] | undefined)?.includes(leadId))
    .map((r) => ({
    id: r.id,
    pullDate: str(r.get("Pull Date")),
    reportSource: str(r.get("Report Source")),
    tuScore: num(r.get("TransUnion Score")),
    exScore: num(r.get("Experian Score")),
    eqScore: num(r.get("Equifax Score")),
    reportStatus: str(r.get("Report Status")),
    reportNotes: str(r.get("Report Notes")),
    leadIds: ids(r.get("Lead")),
    accountIds: ids(r.get("Accounts")),
    piiIssueIds: ids(r.get("Personal Info Issues")),
    inquiryIds: ids(r.get("Inquiries")),
  }));
}

function recordIdFormula(recordIds: string[]): string {
  if (!recordIds.length) return "FALSE()";
  return `OR(${recordIds.map((id) => `RECORD_ID()="${id}"`).join(",")})`;
}

export async function getAccountsByIds(recordIds: string[]): Promise<Account[]> {
  if (!recordIds.length) return [];
  const records = await getBase()("Accounts")
    .select({ filterByFormula: recordIdFormula(recordIds), sort: [{ field: "Account Name", direction: "asc" }] })
    .all();
  return records.map((r) => ({
    id: r.id,
    accountName: str(r.get("Account Name")),
    creditorName: str(r.get("Creditor Name")),
    accountNumber: str(r.get("Account Number")),
    accountType: str(r.get("Account Type")),
    accountStatus: str(r.get("Account Status")),
    balance: num(r.get("Balance")),
    dateOpened: str(r.get("Date Opened")),
    dateLastActivity: str(r.get("Date of Last Activity")),
    bureau: str(r.get("Bureau")),
    negativeReason: str(r.get("Negative Reason")),
    accountNotes: str(r.get("Account Notes")),
    creditReportIds: ids(r.get("Credit Report")),
    roundStatus: str(r.get("Round Status")),
  }));
}

export async function getInquiriesByIds(recordIds: string[]): Promise<Inquiry[]> {
  if (!recordIds.length) return [];
  const records = await getBase()("Inquiries")
    .select({ filterByFormula: recordIdFormula(recordIds), sort: [{ field: "Inquiry Date", direction: "desc" }] })
    .all();
  return records.map((r) => ({
    id: r.id,
    inquiryName: str(r.get("Inquiry Name")),
    creditorName: str(r.get("Creditor Name")),
    inquiryDate: str(r.get("Inquiry Date")),
    bureau: str(r.get("Bureau")),
    inquiryType: str(r.get("Inquiry Type")),
    inquiryStatus: str(r.get("Inquiry Status")),
    inquiryNotes: str(r.get("Inquiry Notes")),
    creditReportIds: ids(r.get("Credit Report")),
  }));
}

export async function getPiiIssuesByIds(recordIds: string[]): Promise<PiiIssue[]> {
  if (!recordIds.length) return [];
  const records = await getBase()("Personal Info Issues")
    .select({ filterByFormula: recordIdFormula(recordIds) })
    .all();
  return records.map((r) => ({
    id: r.id,
    issueDescription: str(r.get("Issue Description")),
    issueType: str(r.get("Issue Type")),
    bureau: str(r.get("Bureau")),
    issueStatus: str(r.get("Issue Status")),
    issueNotes: str(r.get("Issue Notes")),
    creditReportIds: ids(r.get("Credit Report")),
  }));
}

export async function getAllViolations(): Promise<Violation[]> {
  const records = await getBase()("Violations").select().all();
  return records.map((r) => ({
    id: r.id,
    violationId: str(r.get("Violation ID")),
    violationType: str(r.get("Violation Type")),
    violationDescription: str(r.get("Violation Description")),
    violatingParty: str(r.get("Violating Party")),
    violationStatus: str(r.get("Violation Status")),
    dateIdentified: str(r.get("Date Identified")),
    statuteReference: str(r.get("Statute Reference")),
    violationNotes: str(r.get("Violation Notes")),
  }));
}

export async function getViolationsByIds(recordIds: string[]): Promise<Violation[]> {
  if (!recordIds.length) return [];
  const records = await getBase()("Violations")
    .select({ filterByFormula: recordIdFormula(recordIds) })
    .all();
  return records.map((r) => ({
    id: r.id,
    violationId: str(r.get("Violation ID")),
    violationType: str(r.get("Violation Type")),
    violationDescription: str(r.get("Violation Description")),
    violatingParty: str(r.get("Violating Party")),
    violationStatus: str(r.get("Violation Status")),
    dateIdentified: str(r.get("Date Identified")),
    statuteReference: str(r.get("Statute Reference")),
    violationNotes: str(r.get("Violation Notes")),
  }));
}

export type Lead = {
  id: string;
  leadId: string | null;
  leadName: string | null;
  email: string | null;
  phone: string | null;
  leadStatus: string | null;
  // GHL linkage — populated when the GHL sync finds/creates a matching Contact
  ghlContactId: string | null;
};

function leadFromRecord(r: { id: string; get: (f: string) => unknown }): Lead {
  return {
    id: r.id,
    leadId: str(r.get("Lead ID")),
    leadName: str(r.get("Lead Name")),
    email: str(r.get("Email")),
    phone: str(r.get("Phone")),
    leadStatus: str(r.get("Lead Status")),
    ghlContactId: str(r.get("GHL Contact ID")),
  };
}

export async function getLeadByEmail(email: string): Promise<Lead | null> {
  const records = await getBase()("Leads")
    .select({ filterByFormula: `{Email} = "${email}"`, maxRecords: 1 })
    .all();
  if (!records.length) return null;
  return leadFromRecord(records[0]);
}

export async function getLeadById(id: string): Promise<Lead | null> {
  try {
    return leadFromRecord(await getBase()("Leads").find(id));
  } catch {
    return null;
  }
}

export async function createLead(input: {
  name: string;
  email?: string | null;
  phone?: string | null;
  status?: string | null;
  source?: string | null;
  ghlContactId?: string | null;
}): Promise<string> {
  const fields: Record<string, unknown> = {
    "Lead Name": input.name,
    "Lead Status": input.status ?? "New",
  };
  if (input.email)        fields["Email"]            = input.email;
  if (input.phone)        fields["Phone"]            = input.phone;
  if (input.source)       fields["Source"]           = input.source;
  if (input.ghlContactId) fields["GHL Contact ID"]   = input.ghlContactId;

  const created = await getBase()("Leads").create([{ fields: fields as FieldSet }]);
  return created[0].id;
}

export async function updateLead(id: string, fields: Record<string, unknown>): Promise<void> {
  await getBase()("Leads").update([{ id, fields: fields as FieldSet }]);
}

// Maps GHL tag → Airtable Lead Status. First tag we recognize wins.
const TAG_TO_STATUS: Array<[string, string]> = [
  ["client-active",      "Active"],
  ["client-onboarding",  "Onboarding"],
  ["client-completed",   "Completed"],
  ["client-on-hold",     "On Hold"],
  ["lead-hot",           "Hot"],
  ["lead-qualified",     "Qualified"],
  ["lead-converted",     "Converted"],
  ["lead-unqualified",   "Unqualified"],
  ["lead-archived",      "Archived"],
  ["website-lead",       "New"],
];

export function statusFromGhlTags(tags: string[] | undefined): string | null {
  if (!tags?.length) return null;
  const lower = tags.map((t) => t.toLowerCase());
  for (const [tag, status] of TAG_TO_STATUS) {
    if (lower.includes(tag)) return status;
  }
  return null;
}

// Lead Status values that mean a Lead has graduated past intake.
// Anything not in this set is treated as a pre-conversion lead.
const CLIENT_STATUSES = new Set([
  "Active",
  "Onboarding",
  "Service Started",
  "Active Dispute",
  "Completed",
  "On Hold",
  "Ebook Buyer",
]);

export async function getAllLeads(): Promise<Lead[]> {
  const records = await getBase()("Leads")
    .select({ sort: [{ field: "Lead Name", direction: "asc" }] })
    .all();
  return records.map(leadFromRecord);
}

export function isClientStatus(status: string | null): boolean {
  return Boolean(status && CLIENT_STATUSES.has(status));
}

export async function getAllCreditReports(): Promise<CreditReport[]> {
  const records = await getBase()("Credit Reports")
    .select({ sort: [{ field: "Pull Date", direction: "desc" }] })
    .all();
  return records.map((r) => ({
    id: r.id,
    pullDate: str(r.get("Pull Date")),
    reportSource: str(r.get("Report Source")),
    tuScore: num(r.get("TransUnion Score")),
    exScore: num(r.get("Experian Score")),
    eqScore: num(r.get("Equifax Score")),
    reportStatus: str(r.get("Report Status")),
    reportNotes: str(r.get("Report Notes")),
    leadIds: ids(r.get("Lead")),
    accountIds: ids(r.get("Accounts")),
    piiIssueIds: ids(r.get("Personal Info Issues")),
    inquiryIds: ids(r.get("Inquiries")),
  }));
}

export async function getAllPurchases(): Promise<Purchase[]> {
  const records = await getBase()("Purchases")
    .select({ sort: [{ field: "Paid At", direction: "desc" }] })
    .all();
  return records.map((r) => ({
    id: r.id,
    bookIds: ids(r.get("Book")),
    leadIds: ids(r.get("Lead")),
    paidAt: str(r.get("Paid At")),
    stripeSessionId: str(r.get("Stripe Session ID")),
    amountCents: num(r.get("Amount (cents)")),
  }));
}

export async function upsertLeadByEmail(input: {
  email: string;
  name?: string | null;
  phone?: string | null;
}): Promise<{ id: string; isNew: boolean }> {
  const existing = await getLeadByEmail(input.email);
  if (existing) return { id: existing.id, isNew: false };

  const fields: Record<string, unknown> = {
    "Email": input.email,
    "Lead Status": "Ebook Buyer",
  };
  if (input.name)  fields["Lead Name"] = input.name;
  if (input.phone) fields["Phone"]     = input.phone;

  const created = await getBase()("Leads").create([{ fields: fields as FieldSet }]);
  return { id: created[0].id, isNew: true };
}

// ─── BOOKS / PURCHASES ──────────────────────────────────────────────────────

export type Book = {
  id: string;
  slug: string;
  title: string;
  priceCents: number | null;
  r2Key: string | null;
  stripeProductId: string | null;
  stripePaymentLink: string | null;
};

export type Purchase = {
  id: string;
  bookIds: string[];
  leadIds: string[];
  paidAt: string | null;
  stripeSessionId: string | null;
  amountCents: number | null;
};

function bookFromRecord(r: { id: string; get: (f: string) => unknown }): Book {
  return {
    id: r.id,
    slug: str(r.get("Slug")) ?? "",
    title: str(r.get("Title")) ?? "",
    priceCents: num(r.get("Price (cents)")),
    r2Key: str(r.get("R2 Key")),
    stripeProductId: str(r.get("Stripe Product ID")),
    stripePaymentLink: str(r.get("Stripe Payment Link")),
  };
}

export async function getAllBooks(): Promise<Book[]> {
  const records = await getBase()("Books").select().all();
  return records.map(bookFromRecord);
}

export async function getBookBySlug(slug: string): Promise<Book | null> {
  const records = await getBase()("Books")
    .select({ filterByFormula: `{Slug} = "${slug}"`, maxRecords: 1 })
    .all();
  if (!records.length) return null;
  return bookFromRecord(records[0]);
}

export async function getBooksBySlugs(slugs: string[]): Promise<Book[]> {
  if (!slugs.length) return [];
  const formula = `OR(${slugs.map((s) => `{Slug}="${s}"`).join(",")})`;
  const records = await getBase()("Books").select({ filterByFormula: formula }).all();
  return records.map(bookFromRecord);
}

export async function getBooksByIds(recordIds: string[]): Promise<Book[]> {
  if (!recordIds.length) return [];
  const records = await getBase()("Books")
    .select({ filterByFormula: recordIdFormula(recordIds) })
    .all();
  return records.map(bookFromRecord);
}

export async function recordPurchase(input: {
  leadId: string;
  bookId: string;
  paidAt: string;
  stripeSessionId: string;
  amountCents: number;
}): Promise<string> {
  const created = await getBase()("Purchases").create([
    {
      fields: {
        "Lead":              [input.leadId],
        "Book":              [input.bookId],
        "Paid At":           input.paidAt,
        "Stripe Session ID": input.stripeSessionId,
        "Amount (cents)":    input.amountCents,
      } as FieldSet,
    },
  ]);
  return created[0].id;
}

export async function getPurchasesByLead(leadId: string): Promise<Purchase[]> {
  const records = await getBase()("Purchases")
    .select({ sort: [{ field: "Paid At", direction: "desc" }] })
    .all();

  return records
    .filter((r) => (r.get("Lead") as string[] | undefined)?.includes(leadId))
    .map((r) => ({
      id: r.id,
      bookIds: ids(r.get("Book")),
      leadIds: ids(r.get("Lead")),
      paidAt: str(r.get("Paid At")),
      stripeSessionId: str(r.get("Stripe Session ID")),
      amountCents: num(r.get("Amount (cents)")),
    }));
}

export async function purchaseExistsForSession(stripeSessionId: string): Promise<boolean> {
  const records = await getBase()("Purchases")
    .select({
      filterByFormula: `{Stripe Session ID} = "${stripeSessionId}"`,
      maxRecords: 1,
    })
    .all();
  return records.length > 0;
}

function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export async function createCreditReport(data: {
  leadId: string | null;
  pullDate: string;
  reportSource: string;
  tuScore: number | null;
  exScore: number | null;
  eqScore: number | null;
}): Promise<string> {
  const fields: Record<string, unknown> = {
    "Pull Date": data.pullDate,
    "Report Source": data.reportSource,
    "Report Status": "Pending Review",
  };
  if (data.leadId) fields["Lead"] = [data.leadId];
  if (data.tuScore != null) fields["TransUnion Score"] = data.tuScore;
  if (data.exScore != null) fields["Experian Score"] = data.exScore;
  if (data.eqScore != null) fields["Equifax Score"] = data.eqScore;

  const created = await getBase()("Credit Reports").create([{ fields: fields as FieldSet }]);
  return created[0].id;
}

export type AccountInput = {
  accountName: string | null;
  creditorName: string | null;
  accountNumber: string | null;
  accountType: string | null;
  accountStatus: string | null;
  balance: number | null;
  dateOpened: string | null;
  dateLastActivity: string | null;
  bureau: string | null;
  negativeReason: string | null;
  creditReportId: string;
};

export async function createAccounts(accounts: AccountInput[]): Promise<string[]> {
  if (!accounts.length) return [];
  const ids: string[] = [];
  for (const batch of chunk(accounts, 10)) {
    const created = await getBase()("Accounts").create(
      batch.map((a) => ({
        fields: {
          "Account Name": a.accountName ?? "",
          ...(a.creditorName ? { "Creditor Name": a.creditorName } : {}),
          ...(a.accountNumber ? { "Account Number": a.accountNumber } : {}),
          ...(a.accountType ? { "Account Type": a.accountType } : {}),
          ...(a.accountStatus ? { "Account Status": a.accountStatus } : {}),
          ...(a.balance != null ? { "Balance": a.balance } : {}),
          ...(a.dateOpened ? { "Date Opened": a.dateOpened } : {}),
          ...(a.dateLastActivity ? { "Date of Last Activity": a.dateLastActivity } : {}),
          ...(a.bureau ? { "Bureau": a.bureau } : {}),
          ...(a.negativeReason ? { "Negative Reason": a.negativeReason } : {}),
          "Credit Report": [a.creditReportId],
        } as FieldSet,
      }))
    );
    ids.push(...created.map((r) => r.id));
  }
  return ids;
}

export type InquiryInput = {
  inquiryName: string | null;
  creditorName: string | null;
  inquiryDate: string | null;
  bureau: string | null;
  inquiryType: string | null;
  inquiryStatus: string | null;
  creditReportId: string;
};

export async function createInquiries(inquiries: InquiryInput[]): Promise<string[]> {
  if (!inquiries.length) return [];
  const ids: string[] = [];
  for (const batch of chunk(inquiries, 10)) {
    const created = await getBase()("Inquiries").create(
      batch.map((q) => ({
        fields: {
          "Inquiry Name": q.inquiryName ?? "",
          ...(q.creditorName ? { "Creditor Name": q.creditorName } : {}),
          ...(q.inquiryDate ? { "Inquiry Date": q.inquiryDate } : {}),
          ...(q.bureau ? { "Bureau": q.bureau } : {}),
          ...(q.inquiryType ? { "Inquiry Type": q.inquiryType } : {}),
          ...(q.inquiryStatus ? { "Inquiry Status": q.inquiryStatus } : {}),
          "Credit Report": [q.creditReportId],
        } as FieldSet,
      }))
    );
    ids.push(...created.map((r) => r.id));
  }
  return ids;
}
