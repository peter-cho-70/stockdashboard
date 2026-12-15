"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FlaskConical, Play, Plus, Trash2, Square, Bell } from "lucide-react";
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { HelpTip } from "@/components/help-tip";
import { REASON_CLS, TradeModal, fmt, pct, tone, won, type TradeTarget } from "@/components/paper/paper-ui";
import {
  api,
  type PaperDiscoverItem,
  type PaperDiscoverResponse,
  type PaperThemeItem,
  type PaperThemeResponse,
  type PaperSearchResponse,
  type PaperComparison,
  type PaperPreview,
  type PaperConfig,
  type PaperSimListItem,
  type PaperSimSummary,
} from "@/lib/api";

type Position = PaperSimSummary["positions"][number];

/** 수익률 옆에 이익·손실액을 같이 보여준다 */
function RateWithAmount({ rate, amount, d = 2 }: { rate: number | null | undefined; amount: number | null | undefined; d?: number }) {
  return (
    <span className={tone(rate ?? amount)}>
      {pct(rate, d)} <span className="text-[0.8em]">({won(amount)})</span>
    </span>
  );
}

function Card({ label, children, sub, tip }: { label: string; children: React.ReactNode; sub?: string; tip?: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3">
      <div className="text-[11px] text-neutral-500">{label}{tip && <HelpTip>{tip}</HelpTip>}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{children}</div>
      {sub && <div className="mt-0.5 text-[11px] text-neutral-500">{sub}</div>}
    </div>
  );
}

const FIELDS: { key: keyof PaperConfig; label: string; unit: string }[] = [
  { key: "stop_loss_pct", label: "손절 기준 (평단 대비 -)", unit: "%" },
  { key: "stop_loss_ratio", label: "손절 시 권장 매도 비율", unit: "%" },
  { key: "take_profit_pct", label: "익절 기준 (+)", unit: "%" },
  { key: "take_profit_ratio", label: "익절 시 권장 매도 비율", unit: "%" },
  { key: "min_upside_pct", label: "재투자 후보 최소 상승여력", unit: "%" },
  { key: "max_new_positions", label: "현금 분할 매수 종목 수", unit: "개" },
  { key: "max_position_pct", label: "종목당 최대 비중", unit: "%" },
  { key: "cooldown_days", label: "손절 종목 후보 제외 기간", unit: "일" },
];

const HELP: Record<string, React.ReactNode> = {
  stop_loss_pct: "내 평균 매수가보다 이만큼 떨어지면 해당 종목에 “손절 기준 도달” 표시가 뜹니다. 자동으로 팔지 않고, 판단은 직접 합니다.",
  stop_loss_ratio: "손절 표시가 떴을 때 [매도] 버튼이 기본으로 채워 주는 수량 비율입니다. 100%면 전량입니다. 수량은 직접 바꿀 수 있습니다.",
  take_profit_pct: "평균 매수가(부분 익절 후엔 직전 익절가)보다 이만큼 오르면 “익절 기준 도달” 표시가 뜹니다.",
  take_profit_ratio: "익절 표시가 떴을 때 [매도] 버튼이 기본으로 채워 주는 수량 비율입니다. 일부만 팔면 나머지는 더 오를 때를 노리고, 이후 손절선은 본전으로 올라갑니다(아래 옵션).",
  min_upside_pct: "재투자 후보의 최소 상승여력입니다. 상승여력 = 증권사 목표가 평균 ÷ 현재가 − 1. 매도 의견 리포트는 제외합니다. 종목 상세에서 수집된 목표가만 사용합니다.",
  max_new_positions: "후보 [매수] 버튼의 권장 수량을 계산할 때 현재 모의 현금을 몇 종목에 나눠 쓸지입니다.",
  max_position_pct: "후보 1종목에 권장하는 최대 금액을 총자산(현금+보유종목) 대비 %로 제한합니다. 쏠림을 막는 기준입니다.",
  cooldown_days: "손절한 종목은 이 기간 동안 재투자 후보에서 뺍니다. 떨어지는 종목을 곧바로 다시 사는 습관을 막습니다.",
  slippage_pct: "매매 가격을 직접 입력하지 않으면 현재가에 이 비율만큼 불리하게(매수는 비싸게, 매도는 싸게) 체결한 것으로 계산합니다. 호가 차이·체결 지연 보정이며 0.1%가 무난합니다.",
  fee_rate_pct: "매매수수료율입니다. 기본 0.0140527%는 한국투자증권 다이렉트(비대면) 계좌의 KRX 온라인 요율입니다. 영업점 개설 계좌라면 약 0.15%(0.147% + 유관기관 0.0036%)로 바꾸세요. 매도 시에는 증권거래세·농특세 0.20%(2026년, ETF 면제)가 자동으로 추가됩니다.",
  extra_cash: "보유 종목과 별개로 가상의 현금을 더해 시작합니다. 보유 유지 비교군에도 같은 현금이 그대로 들어가므로 비교가 공정합니다.",
};

