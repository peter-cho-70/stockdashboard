// 명시적으로 설정 안 하면 상대경로 "/api"를 쓴다 — next.config.ts의 rewrites가
// 이걸 (Next 서버 프로세스가 돌고 있는 PC 기준) 백엔드로 그대로 proxy해준다.
// 그래야 폰이 Tailscale 등 사설망으로 이 PC의 프론트 개발서버(예: 4000번 포트)에
// 접속했을 때도, 응답 JS에 박힌 "localhost"가 폰 자신을 가리켜버리는 문제 없이
// 같은 PC의 백엔드에 정상적으로 닿는다.
const BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api";

const REPORT_GENERATE_TIMEOUT_MS = 300_000;

function networkErrorMessage(err: unknown): string {
  if (err instanceof TypeError && /fetch/i.test(err.message)) {
    return "서버에 연결할 수 없습니다. 백엔드가 실행 중인지 확인해 주세요.";
  }
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return "요청 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.";
  }
  if (err instanceof Error) return err.message;
  return "요청 실패";
}

/** 이 탭이 불러온 데이터의 종류(real | dummy). 서버 모드가 바뀌면 새로고침한다. */
let dataMode: string | null = null;

async function fetchApi<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: { "Content-Type": "application/json", ...(dataMode ? { "X-Data-Mode": dataMode } : {}) },
      ...init,
    });
    const mode = res.headers.get("X-Data-Mode");
    if (mode && dataMode && mode !== dataMode) window.location.reload();
    else if (mode) dataMode = mode;
    if (!res.ok) {
      const err = await res.text();
      let message = err || `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(err) as { detail?: unknown };
        if (typeof parsed.detail === "string") message = parsed.detail;
      } catch {
        /* keep raw message */
      }
      throw new Error(message);
    }
    return res.json();
  } catch (err) {
    if (err instanceof Error && err.message !== "Failed to fetch") throw err;
    throw new Error(networkErrorMessage(err));
  }
}

// ── 포트폴리오 ──────────────────────────────────
export interface StockItem {
  id: number;
  symbol: string;
  name: string;
  market: string;
  sector: string | null;
  currency: string;
  qty: number;
  avg_price: number;
  current_price: number;
  change_rate: number;
  profit_rate: number;
  profit_loss?: number;
  current_value?: number;
  memo: string | null;
  position_source?: "kis" | "manual" | "kiwoom" | "kis+kiwoom";
  last_synced_at: string | null;
  target_buy_price?: number | null;
  target_sell_price?: number | null;
  target_buy_hit?: boolean;
  target_sell_hit?: boolean;
  target_buy_gap_pct?: number | null;
  target_sell_gap_pct?: number | null;
}

export interface SectorPeerStock {
  symbol: string;
  name: string;
  market: string;
  current_price: number;
  change_rate: number;
  is_holding: boolean;
  is_watched: boolean;
}

export interface SectorPeersResponse {
  sector: string | null;
  peers: SectorPeerStock[];
}

export interface CoMentionedStock {
  symbol: string | null;
  name: string;
  current_price: number | null;
  change_rate: number | null;
  mention_count: number;
  latest_date: string;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | string;
  is_holding: boolean;
}

export interface CoMentionedResponse {
  symbol: string;
  name: string;
  days: number;
  peers: CoMentionedStock[];
}

export interface StockGroupMember {
  symbol: string;
  name: string;
  current_price: number | null;
  change_rate: number | null;
  is_holding: boolean;
}

export interface StockGroup {
  id: number;
  name: string;
  created_at: string | null;
  members: StockGroupMember[];
}

export interface RelatedStockCandidate {
  symbol: string | null;
  name: string;
  current_price: number | null;
  change_rate: number | null;
  is_holding: boolean;
  source: "co_mention" | "news_search";
  reason: string | null;
  mention_count?: number;
  latest_date?: string;
  sentiment?: string;
}

export interface DiscoverRelatedResponse {
  query: string;
  base_symbol: string | null;
  base_name: string | null;
  candidates: RelatedStockCandidate[];
}

export interface GroupContentItem {
  id: number;
  source_type: string;
  source_url: string | null;
  source_title: string | null;
  channel_name: string | null;
  published_at: string | null;
  analyzed_at: string | null;
  summary: string | null;
  sentiment: string | null;
  matched_members: string[];
}

export interface GroupLiveNewsItem {
  title: string;
  snippet?: string;
  url?: string;
  published?: string;
}

export interface GroupContentResponse {
  group_id: number;
  analyzed: GroupContentItem[];
  live_news: GroupLiveNewsItem[];
}

export interface StockCreatePayload {
  symbol: string;
  name: string;
  market?: string;
  sector?: string;
  currency?: string;
  qty: number;
  avg_price: number;
  current_price?: number;
}

export interface PositionUpdatePayload {
  qty?: number;
  avg_price?: number;
  name?: string;
  sector?: string;
  current_price?: number;
  target_buy_price?: number;
  target_sell_price?: number;
}

export interface PortfolioTradePayload {
  side: "BUY" | "SELL";
  qty: number;
  price: number;
  traded_at?: string;
  memo?: string;
}

export interface MixedTradePayload {
  sell_qty?: number;
  sell_price?: number;
  buy_qty?: number;
  buy_price?: number;
  traded_at?: string;
  memo?: string;
}

export interface TradeWhatIfCreatePayload {
  sell_symbol?: string;
  sell_qty?: number;
  sell_price?: number;
  sell_date?: string;
  sell_trade_id?: number;
  sell_trade_ids?: number[];
  buy_symbol?: string;
  buy_qty?: number;
  buy_price?: number;
  buy_date?: string;
  buy_trade_id?: number;
  memo?: string;
}

export interface TradeWhatIfItem {
  id: number;
  source: "virtual" | "real";
  sell_symbol: string;
  sell_name: string | null;
  sell_qty: number;
  sell_price: number;
  sell_avg_price: number | null;
  sell_date: string;
  sell_trade_ids?: number[] | null;
  sell_trade_count?: number | null;
  sell_compare_price: number;
  holding_opportunity: number;
  realized_if_sold?: number;
  buy_symbol?: string | null;
  buy_name?: string | null;
  buy_qty?: number | null;
  buy_price?: number | null;
  buy_date?: string | null;
  buy_compare_price?: number;
  buy_pnl?: number;
  switch_advantage?: number;
  memo: string | null;
  created_at: string | null;
  as_of: string;
  error?: string;
}

export interface AllTradeItem {
  id: number;
  symbol: string;
  name: string;
  side: "BUY" | "SELL";
  qty: number;
  price: number;
  amount: number;
  traded_at: string;
  source: string;
  memo: string | null;
  realized_pnl: number | null;
  realized_pnl_estimated: boolean;
  realized_avg_price: number | null;
}

export interface JournalTradeItem {
  id: number;
  symbol: string;
  name: string;
  side: "BUY" | "SELL";
  qty: number;
  price: number;
  amount: number;
  traded_at: string;
  source: string;
  buy_reason: string | null;
  conviction: number | null;
  entry_emotion: string | null;
  target_price: number | null;
  stop_price: number | null;
  sell_reason: string | null;
  note: string | null;
  realized_pnl: number | null;
  realized_pnl_estimated: boolean;
  return_pct: number | null;
  plan_target_price: number | null;
  plan_stop_price: number | null;
  matched_buy_trade_id: number | null;
  matched_buy_date: string | null;
  holding_days: number | null;
  win_loss: "승" | "패" | null;
  stop_discipline: "손절지연" | "손절이행" | "해당없음" | "미설정" | null;
  exit_timing: "목표달성" | "조기익절" | "해당없음" | "미설정" | null;
}

export interface JournalOptions {
  buy_reasons: string[];
  entry_emotions: string[];
  sell_reasons: string[];
}

export interface JournalGroupStat {
  key: string | number | null;
  count: number;
  win_rate: number | null;
  avg_return: number | null;
}

export interface PaperConfig {
  stop_loss_pct: number;
  stop_loss_ratio: number;
  take_profit_pct: number;
  take_profit_ratio: number;
  breakeven_after_tp: boolean;
  reinvest: boolean;
  min_upside_pct: number;
  max_new_positions: number;
  max_position_pct: number;
  cooldown_days: number;
  slippage_pct: number;
  fee_rate_pct: number;
}

export interface PaperSimListItem {
  id: number;
  name: string;
  status: "active" | "closed";
  started_at: string;
  sim_return_pct: number | null;
  hold_return_pct: number | null;
  diff_pct: number | null;
  diff_amount: number;
}

export interface PaperSimSummary extends PaperSimListItem {
  last_run_at: string | null;
  last_eval_date: string;
  config: PaperConfig;
  start_value: number;
  cash: number;
  sim_value: number;
  hold_value: number;
  sim_profit_amount: number;
  hold_profit_amount: number;
  stats: {
    sell_count: number; stop_count: number; tp_count: number; buy_count: number;
    realized_pnl: number; win_rate: number | null;
    stop_avg_after_pct: number | null; tp_avg_after_pct: number | null;
    reinvest_avg_return_pct: number | null;
  };
  curve: { date: string; sim: number; hold: number }[];
  positions: {
    symbol: string; name: string; qty: number; avg_price: number; current_price: number;
    origin: "holding" | "reinvest" | "discover" | "manual"; entry_date: string; profit_rate: number | null;
    profit_amount: number; value: number; target_upside_pct: number | null; last_tp_price: number | null;
    signal: "stop_loss" | "take_profit" | null; stop_price: number; tp_price: number;
    stop_is_breakeven: boolean; suggested_qty: number | null;
  }[];
  baseline: { symbol: string; name: string; qty: number; avg_price: number; start_price: number }[];
  trades: {
    id: number; symbol: string; name: string; side: "BUY" | "SELL"; reason: string; reason_label: string;
    qty: number; price: number; pnl: number | null; pnl_pct: number | null;
    after_pct: number | null; note: string | null; traded_at: string; fee: number; tax: number;
  }[];
  comparison: PaperComparison[];
}

export interface PaperComparison {
  symbol: string; name: string;
  real_qty: number; real_avg_price: number | null; start_qty: number;
  sim_qty: number; sim_avg_price: number | null; qty_diff: number;
  bought_qty: number; sold_qty: number;
  current_price: number | null; real_value: number | null; sim_value: number | null;
  trades: { id: number; side: "BUY" | "SELL"; reason_label: string; qty: number; price: number; fee: number; tax: number; pnl: number | null; traded_at: string }[];
}

export interface PaperDiscoverItem {
  symbol: string; name: string; price: number; change_pct: number | null; score: number;
  tags: { src: string; label: string; kind: "good" | "info" | "warn" }[];
  sources: string[]; upside_pct: number | null; avg_target: number | null; target_count: number | null;
  suggested_qty: number; suggested_amount: number;
}

export interface PaperDiscoverResponse {
  items: PaperDiscoverItem[]; counts: Record<string, number>; updated_at: string; notes: string[];
}

export interface PaperThemeItem {
  symbol: string; name: string; price: number; direction: "benefit" | "risk" | "mixed"; confidence: number;
  reason: string; article: { title: string; url: string } | null; held: boolean; cooling: boolean;
  suggested_qty: number; suggested_amount: number; tags: { src: string; label: string; kind: "good" | "info" | "warn" }[];
}

export interface PaperThemeResponse {
  theme: string; summary: string; article_count: number; items: PaperThemeItem[]; updated_at: string;
}

export interface PaperSearchResponse {
  results: { symbol: string; name: string; source: string }[]; krx_ready: boolean;
}

export interface PaperStockDetail {
  sim_id: number; sim_name: string; status: "active" | "closed"; symbol: string; name: string;
  current_price: number | null; change_rate: number | null; start_price: number | null;
  position: {
    qty: number; avg_price: number; value: number; profit_rate: number | null; profit_amount: number;
    origin: string; entry_date: string; last_tp_price: number | null;
  } | null;
  levels: {
    avg_price: number; stop_price: number; tp_price: number; stop_is_breakeven: boolean;
    signal: "stop_loss" | "take_profit" | null; suggested_qty: number | null;
    stop_gap_pct: number | null; tp_gap_pct: number | null;
  } | null;
  comparison: Omit<PaperComparison, "trades">;
  effect: { sim_total: number; hold_total: number; diff: number; diff_pct: number | null } | null;
  targets: {
    avg_target: number; count: number; upside_pct: number | null; meets_reinvest_rule: boolean;
    items: { source: string; target_price: number; rating: string | null; report_date: string }[];
  } | null;
  totals: { bought_qty: number; sold_qty: number; fees: number; taxes: number; realized_pnl: number };
  trades: {
    id: number; side: "BUY" | "SELL"; reason: string; reason_label: string; qty: number; price: number;
    fee: number; tax: number; pnl: number | null; pnl_pct: number | null; after_pct: number | null;
    note: string | null; traded_at: string;
  }[];
}

export interface PaperPreview {
  symbol: string; name: string; side: "BUY" | "SELL"; qty: number;
  error: string | null; can_execute: boolean;
  market_price?: number | null; price_source?: string; fill_price?: number; price_adjusted?: boolean;
  tick?: number; is_etf?: boolean; slippage_pct?: number; fee_rate_pct?: number;
  cash_before?: number; cash_after?: number;
  breakdown?: { amount: number; fee: number; tax: number; total?: number; net?: number };
  position_before?: { qty: number; avg_price: number | null };
  position_after?: { qty: number; avg_price: number | null; value: number; profit_rate: number | null; profit_amount: number | null };
  real_holding?: { qty: number; avg_price: number | null };
  baseline_qty?: number; real_qty_diff?: number;
  est_realized_pnl?: number | null; est_realized_pnl_pct?: number | null;
}

export interface PaperCandidate {
  symbol: string; name: string; price: number; avg_target: number; upside_pct: number; target_count: number;
  suggested_amount?: number; suggested_qty?: number;
}

export interface JournalAnalysis {
  total_count: number;
  win_count: number;
  loss_count: number;
  win_rate: number | null;
  avg_return_all: number | null;
  avg_return_win: number | null;
  avg_return_loss: number | null;
  profit_loss_ratio: number | null;
  stop: { set_count: number; delayed_count: number; delayed_rate: number | null };
  holding: { avg_days_win: number | null; avg_days_loss: number | null };
  exit: { target_hit_count: number; early_exit_count: number; early_exit_rate: number | null };
  by_emotion: JournalGroupStat[];
  by_buy_reason: JournalGroupStat[];
  by_conviction: JournalGroupStat[];
}

export interface JournalEntryUpdate {
  buy_reason?: string | null;
  conviction?: number | null;
  entry_emotion?: string | null;
  target_price?: number | null;
  stop_price?: number | null;
  sell_reason?: string | null;
  note?: string | null;
}

export interface RecentTradeForWhatIf {
  trade_id: number;
  symbol: string;
  name: string;
  qty: number;
  price: number;
  traded_at: string;
  memo: string | null;
}

export interface PortfolioTradeItem {
  id: number;
  side: string;
  qty: number;
  price: number;
  traded_at: string;
  memo: string | null;
  created_at: string | null;
}

export interface PortfolioSummary {
  total_value: number;
  total_purchase: number;
  total_profit: number;
  total_profit_rate: number;
  stock_count: number;
  stocks: StockItem[];
}

export interface PortfolioSnapshot {
  date: string;
  total_profit_rate: number;
  total_value: number;
  total_profit: number;
}

export interface StockNote {
  symbol: string;
  filename: string | null;
  body: string;
  updated_at: string;
}

export interface StockNoteResponse {
  note: StockNote | null;
  versions: StockNoteVersionInfo[];
}

export interface StockNoteVersionInfo {
  id: number;
  filename: string | null;
  saved_at: string;
}

export interface StockReportJob {
  state: "idle" | "running" | "done" | "error";
  started_at?: string;
  error?: string;
}

export interface BoardDigest {
  date: string;
  post_count: number;
  bull_count?: number;
  bear_count?: number;
  keywords?: string[];
  summary?: {
    mood?: string;
    one_line?: string;
    issues?: string[];
    bull_points?: string[];
    bear_points?: string[];
    caution?: string;
  } | null;
  updated_at?: string | null;
}

export interface ChartDateMemoItem {
  id: number;
  symbol: string;
  event_date: string;
  body: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface OpenbankingAccount {
  fintech_use_num: string;
  bank_code_std: string;
  bank_name: string;
  account_num_masked: string;
  account_holder_name: string;
  inquiry_agree_yn: string;
}

export interface FinanceHubState {
  cashAssets: import("@/lib/finance/types").CashAsset[];
  illiquidAssets: import("@/lib/finance/types").IlliquidAsset[];
  realEstateAssets: import("@/lib/finance/types").RealEstateAsset[];
  liabilities: import("@/lib/finance/types").Liability[];
  fixedExpenses: import("@/lib/finance/types").FixedExpense[];
  incomes: import("@/lib/finance/types").Income[];
  fundingNeeds: import("@/lib/finance/types").FundingNeed[];
}

export interface FinanceLedgerState {
  transactions: import("@/lib/finance/types").Transaction[];
  budgets: import("@/lib/finance/types").Budget[];
  settings: import("@/lib/finance/types").LedgerSettings;
}

// 모바일 빠른입력 → 받은상자 (PC에서 확인 후 가계부에 합침)
export interface LedgerInboxItem {
  id: string;
  date: string;
  amount: number;
  type: import("@/lib/finance/types").TransactionType;
  category: string | null;
  subCategory: string | null;
  paymentMethod: import("@/lib/finance/types").PaymentMethod;
  cardIssuer: string | null;
  memo: string | null;
  isFixed: boolean;
  user: string | null;
  linkedLiabilityId: string | null;
  receivedAt: string;
}

export type LedgerInboxItemDraft = Omit<LedgerInboxItem, "id" | "receivedAt">;

export interface PortfolioAIAnalysisResult {
  analysis: {
    characteristics: string;
    sector_analysis: string;
    daily_analysis: string;
    market_comparison: string;
    profit_loss_review: string;
    concentration_risk: string;
    strategy_assessment: string;
    suggestions: string;
    summary: string;
  };
  meta: {
    stock_count: number;
    total_buy: number;
    total_eval: number;
    total_pnl: number;
    total_pnl_rate: number;
    daily_change: number;
    daily_change_rate: number;
    profit_count: number;
    loss_count: number;
    market: {
      kospi?: { name: string; index: string; change_rate: string };
      kosdaq?: { name: string; index: string; change_rate: string };
    };
  };
  analyzed_at?: string;
}

export interface CashflowOpinionResult {
  opinion: string;
  year: number;
  month: number;
  income: number;
  expense: number;
  net: number;
  generated_at?: string;
}

export interface FinanceStockSnapshot {
  total_value: number;
  total_purchase: number;
  total_profit: number;
  total_profit_rate: number;
  stock_count: number;
  updated_at: string;
}

export interface RetireProfile {
  birth_year: number | null;
  target_retire_age: number;
  target_monthly_expense: number;
  risk_tolerance: "conservative" | "balanced" | "aggressive";
  notes: string;
}

export interface RetirementSnapshot {
  as_of: string;
  profile: RetireProfile;
  age: number | null;
  years_to_retire: number | null;
  glide_path: { equity_min: number; equity_max: number; mid: number; focus: string } | null;
  assets: {
    total_assets: number;
    total_liabilities: number;
    net_worth: number;
    liquid_assets: number;
    real_estate_assets: number;
    snapshot_date: string | null;
    net_worth_delta_7d: number | null;
    net_worth_delta_90d: number | null;
  };
  portfolio: {
    stock_value: number;
    stock_profit_rate: number;
    stock_count: number;
    equity_pct_of_assets: number | null;
    equity_drift_vs_target: number | null;
  };
  retirement_goal: {
    target_monthly_expense: number;
    required_capital: number | null;
    progress_pct: number | null;
  };
  monthly_balance: {
    income: number;
    expense: number;
    savings_capacity: number;
    registered_income: number;
    registered_expense: number;
    measured: {
      months_counted: number;
      avg_income: number | null;
      avg_expense: number | null;
      avg_net: number | null;
    };
  };
}

export interface RetirementOpinion {
  adequacy_score: number | null;
  adequacy: string;
  trend?: string;
  actions: string[];
  finance_balance?: string;
  risk_warnings: string[];
  snapshot?: RetirementSnapshot;
  generated_at?: string;
}

export interface RetirementReview {
  week_of: string;
  summary: string;
  direction?: string;
  actions: string[];
  progress_pct?: number | null;
  net_worth?: number | null;
  savings_capacity?: number | null;
  created_at?: string;
}

export interface LeverageAnalysisItem {
  symbol: string;
  name: string;
  post_loan_buy_qty: number;
  post_loan_avg_price: number;
  post_loan_cost: number;
  post_loan_remaining_qty: number;
  overall_avg_price: number;
  held_qty: number;
  current_price: number;
  realized_profit: number;
  unrealized_profit_post_loan_avg: number;
  unrealized_profit_overall_avg: number;
}

export interface LeverageAnalysisResult {
  start_date: string;
  months_elapsed: number;
  principal: number;
  annual_rate: number;
  monthly_interest: number;
  total_interest_cost: number;
  total_invested: number;
  total_realized_profit: number;
  investment_profit_post_loan_avg: number;
  investment_profit_overall_avg: number;
  net_profit_post_loan_avg: number;
  net_profit_overall_avg: number;
  net_return_on_principal_pct: number;
  items: LeverageAnalysisItem[];
}

export interface FinanceAssetSnapshot {
  date: string;
  total_assets: number;
  liquid_assets: number;
  illiquid_assets: number;
  real_estate_assets: number;
  total_liabilities: number;
  liquid_net_worth: number;
}

export interface FinanceHubBackup {
  version: number;
  app: string;
  exportedAt: string;
  finance: FinanceHubState;
  ledger: FinanceLedgerState;
}

export interface FinanceBackupSummary {
  transactions: number;
  budgets: number;
  categories: number;
  cashAssets: number;
  illiquidAssets: number;
  realEstateAssets: number;
  liabilities: number;
  fixedExpenses: number;
  incomes: number;
  fundingNeeds: number;
}

export interface FinanceBackupRestoreResult {
  ok: boolean;
  restoredAt: string;
  sourceExportedAt?: string;
  summary: FinanceBackupSummary;
  finance: FinanceHubState;
  ledger: FinanceLedgerState;
}

export const api = {
  getPortfolioSummary: () => fetchApi<PortfolioSummary>("/portfolio/summary"),
  getStocks: () => fetchApi<StockItem[]>("/portfolio/stocks"),
  syncNow: () => fetchApi<unknown>("/portfolio/sync/now", { method: "POST" }),
  syncTradeHistory: (opts: number | { days?: number; start?: string; end?: string } = 90) => {
    const params = typeof opts === "number" ? { days: opts } : opts;
    const qs = new URLSearchParams();
    if (params.start) qs.set("start", params.start);
    if (params.end) qs.set("end", params.end);
    if (!params.start && params.days) qs.set("days", String(params.days));
    return fetchApi<{
      message: string;
      added: number;
      skipped: number;
      fetched?: number;
      years?: Record<string, number>;
      start?: string;
      end?: string;
    }>(
      `/portfolio/sync/trades?${qs.toString()}`,
      { method: "POST" },
    );
  },
  refreshPrices: () => fetchApi<{ message: string; updated: number; alerts: unknown[] }>("/portfolio/refresh-prices", { method: "POST" }),
  catchupPriceHistory: () =>
    fetchApi<{
      message: string;
      stocks_checked: number;
      stocks_filled: number;
      days_filled: number;
      snapshot_days_filled: number;
    }>("/portfolio/price-history/catchup", { method: "POST" }),
  getHistory: (days?: number) => fetchApi<PortfolioSnapshot[]>(`/portfolio/history${days ? `?days=${days}` : ""}`),
  updateMemo: (symbol: string, memo: string, sector?: string) =>
    fetchApi<unknown>(`/portfolio/stocks/${symbol}/memo`, {
      method: "PATCH",
      body: JSON.stringify({ memo, sector }),
    }),
  addStock: (body: StockCreatePayload) =>
    fetchApi<{ message: string; stock: StockItem }>("/portfolio/stocks", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteStock: (symbol: string) =>
    fetchApi<{ message: string; symbol: string }>(`/portfolio/stocks/${symbol}`, {
      method: "DELETE",
    }),
  updatePosition: (symbol: string, body: PositionUpdatePayload) =>
    fetchApi<{ message: string; stock: StockItem }>(`/portfolio/stocks/${symbol}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  createTrade: (symbol: string, body: PortfolioTradePayload) =>
    fetchApi<{ message: string; stock: StockItem; trade: PortfolioTradeItem }>(
      `/portfolio/stocks/${symbol}/trades`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  createMixedTrade: (symbol: string, body: MixedTradePayload) =>
    fetchApi<{ message: string; stock: StockItem; realized_pnl: number; trades: PortfolioTradeItem[] }>(
      `/portfolio/stocks/${symbol}/trades/mixed`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  getStockTrades: (symbol: string, limit = 30) =>
    fetchApi<{ symbol: string; trades: PortfolioTradeItem[] }>(
      `/portfolio/stocks/${symbol}/trades?limit=${limit}`,
    ),
  getRecentTradesForWhatIf: (
    side: "SELL" | "BUY",
    opts: {
      limit?: number;
      symbol?: string;
      start?: string;
      end?: string;
    } = {},
  ) => {
    const qs = new URLSearchParams({ side });
    if (opts.limit) qs.set("limit", String(opts.limit));
    if (opts.symbol) qs.set("symbol", opts.symbol);
    if (opts.start) qs.set("start", opts.start);
    if (opts.end) qs.set("end", opts.end);
    return fetchApi<{ trades: RecentTradeForWhatIf[] }>(
      `/portfolio/trade-what-ifs/recent-trades?${qs.toString()}`,
    );
  },
  createTradeWhatIf: (body: TradeWhatIfCreatePayload) =>
    fetchApi<{ message: string; trade: TradeWhatIfItem }>("/portfolio/trade-what-ifs", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getTradeWhatIfs: (asOf?: string) =>
    fetchApi<{ trades: TradeWhatIfItem[] }>(
      `/portfolio/trade-what-ifs${asOf ? `?as_of=${asOf}` : ""}`,
    ),
  deleteTradeWhatIf: (id: number) =>
    fetchApi<{ message: string }>(`/portfolio/trade-what-ifs/${id}`, { method: "DELETE" }),
  getAllTrades: (params: {
    side?: "BUY" | "SELL";
    symbol?: string;
    source?: string;
    start?: string;
    end?: string;
    limit?: number;
    offset?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return fetchApi<{ trades: AllTradeItem[]; total: number }>(
      `/portfolio/trades${qs.toString() ? `?${qs.toString()}` : ""}`,
    );
  },
  getPaperSims: () =>
    fetchApi<{ sims: PaperSimListItem[]; default_config: PaperConfig }>("/portfolio/paper"),
  getPaperSim: (id: number) => fetchApi<PaperSimSummary>(`/portfolio/paper/${id}`),
  createPaperSim: (body: { name?: string; extra_cash?: number; config?: Partial<PaperConfig> }) =>
    fetchApi<PaperSimSummary>("/portfolio/paper", { method: "POST", body: JSON.stringify(body) }),
  runPaperSim: (id: number) =>
    fetchApi<{ sells: number; buys: number; summary: PaperSimSummary }>(`/portfolio/paper/${id}/run`, { method: "POST" }),
  closePaperSim: (id: number) =>
    fetchApi<PaperSimSummary>(`/portfolio/paper/${id}/close`, { method: "POST" }),
  deletePaperSim: (id: number) =>
    fetchApi<{ message: string }>(`/portfolio/paper/${id}`, { method: "DELETE" }),
  getPaperSimCandidates: (id: number) =>
    fetchApi<{ candidates: PaperCandidate[] }>(`/portfolio/paper/${id}/candidates`),
  searchPaperStocks: (q: string) =>
    fetchApi<PaperSearchResponse>(`/portfolio/paper/search?q=${encodeURIComponent(q)}`),
  getPaperDiscover: (id: number, source = "all", refresh = false) =>
    fetchApi<PaperDiscoverResponse>(`/portfolio/paper/${id}/discover?source=${source}${refresh ? "&refresh=true" : ""}`),
  getPaperThemeDiscover: (id: number, theme: string, refresh = false) =>
    fetchApi<PaperThemeResponse>(`/portfolio/paper/${id}/theme-discover?theme=${encodeURIComponent(theme)}${refresh ? "&refresh=true" : ""}`),
  getPaperStockDetail: (id: number, symbol: string) =>
    fetchApi<PaperStockDetail>(`/portfolio/paper/${id}/stocks/${symbol}`),
  getPaperQuote: (id: number, p: { symbol: string; side: "BUY" | "SELL"; qty?: number; price?: number }) => {
    const qs = new URLSearchParams({ symbol: p.symbol, side: p.side });
    if (p.qty) qs.set("qty", String(p.qty));
    if (p.price) qs.set("price", String(p.price));
    return fetchApi<PaperPreview>(`/portfolio/paper/${id}/quote?${qs.toString()}`);
  },
  sellPaper: (id: number, body: { symbol: string; qty: number; price?: number }) =>
    fetchApi<PaperSimSummary>(`/portfolio/paper/${id}/sell`, { method: "POST", body: JSON.stringify(body) }),
  buyPaper: (id: number, body: { symbol: string; qty: number; price?: number; name?: string; upside_pct?: number; tags?: string[] }) =>
    fetchApi<PaperSimSummary>(`/portfolio/paper/${id}/buy`, { method: "POST", body: JSON.stringify(body) }),
  getPaperCandidates: (minUpside = 15) =>
    fetchApi<{ candidates: PaperCandidate[] }>(`/portfolio/paper/candidates?min_upside_pct=${minUpside}`),
  getTradeJournal: (params: {
    side?: "BUY" | "SELL";
    symbol?: string;
    start?: string;
    end?: string;
    only_annotated?: boolean;
    limit?: number;
    offset?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return fetchApi<{ trades: JournalTradeItem[]; total: number; options: JournalOptions }>(
      `/portfolio/journal${qs.toString() ? `?${qs.toString()}` : ""}`,
    );
  },
  getTradeJournalAnalysis: (params: { start?: string; end?: string } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    });
    return fetchApi<JournalAnalysis>(
      `/portfolio/journal/analysis${qs.toString() ? `?${qs.toString()}` : ""}`,
    );
  },
  updateTradeJournalEntry: (tradeId: number, body: JournalEntryUpdate) =>
    fetchApi<{ trade_id: number } & JournalEntryUpdate>(`/portfolio/journal/trades/${tradeId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getPriceOnDate: (symbol: string, date?: string) =>
    fetchApi<{ symbol: string; date: string | null; price: number }>(
      `/portfolio/stocks/${symbol}/price-on-date${date ? `?date=${date}` : ""}`,
    ),
  getChartMemos: (symbol: string) =>
    fetchApi<ChartDateMemoItem[]>(`/portfolio/stocks/${symbol}/chart-memos`),
  createChartMemo: (symbol: string, body: { event_date: string; body: string }) =>
    fetchApi<{ message: string; memo: ChartDateMemoItem }>(
      `/portfolio/stocks/${symbol}/chart-memos`,
      { method: "POST", body: JSON.stringify(body) },
    ),
  /** 저장된 '오늘의 토론방' 분석 조회 (분석 실행 안 함) */
  getPrivacy: () => fetchApi<{ enabled: boolean; pin_required: boolean }>("/privacy"),

  setPrivacy: (enabled: boolean, pin?: string) =>
    fetchApi<{ enabled: boolean; pin_required: boolean }>("/privacy", {
      method: "POST",
      body: JSON.stringify({ enabled, pin }),
    }),

  getStockNote: (symbol: string) =>
    fetchApi<StockNoteResponse>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note`),

  saveStockNote: (symbol: string, body: string, filename: string | null) =>
    fetchApi<StockNoteResponse>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note`, {
      method: "PUT",
      body: JSON.stringify({ body, filename }),
    }),

  deleteStockNote: (symbol: string) =>
    fetchApi<StockNoteResponse>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note`, { method: "DELETE" }),

  getStockNoteVersion: (symbol: string, id: number) =>
    fetchApi<StockNote>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note/versions/${id}`),

  restoreStockNote: (symbol: string, id: number) =>
    fetchApi<StockNoteResponse>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note/versions/${id}/restore`, {
      method: "POST",
    }),

  getStockReportJob: (symbol: string) =>
    fetchApi<StockReportJob>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note/generate`),

  generateStockReport: (symbol: string) =>
    fetchApi<StockReportJob>(`/portfolio/stocks/${encodeURIComponent(symbol)}/note/generate`, { method: "POST" }),

  getBoardDigests: (symbol: string) =>
    fetchApi<BoardDigest[]>(`/portfolio/stocks/${symbol}/board-digest`),
  /** 버튼 클릭 시에만: 오늘 토론방 글 수집·AI 분석 */
  runBoardDigest: (symbol: string) =>
    fetchApi<BoardDigest>(`/portfolio/stocks/${symbol}/board-digest`, { method: "POST" }),
  deleteChartMemo: (memoId: number) =>
    fetchApi<{ message: string }>(`/portfolio/chart-memos/${memoId}`, { method: "DELETE" }),
  /** 차트 조회용 임시 등록 (qty=0, 보유 목록 제외) */
  ensureStock: (symbol: string) =>
    fetchApi<{ message: string; created: boolean; stock: StockItem }>(
      `/portfolio/stocks/${encodeURIComponent(symbol)}/ensure`,
      { method: "POST" },
    ),
  /** 같은 섹터의 다른 보유·관심 종목 묶어보기 */
  getRelatedSectorStocks: (symbol: string, limit = 12) =>
    fetchApi<SectorPeersResponse>(
      `/portfolio/stocks/${encodeURIComponent(symbol)}/related-sector?limit=${limit}`,
    ),

  // ── 알림 ──────────────────────────────────────
  getAlerts: (unreadOnly?: boolean) =>
    fetchApi<Alert[]>(`/alerts${unreadOnly ? "?unread_only=true" : ""}`),
  markAllRead: () =>
    fetchApi<unknown>("/alerts/read-all", { method: "PATCH" }),

  // ── AI 분석 ────────────────────────────────────
  analyzeContent: (payload: {
    url?: string;
    text?: string;
    title?: string;
    channel_name?: string;
    analysis_provider?: AnalysisProvider;
  }) =>
    fetchApi<AnalysisResult>("/intel/analyze", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  reanalyzeContent: (contentId: number, analysisProvider?: AnalysisProvider) =>
    fetchApi<AnalysisResult>(`/intel/reanalyze/${contentId}`, {
      method: "POST",
      body: JSON.stringify({ analysis_provider: analysisProvider }),
    }),
  getAnalysisProviders: () => fetchApi<AnalysisProvidersResponse>("/intel/providers"),
  getIntelContents: (sourceType?: string) =>
    fetchApi<IntelContent[]>(
      `/intel/contents${sourceType ? `?source_type=${sourceType}` : ""}`
    ),
  getIntelContent: (id: number) => fetchApi<IntelContent>(`/intel/contents/${id}`),

  patchIntelHighlights: (id: number, highlights: UserHighlights) =>
    fetchApi<{ ok: boolean; user_highlights: UserHighlights }>(
      `/intel/contents/${id}/highlights`,
      { method: "PATCH", body: JSON.stringify(highlights) },
    ),
  setIntelContentScope: (id: number, scope: "knowledge" | "market") =>
    fetchApi<{ ok: boolean; content: IntelContent }>(`/intel/contents/${id}/scope`, {
      method: "PATCH",
      body: JSON.stringify({ scope }),
    }),
  getStockIssues: (symbol: string) =>
    fetchApi<StockIssues>(`/intel/stocks/${symbol}/issues`),
  getMoveCauses: (symbol: string, fromDate?: string, toDate?: string) => {
    const params = new URLSearchParams();
    if (fromDate) params.set("from_date", fromDate);
    if (toDate) params.set("to_date", toDate);
    const q = params.toString();
    return fetchApi<MoveCausesResponse>(
      `/intel/stocks/${symbol}/move-causes${q ? `?${q}` : ""}`,
    );
  },

  getStockChart: (symbol: string, period: string, endDate?: string) =>
    fetchApi<StockChartResponse>(
      `/portfolio/stocks/${symbol}/chart?period=${period}${endDate ? `&end_date=${endDate}` : ""}`,
    ),

  // ── 재정허브 ──────────────────────────────────
  getFinanceState: () => fetchApi<FinanceHubState>("/finance/state"),
  saveFinanceState: (body: FinanceHubState) =>
    fetchApi<FinanceHubState>("/finance/state", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  resetFinanceState: () =>
    fetchApi<FinanceHubState>("/finance/state", { method: "DELETE" }),
  getLedgerState: () => fetchApi<FinanceLedgerState>("/finance/ledger"),
  saveLedgerState: (body: FinanceLedgerState) =>
    fetchApi<FinanceLedgerState>("/finance/ledger", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  resetLedgerState: () =>
    fetchApi<FinanceLedgerState>("/finance/ledger", { method: "DELETE" }),
  getLedgerInbox: () =>
    fetchApi<{ items: LedgerInboxItem[] }>("/finance/ledger/inbox"),
  addLedgerInboxItem: (pin: string, body: LedgerInboxItemDraft) =>
    fetchApi<LedgerInboxItem>("/finance/ledger/inbox", {
      method: "POST",
      body: JSON.stringify({ pin, ...body }),
    }),
  deleteLedgerInboxItem: (id: string) =>
    fetchApi<{ ok: boolean }>(`/finance/ledger/inbox/${id}`, { method: "DELETE" }),
  getFinanceStockSnapshot: () =>
    fetchApi<FinanceStockSnapshot>("/finance/stock-snapshot"),
  getLeverageAnalysis: (startDate: string, principal: number, annualRate: number) =>
    fetchApi<LeverageAnalysisResult>(
      `/finance/leverage-analysis?start_date=${startDate}&principal=${principal}&annual_rate=${annualRate}`,
    ),
  recordFinanceAssetSnapshot: (body: Omit<FinanceAssetSnapshot, "date"> & { date?: string }) =>
    fetchApi<FinanceAssetSnapshot>("/finance/asset-snapshot", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getFinanceAssetSnapshots: (days = 180) =>
    fetchApi<{ items: FinanceAssetSnapshot[] }>(`/finance/asset-snapshot?days=${days}`),
  getCashflowOpinion: (year: number, month: number) =>
    fetchApi<CashflowOpinionResult | null>(`/finance/ledger/cashflow-opinion?year=${year}&month=${month}`),
  generateCashflowOpinion: (year: number, month: number, analysisProvider?: AnalysisProvider) =>
    fetchApi<CashflowOpinionResult>("/finance/ledger/cashflow-opinion", {
      method: "POST",
      body: JSON.stringify({ year, month, analysis_provider: analysisProvider }),
      signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
    }),
  // ── 노후생활 (은퇴 설계) ──────────────────────
  getRetireProfile: () => fetchApi<RetireProfile>("/finance/retirement/profile"),
  saveRetireProfile: (body: Partial<RetireProfile>) =>
    fetchApi<RetireProfile>("/finance/retirement/profile", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getRetirementSnapshot: () => fetchApi<RetirementSnapshot>("/finance/retirement/snapshot"),
  getRetirementOpinion: () => fetchApi<RetirementOpinion | null>("/finance/retirement/opinion"),
  generateRetirementOpinion: (analysisProvider?: AnalysisProvider) =>
    fetchApi<RetirementOpinion>("/finance/retirement/opinion", {
      method: "POST",
      body: JSON.stringify({ analysis_provider: analysisProvider }),
      signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
    }),
  getRetirementReviews: () => fetchApi<RetirementReview[]>("/finance/retirement/reviews"),
  runRetirementReview: (analysisProvider?: AnalysisProvider) =>
    fetchApi<RetirementReview>("/finance/retirement/reviews/run", {
      method: "POST",
      body: JSON.stringify({ analysis_provider: analysisProvider }),
      signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
    }),

  // ── 브로커 예수금 동기화 ──────────────────────
  getBrokerDeposits: () =>
    fetchApi<{ deposits: { account_no: string; broker: string; name: string; institution: string; amount: number }[]; count: number }>("/finance/broker-deposits"),
  syncBrokerDeposits: () =>
    fetchApi<{ updated: number; added: number; deposits: unknown[] }>("/finance/sync-broker-deposits", { method: "POST" }),

  // ── 오픈뱅킹 ──────────────────────────────────
  getOpenbankingStatus: () =>
    fetchApi<{ configured: boolean; connected: boolean; user_seq_no?: string; token_expires_at?: string; accounts: OpenbankingAccount[]; account_count: number }>("/finance/openbanking/status"),
  getOpenbankingAuthUrl: () =>
    fetchApi<{ url: string; redirect_uri: string }>("/finance/openbanking/auth"),
  getOpenbankingAccounts: () =>
    fetchApi<{ accounts: OpenbankingAccount[]; count: number }>("/finance/openbanking/accounts"),
  syncOpenbanking: () =>
    fetchApi<{ updated: number; added: number; errors: { bank: string; error: string }[] }>("/finance/openbanking/sync", { method: "POST" }),
  disconnectOpenbanking: () =>
    fetchApi<{ ok: boolean; message: string }>("/finance/openbanking", { method: "DELETE" }),

  exportFinanceBackup: () => fetchApi<FinanceHubBackup>("/finance/backup"),
  restoreFinanceBackup: (body: FinanceHubBackup | Record<string, unknown>) =>
    fetchApi<FinanceBackupRestoreResult>("/finance/backup/restore", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ── 포트폴리오 AI 분석 ─────────────────────────
  getPortfolioAnalysis: () =>
    fetchApi<PortfolioAIAnalysisResult | null>("/portfolio/ai-analysis"),

  generatePortfolioAnalysis: (analysisProvider?: AnalysisProvider) =>
    fetchApi<PortfolioAIAnalysisResult>("/portfolio/ai-analysis", {
      method: "POST",
      body: JSON.stringify({ analysis_provider: analysisProvider ?? null }),
      signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
    }),

  // ── 헬스 ──────────────────────────────────────
  health: () => fetchApi<{ status: string; demo_mode?: boolean }>("/health"),
};

export interface DemoModeStatus {
  demo_mode: boolean;
  source: "database" | "env";
  env_default: boolean;
  pin_configured: boolean;
  message?: string;
}

export const settingsApi = {
  getDemoMode: () => fetchApi<DemoModeStatus>("/settings/demo-mode"),
  setDemoMode: (enabled: boolean, pin: string) =>
    fetchApi<DemoModeStatus>("/settings/demo-mode", {
      method: "PATCH",
      body: JSON.stringify({ enabled, pin }),
    }),
};

export interface DbBackupSummary {
  tables: string[];
  counts: Record<string, number>;
}

export interface DbInfo {
  db_path: string;
  exists: boolean;
  backup_dir: string;
  backup_count: number;
  size_bytes?: number;
  modified_at?: string;
  summary?: DbBackupSummary;
}

export interface DbBackupItem {
  filename: string;
  label: string;
  created_at: string;
  size_bytes: number;
}

export const systemApi = {
  getDbInfo: () => fetchApi<DbInfo>("/system/db"),
  listBackups: () =>
    fetchApi<{ backups: DbBackupItem[]; db: DbInfo }>("/system/db/backups"),
  createBackup: (label = "manual") =>
    fetchApi<{ backup: DbBackupItem & { summary?: DbBackupSummary }; backups: DbBackupItem[] }>(
      "/system/db/backups",
      { method: "POST", body: JSON.stringify({ label }) },
    ),
  restoreBackup: (filename: string) =>
    fetchApi<{
      ok: boolean;
      restored_from: string;
      pre_restore_backup: string | null;
      message: string;
      summary?: DbBackupSummary;
    }>("/system/db/restore", {
      method: "POST",
      body: JSON.stringify({ filename }),
    }),
  deleteBackup: (filename: string) =>
    fetchApi<{ ok: boolean; backups: DbBackupItem[] }>(
      `/system/db/backups/${encodeURIComponent(filename)}`,
      { method: "DELETE" },
    ),
  devRestart: (label = "pre_restart") =>
    fetchApi<{ ok: boolean; message: string; backup: DbBackupItem }>(
      "/system/dev/restart",
      { method: "POST", body: JSON.stringify({ label }) },
    ),
};

export interface StockChartBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  change_rate: number;
  ma5: number;
  ma20: number;
  ma60: number;
}

export interface StockChartResponse {
  symbol: string;
  name: string;
  sector: string | null;
  avg_price: number;
  current_price: number;
  profit_rate: number;
  period: string;
  data: StockChartBar[];
}

export interface Alert {
  id: number;
  symbol: string;
  type: "PRICE_SURGE" | "PRICE_DROP" | "NEWS" | "TARGET_BUY" | "TARGET_SELL";
  message: string;
  change_rate: number;
  is_read: boolean;
  created_at: string;
  created_at_kst?: string | null;
}

export type AnalysisProvider = "claude" | "openai" | "gemini";

export interface AnalysisProviderInfo {
  id: AnalysisProvider;
  label: string;
  available: boolean;
  model: string;
}

export interface AnalysisProvidersResponse {
  default: AnalysisProvider;
  ai_fallback: boolean;
  ai_skip_if_cached: boolean;
  enable_bulk_youtube_analyze: boolean;
  providers: AnalysisProviderInfo[];
}

export interface AnalysisLog {
  level: "info" | "warn" | "error";
  msg: string;
  ts: string;
}

export interface StockIssueItem {
  stock_id: number;
  symbol: string | null;
  name: string | null;
  issue_summary: string;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
}

export interface MacroTopic {
  topic: string;
  summary: string;
  sentiment: string;
  impact?: string;
}

export interface MacroAnalysis {
  summary: string;
  topics: MacroTopic[];
}

export interface SectorAnalysisItem {
  sector: string;
  summary: string;
  sentiment: string;
  outlook?: string;
  mentioned_stocks?: string[];
}

export interface KeyPointItem {
  text: string;
  importance?: "high" | "normal" | "low";
  by?: "ai" | "user";
}

export interface UserHighlights {
  pinned_key_point_indexes: number[];
  user_key_points: string[];
  snippets: {
    id: string;
    field: string;
    text: string;
    note?: string;
    color?: string;
    created_at?: string;
  }[];
}

export interface AnalysisResult {
  id: number;
  source_type: string;
  source_url?: string | null;
  source_title?: string | null;
  summary: string;
  key_points: (string | KeyPointItem)[];
  mentioned_stocks: string[];
  mentioned_sectors: string[];
  keywords: string[];
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE";
  analyzed_at: string | null;
  stock_issues: StockIssueItem[];
  macro_analysis: MacroAnalysis;
  sector_analysis: SectorAnalysisItem[];
  source_document?: string | null;
  content_scope?: "knowledge" | "market" | string;
  user_highlights?: UserHighlights;
  logs: AnalysisLog[];
}

export interface IntelContent {
  id: number;
  source_type: string;
  source_url: string | null;
  source_title: string | null;
  channel_name: string | null;
  summary: string | null;
  key_points?: (string | KeyPointItem)[];
  user_highlights?: UserHighlights;
  keywords?: string[];
  mentioned_stocks: string[];
  mentioned_sectors: string[];
  macro_analysis?: MacroAnalysis;
  sector_analysis?: SectorAnalysisItem[];
  stock_issues?: StockIssueItem[];
  source_document?: string | null;
  sentiment: string | null;
  analyzed_at: string | null;
  content_scope?: "knowledge" | "market" | string;
}

export interface ChartBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ma5: number;
  ma20: number;
  ma60: number;
}

export interface StockIssueTimeline {
  id: number;
  issue_summary: string;
  sentiment: string;
  source_type: string | null;
  source_url: string | null;
  source_title: string | null;
  created_at: string;
  analyzed_at?: string | null;
  published_at?: string | null;
  event_date?: string | null;
  match_source?: string | null;
}

export interface StockIssues {
  symbol: string;
  name: string;
  issues: StockIssueTimeline[];
}

export interface MoveCause {
  id: number;
  event_date: string;
  change_pct: number;
  direction: "up" | "down";
  close_price: number | null;
  reason: string;
  sentiment: string;
  key_factors: string[];
  source_urls: string[];
  confidence: string | null;
  analysis_provider: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface MoveCausesResponse {
  symbol: string;
  name: string;
  causes: MoveCause[];
}

export interface ExplainMoveResult extends MoveCause {
  logs: AnalysisLog[];
}

// ── 신호(Signal) 타입 ───────────────────────────────────
export interface MacroSignal {
  id: number;
  content_id: number;
  topic: string;
  summary: string | null;
  sentiment: string | null;
  impact: string | null;
  event_date: string | null;
  created_at: string | null;
}

export interface SectorSignal {
  id: number;
  content_id: number;
  sector: string;
  summary: string | null;
  sentiment: string | null;
  outlook: string | null;
  mentioned_stocks: string[] | null;
  event_date: string | null;
  created_at: string | null;
}

export interface StockSignal {
  id: number;
  content_id: number;
  symbol: string | null;
  stock_name: string;
  is_portfolio: boolean;
  summary: string | null;
  sentiment: string | null;
  event_date: string | null;
  created_at: string | null;
}

export interface DailyBriefing {
  date: string;
  content_count: number;
  macro_count: number;
  sector_count: number;
  stock_count: number;
  sentiment_counts: Record<string, number>;
  top_topics: { topic: string; count: number }[];
  contents: {
    id: number; source_type: string; source_title: string | null;
    channel_name: string | null; summary: string | null; sentiment: string | null; analyzed_at: string | null;
  }[];
}

export interface MacroHub {
  days: number;
  total: number;
  topics: { topic: string; count: number; signals: MacroSignal[] }[];
}

export interface SectorHub {
  days: number;
  total: number;
  sectors: {
    sector: string; count: number;
    positive: number; neutral: number; negative: number;
    signals: SectorSignal[];
  }[];
}

export interface PortfolioReminder {
  symbol: string;
  stock_name: string;
  current_price: number | null;
  change_rate: number | null;
  signal_count: number;
  latest_date: string | null;
  latest_sentiment: string | null;
  signals: StockSignal[];
}

export interface SharedSignalItem {
  type: "sector" | "macro";
  id: number;
  content_id: number;
  summary: string | null;
  sentiment: string | null;
  event_date: string | null;
  label: string;
  sector?: string;
  topic?: string;
  outlook?: string | null;
  impact?: string | null;
  mentioned_stocks?: string[];
  source_type?: string | null;
  source_url?: string | null;
  source_title?: string | null;
  channel_name?: string | null;
  keywords?: string[];
}

export interface SharedSignalsResponse {
  symbol: string;
  name: string;
  normalized_sector: string | null;
  sector_signals: SharedSignalItem[];
  macro_signals: SharedSignalItem[];
}

export interface RelatedAnalysisItem {
  score: number;
  type: "sector" | "macro" | "peer_stock" | "keyword";
  id: number;
  label: string;
  summary: string | null;
  sentiment: string | null;
  event_date: string | null;
  date_distance: number;
  match_reasons: string[];
  source_type?: string | null;
  source_url?: string | null;
  source_title?: string | null;
  channel_name?: string | null;
  outlook?: string | null;
  impact?: string | null;
}

export interface SignalAccuracyBucket {
  hit_rate: number | null;
  sample_count: number;
  avg_magnitude?: number | null;
  insufficient_data?: boolean;
}

export interface SignalAccuracyBlock {
  overall_hit_rate: number | null;
  sample_count: number;
  avg_magnitude?: number | null;
  by_check_days: Record<string, SignalAccuracyBucket>;
  by_sector?: Record<string, SignalAccuracyBucket>;
  by_topic?: Record<string, SignalAccuracyBucket>;
  best_check_days?: number;
  insufficient_data?: boolean;
}

export interface LeadLagBucket {
  sample_count: number;
  avg_lead_days: number | null;
  median_lead_days: number | null;
  pct_signal_leads: number | null;
  insufficient_data?: boolean;
}

export interface LeadLagSummary {
  window_days: number;
  total_pairs: number;
  aligned_only: boolean;
  by_type: Record<string, LeadLagBucket>;
  by_sector: Record<string, Record<string, LeadLagBucket>>;
  by_macro_topic: Record<string, LeadLagBucket>;
  insights: string[];
  min_sample: number;
  disclaimer: string;
}

export interface SignalGapCandidate {
  id: number;
  source_type: string;
  source_title: string | null;
  channel_name: string | null;
  published_at: string | null;
  analyzed_at: string | null;
}

export interface SignalGapCandidatesResponse {
  total: number;
  offset: number;
  limit: number;
  items: SignalGapCandidate[];
}

export interface SignalAccuracyResponse {
  sector: SignalAccuracyBlock;
  macro: SignalAccuracyBlock;
  stock: SignalAccuracyBlock;
  best_signal_window_days: number | null;
  total_outcomes: number;
  disclaimer: string;
  min_sample_for_rate: number;
}

export interface PatternLibraryItem {
  id: number;
  pattern_name: string;
  trigger_topic: string;
  trigger_sentiment: string;
  target_sector: string;
  check_days: number;
  avg_move_pct: number | null;
  hit_count: number;
  total_count: number;
  hit_rate: number | null;
  insufficient_data: boolean;
  last_occurred: string | null;
  example_dates: string[];
}

export interface ProviderAccuracyBucket {
  hit_rate: number | null;
  sample_count: number;
  avg_magnitude: number | null;
  insufficient_data: boolean;
}

export interface ProviderAccuracyResponse {
  providers: Record<string, ProviderAccuracyBucket>;
  recommended_provider: string | null;
  min_sample_for_recommend: number;
  days: number;
  disclaimer: string;
}

export interface SectorRotationBucket {
  early_score: number;
  late_score: number;
  delta: number;
  trend: "상승" | "하락" | "유지";
  signal_count: number;
  insufficient_data: boolean;
}

export interface SectorRotationEntry extends SectorRotationBucket {
  sector: string;
}

export interface SectorRotationResponse {
  window_days: number;
  rising_sectors: SectorRotationEntry[];
  falling_sectors: SectorRotationEntry[];
  all_sectors: Record<string, SectorRotationBucket>;
  warnings: string[];
  disclaimer: string;
}

export interface ScenarioMatchedPattern {
  pattern_name: string;
  target_sector: string;
  avg_move_pct: number | null;
  hit_rate: number | null;
  total_count: number;
  insufficient_data: boolean;
}

export interface ScenarioContribution {
  symbol: string;
  name: string;
  sector: string | null;
  matched_pattern: string | null;
  avg_move_pct: number | null;
  weight_pct: number;
  contribution_pct: number;
}

export interface ScenarioSimulationResult {
  trigger_topic: string;
  trigger_sentiment: string;
  no_pattern_found: boolean;
  matched_patterns: ScenarioMatchedPattern[];
  estimated_total_change_pct: number;
  estimated_pnl: number;
  total_portfolio_value: number;
  contributions: ScenarioContribution[];
  disclaimer: string;
}

export interface ThesisSignalRef {
  id: number;
  event_date: string | null;
  sentiment: string | null;
}

export interface InvestmentThesisItem {
  id: number;
  stock_id: number;
  symbol: string | null;
  stock_name: string | null;
  title: string;
  body: string | null;
  category: "macro" | "sector" | "product" | "earnings";
  time_horizon: "short" | "mid" | "long";
  status: "active" | "confirmed" | "invalidated" | "expired";
  supporting_signals: ThesisSignalRef[];
  contradicting_signals: ThesisSignalRef[];
  support_count: number;
  contradict_count: number;
  validation_score: number | null;
  last_validated_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export const signalApi = {
  getDaily: (days = 7) =>
    fetchApi<{ days: number; since: string; briefings: DailyBriefing[] }>(`/intel/daily?days=${days}`),
  getMacro: (days = 30, topic?: string) =>
    fetchApi<MacroHub>(`/intel/macro?days=${days}${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`),
  getSectors: (days = 30, sector?: string) =>
    fetchApi<SectorHub>(`/intel/sectors?days=${days}${sector ? `&sector=${encodeURIComponent(sector)}` : ""}`),
  getReminders: (days = 30) =>
    fetchApi<{ days: number; total_signals: number; reminders: PortfolioReminder[] }>(`/intel/portfolio/remind?days=${days}`),
  getSharedSignals: (symbol: string, days = 90) =>
    fetchApi<SharedSignalsResponse>(`/intel/stocks/${symbol}/shared-signals?days=${days}`),
  getRelated: (symbol: string, date: string, windowDays = 7) =>
    fetchApi<{ symbol: string; name: string; event_date: string; total: number; related: RelatedAnalysisItem[] }>(
      `/intel/stocks/${symbol}/related?date=${encodeURIComponent(date)}&window_days=${windowDays}`,
    ),
  getCoMentioned: (symbol: string, days = 90, limit = 10) =>
    fetchApi<CoMentionedResponse>(
      `/intel/stocks/${symbol}/co-mentioned?days=${days}&limit=${limit}`,
    ),
  backfill: () => fetchApi<{ ok: boolean; result: Record<string, number> }>("/intel/signals/backfill", { method: "POST" }),
  getSignalAccuracy: () => fetchApi<SignalAccuracyResponse>("/intel/signal-accuracy"),
  evaluateSignalOutcomes: () =>
    fetchApi<{ ok: boolean; evaluation: Record<string, number>; accuracy: SignalAccuracyResponse }>(
      "/intel/signal-outcomes/evaluate",
      { method: "POST" },
    ),
  getLeadLag: (params?: { sector?: string; symbol?: string; aligned_only?: boolean; window_days?: number }) => {
    const q = new URLSearchParams();
    if (params?.sector) q.set("sector", params.sector);
    if (params?.symbol) q.set("symbol", params.symbol);
    if (params?.aligned_only === false) q.set("aligned_only", "false");
    if (params?.window_days) q.set("window_days", String(params.window_days));
    const qs = q.toString();
    return fetchApi<LeadLagSummary>(`/intel/lead-lag${qs ? `?${qs}` : ""}`);
  },
  computeLeadLag: (windowDays = 15) =>
    fetchApi<{ ok: boolean; computation: Record<string, number>; summary: LeadLagSummary }>(
      `/intel/lead-lag/compute?window_days=${windowDays}`,
      { method: "POST" },
    ),
  getRecommendations: (days = 30, sector?: string) =>
    fetchApi<{ days: number; sector: string | null; total: number; recommendations: StockRecommendation[] }>(
      `/intel/recommendations?days=${days}${sector ? `&sector=${encodeURIComponent(sector)}` : ""}`,
    ),
  getGapCandidates: (limit = 10, offset = 0) =>
    fetchApi<SignalGapCandidatesResponse>(`/intel/signals/gap-candidates?limit=${limit}&offset=${offset}`),
  getPatterns: () => fetchApi<{ patterns: PatternLibraryItem[] }>("/intel/patterns"),
  extractPatterns: () =>
    fetchApi<{ ok: boolean; extraction: Record<string, number>; patterns: PatternLibraryItem[] }>(
      "/intel/patterns/extract",
      { method: "POST" },
    ),
  getProviderAccuracy: (days = 90) =>
    fetchApi<ProviderAccuracyResponse>(`/intel/providers/accuracy?days=${days}`),
  getSectorRotation: (windowDays = 30) =>
    fetchApi<SectorRotationResponse>(`/intel/sector-rotation?window_days=${windowDays}`),
  simulateScenario: (triggerTopic: string, triggerSentiment: string) =>
    fetchApi<ScenarioSimulationResult>(
      `/intel/portfolio/simulate?trigger_topic=${encodeURIComponent(triggerTopic)}&trigger_sentiment=${encodeURIComponent(triggerSentiment)}`,
    ),
  getTheses: (status?: string) =>
    fetchApi<{ theses: InvestmentThesisItem[] }>(`/intel/theses${status ? `?status=${status}` : ""}`),
  createThesis: (payload: { stock_id: number; title: string; body?: string; category: string; time_horizon?: string }) =>
    fetchApi<{ ok: boolean; id: number }>("/intel/theses", { method: "POST", body: JSON.stringify(payload) }),
  updateThesisStatus: (id: number, status: string) =>
    fetchApi<{ ok: boolean; id: number; status: string }>(`/intel/theses/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  validateTheses: () =>
    fetchApi<{ ok: boolean; validation: Record<string, number>; theses: InvestmentThesisItem[] }>(
      "/intel/theses/validate",
      { method: "POST" },
    ),
};

// ── 목표가 · 미국 리포트 ─────────────────────────────────
export interface PriceTarget {
  id: number;
  symbol: string;
  source: string;
  analyst: string | null;
  target_price: number;
  rating: string | null;
  report_date: string | null;
  currency: string;
  is_consensus: boolean;
  source_url: string | null;
  source_title: string | null;
  notes: string | null;
  fetched_at: string | null;
}

export interface StockTargetSetting {
  symbol: string;
  avg_window_days: number;
  weight_pct: number;
  custom_profit_pct: number;
}

export interface PriceTargetSearchArticle {
  title: string;
  url: string;
  published?: string | null;
  snippet?: string | null;
  used_in_target?: boolean;
}

export interface KisSupplyCheck {
  available: boolean;
  passed: number;
  total: number;
  latest_date?: string | null;
  items: { label: string; passed: boolean; unavailable?: boolean }[];
}

export interface KisInvestOpinion {
  report_date: string | null;
  broker: string;
  rating: string | null;
  prev_rating?: string | null;
  target_price: number | null;
  prev_close?: number | null;
  upside_pct?: number | null;
  source?: string;
}

export interface KisInvestorTrendRow {
  date: string | null;
  close?: number | null;
  change?: number | null;
  foreign_net_qty?: number | null;
  institution_net_qty?: number | null;
  personal_net_qty?: number | null;
  foreign_net_amount?: number | null;
  institution_net_amount?: number | null;
}

export interface KisInvestInfo {
  symbol: string;
  source: string;
  fetched_at: string;
  opinions: KisInvestOpinion[];
  opinions_by_broker: KisInvestOpinion[];
  investor_trend: KisInvestorTrendRow[];
  supply_check: KisSupplyCheck;
}

export interface StockInvestmentInfo {
  market_cap?: string | null;
  market_cap_rank?: string | null;
  listed_shares?: string | null;
  face_value_trading_unit?: string | null;
  foreign_limit_shares?: string | null;
  foreign_held_shares?: string | null;
  foreign_exhaustion_rate?: string | null;
  foreign_holding_rate?: string | null;
  consensus_rating?: string | null;
  consensus_target_price?: string | null;
  consensus_rating_score?: string | null;
  consensus_target_price_numeric?: string | null;
  week52_range?: string | null;
  week52_high?: string | null;
  week52_low?: string | null;
  per_eps?: string | null;
  forward_per_eps?: string | null;
  pbr_bps?: string | null;
  per?: string | null;
  eps?: string | null;
  forward_per?: string | null;
  forward_eps?: string | null;
  pbr?: string | null;
  bps?: string | null;
  dividend_yield?: string | null;
  industry_per?: string | null;
  industry_change_pct?: string | null;
  consensus_date?: string | null;
  consensus_opinion_line?: string | null;
  dividend_amount?: string | null;
  trading_volume?: string | null;
  trading_value?: string | null;
  table_rows?: StockBasicsTableRow[];
  [key: string]: string | null | StockBasicsTableRow[] | undefined;
}

export interface StockBasicsNewsItem {
  title: string;
  url: string;
  published?: string;
}

export interface StockBasicsTableRow {
  label: string;
  value: string;
}

export interface StockQuoteSnapshot {
  close_price?: string | null;
  change?: string | null;
  change_pct?: string | null;
  change_direction?: string | null;
  market_status?: string | null;
  traded_at?: string | null;
  exchange?: string | null;
  items?: StockBasicsTableRow[];
  [key: string]: string | null | StockBasicsTableRow[] | undefined;
}

export interface StockInvestorTrendRow {
  date?: string;
  close_price?: string | null;
  change?: string | null;
  change_direction?: string | null;
  volume?: string | null;
  foreign_net_buy?: string | null;
  foreign_holding_rate?: string | null;
  institution_net_buy?: string | null;
  individual_net_buy?: string | null;
}

export interface StockFinancePeriod {
  key?: string;
  title?: string;
  is_consensus?: boolean;
}

export interface StockFinanceRow {
  title?: string;
  columns?: Record<string, string | null | undefined>;
}

export interface StockFinanceTable {
  period_type?: string;
  periods?: StockFinancePeriod[];
  rows?: StockFinanceRow[];
}

export interface StockIndustryPeer {
  symbol?: string;
  name?: string;
  close_price?: string | null;
  change_pct?: string | null;
  change_direction?: string | null;
  market_cap?: string | null;
}

export interface StockResearchReport {
  broker?: string | null;
  title?: string | null;
  date?: string | null;
  target_price?: string | null;
  report_id?: number | null;
  url?: string | null;
}

export interface StockBasics {
  symbol: string;
  name: string;
  source: string;
  fetched_at: string;
  investment_info: StockInvestmentInfo;
  quote?: StockQuoteSnapshot;
  investment_table?: StockBasicsTableRow[];
  quote_table?: StockBasicsTableRow[];
  investor_trends?: StockInvestorTrendRow[];
  financials?: {
    annual?: StockFinanceTable;
    quarterly?: StockFinanceTable;
  };
  industry_peers?: StockIndustryPeer[];
  research_reports?: StockResearchReport[];
  corporation_summary?: Record<string, string>;
  overview: string;
  news: StockBasicsNewsItem[];
}

export interface VolatilityIssue {
  date: string;
  period: "daily" | "weekly";
  change_pct: number;
  direction: "up" | "down";
  close?: number;
  label: string;
  reason?: string;
  cause_source?: string;
  confidence?: string | null;
  key_factors?: string[];
  week_start?: string;
  week_end?: string;
  week_key?: string;
  summary?: string;
  daily_moves_in_week?: number;
  related_issues?: {
    summary: string;
    sentiment: string | null;
    source_title?: string | null;
    source_url?: string | null;
  }[];
}

export interface HoldingsAnalysis {
  symbol: string;
  name: string;
  is_holding: boolean;
  eligible: boolean;
  message?: string;
  qty?: number;
  avg_price?: number;
  current_price?: number;
  profit_rate?: number;
  headline?: string;
  investment_info?: StockInvestmentInfo;
  quote?: StockQuoteSnapshot;
  investment_table?: StockBasicsTableRow[];
  quote_table?: StockBasicsTableRow[];
  investor_trends?: StockInvestorTrendRow[];
  financials?: {
    annual?: StockFinanceTable;
    quarterly?: StockFinanceTable;
  };
  industry_peers?: StockIndustryPeer[];
  research_reports?: StockResearchReport[];
  corporation_summary?: Record<string, string>;
  overview?: string;
  business_profile?: {
    core_business?: string;
    main_products?: string[];
    cash_cow?: string;
    revenue_model?: string;
    competitive_edge?: string;
  } | null;
  news?: StockBasicsNewsItem[];
  daily_issues?: VolatilityIssue[];
  weekly_issues?: VolatilityIssue[];
  fetched_at?: string;
  source?: string;
}

export interface UsMarketQuote {
  name: string;
  ticker?: string;
  category?: string;
  unit?: "index" | "fx" | "yield" | "price" | "stock" | "futures";
  close?: number;
  change_pct?: number;
  change?: number;
  date?: string;
  as_of?: string;
  as_of_label?: string;
  error?: string;
  /** 시간외(after-hours) 거래가 — us_stocks 항목에만 존재 */
  post_market_price?: number;
  post_market_change?: number;
  post_market_change_pct?: number;
  market_state?: string;
  post_market_as_of_label?: string;
  /** 뉴스 기반으로 추출된 이슈 종목 (고정 추적 종목 외) */
  is_issue?: boolean;
  issue_reason?: string;
  /** 영향받는 한국 종목 (설정 화면에서 등록) */
  korea_related?: string;
  /** 섹터 (설정 화면 추적 종목 카테고리) */
  sector?: string;
  /** ADR 등 — 클릭 시 비교할 국내 종목코드 (설정 화면에서 등록) */
  compare_krx_symbol?: string;
}

export interface UsTickerHistoryPoint {
  date: string;
  close: number;
}

export interface UsTickerHistory {
  ticker: string;
  period?: string;
  points: UsTickerHistoryPoint[];
  error?: string;
}

export interface TrackedUsStock {
  ticker: string;
  name_kr: string;
  sector: string;
  sector_label?: string;
  korea_related?: string | null;
  compare_krx_symbol?: string | null;
}

export type UsMarketInterpretationTopic =
  | "us_indices"
  | "commodity"
  | "fx"
  | "treasury"
  | "us_stocks";

export interface UsMarketInterpretation {
  summary?: string;
  bullets?: string[];
  source_indexes?: number[];
}

export interface UsMarketArticle {
  index: number;
  topic: UsMarketInterpretationTopic;
  title: string;
  url: string;
  published?: string | null;
  published_at?: string | null;
  snippet?: string | null;
}

export interface UsMarketLiveSnapshot {
  us_indices: UsMarketQuote[];
  us_futures: UsMarketQuote[];
  commodity: UsMarketQuote[];
  fx: UsMarketQuote[];
  treasury: UsMarketQuote[];
  us_stocks: UsMarketQuote[];
  articles: UsMarketArticle[];
  quote_mode: "futures_daytime" | "cash_close";
  fetched_at: string;
  fetched_at_label: string;
}

export interface UsMarketSnapshot {
  us_indices: UsMarketQuote[];
  us_futures?: UsMarketQuote[];
  commodity: UsMarketQuote[];
  fx: UsMarketQuote[];
  treasury: UsMarketQuote[];
  us_stocks: UsMarketQuote[];
  interpretations: Partial<Record<UsMarketInterpretationTopic, UsMarketInterpretation>>;
  articles: UsMarketArticle[];
}

export interface KrMarketMover {
  symbol: string;
  name: string;
  close?: number | null;
  change_pct?: number | null;
  /** 외국인·기관 순매수/순매도 금액 (억원) */
  net_amount_억?: number | null;
  volume?: number | null;
  market?: string;
}

export interface KrMarketSector {
  name: string;
  change_pct: number;
  theme_no?: string | null;
  kind?: string;
  group_no?: string | null;
}

export interface KrMarketPopularItem {
  rank: number;
  symbol: string;
  name: string;
  close?: number | null;
  change_pct?: number | null;
}

export interface KrMarketChartPoint {
  time: string;
  price: number;
  volume: number;
}

export interface KrMarketInvestorFlow {
  label: string;
  buy: KrMarketMover[];
  sell: KrMarketMover[];
}

export interface KrMarketBreadth {
  individual_net_억?: number;
  foreign_net_억?: number;
  institution_net_억?: number;
  limit_up?: number;
  advancers?: number;
  unchanged?: number;
  decliners?: number;
  limit_down?: number;
}

export interface KrMarketSnapshot {
  session_date: string;
  indices: UsMarketQuote[];
  macro?: UsMarketQuote[];
  market_stats?: {
    kospi?: KrMarketBreadth;
    kosdaq?: KrMarketBreadth;
  };
  movers?: {
    kospi?: { gainers: KrMarketMover[]; losers: KrMarketMover[] };
    kosdaq?: { gainers: KrMarketMover[]; losers: KrMarketMover[] };
    hot_gainers?: KrMarketMover[];
  };
  sectors?: KrMarketSector[];
  industries?: KrMarketSector[];
  rankings?: {
    upper_limit?: { kospi?: KrMarketMover[]; kosdaq?: KrMarketMover[] };
    volume?: { kospi?: KrMarketMover[]; kosdaq?: KrMarketMover[] };
  };
  investor_flow?: {
    foreign?: KrMarketInvestorFlow;
    institution?: KrMarketInvestorFlow;
  };
  popular_search?: KrMarketPopularItem[];
  index_chart?: {
    kospi?: KrMarketChartPoint[];
    kosdaq?: KrMarketChartPoint[];
  };
  fetched_at: string;
  fetched_at_label: string;
  source: string;
}

export interface UsMarketReport {
  id: number;
  report_date: string;
  session_date: string | null;
  snapshot?: UsMarketSnapshot;
  indices: UsMarketQuote[];
  interpretations?: Partial<Record<UsMarketInterpretationTopic, UsMarketInterpretation>>;
  articles?: UsMarketArticle[];
  highlights: string[];
  body_markdown: string | null;
  status: string;
  error_message: string | null;
  model: string | null;
  generated_at: string | null;
  generated_at_kst?: string | null;
}

export interface TradeMonthlyReport {
  id: number;
  report_month: string;
  ref_yyyymm: string | null;
  revision?: string;
  summary: Record<string, unknown>[];
  countries: Record<string, unknown>[];
  items: Record<string, unknown>[];
  analyses: {
    summary_trend?: string;
    country_trade?: string;
    sector_items?: string;
    integrated?: string;
  };
  highlights: string[];
  body_markdown: string | null;
  status: string;
  error_message: string | null;
  model: string | null;
  generated_at: string | null;
}

const EMPTY_US_SNAPSHOT = (): UsMarketSnapshot => ({
  us_indices: [],
  us_futures: [],
  commodity: [],
  fx: [],
  treasury: [],
  us_stocks: [],
  interpretations: {},
  articles: [],
});

export function normalizeUsSnapshot(report: UsMarketReport): UsMarketSnapshot {
  const interpretations =
    report.interpretations ?? report.snapshot?.interpretations ?? {};
  const articles = report.articles ?? report.snapshot?.articles ?? [];

  if (report.snapshot) {
    return {
      ...EMPTY_US_SNAPSHOT(),
      ...report.snapshot,
      us_futures: report.snapshot.us_futures ?? [],
      us_stocks: report.snapshot.us_stocks ?? [],
      interpretations,
      articles,
    };
  }
  const snap = EMPTY_US_SNAPSHOT();
  snap.interpretations = interpretations;
  snap.articles = articles;
  for (const item of report.indices ?? []) {
    const cat = item.category ?? "us_index";
    if (cat === "commodity") snap.commodity.push(item);
    else if (cat === "fx") snap.fx.push(item);
    else if (cat === "treasury") snap.treasury.push(item);
    else if (cat === "us_stock") snap.us_stocks.push(item);
    else if (cat === "us_futures") (snap.us_futures ??= []).push(item);
    else snap.us_indices.push(item);
  }
  return snap;
}

const ANALYST_TARGET_COLORS = ["#8b5cf6", "#f59e0b", "#14b8a6", "#ec4899", "#6366f1"];

export function analystTargetColor(index: number, isConsensus?: boolean): string {
  if (isConsensus) return "#9333ea";
  return ANALYST_TARGET_COLORS[index % ANALYST_TARGET_COLORS.length];
}

export const marketApi = {
  getPriceTargets: (symbol: string) =>
    fetchApi<{ symbol: string; targets: PriceTarget[] }>(
      `/stocks/${encodeURIComponent(symbol)}/price-targets`,
    ),

  fetchPriceTargets: (symbol: string) =>
    fetchApi<{
      symbol: string;
      name: string;
      fetched_count: number;
      disclaimer: string;
      message?: string;
      search_articles: PriceTargetSearchArticle[];
      targets: PriceTarget[];
    }>(`/stocks/${encodeURIComponent(symbol)}/price-targets/fetch`, { method: "POST" }),

  fetchKisPriceTargets: (symbol: string) =>
    fetchApi<{
      symbol: string;
      name: string;
      fetched_count: number;
      disclaimer: string;
      kis_invest_info?: {
        supply_check: KisSupplyCheck;
        investor_trend: KisInvestorTrendRow[];
        opinion_count: number;
      };
      targets: PriceTarget[];
    }>(`/stocks/${encodeURIComponent(symbol)}/price-targets/fetch-kis`, { method: "POST" }),

  getKisInvestInfo: (symbol: string) =>
    fetchApi<KisInvestInfo>(`/stocks/${encodeURIComponent(symbol)}/kis-invest-info`),

  getStockBasics: (symbol: string) =>
    fetchApi<StockBasics>(`/stocks/${encodeURIComponent(symbol)}/basics`),

  getHoldingsAnalysis: (symbol: string) =>
    fetchApi<HoldingsAnalysis>(`/stocks/${encodeURIComponent(symbol)}/holdings-analysis`),

  getReportLinks: (nid: number) =>
    fetchApi<{
      nid: number;
      naver_url: string;
      pdf_url: string | null;
      title: string;
      broker: string;
      news_search_url: string;
    }>(`/research/report-links?nid=${nid}`),

  addPriceTarget: (
    symbol: string,
    body: {
      source: string;
      target_price: number;
      analyst?: string;
      rating?: string;
      report_date?: string;
      is_consensus?: boolean;
    },
  ) =>
    fetchApi<PriceTarget>(`/stocks/${encodeURIComponent(symbol)}/price-targets`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  deletePriceTarget: (symbol: string, targetId: number) =>
    fetchApi<{ ok: boolean }>(
      `/stocks/${encodeURIComponent(symbol)}/price-targets/${targetId}`,
      { method: "DELETE" },
    ),

  getTargetSetting: (symbol: string) =>
    fetchApi<StockTargetSetting>(`/stocks/${encodeURIComponent(symbol)}/target-setting`),

  saveTargetSetting: (symbol: string, body: Partial<Omit<StockTargetSetting, "symbol">>) =>
    fetchApi<StockTargetSetting>(`/stocks/${encodeURIComponent(symbol)}/target-setting`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  getUsReport: (date?: string) =>
    fetchApi<{ report: UsMarketReport | null }>(
      date
        ? `/reports/us/daily?date=${encodeURIComponent(date)}`
        : "/reports/us/daily?days=7",
    ),

  listUsReports: (days = 7) =>
    fetchApi<{ reports: UsMarketReport[] }>(`/reports/us/daily?days=${days}`),

  generateUsReport: (opts?: { date?: string; force?: boolean }) => {
    const q = new URLSearchParams();
    if (opts?.date) q.set("date", opts.date);
    if (opts?.force) q.set("force", "true");
    const qs = q.toString();
    return fetchApi<{ report: UsMarketReport }>(
      `/reports/us/daily/generate${qs ? `?${qs}` : ""}`,
      {
        method: "POST",
        signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
      },
    );
  },

  getUsLiveSnapshot: (mode: "auto" | "cash" | "futures" = "auto") =>
    fetchApi<{ snapshot: UsMarketLiveSnapshot }>(
      `/reports/us/daily/live-snapshot?mode=${mode}`,
    ),

  getUsTickerHistory: (ticker: string, period: "1mo" | "3mo" | "6mo" | "1y" = "3mo") =>
    fetchApi<UsTickerHistory>(
      `/reports/us/daily/history?ticker=${encodeURIComponent(ticker)}&period=${period}`,
    ),

  refreshUsReportNews: (opts?: { date?: string; refreshQuotes?: boolean }) => {
    const q = new URLSearchParams();
    if (opts?.date) q.set("date", opts.date);
    if (opts?.refreshQuotes) q.set("refresh_quotes", "true");
    const qs = q.toString();
    return fetchApi<{ report: UsMarketReport }>(
      `/reports/us/daily/refresh-news${qs ? `?${qs}` : ""}`,
      { method: "POST" },
    );
  },

  listTrackedUsStocks: () =>
    fetchApi<{ stocks: TrackedUsStock[]; sectors: Record<string, string> }>(
      "/reports/us/tracked-stocks",
    ),

  addTrackedUsStock: (body: {
    ticker: string;
    name_kr: string;
    sector?: string;
    korea_related?: string;
    compare_krx_symbol?: string;
  }) =>
    fetchApi<{ stock: TrackedUsStock }>("/reports/us/tracked-stocks", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  updateTrackedUsStock: (
    ticker: string,
    body: { name_kr?: string; sector?: string; korea_related?: string; compare_krx_symbol?: string },
  ) =>
    fetchApi<{ stock: TrackedUsStock }>(
      `/reports/us/tracked-stocks/${encodeURIComponent(ticker)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),

  removeTrackedUsStock: (ticker: string) =>
    fetchApi<{ ok: boolean }>(`/reports/us/tracked-stocks/${encodeURIComponent(ticker)}`, {
      method: "DELETE",
    }),

  getKrMarketSnapshot: (force = false) =>
    fetchApi<{ snapshot: KrMarketSnapshot }>(
      `/market/kr/snapshot${force ? "?force=true" : ""}`,
    ),

  getKrGroupStocks: (groupType: "theme" | "upjong", groupNo: string, limit = 10) =>
    fetchApi<{
      group_type: string;
      group_no: string;
      name: string | null;
      stocks: KrMarketMover[];
    }>(
      `/market/kr/group-stocks?group_type=${encodeURIComponent(groupType)}&group_no=${encodeURIComponent(groupNo)}&limit=${limit}`,
    ),

  ensureKrStock: (symbol: string) =>
    fetchApi<{ message: string; created: boolean; stock: StockItem }>(
      `/market/kr/stocks/${encodeURIComponent(symbol)}/ensure`,
      { method: "POST" },
    ),

  getTradeReport: (month: string) =>
    fetchApi<{ report: TradeMonthlyReport | null }>(
      `/reports/trade/monthly?month=${encodeURIComponent(month)}`,
    ),

  listTradeReports: (limit = 12) =>
    fetchApi<{ reports: TradeMonthlyReport[] }>(
      `/reports/trade/monthly?limit=${limit}`,
    ),

  generateTradeReport: async (opts?: { month?: string; force?: boolean }) => {
    const q = new URLSearchParams();
    if (opts?.month) q.set("month", opts.month);
    if (opts?.force) q.set("force", "true");
    const qs = q.toString();
    try {
      const res = await fetch(`${BASE}/reports/trade/monthly/generate${qs ? `?${qs}` : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(REPORT_GENERATE_TIMEOUT_MS),
      });
      if (!res.ok) {
        const err = await res.text();
        let message = err || `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(err) as { detail?: unknown };
          if (typeof parsed.detail === "string") message = parsed.detail;
        } catch {
          /* keep */
        }
        throw new Error(message);
      }
      return res.json() as Promise<{ report: TradeMonthlyReport; warning?: string }>;
    } catch (err) {
      if (err instanceof Error && err.message !== "Failed to fetch") throw err;
      throw new Error(networkErrorMessage(err));
    }
  },
};

// ── 자동매매 (전용 KIS 계좌) ────────────────────────────

export interface AutoTradeSellLeg {
  pct: number;
  price: number;
}

export interface AutoTradeRuleItem {
  id: number;
  symbol: string;
  name: string;
  account_no: string;
  broker: "kis" | "kiwoom";
  execution_mode: string;
  enabled: boolean;
  buy_qty: number;
  current_price: number | null;
  computed_buy_price: number | null;
  avg_target: number | null;
  weight_pct: number | null;
  executed_buy_price: number | null;
  position_qty: number;
  sell_ladder: AutoTradeSellLeg[] | null;
  sell_leg_done: string[];
  status: string;
}

export interface AutoTradeEventItem {
  id: number;
  rule_id: number;
  symbol: string | null;
  name: string | null;
  event_type: "BUY" | "SELL";
  leg_pct: number | null;
  status: string;
  trigger_price: number;
  qty: number;
  order_id: string | null;
  error_message: string | null;
  created_at: string;
  resolved_at: string | null;
}

export const autotradeApi = {
  listRules: () => fetchApi<AutoTradeRuleItem[]>("/autotrade/rules"),

  createRule: (body: { symbol: string; name?: string; buy_qty: number; broker?: "kis" | "kiwoom" }) =>
    fetchApi<AutoTradeRuleItem>("/autotrade/rules", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  setRuleEnabled: (id: number, enabled: boolean) =>
    fetchApi<AutoTradeRuleItem>(`/autotrade/rules/${id}?enabled=${enabled}`, { method: "PATCH" }),

  deleteRule: (id: number) =>
    fetchApi<{ ok: boolean }>(`/autotrade/rules/${id}`, { method: "DELETE" }),

  listEvents: (status?: string) =>
    fetchApi<AutoTradeEventItem[]>(`/autotrade/events${status ? `?status=${status}` : ""}`),

  approveEvent: (id: number) =>
    fetchApi<{ status: string; order_id?: string }>(`/autotrade/events/${id}/approve`, { method: "POST" }),

  rejectEvent: (id: number) =>
    fetchApi<{ status: string }>(`/autotrade/events/${id}/reject`, { method: "POST" }),

  getKillSwitch: () => fetchApi<{ on: boolean }>("/autotrade/kill-switch"),

  setKillSwitch: (on: boolean) =>
    fetchApi<{ on: boolean }>(`/autotrade/kill-switch?on=${on}`, { method: "POST" }),
};

// ── 관심 종목 (Watchlist) ───────────────────────────────
export interface StockRecommendation {
  stock_name: string;
  symbol: string | null;
  sector: string;
  mention_count: number;
  latest_date: string;
  latest_sentiment: string;
  latest_summary: string;
  sources: { type: string; id: number; date: string; sentiment: string }[];
}

export interface WatchlistItem {
  id: number;
  symbol: string | null;
  stock_name: string;
  sector: string | null;
  source_type: string | null;
  source_id: number | null;
  memo: string | null;
  target_buy_price: number | null;
  target_sell_price: number | null;
  target_buy_hit: boolean;
  target_sell_hit: boolean;
  target_buy_gap_pct: number | null;
  target_sell_gap_pct: number | null;
  current_price: number | null;
  change_rate: number | null;
  created_at: string | null;
}

export interface WatchlistInsight {
  item: WatchlistItem;
  buy_score: BuyScoreResult;
  issues: {
    id: number;
    issue_summary: string;
    sentiment: string | null;
    event_date: string | null;
    source_title: string | null;
    source_url: string | null;
    created_at: string | null;
  }[];
  ai_summary: string;
}

export interface WatchlistTimelineItem {
  date: string;
  kind: "ai_issue" | "price_move";
  title: string;
  summary: string;
  sentiment: string | null;
  source_title?: string | null;
  source_url?: string | null;
  change_pct?: number;
  issue_id?: number;
}

export interface WatchlistDetail {
  item: WatchlistItem;
  profile: {
    symbol: string;
    name: string;
    sector: string | null;
    market: string;
    intro: string;
  };
  chart_summary: {
    period_days: number;
    start_date: string | null;
    end_date: string | null;
    start_close: number;
    end_close: number;
    period_return_pct: number;
    high: number;
    low: number;
    avg_volume: number;
  };
  buy_score: BuyScoreResult;
  timeline: WatchlistTimelineItem[];
  days: number;
}

export interface SymbolLookup {
  symbol: string;
  stock_name: string;
  sector: string | null;
  current_price: number | null;
}

export interface BuyScoreComponent {
  category: string;
  score: number;
  label: string;
  reason: string;
  signal_count?: number;
  note?: string;
}

export interface BuyScoreResult {
  symbol: string;
  name: string;
  score: number;
  raw_score: number;
  grade: string;
  grade_label: string;
  components: BuyScoreComponent[];
  recent_issues: {
    sentiment: string;
    summary: string;
    analyzed_at: string | null;
    source_title: string | null;
  }[];
  warnings: string[];
  disclaimer: string;
  calculated_at: string;
  days_window: number;
}

export interface RiskAxis {
  axis: string;
  value: number;
  risk_level: "낮음" | "보통" | "높음";
  description: string;
}

export interface RiskRadarResult {
  days: number;
  stock_count: number;
  axes: RiskAxis[];
  sector_distribution: Record<string, number>;
  calculated_at: string;
}

export interface VolatilityFactor {
  factor: string;
  score: number;
  desc: string;
}

export interface VolatilityResult {
  symbol: string;
  name: string;
  score: number;
  level: "LOW" | "MEDIUM" | "HIGH" | "UNKNOWN";
  factors: VolatilityFactor[];
  interpretation: string;
  disclaimer: string;
  calculated_at: string;
  days_window?: number;
}

export interface ForecastResult {
  symbol: string;
  name: string;
  buy_score: BuyScoreResult;
  volatility: VolatilityResult;
  matrix_signal: string | null;
  matrix_reason: string;
  disclaimer: string;
}

export const scoreApi = {
  getBuyScore: (symbol: string, days = 30) =>
    fetchApi<BuyScoreResult>(`/intel/stocks/${symbol}/buy-score?days=${days}`),
  getRiskRadar: (days = 30) =>
    fetchApi<RiskRadarResult>(`/intel/portfolio/risk-radar?days=${days}`),
  getForecast: (symbol: string, days = 30) =>
    fetchApi<ForecastResult>(`/intel/stocks/${symbol}/forecast?days=${days}`),
};

export const watchlistApi = {
  getAll: () => fetchApi<{ total: number; items: WatchlistItem[] }>("/watchlist"),
  lookupName: (name: string) =>
    fetchApi<SymbolLookup>(
      `/watchlist/lookup-name?name=${encodeURIComponent(name.trim())}`,
    ),
  lookupSymbol: (symbol: string) =>
    fetchApi<SymbolLookup>(`/watchlist/lookup/${encodeURIComponent(symbol.trim())}`),
  addBySymbol: (body: {
    symbol: string;
    stock_name?: string;
    target_buy_price?: number;
    target_sell_price?: number;
    memo?: string;
  }) =>
    fetchApi<WatchlistItem>("/watchlist/by-symbol", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  add: (body: {
    stock_name: string;
    symbol?: string;
    sector?: string;
    source_type?: string;
    source_id?: number;
    memo?: string;
    target_buy_price?: number;
    target_sell_price?: number;
  }) => fetchApi<WatchlistItem>("/watchlist", { method: "POST", body: JSON.stringify(body) }),
  update: (
    id: number,
    body: { memo?: string; target_buy_price?: number; target_sell_price?: number; sector?: string },
  ) => fetchApi<WatchlistItem>(`/watchlist/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  getInsight: (id: number, days = 30) =>
    fetchApi<WatchlistInsight>(`/watchlist/${id}/insight?days=${days}`),
  getDetail: (id: number, days = 90) =>
    fetchApi<WatchlistDetail>(`/watchlist/${id}/detail?days=${days}`),
  remove: (id: number) => fetchApi<{ ok: boolean }>(`/watchlist/${id}`, { method: "DELETE" }),
};

export const groupsApi = {
  getAll: () => fetchApi<{ total: number; groups: StockGroup[] }>("/stock-groups"),
  getBySymbol: (symbol: string) =>
    fetchApi<{ symbol: string; groups: StockGroup[] }>(
      `/stock-groups/by-symbol/${encodeURIComponent(symbol)}`,
    ),
  getById: (id: number) => fetchApi<StockGroup>(`/stock-groups/${id}`),
  getContent: (id: number, days = 180, limit = 30) =>
    fetchApi<GroupContentResponse>(
      `/stock-groups/${id}/content?days=${days}&limit=${limit}`,
    ),
  create: (body: { name: string; symbols?: string[] }) =>
    fetchApi<StockGroup>("/stock-groups", { method: "POST", body: JSON.stringify(body) }),
  rename: (id: number, name: string) =>
    fetchApi<StockGroup>(`/stock-groups/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  addMember: (id: number, body: { symbol?: string; stock_name?: string }) =>
    fetchApi<StockGroup>(`/stock-groups/${id}/members`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  removeMember: (id: number, symbol: string) =>
    fetchApi<StockGroup>(`/stock-groups/${id}/members/${encodeURIComponent(symbol)}`, {
      method: "DELETE",
    }),
  addMembersBulk: (id: number, members: { symbol?: string; stock_name?: string }[]) =>
    fetchApi<StockGroup & { added: number; skipped: number }>(
      `/stock-groups/${id}/members/bulk`,
      { method: "POST", body: JSON.stringify({ members }) },
    ),
  discover: (query: string, limit = 10) =>
    fetchApi<DiscoverRelatedResponse>("/stock-groups/discover", {
      method: "POST",
      body: JSON.stringify({ query, limit }),
    }),
  remove: (id: number) => fetchApi<{ ok: boolean }>(`/stock-groups/${id}`, { method: "DELETE" }),
  syncPrices: () =>
    fetchApi<{ updated: number; skipped: number; already_done?: boolean }>(
      "/stock-groups/sync-prices",
      { method: "POST" },
    ),
  getEtfPanel: (id: number) => fetchApi<GroupEtfPanelResponse>(`/stock-groups/${id}/etf-panel`),
};

export interface GroupRelatedEtf {
  code: string;
  name: string;
  category: number;
  category_label: string;
  match_count: number;
  matched_symbols: string[];
  weight_sum: number;
  current_price: number | null;
  change_rate: number | null;
  return_3m: number | null;
  trading_value: number | null;
  held: boolean;
  qty: number | null;
  avg_price: number | null;
  profit_rate: number | null;
}

export interface GroupEtfPanelResponse {
  group_id: number;
  related: GroupRelatedEtf[];
  held: GroupRelatedEtf[];
  hot: GroupRelatedEtf[];
}

// ── ETF ──────────────────────────────────
export interface EtfCategoriesResponse {
  categories: { code: number; label: string }[];
  sort_columns: { key: string; label: string }[];
}

export interface EtfRankingItem {
  code: string;
  name: string;
  category: number;
  current_price: number | null;
  change_value: number | null;
  change_rate: number | null;
  nav: number | null;
  return_3m: number | null;
  volume: number | null;
  trading_value: number | null;
  market_cap: number | null;
  listing_date?: string | null;
}

export interface EtfRankingsResponse {
  category: number;
  sort: string;
  order: "asc" | "desc";
  items: EtfRankingItem[];
}

export interface EtfHolding {
  symbol: string | null;
  name: string | null;
  weight: number | null;
  quantity: number | null;
}

export interface EtfHoldingsResponse {
  code: string;
  name: string | null;
  current_price: number | null;
  change_rate: number | null;
  rising?: boolean;
  total_count?: number;
  total_weight?: number;
  holdings: EtfHolding[];
}

export interface EtfOutlookResponse {
  outlook: string | null;
  cached: boolean;
  report_date: string;
  error?: string;
}

export interface EtfSearchByStockResponse {
  query: string;
  symbol: string | null;
  etfs: { etf_code: string; etf_name: string; category: number; weight: number | null }[];
}

export interface EtfChannel {
  id: number;
  channel_id: string;
  channel_name: string;
  channel_url: string;
  is_active: boolean;
  last_checked_at: string | null;
}

export interface EtfMentionedEtf {
  name: string;
  code: string | null;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null;
  reason: string | null;
}

export interface EtfVideoAnalysis {
  id: number | string;
  channel_id: string;
  channel_name: string;
  video_id: string;
  title: string;
  url: string;
  published_at: string | null;
  summary: string | null;
  sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null;
  mentioned_etfs: EtfMentionedEtf[];
  analyzed_at: string | null;
  already_analyzed?: boolean;
}

export interface EtfYoutubeInsight extends EtfVideoAnalysis {
  source: "etf_channel" | "general_ai";
  matched_reason: string | null;
  matched_sentiment: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null;
}

export const etfApi = {
  getCategories: () => fetchApi<EtfCategoriesResponse>("/etf/categories"),
  getChannels: () => fetchApi<{ channels: EtfChannel[] }>("/etf/channels"),
  addChannel: (body: { handle: string; custom_name?: string }) =>
    fetchApi<EtfChannel>("/etf/channels", { method: "POST", body: JSON.stringify(body) }),
  removeChannel: (id: number) => fetchApi<{ ok: boolean }>(`/etf/channels/${id}`, { method: "DELETE" }),
  analyzeChannelLatest: (id: number, maxResults = 5) =>
    fetchApi<{ analyzed: EtfVideoAnalysis[]; count: number }>(`/etf/channels/${id}/analyze-latest`, {
      method: "POST",
      body: JSON.stringify({ max_results: maxResults }),
    }),
  getChannelVideos: (id: number) =>
    fetchApi<{ videos: EtfVideoAnalysis[] }>(`/etf/channels/${id}/videos`),
  analyzeVideoUrl: (url: string, force = false) =>
    fetchApi<EtfVideoAnalysis>("/etf/videos/analyze-url", {
      method: "POST",
      body: JSON.stringify({ url, force }),
    }),
  getYoutubeInsights: (code: string) =>
    fetchApi<{ insights: EtfYoutubeInsight[] }>(`/etf/${encodeURIComponent(code)}/youtube-insights`),
  getRankings: (params: { category?: number; sort?: string; order?: "asc" | "desc"; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.category != null) qs.set("category", String(params.category));
    if (params.sort) qs.set("sort", params.sort);
    if (params.order) qs.set("order", params.order);
    if (params.limit != null) qs.set("limit", String(params.limit));
    return fetchApi<EtfRankingsResponse>(`/etf/rankings?${qs.toString()}`);
  },
  getHoldings: (code: string) => fetchApi<EtfHoldingsResponse>(`/etf/${encodeURIComponent(code)}/holdings`),
  getOutlook: (code: string, force = false) =>
    fetchApi<EtfOutlookResponse>(`/etf/${encodeURIComponent(code)}/outlook${force ? "?force=true" : ""}`),
  searchByStock: (query: string) =>
    fetchApi<EtfSearchByStockResponse>(`/etf/search-by-stock?query=${encodeURIComponent(query)}`),
  getMyHoldings: () => fetchApi<{ codes: string[]; holdings: { code: string; name: string; qty: number; avg_price: number; current_price: number; change_rate: number; market_cap: number | null; return_3m: number | null }[] }>("/etf/my-holdings"),
  getMemo: (code: string) => fetchApi<{ code: string; memo: string }>(`/etf/${encodeURIComponent(code)}/memo`),
  setMemo: (code: string, memo: string) =>
    fetchApi<{ code: string; memo: string }>(`/etf/${encodeURIComponent(code)}/memo`, {
      method: "PUT",
      body: JSON.stringify({ memo }),
    }),
  getListingDates: (codes: string) =>
    fetchApi<{ dates: Record<string, string | null> }>(`/etf/listing-dates?codes=${encodeURIComponent(codes)}`),
  getLinkAnalyzed: (limit = 30) =>
    fetchApi<{ videos: EtfVideoAnalysis[] }>(`/etf/videos/link-analyzed?limit=${limit}`),
  getFavorites: () => fetchApi<{ codes: string[] }>("/etf/favorites"),
  toggleFavorite: (code: string, name?: string) =>
    fetchApi<{ code: string; favorited: boolean }>("/etf/favorites/toggle", {
      method: "POST",
      body: JSON.stringify({ code, name }),
    }),
};

/** 종목명(+코드)을 관심종목에 등록 — 코드가 없으면 이름으로 내부 조회 후 등록 */
export async function addStockNameToWatchlist(
  stockName: string,
  symbol?: string,
): Promise<WatchlistItem> {
  let resolvedSymbol = symbol;
  let resolvedName = stockName;
  if (!resolvedSymbol) {
    try {
      const looked = await watchlistApi.lookupName(stockName);
      resolvedSymbol = looked.symbol;
      resolvedName = looked.stock_name || resolvedName;
    } catch {
      // 심볼을 못 찾으면 이름만으로 등록 (서버에서 재조회 시도)
    }
  }
  if (resolvedSymbol && resolvedSymbol.length === 6) {
    return watchlistApi.addBySymbol({ symbol: resolvedSymbol, stock_name: resolvedName });
  }
  return watchlistApi.add({ stock_name: resolvedName, symbol: resolvedSymbol, source_type: "manual" });
}

/** AI 추천 → 지켜보기 (종목코드 자동 조회 후 등록) */
export async function addRecommendationToWatchlist(
  rec: StockRecommendation,
  opts?: { sector?: string; source_type?: string },
): Promise<WatchlistItem> {
  let symbol = rec.symbol ?? undefined;
  let stockName = rec.stock_name;
  if (!symbol) {
    const looked = await watchlistApi.lookupName(rec.stock_name);
    symbol = looked.symbol;
    stockName = looked.stock_name || stockName;
  }
  const src = rec.sources?.[0];
  if (symbol.length === 6) {
    return watchlistApi.addBySymbol({
      symbol,
      stock_name: stockName,
    });
  }
  return watchlistApi.add({
    stock_name: stockName,
    symbol,
    sector: rec.sector || opts?.sector,
    source_type: opts?.source_type ?? src?.type ?? "sector",
    source_id: src?.id,
  });
}
