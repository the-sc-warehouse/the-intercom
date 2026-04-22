export const dynamic = 'force-dynamic';

import { auth } from "@/lib/auth";
import { redirect, notFound } from "next/navigation";
import { getReportsByLead, getLeadByEmail } from "@/lib/airtable";
import Link from "next/link";

export default async function ReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.email) redirect("/login");

  const { id } = await params;
  const lead = await getLeadByEmail(session.user.email);
  if (!lead) redirect("/portal");

  const reports = await getReportsByLead(lead.id);
  const report = reports.find((r) => r.id === id);
  if (!report) notFound();

  redirect(`/portal/report/${id}/visual`);
}
