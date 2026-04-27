"use client";

import { useState } from "react";

export function BookDownloadButton({ slug }: { slug: string }) {
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/books/${slug}/url`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { url } = (await res.json()) as { url: string };
      window.location.href = url;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Download failed");
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        onClick={handleClick}
        disabled={loading}
        className="inline-flex items-center justify-center gap-2 rounded-md bg-[#c8f135] px-4 py-2 text-sm font-bold text-[#0a0a0a] transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {loading ? "Preparing..." : "Download PDF"}
      </button>
      {err ? <span className="text-xs text-red-400">{err}</span> : null}
    </div>
  );
}
