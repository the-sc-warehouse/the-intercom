// Reads Claude's persistent memory notes about this business so the founder
// can see them from the admin panel instead of hunting through the filesystem.
// MEMORY_DIR points at the memory folder on this machine — read-only, local
// filesystem only. There's no "session ID" stored in these files; the
// frontmatter only ever has name/description/metadata.type, so that's all we
// can show.

import { readdir, readFile, stat } from "fs/promises";
import path from "path";

const DEFAULT_DIR =
  "C:\\Users\\default.DESKTOP-8OAU66K\\.claude\\projects\\C--Users-default-DESKTOP-8OAU66K\\memory";

export type MemoryNote = {
  slug: string;
  file: string;
  name: string;
  description: string;
  type: string;
  modified: Date | null;
  bodyHtml: string;
};

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inlineMd(s: string, knownSlugs: Set<string>): string {
  let out = escapeHtml(s);
  out = out.replace(/\[\[([^\]]+)\]\]/g, (_m, name: string) =>
    knownSlugs.has(name)
      ? `<a href="#mem-${name}" class="wiki-link">[[${name}]]</a>`
      : `<span class="wiki-link">[[${name}]]</span>`
  );
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text: string, href: string) => {
    const slug = href.replace(/\.md$/, "");
    return knownSlugs.has(slug) ? `<a href="#mem-${slug}">${text}</a>` : `<span class="md-link-dead">${text}</span>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return out;
}

function mdToHtml(body: string, knownSlugs: Set<string>): string {
  const parts: string[] = [];
  let listBuf: string[] = [];
  let paraBuf: string[] = [];
  const flushList = () => {
    if (listBuf.length) {
      parts.push(`<ul class="mem-list">${listBuf.map((li) => `<li>${inlineMd(li, knownSlugs)}</li>`).join("")}</ul>`);
      listBuf = [];
    }
  };
  const flushPara = () => {
    if (paraBuf.length) {
      parts.push(`<p>${paraBuf.map((l) => inlineMd(l, knownSlugs)).join(" ")}</p>`);
      paraBuf = [];
    }
  };
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) { flushList(); flushPara(); continue; }
    const bullet = line.match(/^[-*]\s+(.*)$/);
    if (bullet) { flushPara(); listBuf.push(bullet[1]); continue; }
    flushList();
    paraBuf.push(line);
  }
  flushList();
  flushPara();
  return parts.join("\n");
}

function parseFrontmatter(raw: string): { name: string; description: string; type: string; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { name: "", description: "", type: "", body: raw };
  const [, fm, body] = match;
  const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const description = fm.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const type = fm.match(/^\s*type:\s*(.+)$/m)?.[1]?.trim() ?? "";
  return { name, description, type, body: body.trim() };
}

export async function listMemories(): Promise<MemoryNote[]> {
  const dir = process.env.MEMORY_DIR || DEFAULT_DIR;
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".md") && f !== "MEMORY.md");
  } catch (err) {
    console.error("[memory] failed to read dir:", err);
    return [];
  }

  const slugs = new Set(files.map((f) => f.replace(/\.md$/, "")));

  const notes = await Promise.all(
    files.map(async (file): Promise<MemoryNote> => {
      const full = path.join(dir, file);
      const slug = file.replace(/\.md$/, "");
      try {
        const [raw, stats] = await Promise.all([readFile(full, "utf8"), stat(full)]);
        const { name, description, type, body } = parseFrontmatter(raw);
        return {
          slug,
          file,
          name: name || slug,
          description,
          type,
          modified: stats.mtime,
          bodyHtml: mdToHtml(body, slugs),
        };
      } catch (err) {
        console.error(`[memory] failed to read ${file}:`, err);
        return { slug, file, name: slug, description: "", type: "", modified: null, bodyHtml: "" };
      }
    })
  );

  return notes.sort((a, b) => (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0));
}
