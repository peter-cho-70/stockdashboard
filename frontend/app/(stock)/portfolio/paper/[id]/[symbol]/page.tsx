"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeft, Bell, LineChart as LineChartIcon } from "lucide-react";
import {
  CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { HelpTip } from "@/components/help-tip";
import { REASON_CLS, TradeModal, fmt, pct, tone, won, type TradeTarget } from "@/components/paper/paper-ui";
import { api, type PaperStockDetail, type StockChartBar } from "@/lib/api";

const PERIODS = ["1M", "3M", "6M", "1Y"] as const;

function Section({ title, tip, children }: { title: string; tip?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">
        {title}
        {tip && <HelpTip width={300}>{tip}</HelpTip>}
      </h2>
      {children}
    </section>
  );
}

function Stat({ label, children, sub }: { label: string; children: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3">
      <div className="text-[11px] text-neutral-500">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{children}</div>
      {sub && <div className="mt-0.5 text-[11px] text-neutral-500">{sub}</div>}
    </div>
  );
}

/** 손절선 ─ 평단 ─ 현재가 ─ 익절선 위치를 한눈에 보여주는 게이지 */
function PriceGauge({ d }: { d: PaperStockDetail }) {
  const lv = d.levels;
  const price = d.current_price;
  if (!lv || !price) return null;
  const lo = Math.min(lv.stop_price, price) * 0.97;
  const hi = Math.max(lv.tp_price, price) * 1.03;
  const x = (v: number) => `${Math.min(98, Math.max(2, ((v - lo) / (hi - lo)) * 100))}%`;
  const marks = [
    { v: lv.stop_price, label: lv.stop_is_breakeven ? "본전선" : "손절선", cls: "bg-blue-500", text: "text-blue-600" },
    { v: lv.avg_price, label: "평단", cls: "bg-neutral-400", text: "text-neutral-500" },
    { v: lv.tp_price, label: "익절선", cls: "bg-red-500", text: "text-red-600" },
  ];
  return (
    <div className="px-1 pb-6 pt-8">
      <div className="relative h-2 rounded-full bg-neutral-200 dark:bg-neutral-700">
        <div className="absolute inset-y-0 rounded-full bg-gradient-to-r from-blue-300/60 via-neutral-300/40 to-red-300/60"
          style={{ left: x(lv.stop_price), right: `calc(100% - ${x(lv.tp_price)})` }} />
        {marks.map((m) => (
          <div key={m.label} className="absolute -top-1 h-4" style={{ left: x(m.v) }}>
            <div className={`h-4 w-0.5 ${m.cls}`} />
            <div className={`absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap text-[10px] ${m.text}`}>
              {m.label}<br />{fmt(m.v)}
            </div>
          </div>
        ))}
        <div className="absolute -top-7" style={{ left: x(price) }}>
          <div className="-translate-x-1/2 rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] font-medium text-white dark:bg-neutral-100 dark:text-neutral-900">
            현재 {fmt(price)}
          </div>
          <div className="mx-auto h-3 w-0.5 bg-neutral-900 dark:bg-neutral-100" />
        </div>
      </div>
    </div>
  );
}

/** 수량 막대 — 시작 시 보유 / 실제 현재 보유 / 모의 보유 */
function QtyBars({ d }: { d: PaperStockDetail }) {
  const c = d.comparison;
  const rows = [
    { label: "시작 시 보유", qty: c.start_qty, cls: "bg-neutral-300 dark:bg-neutral-600" },
    { label: "실제 현재 보유", qty: c.real_qty, cls: "bg-neutral-500" },
    { label: "모의 보유", qty: c.sim_qty, cls: "bg-red-500" },
  ];
  const max = Math.max(1, ...rows.map((r) => r.qty));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 text-xs">
          <span className="w-24 shrink-0 text-neutral-500">{r.label}</span>
          <div className="h-3 flex-1 rounded bg-[var(--surface)]">
            <div className={`h-3 rounded ${r.cls}`} style={{ width: `${(r.qty / max) * 100}%` }} />
          </div>
          <span className="w-16 shrink-0 text-right tabular-nums">{fmt(r.qty)}주</span>
        </div>
      ))}
    </div>
  );
}