function Guide({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-5 text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">모의투자 사용 가이드</h2>
          <button onClick={onClose} className="text-xs text-neutral-500">닫기</button>
        </div>
        <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-300">
          <section>
            <h3 className="mb-1 text-sm font-semibold text-inherit">1. 규칙은 “신호 표시”입니다</h3>
            <p>처음 정한 손절·익절 기준은 자동 매매에 쓰이지 않습니다. 기준에 들어온 종목에 <b>손절 기준 도달 / 익절 기준 도달</b> 배지와 권장 수량이 표시되고,
              팔지 말지는 직접 [매도] 버튼으로 결정합니다. 신호를 무시하고 보유하면 그 결과가 “보유 유지”와 같은 방향으로 쌓입니다.</p>
          </section>
          <section>
            <h3 className="mb-1 text-sm font-semibold text-inherit">2. 매도 → 현금 → 재투자</h3>
            <p>매도 대금(세금·수수료 차감)은 모의 현금이 됩니다. <b>종목 발굴</b> 목록(상승여력·관심종목·AI 신호·수급 근거)에서 마음에 드는 종목의 [매수]를 눌러 재투자하거나, <b>종목 추가</b>로 이름·코드를 검색해 원하는 종목을 직접 담으세요.
              현금이 부족하면 매수되지 않습니다.</p>
          </section>
          <section>
            <h3 className="mb-1 text-sm font-semibold text-inherit">3. 체결 가격과 비용 (한국투자증권 기준)</h3>
            <ul className="list-disc space-y-1 pl-5">
              <li>[매수]·[매도]를 누르면 <b>현재가를 불러옵니다</b>. KIS가 연결돼 있으면 실시간 시세, 아니면 마지막 저장 시세(출처 배지로 구분)입니다.</li>
              <li>가격을 비우면 현재가에 슬리피지(기본 0.1%)를 불리하게 적용하고 <b>호가단위</b>에 맞춰 체결가를 정합니다 (매수는 올림, 매도는 내림). 직접 입력한 가격도 호가단위로 보정됩니다.</li>
              <li>수수료는 매수·매도 모두 거래대금 × 수수료율(기본 0.0140527%, 한투 다이렉트 계좌), 매도 시 증권거래세·농특세 0.20%가 추가됩니다 (2026년 기준, ETF는 면제). 원 미만 절사.</li>
              <li>수량을 바꾸면 비용, 매매 후 보유 수량·평단, 기존(실제) 보유와의 수량 차이가 자동 계산됩니다.</li>
            </ul>
          </section>
          <section>
            <h3 className="mb-1 text-sm font-semibold text-inherit">4. 결과 읽는 법</h3>
            <ul className="list-disc space-y-1 pl-5">
              <li><b>모의 방식</b>: 내가 모의로 사고판 결과의 총자산(보유종목+현금) 수익률과 손익 금액</li>
              <li><b>보유 유지</b>: 시작 시점 그대로 한 번도 안 팔았다면의 수익률 (비교 기준선)</li>
              <li><b>상세보기</b>: 종목별로 실제 보유·시작 시 보유·모의 보유를 수량으로 비교하고 모의 매매 내역을 보여줍니다</li>
              <li><b>판단 품질</b>: 신호를 따라 판 매매가 이후 어떻게 됐는지(손절 후 더 떨어졌나, 익절 후 더 올랐나)</li>
              <li>매매 내역의 “수동”은 신호가 없는 상태에서 직접 한 매매입니다.</li>
            </ul>
          </section>
          <p className="text-neutral-500">현재가는 장 마감 동기화 뒤 자동 갱신되고, [지금 평가]로 즉시 갱신할 수 있습니다. 신호도 이때 최신 가격으로 다시 계산됩니다.</p>
        </div>
      </div>
    </div>
  );
}

