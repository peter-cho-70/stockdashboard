"use client";

import { useEffect, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";

/** 작은 (?) 아이콘 — 마우스를 올리거나(데스크톱) 탭(모바일)하면 설명 말풍선이 뜬다. */
export function HelpTip({
  children, width = 260, align = "left",
}: { children: React.ReactNode; width?: number; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex align-middle"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label="설명 보기" onClick={() => setOpen((v) => !v)}
        className="ml-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200">
        <CircleHelp size={13} />
      </button>
      {open && (
        <span role="tooltip" style={{ width }}
          className={`absolute top-full z-50 mt-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--background)] p-2.5 text-left text-[11px] font-normal leading-relaxed text-neutral-700 shadow-lg dark:text-neutral-200 ${
            align === "right" ? "right-0" : "left-0"
          }`}>
          {children}
        </span>
      )}
    </span>
  );
}