export default function PaperStockDetailPage() {
  const params = useParams<{ id: string; symbol: string }>();
  const simId = Number(params.id);
  const symbol = params.symbol;

  const [d, setD] = useState<PaperStockDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trade, setTrade] = useState<TradeTarget | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>("3M");
  const [bars, setBars] = useState<StockChartBar[] | null>(null);
  const [chartErr, setChartErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setD(await api.getPaperStockDetail(simId, symbol));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "불러오기 실패");
    }
  }, [simId, symbol]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    let cancelled = false;
    setBars(null);
    setChartErr(null);
    api.getStockChart(symbol, period)
      .then((r) => { if (!cancelled) setBars(r.data ?? []); })
      .catch((e) => { if (!cancelled) setChartErr(e instanceof Error ? e.message : "차트를 불러오지 못했습니다."); });
    return () => { cancelled = true; };
  }, [symbol, period]);

  // 매매 마커 — 체결일이 차트에 없으면(휴장 등) 다음 거래일에 표시
  const markers = useMemo(() => {
    if (!d || !bars?.length) return [];
    return d.trades.flatMap((t) => {
      const bar = bars.find((b) => b.date >= t.traded_at);
      return bar && t.traded_at >= bars[0].date ? [{ ...t, x: bar.date }] : [];
    });
  }, [d, bars]);

  if (error) {
    return (
      <div className="mx-auto max-w-5xl space-y-3 p-4">
        <Link href="/portfolio/paper" className="flex items-center gap-1 text-xs text-blue-500"><ArrowLeft size={12} /> 모의투자</Link>
        <div className="rounded-lg border border-red-300 p-3 text-xs text-red-500">{error}</div>
      </div>
    );
  }
  if (!d) return <div className="p-4 text-sm text-neutral-500">불러오는 중…</div>;

  const active = d.status === "active";
  const pos = d.position;
  const lv = d.levels;
  const cmp = d.comparison;
  const diffCls = cmp.qty_diff > 0 ? "text-red-500" : cmp.qty_diff < 0 ? "text-blue-500" : "text-neutral-500";

  const yVals = [
    ...(bars ?? []).flatMap((b) => [b.low, b.high]),
    ...(lv ? [lv.stop_price, lv.tp_price] : []),
  ].filter((v) => v > 0);
  const yDomain: [number, number] | undefined = yVals.length
    ? [Math.floor(Math.min(...yVals) * 0.98), Math.ceil(Math.max(...yVals) * 1.02)]
    : undefined;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4">
      <Link href="/portfolio/paper" className="flex items-center gap-1 text-xs text-blue-500 hover:underline">
        <ArrowLeft size={12} /> 모의투자 · {d.sim_name}
      </Link>

      {/* 헤더 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-baseline gap-2">
            <h1 className="text-xl font-semibold">{d.name}</h1>
            <span className="text-xs text-neutral-400">{d.symbol}</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{d.current_price ? fmt(d.current_price) : "—"}</span>
            <span className="text-xs text-neutral-500">원</span>
            {d.change_rate != null && <span className={`text-sm tabular-nums ${tone(d.change_rate)}`}>{pct(d.change_rate)}</span>}
          </div>
          <div className="mt-1 text-xs text-neutral-500">
            {pos
              ? <>모의 {fmt(pos.qty)}주 · 평단 {fmt(pos.avg_price)}원 ·{" "}
                <span className={tone(pos.profit_rate)}>{pct(pos.profit_rate)} ({won(pos.profit_amount)})</span></>
              : "모의 보유 없음 (전량 매도했거나 보유한 적 없음)"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/chart?symbol=${d.symbol}`}
            className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs">
            <LineChartIcon size={12} /> 차트 분석
          </Link>
          {active && (
            <>
              <button onClick={() => setTrade({ side: "BUY", symbol: d.symbol, name: d.name, defaultQty: 0,
                hint: pos ? `추가 매수하면 평단이 가중평균으로 바뀝니다. 현재 평단 ${fmt(pos.avg_price)}원` : undefined })}
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white">매수</button>
              {pos && (
                <button onClick={() => setTrade({ side: "SELL", symbol: d.symbol, name: d.name, maxQty: pos.qty,
                  defaultQty: lv?.suggested_qty ?? pos.qty,
                  hint: lv?.signal ? `${lv.signal === "stop_loss" ? "손절" : "익절"} 기준 도달 — 권장 수량이 채워져 있습니다.` : "신호가 없는 매도는 “수동” 매매로 기록됩니다." })}
                  className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white">매도</button>
              )}
            </>
          )}
        </div>
      </div>

      {/* 1. 지금 판단 */}
      <Section title="지금 판단"
        tip="처음 정한 손절·익절 기준에 현재가가 어디에 있는지 보여줍니다. 자동으로 매매하지 않으며, 판단과 주문은 직접 합니다.">
        {lv ? (
          <>
            {lv.signal ? (
              <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                lv.signal === "stop_loss"
                  ? "border-blue-300/70 bg-blue-50/60 dark:border-blue-800 dark:bg-blue-900/10"
                  : "border-red-300/70 bg-red-50/60 dark:border-red-800 dark:bg-red-900/10"}`}>
                <Bell size={15} className="mt-0.5 shrink-0" />
                <div className="flex-1">
                  <b>{lv.signal === "stop_loss" ? (lv.stop_is_breakeven ? "본전 이탈" : "손절 기준 도달") : "익절 기준 도달"}</b>
                  <span className="ml-2 text-xs text-neutral-500">권장 매도 {lv.suggested_qty != null ? `${fmt(lv.suggested_qty)}주` : ""}</span>
                </div>
                {active && pos && (
                  <button onClick={() => setTrade({ side: "SELL", symbol: d.symbol, name: d.name, maxQty: pos.qty,
                    defaultQty: lv.suggested_qty ?? pos.qty, hint: "권장 수량이 채워져 있습니다." })}
                    className="rounded bg-blue-600 px-2.5 py-1 text-xs font-medium text-white">권장 수량으로 매도</button>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-[var(--border-subtle)] p-3 text-sm text-neutral-600 dark:text-neutral-300">
                기준에 들어오지 않았습니다 — 손절선까지 <b className={tone(lv.stop_gap_pct)}>{pct(lv.stop_gap_pct)}</b>,
                익절선까지 <b className={tone(lv.tp_gap_pct)}>{pct(lv.tp_gap_pct)}</b>
              </div>
            )}
            <PriceGauge d={d} />
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-3 text-xs text-neutral-500">
            모의 보유가 없어 손절·익절 기준이 없습니다.
          </div>
        )}
      </Section>

      {/* 2. 이 종목에서 내 매매의 효과 */}
      <Section title="이 종목에서 내 매매의 효과"
        tip={<>시작 시점 수량을 그대로 들고 있었다면(보유 유지)의 평가금액과, 내 모의 매매 결과(현재 보유 평가금액 + 매도 실수령액 − 매수 소요금액)를 비교합니다. 수수료·세금이 모두 반영됩니다.</>}>
        {d.effect ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Stat label="보유 유지했다면" sub={`시작 시 ${fmt(cmp.start_qty)}주 × 현재가`}>{fmt(d.effect.hold_total)}원</Stat>
            <Stat label="내 모의 매매 결과" sub="보유 평가 + 매도 실수령 − 매수 소요">{fmt(d.effect.sim_total)}원</Stat>
            <Stat label="차이" sub={d.effect.diff > 0 ? "내 매매가 유리" : d.effect.diff < 0 ? "보유 유지가 유리" : "차이 없음"}>
              <span className={tone(d.effect.diff)}>{pct(d.effect.diff_pct)} ({won(d.effect.diff)})</span>
            </Stat>
          </div>
        ) : <div className="text-xs text-neutral-500">현재가를 가져오지 못해 계산할 수 없습니다.</div>}
        {d.trades.length > 0 && (
          <div className="text-xs text-neutral-500">
            누적 수수료 {fmt(d.totals.fees)}원 · 세금 {fmt(d.totals.taxes)}원 · 실현손익{" "}
            <span className={tone(d.totals.realized_pnl)}>{won(d.totals.realized_pnl)}</span>
          </div>
        )}
      </Section>

      {/* 3. 기존(실제) 보유와의 관계 */}
      <Section title="기존(실제) 보유와의 관계"
        tip="실제 보유는 내 계좌(앱 동기화)의 현재 수량입니다. 차이 = 모의 − 실제. 음수면 모의에서 그만큼 더 팔았다는 뜻입니다.">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <QtyBars d={d} />
          <div className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
            <div className="flex justify-between py-0.5"><span className="text-neutral-500">모의 − 실제 수량</span>
              <b className={`tabular-nums ${diffCls}`}>{cmp.qty_diff > 0 ? "+" : ""}{fmt(cmp.qty_diff)}주</b></div>
            <div className="flex justify-between py-0.5"><span className="text-neutral-500">모의 매수 / 매도 누적</span>
              <span className="tabular-nums"><span className="text-red-500">+{fmt(cmp.bought_qty)}</span> / <span className="text-blue-500">−{fmt(cmp.sold_qty)}</span>주</span></div>
            <div className="flex justify-between py-0.5"><span className="text-neutral-500">평단 (실제 / 모의)</span>
              <span className="tabular-nums">{cmp.real_avg_price ? fmt(cmp.real_avg_price) : "—"} / {cmp.sim_avg_price ? fmt(cmp.sim_avg_price) : "—"}원</span></div>
            <div className="flex justify-between py-0.5"><span className="text-neutral-500">평가금액 (실제 / 모의)</span>
              <span className="tabular-nums">{cmp.real_value != null ? fmt(cmp.real_value) : "—"} / {cmp.sim_value != null ? fmt(cmp.sim_value) : "—"}원</span></div>
          </div>
        </div>
      </Section>

      {/* 4. 차트 */}
      <Section title="가격 차트와 내 매매"
        tip="종가 선 위에 내 모의 매수(빨강)·매도(파랑) 지점, 평단·손절선·익절선을 겹쳐 보여줍니다. 어디서 사고팔았는지 한눈에 복기할 수 있습니다.">
        <div className="flex gap-1.5">
          {PERIODS.map((p) => (
            <button key={p} onClick={() => setPeriod(p)}
              className={`rounded-full border px-2.5 py-0.5 text-[11px] ${period === p
                ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900"
                : "border-[var(--border-subtle)]"}`}>{p}</button>
          ))}
        </div>
        <div className="h-72 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2">
          {chartErr ? (
            <div className="flex h-full items-center justify-center text-xs text-neutral-500">{chartErr}</div>
          ) : !bars ? (
            <div className="flex h-full items-center justify-center text-xs text-neutral-500">차트 불러오는 중…</div>
          ) : bars.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-neutral-500">차트 데이터가 없습니다.</div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={bars}>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} minTickGap={30} />
                <YAxis domain={yDomain} tick={{ fontSize: 10 }} width={64} tickFormatter={(v) => fmt(Number(v))} />
                <Tooltip formatter={(v) => `${fmt(Number(v))}원`} />
                <Line type="monotone" dataKey="close" name="종가" stroke="#525252" dot={false} strokeWidth={1.8} />
                <Line type="monotone" dataKey="ma20" name="20일선" stroke="#f59e0b" dot={false} strokeWidth={1} strokeDasharray="4 3" />
                {lv && <ReferenceLine y={lv.avg_price} stroke="#a3a3a3" strokeDasharray="4 4" label={{ value: "평단", fontSize: 10, fill: "#737373", position: "insideTopLeft" }} />}
                {lv && <ReferenceLine y={lv.stop_price} stroke="#3b82f6" strokeDasharray="4 4" label={{ value: lv.stop_is_breakeven ? "본전선" : "손절선", fontSize: 10, fill: "#3b82f6", position: "insideBottomLeft" }} />}
                {lv && <ReferenceLine y={lv.tp_price} stroke="#ef4444" strokeDasharray="4 4" label={{ value: "익절선", fontSize: 10, fill: "#ef4444", position: "insideTopLeft" }} />}
                {markers.map((m) => (
                  <ReferenceDot key={m.id} x={m.x} y={m.price} r={5}
                    fill={m.side === "BUY" ? "#ef4444" : "#3b82f6"} stroke="#fff" strokeWidth={1.5} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </Section>

      {/* 5. 증권사 목표가 */}
      <Section title="증권사 목표가 (재투자 근거)"
        tip="최근 120일간 수집된 증권사 목표가의 평균 대비 상승여력입니다. 이 값이 재투자 후보 기준 이상이면 신규/추가 매수 후보로 표시됩니다.">
        {d.targets ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Stat label="목표가 평균" sub={`${d.targets.count}건`}>{fmt(d.targets.avg_target)}원</Stat>
            <Stat label="상승여력" sub={d.targets.meets_reinvest_rule ? "재투자 후보 기준 충족" : "재투자 후보 기준 미달"}>
              <span className={tone(d.targets.upside_pct)}>{pct(d.targets.upside_pct, 1)}</span>
            </Stat>
            <div className="rounded-lg border border-[var(--border-subtle)] p-3 text-xs">
              {d.targets.items.map((t, i) => (
                <div key={i} className="flex justify-between py-0.5">
                  <span className="text-neutral-500">{t.source}{t.rating ? ` · ${t.rating}` : ""} <span className="text-neutral-400">{t.report_date}</span></span>
                  <span className="tabular-nums">{fmt(t.target_price)}원</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-3 text-xs text-neutral-500">
            수집된 목표가가 없습니다. 종목 상세에서 증권사 목표가를 수집하면 상승여력이 표시됩니다.
          </div>
        )}
      </Section>

      {/* 6. 매매 내역 */}
      <Section title="이 종목의 모의 매매 내역">
        <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
          <table className="w-full text-xs">
            <thead className="bg-[var(--surface)] text-neutral-500">
              <tr>{["일자", "구분", "수량", "체결가", "수수료·세금", "실현손익", "이후 변화", "근거"].map((h) => (
                <th key={h} className="px-2 py-1.5 text-left font-medium whitespace-nowrap">{h}</th>))}</tr>
            </thead>
            <tbody>
              {d.trades.map((t) => (
                <tr key={t.id} className="border-t border-[var(--border-subtle)]">
                  <td className="px-2 py-1.5 whitespace-nowrap">{t.traded_at}</td>
                  <td className="px-2 py-1.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] ${REASON_CLS[t.reason] ?? ""}`}>
                      {t.reason_label} {t.side === "BUY" ? "매수" : "매도"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(t.qty)}</td>
                  <td className="px-2 py-1.5 tabular-nums">{fmt(t.price)}</td>
                  <td className="px-2 py-1.5 tabular-nums text-neutral-500">{fmt(t.fee + t.tax)}원</td>
                  <td className={`px-2 py-1.5 tabular-nums whitespace-nowrap ${tone(t.pnl)}`}>
                    {t.pnl == null ? "—" : `${pct(t.pnl_pct, 1)} (${won(t.pnl)})`}
                  </td>
                  <td className={`px-2 py-1.5 tabular-nums ${tone(t.after_pct)}`}>{pct(t.after_pct, 1)}</td>
                  <td className="px-2 py-1.5 text-neutral-500">{t.note}</td>
                </tr>
              ))}
              {d.trades.length === 0 && (
                <tr><td colSpan={8} className="px-2 py-3 text-center text-neutral-500">
                  이 종목의 모의 매매가 아직 없습니다 (시작 시 보유 그대로).
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Section>

      {trade && (
        <TradeModal target={trade} simId={simId} onClose={() => setTrade(null)}
          onDone={() => { setTrade(null); load(); }} />
      )}
    </div>
  );
}
