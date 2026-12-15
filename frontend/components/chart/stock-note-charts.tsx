"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, type ChartBar } from "@/lib/api";
import type { MarkdownTable } from "@/components/markdown-lite";

const PALETTE =
  "[--s1:#257de0] [--s2:#f47230] [--s3:#00b894] dark:[--s1:#338ced] dark:[--s2:#e76624] dark:[--s3:#00a888]";
const AXIS = { tick: { fontSize: 11, fill: "currentColor" }, tickLine: false, axisLine: false } as const;
const TOOLTIP = {
  contentStyle: { background: "var(--surface)", border: "1px solid var(--border-subtle)", fontSize: 12 },
  itemStyle: { color: "inherit" },
} as const;
const fmt = (v: unknown) => Number(v).toLocaleString("ko-KR");

function Frame({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <figure className={`rounded-lg border border-[var(--border-subtle)] p-3 text-neutral-500 ${PALETTE}`}>
      <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-neutral-700 dark:text-neutral-300">{title}</span>
        {note && <span>{note}</span>}
      </figcaption>
      {children}
    </figure>
  );
}

/** 앱 시세(일별 종가) 차트 — 문서의 <!--CHART:price--> 자리 */
function NotePriceChart({ symbol }: { symbol: string }) {
  const [period, setPeriod] = useState("1Y");
  const [bars, setBars] = useState<ChartBar[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    api
      .getStockChart(symbol, period)
      .then((r) => alive && setBars(r.data ?? []))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [symbol, period]);

  const last = bars?.[bars.length - 1];
  const high = bars?.reduce((a, b) => (b.close > a.close ? b : a), bars[0]);
  const low = bars?.reduce((a, b) => (b.close < a.close ? b : a), bars[0]);

  return (
    <Frame title="주가 (일별 종가, 원)" note={last ? `앱 시세 · ${last.date} ${fmt(last.close)}원` : undefined}>
      <div className="mb-1 flex gap-1">
        {[["3M", "3개월"], ["6M", "6개월"], ["1Y", "1년"]].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setPeriod(id)}
            aria-pressed={period === id}
            className={`rounded px-2 py-0.5 text-[11px] ${period === id ? "bg-neutral-500/15 font-semibold" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      {failed || !last ? (
        <p className="py-10 text-center text-xs">{failed ? "시세를 불러오지 못했습니다." : bars ? "시세 데이터가 없습니다." : "시세 불러오는 중…"}</p>
      ) : (
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={bars!} margin={{ top: 18, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
            <XAxis dataKey="date" {...AXIS} minTickGap={40} tickFormatter={(d: string) => d.slice(2, 7)} />
            <YAxis {...AXIS} width={56} domain={["auto", "auto"]} tickFormatter={fmt} />
            <Tooltip {...TOOLTIP} formatter={(v) => [`${fmt(v)}원`, "종가"]} />
            <Line dataKey="close" stroke="var(--s1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            {[
              { bar: high!, label: "고점", position: "top" as const },
              { bar: low!, label: "저점", position: "bottom" as const },
            ].map(({ bar, label, position }) => (
              <ReferenceDot
                key={label}
                x={bar.date}
                y={bar.close}
                r={4}
                fill="var(--s1)"
                stroke="var(--surface)"
                strokeWidth={2}
                label={{ value: `${label} ${fmt(bar.close)}`, position, fontSize: 11, fill: "currentColor" }}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      )}
    </Frame>
  );
}

function toNumber(cell: string): number | null {
  const t = cell.replace(/\*\*|약|,|\s/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** 바로 앞 표(구분 | 기간…)를 묶은 막대 차트 — 문서의 <!--CHART:fin--> 자리 */
function NoteFinanceChart({ table }: { table: MarkdownTable }) {
  const periods = table.head.slice(1);
  const series = table.rows
    .map((row) => ({ name: row[0], values: row.slice(1).map(toNumber) }))
    .filter((s) => s.values.some((v) => v !== null))
    .slice(0, 3);
  if (!series.length || !periods.length) return null;

  const data = periods.map((period, i) => ({
    period,
    ...Object.fromEntries(series.map((s, j) => [`v${j}`, s.values[i]])),
  }));

  return (
    <Frame title="손익 추이 (억원)" note="위 표의 수치">
      <ResponsiveContainer width="100%" height={260}>
        <BarChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }} barGap={2}>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis dataKey="period" {...AXIS} />
          <YAxis {...AXIS} width={44} tickFormatter={fmt} />
          <ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.6} />
          <Tooltip {...TOOLTIP} cursor={{ fill: "currentColor", fillOpacity: 0.08 }} formatter={(v, name) => [`${fmt(v)}억원`, name]} />
          <Legend itemSorter={null} iconType="square" wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-neutral-600 dark:text-neutral-300">{v}</span>} />
          {series.map((s, j) => (
            <Bar key={s.name} dataKey={`v${j}`} name={s.name} fill={`var(--s${j + 1})`} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </Frame>
  );
}

export function noteChartRenderer(symbol: string) {
  return function renderNoteChart(name: string, table: MarkdownTable | null) {
    if (name === "price") return <NotePriceChart symbol={symbol} />;
    if (name === "fin" && table) return <NoteFinanceChart table={table} />;
    return null;
  };
}
