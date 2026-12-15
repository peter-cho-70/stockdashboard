import type { StockItem } from "./api";

const cell = (v: string) => v.replace(/\|/g, "\\|").replace(/\n/g, " ");
const num = (n: number, digits = 4) => n.toLocaleString("ko-KR", { maximumFractionDigits: digits });
const money = (n: number, currency: string) =>
  currency === "USD"
    ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
    : `${num(n, 2)}원`;

function section(title: string, stocks: StockItem[]) {
  if (stocks.length === 0) return [];
  const sorted = [...stocks].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return [
    `## ${title} (${stocks.length}종목)`,
    "",
    "| 종목명 | 종목코드 | 수량 | 평균 매수가 | 매입금액 |",
    "| --- | --- | ---: | ---: | ---: |",
    ...sorted.map(
      (s) =>
        `| ${cell(s.name)} | ${s.symbol} | ${num(s.qty)} | ${money(s.avg_price, s.currency)} | ${money(
          s.qty * s.avg_price,
          s.currency,
        )} |`,
    ),
    "",
  ];
}

/** 보유 종목(종목·평균 매수가·수량)을 md 파일로 내려받는다. */
export function downloadHoldingsMarkdown(stocks: StockItem[], isDummy = false) {
  const held = stocks.filter((s) => s.qty > 0);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const lines = [
    `# 보유 종목 (${date})`,
    "",
    `- 기준 시각: ${date} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    `- 보유 종목 수: ${held.length}`,
    ...(isDummy ? ["- **주의: '내 정보 가리기' 상태에서 만든 가짜 데이터입니다.**"] : []),
    "",
    ...section("국내", held.filter((s) => s.market === "KRX")),
    ...section("해외", held.filter((s) => s.market !== "KRX")),
  ];

  const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `holdings-${date}${isDummy ? "-dummy" : ""}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
