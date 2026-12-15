"use client";

import { useMemo, type ReactNode } from "react";

export type MarkdownTable = { head: string[]; rows: string[][] };

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInline(text: string, terms?: Map<string, string>): string {
  let out = escapeHtml(text);
  out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*(?![\s*])([^*]+?)(?<!\s)\*(?![*\w])/g, "$1<em>$2</em>");
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer" class="text-sky-600 underline underline-offset-2 dark:text-sky-400">$1</a>',
  );
  return terms?.size ? annotateTerms(out, terms) : out;
}

/** 태그 바깥의 글자에서만 용어를 찾아 말풍선 해설을 붙인다 */
function annotateTerms(html: string, terms: Map<string, string>): string {
  const keys = [...terms.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => {
      const e = escapeHtml(k).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return /^[A-Za-z0-9]+$/.test(k) ? `(?<![A-Za-z0-9])${e}(?![A-Za-z0-9])` : e;
    });
  const re = new RegExp(keys.join("|"), "g");
  return html
    .split(/(<[^>]+>)/)
    .map((part) =>
      part.startsWith("<")
        ? part
        : part.replace(re, (m) => {
            const desc = terms.get(m);
            return desc
              ? `<abbr title="${escapeHtml(desc)}" class="cursor-help underline decoration-dotted decoration-neutral-400 underline-offset-2">${m}</abbr>`
              : m;
          }),
    )
    .join("");
}

/** 표 칸의 호재·악재와 부호 있는 등락 수치 색 (국내 관례: 상승 빨강, 하락 파랑) */
function toneClass(cell: string): string {
  const t = cell.replace(/\*\*/g, "");
  if (/^호재|^\+\d[\d,.]*%?p?$/.test(t)) return "text-red-600 dark:text-red-400";
  if (/^악재|^-\d[\d,.]*%?p?$/.test(t)) return "text-blue-600 dark:text-blue-400";
  return "";
}

type Block =
  | { type: "h3"; text: string }
  | { type: "h2"; text: string }
  | { type: "h1"; text: string }
  | { type: "chart"; name: string }
  | { type: "ol"; items: string[]; start: number }
  | { type: "quote"; text: string }
  | { type: "table"; head: string[]; rows: string[][]; align: ("left" | "center" | "right")[] }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "pre"; text: string }
  | { type: "hr" };

const OL_RE = /^\d+\.\s+/;
const TABLE_SEP_RE = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

function splitRow(line: string): string[] {
  // trim()은 계정과목 들여쓰기에 쓰는 전각 공백까지 지우므로 쓰지 않는다
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.replace(/^[ \t]+|[ \t]+$/g, ""));
}

function isTableStart(lines: string[], i: number): boolean {
  const next = lines[i + 1]?.trim() ?? "";
  return lines[i].includes("|") && next.includes("|") && TABLE_SEP_RE.test(next);
}

function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n/g, "\n")
    .replace(/^[ \t]*<!--\s*CHART:([\w-]+)\s*-->[ \t]*$/gm, "\n@@chart:$1\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n");
  let i = 0;
  let inCode = false;
  let codeBuf: string[] = [];

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      if (inCode) {
        blocks.push({ type: "pre", text: codeBuf.join("\n") });
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      i += 1;
      continue;
    }

    if (inCode) {
      codeBuf.push(line);
      i += 1;
      continue;
    }

    if (line.trim() === "---") {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    if (line.startsWith("@@chart:")) {
      blocks.push({ type: "chart", name: line.slice(8).trim() });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) =>
        c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : "left",
      );
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes("|")) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", head, rows, align });
      continue;
    }

    if (line.startsWith("# ")) {
      blocks.push({ type: "h1", text: line.slice(2).trim() });
      i += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        buf.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: buf.join("\n") });
      continue;
    }

    if (OL_RE.test(line.trim())) {
      const start = parseInt(line.trim(), 10);
      const items: string[] = [];
      while (i < lines.length && OL_RE.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(OL_RE, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items, start });
      continue;
    }

    if (/^#{3,6} /.test(line)) {
      blocks.push({ type: "h3", text: line.replace(/^#+ /, "").trim() });
      i += 1;
      continue;
    }

    if (line.startsWith("## ")) {
      blocks.push({ type: "h2", text: line.slice(3).trim() });
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const para: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].startsWith("#") && !lines[i].startsWith(">") && !/^[-*]\s+/.test(lines[i].trim()) && !OL_RE.test(lines[i].trim()) && !isTableStart(lines, i)) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "p", text: para.join("\n") });
  }

  if (inCode && codeBuf.length) {
    blocks.push({ type: "pre", text: codeBuf.join("\n") });
  }

  return blocks;
}

/** "## " 제목 목록 — MarkdownLite의 idPrefix와 같은 순서라 목차 이동에 쓴다 */
export function markdownSections(markdown: string): string[] {
  return parseMarkdown(markdown).flatMap((b) => (b.type === "h2" ? [b.text.replace(/\*\*/g, "")] : []));
}