// ─── 상세보기 — 모의 보유 vs 기존(실제) 보유를 수량으로 비교 ───
function DetailModal({
  simId, rows, focus, onClose,
}: { simId: number; rows: PaperComparison[]; focus: string | null; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(focus);
  const diffCls = (n: number) => (n > 0 ? "text-red-500" : n < 0 ? "text-blue-500" : "text-neutral-400");
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[88vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-5 text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">모의 보유 vs 기존(실제) 보유 — 상세</h2>
          <button onClick={onClose} className="text-xs text-neutral-500">닫기</button>
        </div>
        <p className="mb-3 text-xs text-neutral-500">
          <b>실제 보유</b>는 내 계좌(앱 동기화)의 현재 수량, <b>시작 시 보유</b>는 모의투자를 만든 날의 수량입니다.
          <b> 차이</b> = 모의 − 실제 (음수면 모의에서 더 팔았다는 뜻). 행을 누르면 그 종목의 모의 매매 내역이 펼쳐집니다.
        </p>
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface)] text-neutral-500">
              <tr>
                {["종목", "실제 보유", "시작 시 보유", "모의 보유", "차이", "모의 매수/매도", "평단 (실제 / 모의)", "평가금액 (실제 / 모의)"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <FragmentRow key={r.symbol} simId={simId} r={r} open={open === r.symbol}
                  toggle={() => setOpen(open === r.symbol ? null : r.symbol)} diffCls={diffCls} />
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="px-2 py-3 text-center text-neutral-500">표시할 종목이 없습니다.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function FragmentRow({
  simId, r, open, toggle, diffCls,
}: { simId: number; r: PaperComparison; open: boolean; toggle: () => void; diffCls: (n: number) => string }) {
  return (
    <>
      <tr onClick={toggle} className={`cursor-pointer border-t border-[var(--border-subtle)] hover:bg-[var(--surface)] ${open ? "bg-[var(--surface)]" : ""}`}>
        <td className="px-2 py-1.5">{r.name} <span className="text-neutral-400">{r.symbol}</span>
          <Link href={`/portfolio/paper/${simId}/${r.symbol}`} onClick={(e) => e.stopPropagation()}
            className="ml-1.5 text-blue-500 hover:underline">종목 상세 →</Link>
        </td>
        <td className="px-2 py-1.5 tabular-nums">{fmt(r.real_qty)}주</td>
        <td className="px-2 py-1.5 tabular-nums text-neutral-500">{fmt(r.start_qty)}주</td>
        <td className="px-2 py-1.5 tabular-nums font-medium">{fmt(r.sim_qty)}주</td>
        <td className={`px-2 py-1.5 tabular-nums font-semibold ${diffCls(r.qty_diff)}`}>
          {r.qty_diff > 0 ? "+" : ""}{fmt(r.qty_diff)}주
        </td>
        <td className="px-2 py-1.5 tabular-nums">
          <span className="text-red-500">+{fmt(r.bought_qty)}</span> / <span className="text-blue-500">−{fmt(r.sold_qty)}</span>
        </td>
        <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
          {r.real_avg_price ? fmt(r.real_avg_price) : "—"} / {r.sim_avg_price ? fmt(r.sim_avg_price) : "—"}
        </td>
        <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
          {r.real_value != null ? fmt(r.real_value) : "—"} / {r.sim_value != null ? fmt(r.sim_value) : "—"}
        </td>
      </tr>
      {open && (
        <tr className="border-t border-[var(--border-subtle)] bg-[var(--surface)]/60">
          <td colSpan={8} className="px-3 py-2">
            {r.trades.length === 0 ? (
              <span className="text-neutral-500">이 종목의 모의 매매 내역이 없습니다 (시작 시 보유 그대로).</span>
            ) : (
              <table className="w-full text-[11px]">
                <thead className="text-neutral-500">
                  <tr>{["일자", "구분", "수량", "체결가", "수수료", "세금", "실현손익"].map((h) => (
                    <th key={h} className="py-0.5 pr-3 text-left font-medium">{h}</th>))}</tr>
                </thead>
                <tbody>
                  {r.trades.map((t) => (
                    <tr key={t.id}>
                      <td className="py-0.5 pr-3">{t.traded_at}</td>
                      <td className="py-0.5 pr-3">{t.reason_label} {t.side === "BUY" ? "매수" : "매도"}</td>
                      <td className="py-0.5 pr-3 tabular-nums">{fmt(t.qty)}</td>
                      <td className="py-0.5 pr-3 tabular-nums">{fmt(t.price)}</td>
                      <td className="py-0.5 pr-3 tabular-nums">{fmt(t.fee)}</td>
                      <td className="py-0.5 pr-3 tabular-nums">{fmt(t.tax)}</td>
                      <td className={`py-0.5 tabular-nums ${tone(t.pnl)}`}>{t.pnl == null ? "—" : won(t.pnl)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function CreateForm({
  defaults, onCreated, onCancel, onGuide,
}: { defaults: PaperConfig; onCreated: (s: PaperSimSummary) => void; onCancel: () => void; onGuide: () => void }) {
  const [cfg, setCfg] = useState<PaperConfig>(defaults);
  const [name, setName] = useState("");
  const [cash, setCash] = useState("0");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      onCreated(await api.createPaperSim({ name: name || undefined, extra_cash: Number(cash) || 0, config: cfg }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "생성 실패");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-4">
      <p className="text-xs text-neutral-500">
        지금 보유 중인 국내 종목(내 평단 기준)으로 시작합니다. 아래 기준은 <b>자동 매매가 아니라 신호 표시용</b>이며,
        매수·매도는 직접 버튼으로 합니다. 같은 종목을 그대로 둔 경우(보유 유지)와 수익률을 계속 비교합니다.
        <button type="button" onClick={onGuide} className="ml-2 text-blue-500 hover:underline">사용 가이드</button>
      </p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <label className="col-span-2 text-xs">
          이름
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 손절 -7% / 익절 +15%"
            className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
        </label>
        <label className="col-span-2 text-xs">
          추가 가상 현금 (원)
          <HelpTip>{HELP.extra_cash}</HelpTip>
          <input value={cash} onChange={(e) => setCash(e.target.value)} inputMode="numeric"
            className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
        </label>
        {FIELDS.map((f) => (
          <label key={f.key} className="text-xs">
            {f.label} ({f.unit})
            {HELP[f.key] && <HelpTip>{HELP[f.key]}</HelpTip>}
            <input type="number" value={cfg[f.key] as number}
              onChange={(e) => setCfg({ ...cfg, [f.key]: Number(e.target.value) })}
              className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
          </label>
        ))}
        <label className="text-xs">
          슬리피지 (%)
          <HelpTip>{HELP.slippage_pct}</HelpTip>
          <input type="number" step="0.05" value={cfg.slippage_pct}
            onChange={(e) => setCfg({ ...cfg, slippage_pct: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
        </label>
        <label className="text-xs">
          수수료율 (%)
          <HelpTip>{HELP.fee_rate_pct}</HelpTip>
          <input type="number" step="0.0001" value={cfg.fee_rate_pct}
            onChange={(e) => setCfg({ ...cfg, fee_rate_pct: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1.5" />
        </label>
      </div>
      <div className="flex gap-4 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={cfg.reinvest} onChange={(e) => setCfg({ ...cfg, reinvest: e.target.checked })} />
          상승여력 큰 종목을 재투자 후보로 표시
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={cfg.breakeven_after_tp}
            onChange={(e) => setCfg({ ...cfg, breakeven_after_tp: e.target.checked })} />
          부분 익절 후 손절 기준을 본전으로 상향
        </label>
      </div>
      {err && <div className="text-xs text-red-500">{err}</div>}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="rounded-md px-3 py-1.5 text-xs text-neutral-500">취소</button>
        <button onClick={submit} disabled={busy}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900">
          {busy ? "시작 중…" : "모의투자 시작"}
        </button>
      </div>
    </div>
  );
}

function SignalBadge({ p }: { p: Position }) {
  if (p.signal === "stop_loss")
    return <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${REASON_CLS.stop_loss}`}>
      {p.stop_is_breakeven ? "본전 이탈" : "손절 기준 도달"}</span>;
  if (p.signal === "take_profit")
    return <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${REASON_CLS.take_profit}`}>익절 기준 도달</span>;
  return null;
}

// ─── 종목 검색 (이름·코드로 모의 포트폴리오에 새 종목 추가) ───
function SearchModal({
  simId, held, onPick, onClose,
}: { simId: number; held: Set<string>; onPick: (r: { symbol: string; name: string }) => void; onClose: () => void }) {
  void simId;
  const [q, setQ] = useState("");
  const [res, setRes] = useState<PaperSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!q.trim()) { setRes(null); return; }
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      api.searchPaperStocks(q.trim())
        .then((r) => { if (!cancelled) setRes(r); })
        .catch(() => { if (!cancelled) setRes({ results: [], krx_ready: true }); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  // 전체 종목 목록 준비 중이면 몇 초 뒤 자동 재검색
  useEffect(() => {
    if (!res || res.krx_ready || !q.trim()) return;
    const t = setTimeout(() => api.searchPaperStocks(q.trim()).then(setRes).catch(() => {}), 4000);
    return () => clearTimeout(t);
  }, [res, q]);

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/40 p-4 pt-24" onClick={onClose}>
      <div className="w-full max-w-md space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--background)] p-5 text-sm shadow-xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">
            종목 추가
            <HelpTip width={280}>종목명(일부) 또는 6자리 코드로 찾습니다. 보유·관심종목이 먼저 나오고, 전체 상장 종목은 처음 한 번 목록을 준비하느라 몇 초 걸릴 수 있습니다. 고르면 현재가를 불러오는 매수 창이 열립니다.</HelpTip>
          </h2>
          <button onClick={onClose} className="text-xs text-neutral-500">닫기</button>
        </div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="종목명 또는 코드 (예: 삼성전자, 005930)"
          className="w-full rounded border border-[var(--border-subtle)] bg-transparent px-2.5 py-2 text-sm" />
        <div className="max-h-72 overflow-y-auto rounded-lg border border-[var(--border-subtle)]">
          {!q.trim() ? (
            <div className="p-3 text-xs text-neutral-500">검색어를 입력하세요.</div>
          ) : loading && !res ? (
            <div className="p-3 text-xs text-neutral-500">검색 중…</div>
          ) : res && res.results.length > 0 ? (
            res.results.map((r) => (
              <button key={r.symbol} onClick={() => onPick(r)}
                className="flex w-full items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-left last:border-0 hover:bg-[var(--surface)]">
                <span>{r.name} <span className="text-xs text-neutral-400">{r.symbol}</span></span>
                <span className="text-[10px] text-neutral-500">{held.has(r.symbol) ? "모의 보유중" : r.source}</span>
              </button>
            ))
          ) : (
            <div className="p-3 text-xs text-neutral-500">
              {res && !res.krx_ready ? "전체 종목 목록을 준비 중입니다… 잠시 후 자동으로 다시 검색합니다." : "검색 결과가 없습니다. 6자리 종목코드로 직접 입력해 보세요."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── 종목 발굴 ───
const SOURCE_TABS: { id: string; label: string; tip: string }[] = [
  { id: "all", label: "전체", tip: "모든 근거를 합친 점수순입니다." },
  { id: "upside", label: "상승여력", tip: "증권사 목표가 평균 대비 상승여력이 설정 기준 이상인 종목" },
  { id: "watch", label: "관심종목", tip: "내 관심종목. 매수 희망가에 도달했으면 가점" },
  { id: "signal", label: "AI 신호", tip: "AI 인텔리전스(영상·뉴스 분석)에서 최근 14일간 긍정으로 언급된 종목. 부정 신호가 있으면 감점과 경고 표시" },
  { id: "flow", label: "수급", tip: "외국인·기관 순매수 상위 종목 (네이버 금융 기준)" },
  { id: "hot", label: "급등·거래량", tip: "당일 급등·거래량 상위. 이미 오른 뒤라 추격매수 위험이 커서 가점이 작습니다." },
];

function DiscoverPanel({
  simId, cfg, refreshKey, onBuy,
}: { simId: number; cfg: PaperConfig; refreshKey: number; onBuy: (c: PaperDiscoverItem) => void }) {
  const [source, setSource] = useState("all");
  const [data, setData] = useState<PaperDiscoverResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback((refresh = false) => {
    setData(null);
    setErr(null);
    api.getPaperDiscover(simId, source, refresh).then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : "발굴 조회 실패"));
  }, [simId, source]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const tagCls = (k: string) =>
    k === "good" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
      : k === "warn" ? "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
        : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300";

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          종목 발굴
          <HelpTip width={320}>
            여러 데이터(증권사 목표가, 관심종목, AI 신호, 외국인·기관 수급, 급등·거래량)를 모아 점수순으로 보여줍니다. 점수는 정렬용 참고값이며 매수 추천이 아닙니다.
            보유 중이거나 최근 손절한 종목은 빠집니다. 권장 수량은 모의 현금을 {cfg.max_new_positions}종목에 나누고 종목당 최대 {cfg.max_position_pct}% 이내로 계산한 값입니다.
          </HelpTip>
        </h3>
        <button onClick={() => load(true)} className="text-[11px] text-blue-500 hover:underline">
          새로고침{data ? ` (${data.updated_at} 기준)` : ""}
        </button>
      </div>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {SOURCE_TABS.map((t) => (
          <button key={t.id} onClick={() => setSource(t.id)} title={t.tip}
            className={`rounded-full border px-2.5 py-0.5 text-[11px] ${source === t.id
              ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
              : "border-[var(--border-subtle)]"}`}>
            {t.label}{t.id !== "all" && data ? ` ${data.counts[t.id] ?? 0}` : ""}
          </button>
        ))}
      </div>
      {data?.notes?.map((n) => (
        <div key={n} className="mb-2 rounded border border-amber-300/60 bg-amber-50/50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-900/10 dark:text-amber-300">{n}</div>
      ))}
      <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
        <table className="w-full text-xs">
          <thead className="bg-[var(--surface)] text-neutral-500">
            <tr>
              {["종목", "현재가", "발굴 근거", "상승여력", "점수", "권장 수량", ""].map((h, i) => (
                <th key={i} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {err ? (
              <tr><td colSpan={7} className="px-2 py-3 text-center text-red-500">{err}</td></tr>
            ) : data == null ? (
              <tr><td colSpan={7} className="px-2 py-3 text-center text-neutral-500">후보를 모으는 중… (처음엔 몇 초 걸립니다)</td></tr>
            ) : data.items.length === 0 ? (
              <tr><td colSpan={7} className="px-2 py-3 text-center text-neutral-500">
                이 조건의 후보가 없습니다. 관심종목을 추가하거나 종목 상세에서 증권사 목표가를 수집하면 후보가 늘어납니다.
              </td></tr>
            ) : data.items.map((c) => (
              <tr key={c.symbol} className="border-t border-[var(--border-subtle)] align-top">
                <td className="px-2 py-1.5">
                  {c.name} <span className="text-neutral-400">{c.symbol}</span>
                  <Link href={`/chart?symbol=${c.symbol}`} className="ml-1 text-[10px] text-blue-500 hover:underline">차트</Link>
                </td>
                <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
                  {fmt(c.price)}
                  {c.change_pct != null && <div className={`text-[10px] ${tone(c.change_pct)}`}>{pct(c.change_pct, 1)}</div>}
                </td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-wrap gap-1">
                    {c.tags.map((t, i) => (
                      <span key={i} className={`rounded px-1.5 py-0.5 text-[10px] ${tagCls(t.kind)}`}>{t.label}</span>
                    ))}
                  </div>
                </td>
                <td className="px-2 py-1.5 tabular-nums">
                  {c.upside_pct != null
                    ? <><span className={tone(c.upside_pct)}>{pct(c.upside_pct, 1)}</span>
                      <div className="text-[10px] text-neutral-400">목표가 {c.avg_target ? fmt(c.avg_target) : "—"} ({c.target_count}건)</div></>
                    : <span className="text-neutral-400">—</span>}
                </td>
                <td className="px-2 py-1.5 tabular-nums font-medium">{c.score.toFixed(1)}</td>
                <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
                  {c.suggested_qty ? `${fmt(c.suggested_qty)}주` : <span className="text-neutral-400">현금 부족</span>}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <button onClick={() => onBuy(c)} className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white">매수</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const THEME_EXAMPLES = ["HBM", "전력설비", "원전", "2차전지", "방산", "금리 인하"];
const DIR_CLS: Record<string, string> = {
  benefit: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  risk: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  mixed: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300",
};
const DIR_LABEL: Record<string, string> = { benefit: "수혜", risk: "피해 우려", mixed: "혼재" };

function ThemePanel({ simId, onBuy }: { simId: number; onBuy: (c: PaperThemeItem, theme: string) => void }) {
  const [input, setInput] = useState("");
  const [data, setData] = useState<PaperThemeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = (theme: string, refresh = false) => {
    const t = theme.trim();
    if (t.length < 2) return;
    setInput(t);
    setLoading(true);
    setErr(null);
    api.getPaperThemeDiscover(simId, t, refresh).then(setData)
      .catch((e) => { setData(null); setErr(e instanceof Error ? e.message : "테마 발굴 실패"); })
      .finally(() => setLoading(false));
  };

  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">
        테마 발굴
        <HelpTip width={320}>
          주제(산업·이슈·정책 등)를 입력하면 최근 뉴스를 AI가 분석해 주가 변동이 예상되는 종목을 수혜/피해로 나눠 보여줍니다.
          뉴스에 근거한 AI 추정이며 이미 반영된 재료일 수 있습니다. 매수 추천이 아니니 근거 기사를 확인하세요. 같은 주제는 30분간 캐시됩니다.
        </HelpTip>
      </h3>
      <form onSubmit={(e) => { e.preventDefault(); run(input); }} className="mb-2 flex gap-1.5">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="주제 입력 (예: HBM, 전력설비, 금리 인하)"
          className="min-w-0 flex-1 rounded border border-[var(--border-subtle)] bg-transparent px-2 py-1 text-xs" maxLength={40} />
        <button disabled={loading || input.trim().length < 2}
          className="rounded bg-neutral-900 px-3 py-1 text-xs text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900">
          {loading ? "분석 중…" : "발굴"}
        </button>
      </form>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {THEME_EXAMPLES.map((t) => (
          <button key={t} onClick={() => run(t)} className="rounded-full border border-[var(--border-subtle)] px-2.5 py-0.5 text-[11px]">{t}</button>
        ))}
      </div>
      {err && <div className="mb-2 rounded border border-red-300/60 px-2.5 py-1.5 text-[11px] text-red-500">{err}</div>}
      {data && (
        <>
          <div className="mb-2 flex items-center justify-between text-[11px] text-neutral-500">
            <span>{data.summary || data.theme} · 기사 {data.article_count}건 분석</span>
            <button onClick={() => run(data.theme, true)} className="text-blue-500 hover:underline">다시 분석 ({data.updated_at} 기준)</button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
            <table className="w-full text-xs">
              <thead className="bg-[var(--surface)] text-neutral-500">
                <tr>{["종목", "현재가", "전망", "근거", "권장 수량", ""].map((h, i) => (
                  <th key={i} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>))}</tr>
              </thead>
              <tbody>
                {data.items.length === 0 ? (
                  <tr><td colSpan={6} className="px-2 py-3 text-center text-neutral-500">이 주제로 확인된 종목이 없습니다.</td></tr>
                ) : data.items.map((c) => (
                  <tr key={c.symbol} className="border-t border-[var(--border-subtle)] align-top">
                    <td className="px-2 py-1.5">
                      {c.name} <span className="text-neutral-400">{c.symbol}</span>
                      <Link href={`/chart?symbol=${c.symbol}`} className="ml-1 text-[10px] text-blue-500 hover:underline">차트</Link>
                      {c.held && <span className="ml-1 text-[10px] text-neutral-400">보유중</span>}
                      {c.cooling && <span className="ml-1 text-[10px] text-amber-600">손절 쿨다운</span>}
                    </td>
                    <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">{fmt(c.price)}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] ${DIR_CLS[c.direction]}`}>{DIR_LABEL[c.direction]}</span>
                      <div className="mt-0.5 text-[10px] text-neutral-400">확신 {"●".repeat(c.confidence)}{"○".repeat(5 - c.confidence)}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      {c.reason}
                      {c.article && (
                        <a href={c.article.url} target="_blank" rel="noreferrer" title={c.article.title}
                          className="ml-1 text-[10px] text-blue-500 hover:underline">기사</a>
                      )}
                    </td>
                    <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
                      {c.suggested_qty ? `${fmt(c.suggested_qty)}주` : <span className="text-neutral-400">현금 부족</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <button onClick={() => onBuy(c, data.theme)} disabled={c.held}
                        className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white disabled:opacity-40">매수</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function SimDetail({
  sim, onChange, onDeleted,
}: { sim: PaperSimSummary; onChange: (s: PaperSimSummary) => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [trade, setTrade] = useState<TradeTarget | null>(null);
  const [detail, setDetail] = useState<{ focus: string | null } | null>(null);
  const [searching, setSearching] = useState(false);
  const active = sim.status === "active";
  const win = sim.diff_amount > 0;

  const act = async (fn: () => Promise<PaperSimSummary | { summary: PaperSimSummary }>) => {
    setBusy(true);
    try {
      const r = await fn();
      onChange("summary" in r ? r.summary : r);
    } catch (e) {
      alert(e instanceof Error ? e.message : "실패");
    } finally {
      setBusy(false);
    }
  };

  const st = sim.stats;
  const stopN = sim.positions.filter((p) => p.signal === "stop_loss").length;
  const tpN = sim.positions.filter((p) => p.signal === "take_profit").length;
  const verdict =
    sim.diff_pct == null ? "" :
    win
      ? `내가 한 모의 매매가 보유 유지보다 ${pct(sim.diff_pct)}p (${won(sim.diff_amount)}) 앞서고 있습니다.`
      : sim.diff_amount === 0
        ? "아직 두 방식의 차이가 없습니다."
        : `보유 유지가 모의 매매보다 ${pct(Math.abs(sim.diff_pct), 2)}p (${won(Math.abs(sim.diff_amount))}) 앞서고 있습니다.`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{sim.name}</h2>
          <div className="text-[11px] text-neutral-500">
            시작 {sim.started_at} · 손절 기준 -{sim.config.stop_loss_pct}% · 익절 기준 +{sim.config.take_profit_pct}% ·
            재투자 후보 {sim.config.reinvest ? `상승여력 ≥ ${sim.config.min_upside_pct}%` : "표시 안 함"} · 슬리피지 {sim.config.slippage_pct}%
            {sim.status === "closed" && " · 종료됨"}
          </div>
        </div>
        <div className="flex gap-1.5">
          {active && (
            <>
              <button disabled={busy} onClick={() => act(() => api.runPaperSim(sim.id))}
                className="flex items-center gap-1 rounded-md bg-neutral-900 px-2.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900">
                <Play size={12} /> 지금 평가
              </button>
              <button disabled={busy} onClick={() => confirm("이 모의투자를 종료할까요? 기록은 유지됩니다.") && act(() => api.closePaperSim(sim.id))}
                className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs">
                <Square size={12} /> 종료
              </button>
            </>
          )}
          <button disabled={busy}
            onClick={async () => {
              if (!confirm("이 모의투자와 모든 기록을 삭제할까요?")) return;
              await api.deletePaperSim(sim.id);
              onDeleted();
            }}
            className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs text-red-500">
            <Trash2 size={12} /> 삭제
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card label="모의 방식 수익률" tip="내가 모의로 사고판 결과의 총자산(보유종목+현금) 수익률과 손익 금액입니다."
          sub={`평가 ${fmt(sim.sim_value)}원 (현금 ${fmt(sim.cash)})`}>
          <RateWithAmount rate={sim.sim_return_pct} amount={sim.sim_profit_amount} />
        </Card>
        <Card label="보유 유지 수익률" tip="같은 종목을 시작 시점 그대로 한 번도 사고팔지 않았을 때의 수익률과 손익 금액입니다. 비교의 기준선입니다."
          sub={`평가 ${fmt(sim.hold_value)}원`}>
          <RateWithAmount rate={sim.hold_return_pct} amount={sim.hold_profit_amount} />
        </Card>
        <Card label="차이 (모의 − 보유)" tip="모의 수익률에서 보유 유지 수익률을 뺀 값(%p)과 금액 차이입니다. 양수면 내 모의 매매가 유리합니다. 세금·수수료·슬리피지가 반영돼 있습니다.">
          <RateWithAmount rate={sim.diff_pct} amount={sim.diff_amount} />
        </Card>
        <Card label="실현손익 / 승률" sub={`매도 ${st.sell_count}건 · 승률 ${st.win_rate == null ? "—" : st.win_rate + "%"}`}>
          <span className={tone(st.realized_pnl)}>{won(st.realized_pnl)}</span>
        </Card>
      </div>
      {verdict && <p className="text-sm">{verdict}</p>}
      <p className="text-[11px] text-neutral-500">
        시작 평가금액 {fmt(sim.start_value)}원 기준 · {sim.last_eval_date}까지 평가 반영
      </p>

      {(stopN > 0 || tpN > 0) && active && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300/70 bg-amber-50/60 p-3 text-xs dark:border-amber-800 dark:bg-amber-900/10">
          <Bell size={14} className="mt-0.5 shrink-0 text-amber-600" />
          <div>
            기준에 들어온 종목이 있습니다 —
            {stopN > 0 && <b className="ml-1 text-blue-600">손절 기준 {stopN}종목</b>}
            {tpN > 0 && <b className="ml-1 text-red-600">익절 기준 {tpN}종목</b>}
            <div className="mt-0.5 text-neutral-500">자동으로 팔리지 않습니다. 아래 보유 종목에서 [매도]로 직접 결정하세요.</div>
          </div>
        </div>
      )}

      {sim.curve.length >= 2 ? (
        <div className="h-64 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sim.curve}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis dataKey="date" tick={{ fontSize: 10 }} />
              <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10 }} width={70}
                tickFormatter={(v) => `${Math.round(v / 10000).toLocaleString()}만`} />
              <Tooltip formatter={(v) => `${fmt(Number(v))}원`} />
              <Legend />
              <Line type="monotone" dataKey="sim" name="모의(내 매매)" stroke="#ef4444" dot={false} strokeWidth={2} />
              <Line type="monotone" dataKey="hold" name="보유 유지" stroke="#737373" dot={false} strokeWidth={2} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-xs text-neutral-500">
          비교 차트는 이틀 이상의 평가 기록이 쌓이면 표시됩니다. (장 마감 후 자동 평가 / “지금 평가”로 수동 갱신)
        </div>
      )}

      {/* 보유 종목 + 매도/매수 버튼 */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            모의 보유 종목
            <HelpTip width={300}>
              수익률 옆 괄호는 평가손익 금액입니다. 손절·익절 기준에 들어온 종목에는 배지와 권장 매도 수량이 표시됩니다.
              [매도]·[추가매수] 버튼으로 직접 주문하세요. 신호가 없는 상태의 매도는 “수동” 매매로 기록됩니다.
            </HelpTip>
          </h3>
          <div className="flex gap-1.5">
            <button onClick={() => setDetail({ focus: null })}
              className="rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px]">기존 주식과 비교 (상세)</button>
            {active && (
              <button onClick={() => setSearching(true)}
                className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11px]">
                <Plus size={11} /> 종목 추가
              </button>
            )}
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface)] text-neutral-500">
              <tr>
                {["종목", "수량", "평단", "현재가", "수익률 (손익)", "평가금액", "신호", ""].map((h, i) => (
                  <th key={i} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sim.positions.map((p) => (
                <tr key={p.symbol} className={`border-t border-[var(--border-subtle)] ${
                  p.signal === "stop_loss" ? "bg-blue-50/60 dark:bg-blue-900/10"
                    : p.signal === "take_profit" ? "bg-red-50/60 dark:bg-red-900/10" : ""}`}>
                  <td className="px-2 py-1.5">
                    {p.name} <span className="text-neutral-400">{p.symbol}</span>
                    {p.origin !== "holding" && (
                      <span className={`ml-1 rounded px-1 py-0.5 text-[10px] ${REASON_CLS[p.origin]}`}>
                        {p.origin === "reinvest" ? "재투자" : p.origin === "discover" ? "발굴" : "신규"}
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">
                    {fmt(p.qty)}
                    {(() => {
                      const c = sim.comparison.find((x) => x.symbol === p.symbol);
                      return c && c.real_qty > 0 ? <div className="text-[10px] text-neutral-400">실제 {fmt(c.real_qty)}주</div> : null;
                    })()}
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(p.avg_price)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(p.current_price)}</td>
                  <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
                    <RateWithAmount rate={p.profit_rate} amount={p.profit_amount} />
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(p.value)}</td>
                  <td className="px-2 py-1.5">
                    <SignalBadge p={p} />
                    {p.signal && p.suggested_qty != null && (
                      <div className="mt-0.5 text-[10px] text-neutral-500">권장 {fmt(p.suggested_qty)}주</div>
                    )}
                    {!p.signal && (
                      <div className="text-[10px] text-neutral-400">
                        손절 {fmt(p.stop_price)}{p.stop_is_breakeven ? "(본전)" : ""} · 익절 {fmt(p.tp_price)}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap text-right">
                    {active && (
                      <div className="flex justify-end gap-1">
                        <Link href={`/portfolio/paper/${sim.id}/${p.symbol}`}
                          className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[11px]">상세</Link>
                        <button onClick={() => setTrade({
                          side: "BUY", symbol: p.symbol, name: p.name, defaultQty: 0,
                          hint: `추가 매수하면 평단이 가중평균으로 바뀝니다. 현재 평단 ${fmt(p.avg_price)}원`,
                        })} className="rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white">매수</button>
                        <button onClick={() => setTrade({
                          side: "SELL", symbol: p.symbol, name: p.name, maxQty: p.qty,
                          defaultQty: p.suggested_qty ?? p.qty,
                          hint: p.signal ? `${p.signal === "stop_loss" ? "손절" : "익절"} 기준 도달 — 권장 수량이 채워져 있습니다.` : "신호가 없는 매도는 “수동” 매매로 기록됩니다.",
                        })} className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white">매도</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {sim.positions.length === 0 && (
                <tr><td colSpan={8} className="px-2 py-3 text-center text-neutral-500">보유 종목 없음 (전량 현금)</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {active && (
        <DiscoverPanel simId={sim.id} cfg={sim.config} refreshKey={sim.trades.length}
          onBuy={(c) => setTrade({
            side: "BUY", symbol: c.symbol, name: c.name, defaultQty: c.suggested_qty,
            upsidePct: c.upside_pct != null && c.sources.includes("upside") ? c.upside_pct : undefined,
            tags: c.tags.filter((t) => t.kind !== "warn").map((t) => t.label),
            hint: `발굴 근거: ${c.tags.map((t) => t.label).join(" · ")}`,
          })} />
      )}

      {active && (
        <ThemePanel simId={sim.id}
          onBuy={(c, theme) => setTrade({
            side: "BUY", symbol: c.symbol, name: c.name, defaultQty: c.suggested_qty,
            tags: [`테마: ${theme}`],
            hint: `테마 발굴(${theme}): ${c.reason}`,
          })} />
      )}

      <div>
        <h3 className="mb-2 text-sm font-semibold">
          판단 품질
          <HelpTip width={300}>
            신호를 따라 매매했을 때 사후 점검 지표입니다. 손절 후 가격이 더 떨어졌다면 잘 끊은 것이고, 반등했다면 손절 기준이 너무 타이트했을 수 있습니다.
            익절 후 가격이 계속 올랐다면 익절이 이르다는 신호입니다. 표본(건수)이 적으면 우연일 수 있습니다.
          </HelpTip>
        </h3>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Card label={`손절 ${st.stop_count}건 — 매도 후 평균 변화`} sub="음수면 손절 후 더 하락(잘 끊음), 양수면 손절 후 반등">
            <span className={tone(st.stop_avg_after_pct)}>{pct(st.stop_avg_after_pct)}</span>
          </Card>
          <Card label={`익절 ${st.tp_count}건 — 매도 후 평균 변화`} sub="양수면 팔고 나서 더 오름(아쉬운 익절)">
            <span className={tone(st.tp_avg_after_pct)}>{pct(st.tp_avg_after_pct)}</span>
          </Card>
          <Card label={`매수 ${st.buy_count}건 — 매수 후 평균 수익률`} sub="재투자 선택이 유효했는지">
            <span className={tone(st.reinvest_avg_return_pct)}>{pct(st.reinvest_avg_return_pct)}</span>
          </Card>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">모의 매매 내역</h3>
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface)] text-neutral-500">
              <tr>
                {["일자", "종목", "구분", "수량", "체결가", "수수료·세금", "실현손익", "이후 변화", "근거"].map((h) => (
                  <th key={h} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sim.trades.map((t) => (
                <tr key={t.id} className="border-t border-[var(--border-subtle)]">
                  <td className="px-2 py-1.5 whitespace-nowrap">{t.traded_at}</td>
                  <td className="px-2 py-1.5">{t.name}</td>
                  <td className="px-2 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] ${REASON_CLS[t.reason] ?? ""}`}>
                      {t.reason_label} {t.side === "BUY" ? "매수" : "매도"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(t.qty)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(t.price)}</td>
                  <td className="px-2 py-1.5 tabular-nums whitespace-nowrap text-neutral-500">{fmt(t.fee + t.tax)}원</td>
                  <td className="px-2 py-1.5 tabular-nums whitespace-nowrap">
                    {t.pnl == null ? "—" : <RateWithAmount rate={t.pnl_pct} amount={t.pnl} d={1} />}
                  </td>
                  <td className={`px-2 py-1.5 tabular-nums ${tone(t.after_pct)}`}>{pct(t.after_pct, 1)}</td>
                  <td className="px-2 py-1.5 text-neutral-500">{t.note}</td>
                </tr>
              ))}
              {sim.trades.length === 0 && (
                <tr><td colSpan={9} className="px-2 py-3 text-center text-neutral-500">
                  아직 매매 내역이 없습니다. 보유 종목의 [매도] 또는 종목 발굴의 [매수]로 시작하세요.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {searching && (
        <SearchModal simId={sim.id} held={new Set(sim.positions.map((p) => p.symbol))}
          onClose={() => setSearching(false)}
          onPick={(r) => { setSearching(false); setTrade({ side: "BUY", symbol: r.symbol, name: r.name, defaultQty: 0,
            hint: sim.positions.some((p) => p.symbol === r.symbol) ? "이미 보유 중인 종목입니다 — 추가 매수하면 평단이 바뀝니다." : "신규 종목을 모의 포트폴리오에 추가합니다." }); }} />
      )}
      {detail && <DetailModal simId={sim.id} rows={sim.comparison} focus={detail.focus} onClose={() => setDetail(null)} />}

      {trade && (
        <TradeModal target={trade} simId={sim.id}
          onClose={() => setTrade(null)}
          onDone={(s) => { setTrade(null); onChange(s); }} />
      )}
    </div>
  );
}

export default function PaperTradingPage() {
  const [sims, setSims] = useState<PaperSimListItem[]>([]);
  const [defaults, setDefaults] = useState<PaperConfig | null>(null);
  const [selected, setSelected] = useState<PaperSimSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (selectId?: number) => {
    try {
      const r = await api.getPaperSims();
      setSims(r.sims);
      setDefaults(r.default_config);
      const id = selectId ?? r.sims[0]?.id;
      setSelected(id ? await api.getPaperSim(id) : null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "불러오기 실패");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FlaskConical size={18} />
          <h1 className="text-lg font-semibold">모의투자</h1>
        </div>
        <button onClick={() => setGuide(true)} className="ml-auto mr-2 text-xs text-blue-500 hover:underline">
          사용 가이드
        </button>
        {defaults && !creating && (
          <button onClick={() => setCreating(true)}
            className="flex items-center gap-1 rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-neutral-100 dark:text-neutral-900">
            <Plus size={12} /> 새 모의투자
          </button>
        )}
      </div>

      {guide && <Guide onClose={() => setGuide(false)} />}
      {error && <div className="rounded-lg border border-red-300 p-3 text-xs text-red-500">{error}</div>}

      {creating && defaults && (
        <CreateForm defaults={defaults} onCancel={() => setCreating(false)} onGuide={() => setGuide(true)}
          onCreated={async (s) => { setCreating(false); await load(s.id); }} />
      )}

      {sims.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {sims.map((s) => (
            <button key={s.id} onClick={async () => setSelected(await api.getPaperSim(s.id))}
              className={`rounded-full border px-3 py-1 text-xs ${
                selected?.id === s.id
                  ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                  : "border-[var(--border-subtle)]"
              }`}>
              {s.name} <span className="opacity-70">{pct(s.diff_pct, 1)}p</span>
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-neutral-500">불러오는 중…</div>
      ) : selected ? (
        <SimDetail key={selected.id} sim={selected} onChange={setSelected}
          onDeleted={() => { setSelected(null); load(); }} />
      ) : !creating && (
        <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-8 text-center text-sm text-neutral-500">
          아직 모의투자가 없습니다. “새 모의투자”로 현재 보유종목 기준의 매매 실험을 시작하세요.
        </div>
      )}
    </div>
  );
}
