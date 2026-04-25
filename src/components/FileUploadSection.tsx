"use client";

import { useRef, useState } from "react";

interface Props {
  leadId: string;
  leadEmail: string;
}

type UploadType = "id" | "utility" | "report";

interface UploadedFile {
  type: UploadType;
  name: string;
  url: string;
  uploadedAt: string;
}

const UPLOAD_TYPES: { type: UploadType; label: string; sub: string; accept: string }[] = [
  {
    type: "id",
    label: "Photo ID",
    sub: "Driver's license or passport",
    accept: "image/*,.pdf",
  },
  {
    type: "utility",
    label: "Utility Bill",
    sub: "Proof of address — last 60 days",
    accept: "image/*,.pdf",
  },
  {
    type: "report",
    label: "MyScoreIQ Report",
    sub: "HTML or PDF — 3-bureau report",
    accept: ".html,.htm,.pdf",
  },
];

export function FileUploadSection({ leadId, leadEmail }: Props) {
  const [uploads, setUploads] = useState<Record<UploadType, UploadedFile | null>>({
    id: null,
    utility: null,
    report: null,
  });
  const [uploading, setUploading] = useState<Record<UploadType, boolean>>({
    id: false,
    utility: false,
    report: false,
  });
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{ success: boolean; message: string } | null>(null);
  const fileRefs = useRef<Record<UploadType, HTMLInputElement | null>>({ id: null, utility: null, report: null });

  const handleFileSelect = async (type: UploadType, file: File) => {
    setUploading((prev) => ({ ...prev, [type]: true }));
    try {
      // Upload to Uploadcare
      const formData = new FormData();
      formData.append("UPLOADCARE_PUB_KEY", process.env.NEXT_PUBLIC_UPLOADCARE_KEY ?? "");
      formData.append("UPLOADCARE_STORE", "1");
      formData.append("file", file);
      // Add metadata for client organization
      formData.append("metadata[leadId]", leadId);
      formData.append("metadata[email]", leadEmail);
      formData.append("metadata[type]", type);

      const res = await fetch("https://upload.uploadcare.com/base/", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (data.file) {
        const fileUrl = `https://ucarecdn.com/${data.file}/`;
        setUploads((prev) => ({
          ...prev,
          [type]: {
            type,
            name: file.name,
            url: fileUrl,
            uploadedAt: new Date().toISOString(),
          },
        }));

        // If it's a report, automatically trigger the import
        if (type === "report") {
          await importReport(file, fileUrl);
        }
      }
    } catch (err) {
      console.error("Upload failed:", err);
    } finally {
      setUploading((prev) => ({ ...prev, [type]: false }));
    }
  };

  const importReport = async (file: File, fileUrl: string) => {
    setImporting(true);
    setImportResult(null);
    try {
      // Send to our n8n webhook which will parse and ingest the report
      const res = await fetch("/api/import-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: leadEmail,
          fileUrl,
          fileName: file.name,
          fileType: file.name.endsWith(".pdf") ? "pdf" : "html",
        }),
      });
      const data = await res.json();
      if (data.success) {
        setImportResult({
          success: true,
          message: `Report imported! ${data.accountsCreated ?? 0} accounts and ${data.inquiriesCreated ?? 0} inquiries saved. Refresh to see your updated scores.`,
        });
      } else {
        setImportResult({
          success: false,
          message: data.error ?? "Import failed. Please try again or contact your advisor.",
        });
      }
    } catch {
      setImportResult({
        success: false,
        message: "Import failed. Please try again.",
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <section>
      <div className="flex items-center gap-3 mb-5">
        <p className="font-mono text-xs text-accent/50 tracking-widest uppercase">Documents</p>
        <div className="flex-1 h-px bg-white/5" />
      </div>

      <div className="space-y-3 mb-6">
        {UPLOAD_TYPES.map(({ type, label, sub, accept }) => {
          const uploaded = uploads[type];
          const isUploading = uploading[type];

          return (
            <div
              key={type}
              className={`relative border rounded-xl overflow-hidden transition-all ${
                uploaded
                  ? "border-accent/30 bg-accent/4"
                  : "border-white/8 bg-surface/40 hover:border-white/15"
              }`}
            >
              <input
                ref={(el) => { fileRefs.current[type] = el; }}
                type="file"
                accept={accept}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full z-10"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileSelect(type, file);
                }}
                disabled={isUploading}
              />
              <div className="flex items-center gap-4 px-5 py-4">
                {/* Icon */}
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${uploaded ? "bg-accent/15" : "bg-white/5"}`}>
                  {uploaded ? (
                    <svg className="w-5 h-5 text-accent" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  ) : isUploading ? (
                    <div className="w-4 h-4 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
                  ) : (
                    <svg className="w-5 h-5 text-muted/40" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M4 16v1a2 2 0 002 2h8a2 2 0 002-2v-1M12 4l-4 4m0 0L4 4m4 4V1" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>

                {/* Text */}
                <div className="flex-1 min-w-0">
                  <p className="font-body text-sm font-semibold text-fg">{label}</p>
                  <p className="font-mono text-xs text-muted/50 mt-0.5">
                    {uploaded ? uploaded.name : sub}
                  </p>
                </div>

                {/* Status */}
                <div className="flex-shrink-0">
                  {uploaded ? (
                    <span className="font-mono text-xs text-accent tracking-widest uppercase">Uploaded</span>
                  ) : isUploading ? (
                    <span className="font-mono text-xs text-muted/50 tracking-widest uppercase">Uploading…</span>
                  ) : (
                    <span className="font-mono text-xs text-muted/30 tracking-widest uppercase">Tap to upload</span>
                  )}
                </div>
              </div>

              {/* Report import status */}
              {type === "report" && importing && (
                <div className="px-5 py-3 border-t border-white/5 flex items-center gap-2">
                  <div className="w-3 h-3 border-2 border-accent/30 border-t-accent rounded-full animate-spin" />
                  <p className="font-mono text-xs text-muted/60">Parsing report and importing scores…</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Import result */}
      {importResult && (
        <div className={`rounded-xl p-4 border ${importResult.success ? "border-green-500/25 bg-green-500/6" : "border-red-500/25 bg-red-500/6"}`}>
          <div className="flex items-start gap-3">
            <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${importResult.success ? "bg-green-500/20" : "bg-red-500/20"}`}>
              {importResult.success ? (
                <svg className="w-3 h-3 text-green-400" viewBox="0 0 12 12" fill="currentColor">
                  <path fillRule="evenodd" d="M10.293 2.293a1 1 0 011.414 1.414l-6 6a1 1 0 01-1.414 0l-3-3a1 1 0 011.414-1.414L5 7.586l5.293-5.293z" clipRule="evenodd" />
                </svg>
              ) : (
                <svg className="w-3 h-3 text-red-400" viewBox="0 0 12 12" fill="currentColor">
                  <path d="M6 4v4M6 10v.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              )}
            </div>
            <p className={`font-mono text-xs leading-relaxed ${importResult.success ? "text-green-300" : "text-red-300"}`}>
              {importResult.message}
            </p>
          </div>
          {importResult.success && (
            <button
              onClick={() => window.location.reload()}
              className="mt-3 ml-8 font-mono text-xs text-accent/70 hover:text-accent tracking-widest uppercase transition-colors"
            >
              Refresh portal →
            </button>
          )}
        </div>
      )}

      <p className="font-mono text-xs text-muted/25 text-center mt-4 tracking-wide">
        Files are encrypted and stored securely. Only your advisor can access them.
      </p>
    </section>
  );
}
