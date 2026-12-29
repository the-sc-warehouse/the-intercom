// Catalog of the 15 Equilance-branded HTML email templates that live on the
// K: drive (lib/email-templates/). These are pasted into GHL as email
// templates / AutoFox campaign steps — this app doesn't send them, it just
// makes them visible and previewable from the admin panel.

import { readFile } from "fs/promises";
import path from "path";

const DEFAULT_DIR = "K:\\Equilance\\lib — References & Research\\email-templates";

export type EmailTemplateSpec = {
  id: string;
  file: string;
  subject: string;
  heading: string;
  trigger: string;
};

export const EMAIL_TEMPLATES: EmailTemplateSpec[] = [
  { id: "01", file: "01_login_credentials.html",       subject: "CR — Login Credentials",               heading: "You're In",                  trigger: "Account created / enrollment complete" },
  { id: "02", file: "02_signup_followup.html",          subject: "CR — Follow Up After 30 Min (Signup)", heading: "Almost There",               trigger: "Started signup, no action within 30 min" },
  { id: "03", file: "03_notarization_link.html",        subject: "CR — Notarization Session Link",       heading: "Notarization Session Ready", trigger: "POA document ready for notarization" },
  { id: "04", file: "04_progress_report.html",          subject: "CR — Progress Report Ready",           heading: "Progress Report Ready",      trigger: "New progress report generated" },
  { id: "05", file: "05_password_reset.html",           subject: "CR — Password Reset",                  heading: "Reset Your Password",        trigger: "Client requests password reset" },
  { id: "06", file: "06_audit_report.html",             subject: "CR — Credit Audit Report Ready",       heading: "Audit Complete",             trigger: "Initial credit audit completed" },
  { id: "07", file: "07_new_invoice.html",              subject: "CR — New Invoice Ready",               heading: "Invoice Ready",               trigger: "New invoice generated" },
  { id: "08", file: "08_update_card.html",              subject: "CR — Update Credit Card on File",      heading: "Update Payment Method",      trigger: "Card declined / expired on subscription" },
  { id: "09", file: "09_credit_monitoring_signup.html", subject: "CR — Credit Monitoring Signup Link",   heading: "Set Up Monitoring",          trigger: "Enrollment — needs tri-bureau report" },
  { id: "10", file: "10_failed_payment.html",           subject: "CR — Failed Payment Reminder",         heading: "Payment Failed",              trigger: "Payment retry fails after initial failure" },
  { id: "11", file: "11_documents_reminder.html",       subject: "CR — Required Documents Reminder",     heading: "Documents Needed",            trigger: "Enrollment incomplete — missing documents" },
  { id: "12", file: "12_monitoring_reminder.html",      subject: "CR — Credit Monitoring Reminder",       heading: "Monitoring Reminder",         trigger: "Monitoring not set up after Template 09" },
  { id: "13", file: "13_mobile_app.html",               subject: "CR — Portal Access",                   heading: "Your Portal Is Live",         trigger: "Onboarding complete" },
  { id: "14", file: "14_quick_email.html",              subject: "CR — Quick Email Template",             heading: "Hi {{contact.first_name}}",   trigger: "Manual one-off send" },
  { id: "15", file: "15_default_autofox.html",          subject: "CR — Default AutoFox Template",        heading: "Hi {{contact.first_name}}",   trigger: "Placeholder / blank slate" },
];

export async function readTemplateHtml(file: string): Promise<string | null> {
  // Callers must only pass a `file` value taken from EMAIL_TEMPLATES above —
  // never raw user/URL input — since this joins straight into a filesystem path.
  const dir = process.env.EMAIL_TEMPLATES_DIR || DEFAULT_DIR;
  try {
    return await readFile(path.join(dir, file), "utf8");
  } catch (err) {
    console.error(`[email-templates] failed to read ${file}:`, err);
    return null;
  }
}
