"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api } from "@/lib/api";

/** 가림 모드 버튼 + 안내 띠. 켜면 보유·거래·재정 값이 가짜 데이터로 바뀐다. */
export function PrivacyToggle() {
  const [status, setStatus] = useState<{ enabled: boolean; pin_required: boolean } | null>(null);
  const [pin, setPin] = useState<string | null>(null); // null이면 입력창 닫힘
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.getPrivacy().then(setStatus).catch(() => {});
    // 다른 탭에서 모드를 바꿨으면 응답 헤더를 보고 api.ts가 새로고침한다
    const check = () => document.visibilityState === "visible" && api.health().catch(() => {});
    document.addEventListener("visibilitychange", check);
    const timer = setInterval(check, 15000);
    return () => {
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, []);

  async function change(enabled: boolean) {
    if (!enabled && status?.pin_required && pin === null) {
      setPin("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.setPrivacy(enabled, pin ?? undefined);
      window.location.reload(); // 화면에 남은 이전 데이터를 모두 버린다
    } catch (e) {
      setError(e instanceof Error ? e.message : "전환 실패");
      setBusy(false);
    }
  }

  if (!status) return null;
  const on = status.enabled;

  return (
    <div className="flex items-center gap-2">
      {on && (
        <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          더미 데이터 표시 중 · 여기서 바꾼 내용은 저장되지 않음
        </span>
      )}
      {pin !== null && (
        <input
          type="password"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && change(false)}
          placeholder="PIN"
          className="w-20 rounded-md border border-[var(--border-subtle)] bg-transparent px-2 py-1 text-xs"
        />
      )}
      {error && <span className="text-xs text-red-500">{error}</span>}
      <button
        type="button"
        onClick={() => change(!on)}
        disabled={busy}
        aria-pressed={on}
        title={on ? "실제 데이터로 돌아가기" : "보유수량·거래·재정 정보를 가짜 데이터로 표시"}
        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300"
      >
        {on ? <Eye size={14} /> : <EyeOff size={14} />}
        {busy ? "전환 중…" : on ? "실제 데이터 보기" : "내 정보 가리기"}
      </button>
    </div>
  );
}
