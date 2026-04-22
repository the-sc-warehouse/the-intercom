import { NextRequest, NextResponse } from "next/server";
import {
  getLeadByEmail,
  createCreditReport,
  createAccounts,
  createInquiries,
  type AccountInput,
  type InquiryInput,
} from "@/lib/airtable";

type RawAccount = {
  account_name?: string;
  creditor_name?: string;
  account_number?: string;
  account_type?: string;
  account_status?: string;
  balance?: number | null;
  date_opened?: string;
  date_last_activity?: string;
  bureaus?: string[];
  negative_reason?: string;
};

type RawInquiry = {
  inquiry_name?: string;
  creditor_name?: string;
  inquiry_date?: string;
  bureau?: string;
  inquiry_type?: string;
  inquiry_status?: string;
};

type IngestBody = {
  email: string;
  pull_date: string;
  report_source?: string;
  tu_score?: number | null;
  ex_score?: number | null;
  eq_score?: number | null;
  accounts?: RawAccount[];
  inquiries?: RawInquiry[];
};

export async function POST(req: NextRequest) {
  const key = req.headers.get("x-internal-key");
  if (!key || key !== process.env.INTERNAL_API_KEY) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: IngestBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body.email || !body.pull_date) {
    return NextResponse.json({ error: "email and pull_date are required" }, { status: 400 });
  }

  try {
  const lead = await getLeadByEmail(body.email);

  const reportId = await createCreditReport({
    leadId: lead?.id ?? null,
    pullDate: body.pull_date,
    reportSource: body.report_source ?? "MyScoreIQ",
    tuScore: body.tu_score ?? null,
    exScore: body.ex_score ?? null,
    eqScore: body.eq_score ?? null,
  });

  // Expand accounts by bureau (one Airtable row per bureau per account)
  const accountInputs: AccountInput[] = [];
  for (const a of body.accounts ?? []) {
    const bureaus = a.bureaus?.length ? a.bureaus : [null];
    for (const bureau of bureaus) {
      accountInputs.push({
        accountName: a.account_name ?? null,
        creditorName: a.creditor_name ?? null,
        accountNumber: a.account_number ?? null,
        accountType: a.account_type ?? null,
        accountStatus: a.account_status ?? null,
        balance: a.balance ?? null,
        dateOpened: a.date_opened ?? null,
        dateLastActivity: a.date_last_activity ?? null,
        bureau: bureau,
        negativeReason: a.negative_reason ?? null,
        creditReportId: reportId,
      });
    }
  }

  const inquiryInputs: InquiryInput[] = (body.inquiries ?? []).map((q) => ({
    inquiryName: q.inquiry_name ?? null,
    creditorName: q.creditor_name ?? null,
    inquiryDate: q.inquiry_date ?? null,
    bureau: q.bureau ?? null,
    inquiryType: q.inquiry_type ?? null,
    inquiryStatus: q.inquiry_status ?? null,
    creditReportId: reportId,
  }));

  const [accountIds, inquiryIds] = await Promise.all([
    createAccounts(accountInputs),
    createInquiries(inquiryInputs),
  ]);

  return NextResponse.json({
    success: true,
    reportId,
    leadFound: !!lead,
    accountsCreated: accountIds.length,
    inquiriesCreated: inquiryIds.length,
  });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[ingest-report]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