/** 문서 안의 '용어 | 뜻' 표를 말풍선 해설 사전으로 만든다 */
export function markdownGlossary(markdown: string): Map<string, string> {
  const terms = new Map<string, string>();
  for (const b of parseMarkdown(markdown)) {
    if (b.type !== "table" || b.head[0] !== "용어") continue;
    for (const [term, desc] of b.rows) {
      if (term && desc && term.length > 1) terms.set(term, desc);
    }
  }
  return terms;
}

export function MarkdownLite({
  markdown,
  className = "",
  idPrefix,
  terms,
  renderChart,
}: {
  markdown: string;
  className?: string;
  idPrefix?: string;
  terms?: Map<string, string>;
  /** <!--CHART:name--> 자리에 그릴 내용. table은 그 앞의 가장 가까운 표 */
  renderChart?: (name: string, table: MarkdownTable | null) => ReactNode;
}) {
  const blocks = useMemo(() => parseMarkdown(markdown || ""), [markdown]);

  if (!markdown?.trim()) {
    return <p className="text-sm text-neutral-400">내용이 없습니다.</p>;
  }

  let section = 0;

  return (
    <article className={`space-y-3 text-sm text-neutral-700 dark:text-neutral-300 ${className}`}>
      {blocks.map((b, idx) => {
        if (b.type === "chart") {
          let table: MarkdownTable | null = null;
          for (let k = idx - 1; k >= 0 && !table; k--) {
            const prev = blocks[k];
            if (prev.type === "table") table = prev;
          }
          return <div key={idx}>{renderChart?.(b.name, table)}</div>;
        }
        if (b.type === "h1") {
          return (
            <h1
              key={idx}
              className="text-lg font-bold text-neutral-900 dark:text-neutral-100"
              dangerouslySetInnerHTML={{ __html: renderInline(b.text, terms) }}
            />
          );
        }
        if (b.type === "ol") {
          return (
            <ol key={idx} start={b.start} className="list-decimal pl-5 space-y-1">
              {b.items.map((item, j) => (
                <li key={j} dangerouslySetInnerHTML={{ __html: renderInline(item, terms) }} />
              ))}
            </ol>
          );
        }
        if (b.type === "quote") {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-[var(--border-subtle)] pl-3 whitespace-pre-wrap text-neutral-500"
              dangerouslySetInnerHTML={{ __html: renderInline(b.text, terms) }}
            />
          );
        }
        if (b.type === "table") {
          const glossary = b.head[0] === "용어";
          return (
            <div key={idx} className="overflow-x-auto">
              <table className="w-full border-collapse text-[0.93em] tabular-nums">
                <thead>
                  <tr>
                    {b.head.map((c, j) => (
                      <th
                        key={j}
                        style={{ textAlign: b.align[j] }}
                        className="border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 font-semibold"
                        dangerouslySetInnerHTML={{ __html: renderInline(c) }}
                      />
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r} className="even:bg-neutral-500/5">
                      {row.map((c, j) => (
                        <td
                          key={j}
                          style={{ textAlign: b.align[j] }}
                          className={`border border-[var(--border-subtle)] px-2.5 py-1.5 align-top ${toneClass(c)}`}
                          dangerouslySetInnerHTML={{ __html: renderInline(c, glossary ? undefined : terms) }}
                        />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (b.type === "h2") {
          return (
            <h2
              key={idx}
              id={idPrefix ? `${idPrefix}-${section++}` : undefined}
              className="scroll-mt-4 text-base font-semibold text-neutral-900 dark:text-neutral-100 pt-2 border-t border-[var(--border-subtle)] first:border-0 first:pt-0"
              dangerouslySetInnerHTML={{ __html: renderInline(b.text, terms) }}
            />
          );
        }
        if (b.type === "h3") {
          return (
            <h3
              key={idx}
              className="text-sm font-semibold text-neutral-800 dark:text-neutral-200"
              dangerouslySetInnerHTML={{ __html: renderInline(b.text, terms) }}
            />
          );
        }
        if (b.type === "ul") {
          return (
            <ul key={idx} className="list-disc pl-5 space-y-1">
              {b.items.map((item, j) => (
                <li
                  key={j}
                  className={/^\[[ xX]\] /.test(item) ? "list-none -ml-5" : undefined}
                  dangerouslySetInnerHTML={{
                    __html: renderInline(item.replace(/^\[ \] /, "☐ ").replace(/^\[[xX]\] /, "☑ "), terms),
                  }}
                />
              ))}
            </ul>
          );
        }
        if (b.type === "pre") {
          return (
            <pre
              key={idx}
              className="overflow-x-auto rounded-md bg-neutral-100 dark:bg-neutral-900 p-3 text-xs font-mono whitespace-pre"
            >
              {b.text}
            </pre>
          );
        }
        if (b.type === "hr") {
          return <hr key={idx} className="border-[var(--border-subtle)]" />;
        }
        return (
          <p
            key={idx}
            className="whitespace-pre-wrap leading-relaxed"
            dangerouslySetInnerHTML={{ __html: renderInline(b.text, terms) }}
          />
        );
      })}
    </article>
  );
}
