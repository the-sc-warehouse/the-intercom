import Airtable from "airtable";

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

export async function getLeadByEmail(email: string) {
  const records = await getBase()("Leads")
    .select({ filterByFormula: `{Email} = "${email}"`, maxRecords: 1 })
    .all();
  if (!records.length) return null;
  const r = records[0];
  return {
    id: r.id,
    leadId: str(r.get("Lead ID")),
    leadName: str(r.get("Lead Name")),
    email: str(r.get("Email")),
    phone: str(r.get("Phone")),
    leadStatus: str(r.get("Lead Status")),
  };
}
