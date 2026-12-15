"use client";

import { useEffect, useState } from "react";
import { HelpTip } from "@/components/help-tip";
import { api, type PaperPreview, type PaperSimSummary } from "@/lib/api";

export const fmt = (n: number) => Math.round(n).toLocaleString("ko-KR");
export const pct = (n: number | null | undefined, d = 2) =>
  n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;
export const won = (n: number | null | undefined) =>
  n == null ? "—" : `${n >= 0 ? "+" : "-"}${fmt(Math.abs(n))}원`;
export const tone = (n: number | null | undefined) =>
  n == null || n === 0 ? "" : n > 0 ? "text-red-500" : "text-blue-500"; // 한국식: 상승=빨강


export const REASON_CLS: Record<string, string> = {
  stop_loss: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
  take_profit: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
  discover: "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300",
  reinvest: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  manual: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
};


// ─── 매수/매도 모달 — 열면 실시간 현재가를 불러오고, 수량에 따라 비용·기존 보유와의 관계를 자동 계산 ───
export interface TradeTarget {
  side: "BUY" | "SELL";
  symbol: string;
  name: string;
  defaultQty: number;
  maxQty?: number;
  upsidePct?: number;
  tags?: string[]; // 종목 발굴 근거
  hint?: string;
}

export function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 py-0.5 ${strong ? "font-semibold" : ""}`}>
      <span className="text-neutral-500">{label}</span>
      <span className="text-right tabular-nums">{children}</span>
    </div>
  );
}

export function TradeModal({
  target, simId, onDone, onClose,
}: { target: TradeTarget; simId: number; onDone: (s: PaperSimSummary) => void; onClose: () => void }) {
  const [symbol, setSymbol] = useState(target.symbol);
  const [qty, setQty] = useState(target.defaultQty ? String(target.defaultQty) : "");
  const [price, setPrice] = useState("");
  const [pv, setPv] = useState<PaperPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0); // 새로고침
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const sell = target.side === "SELL";
  const q = Number(qty) || 0;
  const p = Number(price) || 0;
  const validSymbol = /^\d{6}$/.test(symbol.trim());

  useEffect(() => {
    if (!validSymbol) { setPv(null); return; }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      api.getPaperQuote(simId, { symbol: symbol.trim(), side: target.side, qty: q || undefined, price: p || undefined })
        .then((r) => { if (!cancelled) setPv(r); })
        .catch((e) => { if (!cancelled) setPv({ symbol, name: "", side: target.side, qty: q, error: e instanceof Error ? e.message : "조회 실패", can_execute: false }); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [simId, symbol, validSymbol, target.side, q, p, tick]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = { symbol: symbol.trim(), qty: q, price: p || undefined };
      const res = sell
        ? await api.sellPaper(simId, body)
        : await api.buyPaper(simId, { ...body, name: pv?.name || target.name || undefined, upside_pct: target.upsidePct, tags: target.tags });
      onDone(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "주문 실패");
    } finally {
      setBusy(false);
    }
  };

  const bd = pv?.breakdown;
  const before = pv?.position_before;
  const after = pv?.position_after;
  const real = pv?.real_holding;
  const name = pv?.name || target.name;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-md space-y-3 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-5 text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold">
          <span className={sell ? "text-blue-500" : "text-red-500"}>{sell ? "모의 매도" : "모의 매수"}</span>
          {" "}{name || "종목 직접 입력"}
          {validSymbol && <span className="ml-1 text-xs font-normal text-neutral-400">{symbol}</span>}
        </h2>
        {target.hint && <p className="text-xs text-neutral-500">{target.hint}</p>}

        {!target.symbol && (
          <label className="block text-xs">
            종목코드 (6자리)
            <input value={symbol} onChange={(e) => setSymbol(e.target.value)} maxLength={6} inputMode="numeric"
              className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
          </label>
        )}

        {/* 현재가 */}
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3">
          <div className="flex items-center justify-between text-[11px] text-neutral-500">
            <span>현재가 {loading && "· 조회 중…"}</span>
            <button type="button" onClick={() => setTick((v) => v + 1)} className="text-blue-500 hover:underline">새로고침</button>
          </div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">
              {pv?.market_price ? fmt(pv.market_price) : pv?.fill_price ? fmt(pv.fill_price) : "—"}
            </span>
            <span className="text-xs text-neutral-500">원</span>
            {pv?.price_source && (
              <span className={`rounded px-1.5 py-0.5 text-[10px] ${pv.price_source === "KIS 실시간"
                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"}`}>
                {pv.price_source}
              </span>
            )}
          </div>
          {pv?.fill_price != null && (
            <div className="mt-1 text-[11px] text-neutral-500">
              예상 체결가 <b className="text-inherit">{fmt(pv.fill_price)}원</b>
              {" "}(호가단위 {pv.tick}원{!p && pv.slippage_pct ? ` · 슬리피지 ${sell ? "−" : "+"}${pv.slippage_pct}%` : ""})
              {pv.price_adjusted && <span className="ml-1 text-amber-600">입력 가격을 호가단위로 보정했습니다</span>}
            </div>
          )}
          {pv?.price_source && pv.price_source !== "KIS 실시간" && pv.price_source !== "직접 입력" && (
            <div className="mt-1 text-[10px] text-amber-600">실시간 시세를 못 가져와 마지막 저장 시세를 사용 중입니다 (KIS 미설정/장 마감).</div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs">
            수량{target.maxQty ? ` (보유 ${fmt(target.maxQty)}주)` : ""}
            <input value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric"
              className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
          </label>
          <label className="block text-xs">
            가격 (원, 비우면 자동)
            <input value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric"
              placeholder={pv?.fill_price ? fmt(pv.fill_price) : "자동"}
              className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
          </label>
        </div>
        {sell && target.maxQty ? (
          <div className="flex gap-1.5">
            {[25, 50, 100].map((r) => (
              <button key={r} type="button" onClick={() => setQty(String(Math.max(1, Math.ceil((target.maxQty ?? 0) * r / 100))))}
                className="rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px]">{r === 100 ? "전량" : `${r}%`}</button>
            ))}
          </div>
        ) : null}

        {/* 비용 계산 */}
        {bd && q > 0 && (
          <div className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
            <div className="mb-1 font-medium">
              거래 비용
              <HelpTip width={280}>
                한국투자증권 기준 계산입니다. 수수료율 {pv?.fee_rate_pct}% (모의투자 설정에서 변경), 매도 시 증권거래세+농어촌특별세 0.20%(2026년 기준, ETF는 면제). 원 미만 절사.
              </HelpTip>
            </div>
            <Row label="거래대금">{fmt(bd.amount)}원</Row>
            <Row label={`수수료 (${pv?.fee_rate_pct}%)`}>{fmt(bd.fee)}원</Row>
            {sell && <Row label={pv?.is_etf ? "거래세 (ETF 면제)" : "증권거래세·농특세 (0.20%)"}>{fmt(bd.tax)}원</Row>}
            <Row label={sell ? "실수령액" : "총 소요금액"} strong>{fmt(sell ? bd.net ?? 0 : bd.total ?? 0)}원</Row>
            {sell && pv?.est_realized_pnl != null && (
              <Row label="예상 실현손익">
                <span className={tone(pv.est_realized_pnl)}>{pct(pv.est_realized_pnl_pct)} ({won(pv.est_realized_pnl)})</span>
              </Row>
            )}
          </div>
        )}

        {/* 기존 보유와의 관계 */}
        {pv && q > 0 && after && before && (
          <div className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
            <div className="mb-1 font-medium">
              매매 후 보유 변화
              <HelpTip width={280}>
                수량을 바꾸면 자동으로 다시 계산됩니다. “기존(실제) 보유”는 내 실제 계좌의 현재 수량이고, 차이는 모의 보유 − 실제 보유입니다.
              </HelpTip>
            </div>
            <Row label="모의 보유 수량">{fmt(before.qty)}주 → <b>{fmt(after.qty)}주</b></Row>
            <Row label="모의 평단">
              {before.avg_price ? fmt(before.avg_price) : "—"} → <b>{after.avg_price ? fmt(after.avg_price) : "—"}원</b>
            </Row>
            <Row label="평가금액 / 손익">
              {fmt(after.value)}원
              {after.profit_rate != null && <span className={`ml-1 ${tone(after.profit_rate)}`}>{pct(after.profit_rate)} ({won(after.profit_amount)})</span>}
            </Row>
            <Row label="기존(실제) 보유">{real && real.qty > 0 ? `${fmt(real.qty)}주 · 평단 ${real.avg_price ? fmt(real.avg_price) : "—"}원` : "없음"}</Row>
            <Row label="실제 대비 차이" strong>
              <span className={tone(pv.real_qty_diff)}>{(pv.real_qty_diff ?? 0) > 0 ? "+" : ""}{fmt(pv.real_qty_diff ?? 0)}주</span>
            </Row>
            <Row label="모의 현금">{fmt(pv.cash_before ?? 0)}원 → <b>{fmt(pv.cash_after ?? 0)}원</b></Row>
          </div>
        )}

        {pv?.error && <div className="text-xs text-red-500">{pv.error}</div>}
        {err && <div className="text-xs text-red-500">{err}</div>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md px-3 py-1.5 text-xs text-neutral-500">취소</button>
          <button onClick={submit} disabled={busy || q <= 0 || !pv?.can_execute}
            className={`rounded-md px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 ${sell ? "bg-blue-600" : "bg-red-600"}`}>
            {busy ? "처리 중…" : sell ? "매도 실행" : "매수 실행"}
          </button>
        </div>
      </div>
    </div>
  );
}

