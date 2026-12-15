"use client";

import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { MarkdownLite, markdownSections } from "@/components/markdown-lite";

const ID = "stock-note-sec";

/** 전체화면 읽기 모드 — 왼쪽 고정 목차(좁은 화면에서는 접힘) */
export function StockNoteReader({
  markdown,
  terms,
  renderChart,
  onClose,
}: {
  markdown: string;
  terms: Map<string, string>;
  renderChart: React.ComponentProps<typeof MarkdownLite>["renderChart"];
  onClose: () => void;
}) {
  const sections = useMemo(() => markdownSections(markdown), [markdown]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const toc = (
    <ul className="space-y-0.5 text-[13px]">
      {sections.map((title, i) => (
        <li key={i}>
          <button
            type="button"
            className="w-full rounded px-2 py-1.5 text-left text-neutral-600 hover:bg-neutral-500/10 dark:text-neutral-400"
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              document.getElementById(`${ID}-${i}`)?.scrollIntoView({ block: "start" });
            }}
          >
            {title}
          </button>
        </li>
      ))}
    </ul>
  );

  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[100] flex flex-col bg-[var(--surface)]">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-2">
        <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">종목 상세정보 · 읽기 모드</span>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-neutral-600 dark:text-neutral-300"
        >
          닫기 (Esc)
        </button>
      </div>
      {sections.length > 0 && (
        <details className="border-b border-[var(--border-subtle)] px-4 py-2 lg:hidden">
          <summary className="cursor-pointer text-xs font-semibold text-neutral-500">목차</summary>
          <div className="max-h-64 overflow-y-auto pt-2">{toc}</div>
        </details>
      )}
      <div className="flex min-h-0 flex-1">
        {sections.length > 0 && (
          <nav className="hidden w-64 shrink-0 overflow-y-auto border-r border-[var(--border-subtle)] p-3 lg:block">{toc}</nav>
        )}
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-5 py-6 pb-24">
            <MarkdownLite
              markdown={markdown}
              terms={terms}
              renderChart={renderChart}
              idPrefix={ID}
              className="!text-[15px] leading-7 !space-y-4 [&_h1]:text-2xl [&_h2]:!text-xl [&_h2]:!pt-6 [&_h3]:!text-base [&_h3]:!pt-2"
            />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
