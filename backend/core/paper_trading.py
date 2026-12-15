"""
core/paper_trading.py
모의투자 — 현재 보유종목으로 시작해 사용자가 직접 모의 매수·매도를 하고, 그 결과를
"아무것도 안 한 경우(보유 유지)"와 비교한다.

처음 정한 규칙(가이드)은 자동 매매에 쓰지 않고 **신호 표시**로만 쓴다:
  stop_loss_pct        평단 대비 -N% 이하 → "손절 기준 도달" 표시 (권장 매도 수량: stop_loss_ratio %)
  take_profit_pct      평단(또는 직전 익절가) 대비 +N% 이상 → "익절 기준 도달" 표시 (권장: take_profit_ratio %)
  breakeven_after_tp   부분 익절 후 남은 물량의 손절선을 본전(평단)으로 상향
  reinvest             상승여력 후보(증권사 목표가 평균 대비)를 "재투자 후보"로 표시
  min_upside_pct       후보 최소 상승여력
  max_new_positions / max_position_pct   후보별 권장 매수 금액 계산용 (현금 분할 수, 종목당 최대 비중)
  cooldown_days        손절한 종목은 이 기간 후보에서 제외
  slippage_pct         가격을 직접 입력하지 않았을 때 현재가에 적용하는 불리한 체결 보정(매수 +, 매도 -)

매매 기록의 reason: 신호가 켜진 종목을 팔면 stop_loss/take_profit, 후보에서 산 매수는 reinvest,
그 외는 manual — 그래서 "신호를 따른 매매"의 사후 성과를 따로 볼 수 있다.
국내(KRW) 종목만 대상이다.
"""
from __future__ import annotations

import json
import logging
import math
from datetime import date, datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from config.database import (
    PaperPosition, PaperSim, PaperSnapshot, PaperTrade,
    Stock, StockPriceTarget, WatchlistItem,
)
from core.trade_costs import (
    DEFAULT_FEE_RATE_PCT, buy_cost, get_live_price, is_etf, round_to_tick, sell_proceeds, tick_size,
)

logger = logging.getLogger(__name__)

DEFAULT_CONFIG = {
    "stop_loss_pct": 7.0,
    "stop_loss_ratio": 100.0,
    "take_profit_pct": 15.0,
    "take_profit_ratio": 50.0,
    "breakeven_after_tp": True,
    "reinvest": True,
    "min_upside_pct": 15.0,
    "max_new_positions": 3,
    "max_position_pct": 25.0,
    "cooldown_days": 10,
    "min_order_amount": 100_000,
    "slippage_pct": 0.1,
    "fee_rate_pct": DEFAULT_FEE_RATE_PCT,
}

REASON_LABEL = {"stop_loss": "손절", "take_profit": "익절", "reinvest": "재투자", "discover": "발굴", "manual": "수동"}
UNIVERSE_LIMIT = 20  # 재투자 후보로 일별 시세를 조회할 최대 종목 수


def _today() -> str:
    return date.today().strftime("%Y-%m-%d")


def _next_day(d: str) -> str:
    return (datetime.strptime(d, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")


def normalize_config(raw: Optional[dict]) -> dict:
    cfg = dict(DEFAULT_CONFIG)
    for k, default in DEFAULT_CONFIG.items():
        if raw and raw.get(k) is not None:
            cfg[k] = bool(raw[k]) if isinstance(default, bool) else type(default)(raw[k])
    cfg["stop_loss_pct"] = abs(cfg["stop_loss_pct"])
    if cfg["stop_loss_pct"] <= 0 or cfg["take_profit_pct"] <= 0:
        raise ValueError("손절·익절 비율은 0보다 커야 합니다.")
    for k in ("stop_loss_ratio", "take_profit_ratio"):
        if not 0 < cfg[k] <= 100:
            raise ValueError("매도 비율은 1~100% 사이여야 합니다.")
    if not 0 <= cfg["slippage_pct"] <= 5:
        raise ValueError("슬리피지는 0~5% 사이여야 합니다.")
    if not 0 <= cfg["fee_rate_pct"] <= 1:
        raise ValueError("수수료율은 0~1% 사이여야 합니다.")
    if not 0 < cfg["max_position_pct"] <= 100:
        raise ValueError("종목당 최대 비중은 1~100% 사이여야 합니다.")
    return cfg


# ─────────────────────────────────────────────
# 시세
# ─────────────────────────────────────────────
def _get_prices(db: Session, symbols: set[str]) -> dict[str, float]:
    """앱이 이미 갱신하는 Stock.current_price 우선, 없는 종목만 pykrx로 조회."""
    prices: dict[str, float] = {}
    if not symbols:
        return prices
    for s in db.query(Stock).filter(Stock.symbol.in_(symbols), Stock.current_price > 0).all():
        prices[s.symbol] = float(s.current_price)
    missing = [sym for sym in symbols if sym not in prices]
    if missing:
        from core.price_updater import fetch_krx_prices

        for sym, p in fetch_krx_prices(missing).items():
            if p.get("current_price"):
                prices[sym] = float(p["current_price"])
    return prices


def _fetch_bars(symbols: set[str], start: str, end: str) -> dict[str, dict[str, dict]]:
    """{symbol: {date: {open, high, low, close}}} — pykrx 일별 시고저종."""
    from core.price_updater import fetch_krx_price_range

    out: dict[str, dict[str, dict]] = {}
    if start > end:
        return out
    for sym in symbols:
        rows = fetch_krx_price_range(sym, start.replace("-", ""), end.replace("-", ""))
        bars = {
            r["date"]: {"open": r["open_price"], "high": r["high_price"],
                        "low": r["low_price"], "close": r["close_price"]}
            for r in rows if r["close_price"] > 0
        }
        if bars:
            out[sym] = bars
    return out


# ─────────────────────────────────────────────
# 상승여력 후보
# ─────────────────────────────────────────────
def load_universe(db: Session) -> dict[str, dict]:
    """최근 120일 증권사 목표가가 있는 국내 종목. 관심종목·목표가 건수 많은 순으로 정렬해 상위만."""
    since = datetime.utcnow() - timedelta(days=120)
    rows = (
        db.query(StockPriceTarget)
        .filter(StockPriceTarget.fetched_at >= since, StockPriceTarget.currency == "KRW",
                StockPriceTarget.target_price > 0)
        .all()
    )
    targets: dict[str, list[tuple[str, float]]] = {}
    for r in rows:
        if not (r.symbol.isdigit() and len(r.symbol) == 6):
            continue
        if r.rating and any(w in r.rating for w in ("매도", "Sell", "SELL", "Underperform")):
            continue
        targets.setdefault(r.symbol, []).append((r.fetched_at.strftime("%Y-%m-%d"), r.target_price))
    if not targets:
        return {}

    watch = {w.symbol for w in db.query(WatchlistItem).filter(WatchlistItem.symbol.isnot(None)).all()}
    symbols = sorted(targets, key=lambda s: (s not in watch, -len(targets[s])))[:UNIVERSE_LIMIT]
    names = {s.symbol: s.name for s in db.query(Stock).filter(Stock.symbol.in_(symbols)).all()}
    for w in db.query(WatchlistItem).filter(WatchlistItem.symbol.in_(symbols)).all():
        names.setdefault(w.symbol, w.stock_name)
    return {sym: {"name": names.get(sym, sym), "targets": targets[sym]} for sym in symbols}


def rank_candidates(universe: dict[str, dict], prices: dict[str, float], exclude: set[str],
                    min_upside_pct: float, as_of: str) -> list[dict]:
    """as_of 시점까지 수집된 목표가 평균 대비 상승여력이 큰 순서."""
    out = []
    for sym, info in universe.items():
        price = prices.get(sym)
        if sym in exclude or not price:
            continue
        ts = [t for d, t in info["targets"] if d <= as_of]
        if not ts:
            continue
        avg_target = sum(ts) / len(ts)
        upside = (avg_target / price - 1) * 100
        if upside >= min_upside_pct:
            out.append({"symbol": sym, "name": info["name"], "price": price,
                        "avg_target": round(avg_target), "upside_pct": round(upside, 1),
                        "target_count": len(ts)})
    out.sort(key=lambda c: c["upside_pct"], reverse=True)
    return out


def find_reinvest_candidates(db: Session, exclude: set[str], min_upside_pct: float) -> list[dict]:
    """현재가 기준 재투자 후보 미리보기"""
    universe = load_universe(db)
    prices = _get_prices(db, set(universe))
    return rank_candidates(universe, prices, exclude, min_upside_pct, _today())


# ─────────────────────────────────────────────
# 신호 (자동 매매 아님 — 표시용)
# ─────────────────────────────────────────────
def position_signal(pos: PaperPosition, cfg: dict) -> dict:
    """보유 종목이 손절/익절 기준에 들어왔는지 판정. 현재가 기준."""
    after_tp = bool(cfg["breakeven_after_tp"] and pos.last_tp_price)
    stop_price = pos.avg_price if after_tp else pos.avg_price * (1 - cfg["stop_loss_pct"] / 100)
    tp_price = (pos.last_tp_price or pos.avg_price) * (1 + cfg["take_profit_pct"] / 100)
    price = pos.current_price or 0
    signal = None
    if price and price <= stop_price:
        signal = "stop_loss"
    elif price and price >= tp_price:
        signal = "take_profit"
    ratio = cfg["stop_loss_ratio"] if signal == "stop_loss" else cfg["take_profit_ratio"]
    suggested = math.ceil(pos.qty * ratio / 100) if signal else None
    return {
        "signal": signal, "stop_price": round(stop_price), "tp_price": round(tp_price),
        "stop_is_breakeven": after_tp,
        "suggested_qty": min(suggested, pos.qty) if suggested else None,
    }


def sim_candidates(db: Session, sim: PaperSim) -> list[dict]:
    """재투자 후보 — 보유 중이거나 손절 쿨다운 중인 종목은 제외하고, 권장 매수 금액·수량을 붙인다."""
    cfg = normalize_config(json.loads(sim.config))
    if not cfg["reinvest"]:
        return []
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all()
    cutoff = (date.today() - timedelta(days=cfg["cooldown_days"])).strftime("%Y-%m-%d")
    cooling = {
        t.symbol for t in db.query(PaperTrade).filter(
            PaperTrade.sim_id == sim.id, PaperTrade.reason == "stop_loss", PaperTrade.traded_at >= cutoff
        ).all()
    }
    cands = find_reinvest_candidates(db, {p.symbol for p in positions} | cooling, cfg["min_upside_pct"])
    equity = sim.cash + sum(p.qty * p.current_price for p in positions)
    n = max(1, int(cfg["max_new_positions"]))
    amount = min(sim.cash / n, equity * cfg["max_position_pct"] / 100)
    slip = cfg["slippage_pct"] / 100
    out = []
    for c in cands:
        fill = round_to_tick(c["price"] * (1 + slip), "up", is_etf(c["symbol"]))
        qty = math.floor(amount / (fill * (1 + cfg["fee_rate_pct"] / 100))) if amount > 0 else 0
        out.append({**c, "suggested_amount": round(amount), "suggested_qty": max(qty, 0)})
    return out


# ─────────────────────────────────────────────
# 수동 매매 — 한투 거래 방식(호가단위·수수료·거래세)으로 계산
# ─────────────────────────────────────────────
def _market_price(db: Session, symbol: str) -> tuple[float, str]:
    """KIS 실시간 현재가 우선, 없으면 앱이 저장한 마지막 시세/종가."""
    live = get_live_price(symbol)
    if live:
        return live, "KIS 실시간"
    p = _get_prices(db, {symbol}).get(symbol)
    if not p:
        raise ValueError(f"{symbol} 현재가를 가져오지 못했습니다. 가격을 직접 입력해 주세요.")
    held = db.query(Stock).filter(Stock.symbol == symbol, Stock.current_price > 0).first()
    return p, "앱 동기화 시세" if held else "최근 거래일 종가"


def _fill_price(db: Session, symbol: str, user_price: Optional[float], side: str, cfg: dict) -> dict:
    etf = is_etf(symbol)
    slip = cfg["slippage_pct"] / 100
    if user_price and user_price > 0:
        fill = round_to_tick(float(user_price), "nearest", etf)
        market, source = None, "직접 입력"
        try:
            market, _ = _market_price(db, symbol)
        except ValueError:
            pass
        return {"fill": fill, "market": market, "source": source, "etf": etf,
                "adjusted": fill != float(user_price)}
    market, source = _market_price(db, symbol)
    base = market * (1 + slip) if side == "BUY" else market * (1 - slip)
    fill = round_to_tick(base, "up" if side == "BUY" else "down", etf)
    return {"fill": fill, "market": market, "source": source, "etf": etf, "adjusted": False}


def _lookup_name(db: Session, symbol: str) -> Optional[str]:
    s = db.query(Stock).filter(Stock.symbol == symbol).first()
    if s:
        return s.name
    w = db.query(WatchlistItem).filter(WatchlistItem.symbol == symbol).first()
    if w:
        return w.stock_name
    try:
        from core.watchlist_detail import resolve_name_from_symbol

        return resolve_name_from_symbol(symbol)
    except Exception:
        return None


def trade_preview(db: Session, sim: PaperSim, symbol: str, side: str, qty: float,
                  price: Optional[float]) -> dict:
    """주문 전 미리보기 — 현재가, 체결가(호가단위 보정), 수수료·세금, 기존 보유와의 관계를 계산한다."""
    side = side.upper()
    cfg = normalize_config(json.loads(sim.config))
    out: dict = {"symbol": symbol, "side": side, "qty": qty, "error": None, "can_execute": False}
    if side not in ("BUY", "SELL"):
        raise ValueError("side는 BUY 또는 SELL 이어야 합니다.")
    pos = db.query(PaperPosition).filter(
        PaperPosition.sim_id == sim.id, PaperPosition.symbol == symbol, PaperPosition.qty > 0).first()
    real = db.query(Stock).filter(Stock.symbol == symbol, Stock.is_active == True, Stock.qty > 0).first()  # noqa: E712
    baseline = {b["symbol"]: b for b in json.loads(sim.baseline)}.get(symbol)
    out["name"] = pos.name if pos else (_lookup_name(db, symbol) or symbol)

    try:
        px = _fill_price(db, symbol, price, side, cfg)
    except ValueError as e:
        out["error"] = str(e)
        return out
    fill, etf = px["fill"], px["etf"]
    out.update(
        market_price=px["market"], price_source=px["source"], fill_price=fill, price_adjusted=px["adjusted"],
        tick=tick_size(fill, etf), is_etf=etf, slippage_pct=cfg["slippage_pct"], fee_rate_pct=cfg["fee_rate_pct"],
        cash_before=round(sim.cash),
        position_before={"qty": pos.qty if pos else 0, "avg_price": pos.avg_price if pos else None},
        real_holding={"qty": real.qty if real else 0, "avg_price": real.avg_price if real else None},
        baseline_qty=baseline["qty"] if baseline else 0,
    )
    if qty <= 0:
        return out

    before_qty = pos.qty if pos else 0.0
    before_avg = pos.avg_price if pos else 0.0
    if side == "SELL":
        if not pos:
            out["error"] = "모의 보유 중인 종목이 아닙니다."
        elif qty > before_qty + 1e-9:
            out["error"] = f"매도 수량은 보유 {before_qty:g}주 이하여야 합니다."
        bd = sell_proceeds(qty, fill, cfg["fee_rate_pct"], etf)
        after_qty, after_avg = before_qty - qty, before_avg
        cash_after = sim.cash + bd["net"]
        out["est_realized_pnl"] = round(bd["net"] - qty * before_avg) if pos else None
        out["est_realized_pnl_pct"] = round((bd["net"] / (qty * before_avg) - 1) * 100, 2) if pos and before_avg else None
    else:
        if qty != int(qty):
            out["error"] = "매수 수량은 정수여야 합니다."
        if not (symbol.isdigit() and len(symbol) == 6):
            out["error"] = "국내 6자리 종목코드만 매수할 수 있습니다."
        bd = buy_cost(qty, fill, cfg["fee_rate_pct"])
        after_qty = before_qty + qty
        after_avg = (before_qty * before_avg + qty * fill) / after_qty if after_qty else 0.0
        cash_after = sim.cash - bd["total"]
        if cash_after < -1e-6 and not out["error"]:
            out["error"] = f"모의 현금이 부족합니다 (필요 {bd['total']:,}원 / 보유 {round(sim.cash):,}원)"
    mkt = px["market"] or fill
    out.update(
        breakdown=bd, cash_after=round(cash_after),
        position_after={
            "qty": after_qty, "avg_price": after_avg if after_qty > 0 else None,
            "value": round(after_qty * mkt),
            "profit_rate": round((mkt / after_avg - 1) * 100, 2) if after_qty > 0 and after_avg else None,
            "profit_amount": round((mkt - after_avg) * after_qty) if after_qty > 0 else None,
        },
        real_qty_diff=after_qty - (real.qty if real else 0),
        can_execute=out["error"] is None and sim.status == "active",
    )
    return out


def manual_sell(db: Session, sim: PaperSim, symbol: str, qty: float, price: Optional[float]) -> PaperTrade:
    if sim.status != "active":
        raise ValueError("종료된 모의투자입니다.")
    cfg = normalize_config(json.loads(sim.config))
    pos = db.query(PaperPosition).filter(
        PaperPosition.sim_id == sim.id, PaperPosition.symbol == symbol, PaperPosition.qty > 0).first()
    if not pos:
        raise ValueError("보유 중인 종목이 아닙니다.")
    if qty <= 0 or qty > pos.qty + 1e-9:
        raise ValueError(f"매도 수량은 1~{pos.qty:g} 사이여야 합니다.")
    refresh_sim(db, sim)  # 거래 전까지의 날짜는 기존 보유 기준으로 기록
    sig = position_signal(pos, cfg)["signal"]
    px = _fill_price(db, symbol, price, "SELL", cfg)
    fill = px["fill"]
    bd = sell_proceeds(qty, fill, cfg["fee_rate_pct"], px["etf"])
    reason = sig or "manual"
    note = {"stop_loss": "손절 신호에 따라 매도", "take_profit": "익절 신호에 따라 매도"}.get(
        reason, "수동 매도 (신호 없음)") + f" · {px['source']}"
    cost = qty * pos.avg_price
    pnl = bd["net"] - cost
    sim.cash += bd["net"]
    pos.qty -= qty
    if reason == "take_profit":
        pos.last_tp_price = fill
    trade = PaperTrade(
        sim_id=sim.id, symbol=symbol, name=pos.name, side="SELL", reason=reason, qty=qty, price=fill,
        cost_basis=pos.avg_price, pnl=pnl, pnl_pct=(pnl / cost * 100) if cost else None,
        latest_price=fill, fee=bd["fee"], tax=bd["tax"], note=note, traded_at=_today(),
    )
    db.add(trade)
    if pos.qty <= 1e-9:
        db.delete(pos)
    db.flush()
    _snapshot(db, sim, _today(), json.loads(sim.baseline), _held_prices(db, sim))
    db.commit()
    return trade


def manual_buy(db: Session, sim: PaperSim, symbol: str, qty: float, price: Optional[float],
               name: Optional[str], upside_pct: Optional[float], tags: Optional[list[str]] = None) -> PaperTrade:
    if sim.status != "active":
        raise ValueError("종료된 모의투자입니다.")
    if qty <= 0 or qty != int(qty):
        raise ValueError("매수 수량은 1 이상의 정수여야 합니다.")
    if not (symbol.isdigit() and len(symbol) == 6):
        raise ValueError("국내 6자리 종목코드만 매수할 수 있습니다.")
    cfg = normalize_config(json.loads(sim.config))
    refresh_sim(db, sim)
    px = _fill_price(db, symbol, price, "BUY", cfg)
    fill = px["fill"]
    bd = buy_cost(qty, fill, cfg["fee_rate_pct"])
    if bd["total"] > sim.cash + 1e-6:
        raise ValueError(
            f"모의 현금이 부족합니다. 필요 {bd['total']:,}원 / 보유 현금 {sim.cash:,.0f}원 (매도로 현금을 확보하세요)")
    name = name or _lookup_name(db, symbol)
    pos = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.symbol == symbol).first()
    sim.cash -= bd["total"]
    if pos and pos.qty > 0:
        total = pos.qty + qty
        pos.avg_price = (pos.qty * pos.avg_price + qty * fill) / total
        pos.qty = total
        pos.current_price = fill
    else:
        if pos:
            db.delete(pos)
            db.flush()
        db.add(PaperPosition(
            sim_id=sim.id, symbol=symbol, name=name or symbol, qty=qty, avg_price=fill, current_price=fill,
            origin="discover" if tags else "reinvest" if upside_pct is not None else "manual",
            entry_date=_today(), target_upside_pct=upside_pct,
        ))
    reason = "discover" if tags else "reinvest" if upside_pct is not None else "manual"
    base_note = (f"발굴 매수 (근거: {', '.join(tags)[:120]})" if tags
                 else f"재투자 후보 매수 (상승여력 {upside_pct:+.1f}%)" if upside_pct is not None else "수동 매수")
    trade = PaperTrade(
        sim_id=sim.id, symbol=symbol, name=name or (pos.name if pos else symbol), side="BUY", reason=reason,
        qty=qty, price=fill, latest_price=fill, fee=bd["fee"], tax=0, traded_at=_today(),
        note=f"{base_note} · {px['source']}",
    )
    db.add(trade)
    db.flush()
    _snapshot(db, sim, _today(), json.loads(sim.baseline), _held_prices(db, sim))
    db.commit()
    return trade


# ─────────────────────────────────────────────
# 시세 반영 / 스냅샷
# ─────────────────────────────────────────────
def _held_prices(db: Session, sim: PaperSim) -> dict[str, float]:
    """보유·비교군·과거 거래 종목의 최신 가격. 보유 종목 current_price와 거래의 latest_price도 갱신."""
    baseline = json.loads(sim.baseline)
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id).all()
    trades = db.query(PaperTrade).filter(PaperTrade.sim_id == sim.id).all()
    symbols = {p.symbol for p in positions} | {b["symbol"] for b in baseline} | {t.symbol for t in trades}
    prices = _get_prices(db, symbols)
    for p in positions:
        if prices.get(p.symbol):
            p.current_price = prices[p.symbol]
    for t in trades:
        if prices.get(t.symbol):
            t.latest_price = prices[t.symbol]
    return prices


def _snapshot(db: Session, sim: PaperSim, day: str, baseline: list[dict], prices: dict[str, float]) -> None:
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all()
    pos_value = sum(p.qty * (prices.get(p.symbol) or p.current_price) for p in positions)
    hold_value = sim.initial_cash + sum(
        b["qty"] * (prices.get(b["symbol"]) or b["start_price"]) for b in baseline
    )
    snap = db.query(PaperSnapshot).filter(PaperSnapshot.sim_id == sim.id, PaperSnapshot.date == day).first()
    if not snap:
        snap = PaperSnapshot(sim_id=sim.id, date=day)
        db.add(snap)
    snap.sim_value = sim.cash + pos_value
    snap.hold_value = hold_value


def refresh_sim(db: Session, sim: PaperSim) -> dict:
    """현재가 반영 + 마지막 평가일 이후 거래일의 종가 스냅샷 보강. 같은 날 반복 실행해도 안전.
    (자동 매매는 하지 않는다 — 신호는 조회 시 현재가로 계산한다.)"""
    if sim.status != "active":
        return {"days": 0}
    baseline = json.loads(sim.baseline)
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id).all()
    last_snap = (db.query(PaperSnapshot).filter(PaperSnapshot.sim_id == sim.id)
                 .order_by(PaperSnapshot.date.desc()).first())
    cursor = last_snap.date if last_snap else sim.started_at
    today = _today()

    days = 0
    if cursor < today:
        symbols = {p.symbol for p in positions if p.qty > 0} | {b["symbol"] for b in baseline}
        bars = _fetch_bars(symbols, _next_day(cursor), today)
        last_close = {b["symbol"]: b["start_price"] for b in baseline}
        last_close.update({p.symbol: p.current_price for p in positions})
        for day in sorted({d for b in bars.values() for d in b if d > cursor and d < today}):
            for sym, b in bars.items():
                if day in b:
                    last_close[sym] = b[day]["close"]
            _snapshot(db, sim, day, baseline, last_close)
            days += 1

    _snapshot(db, sim, today, baseline, _held_prices(db, sim))
    sim.last_run_at = datetime.utcnow()
    db.commit()
    return {"days": days}


def create_sim(db: Session, name: Optional[str], extra_cash: float, config: Optional[dict]) -> PaperSim:
    cfg = normalize_config(config)
    holdings = (
        db.query(Stock)
        .filter(Stock.is_active == True, Stock.qty > 0, Stock.currency == "KRW")  # noqa: E712
        .all()
    )
    if not holdings and extra_cash <= 0:
        raise ValueError("시작할 보유 종목(국내)이 없습니다. 가상 현금을 입력하거나 종목을 먼저 등록하세요.")

    today = _today()
    baseline = [
        {"symbol": s.symbol, "name": s.name, "qty": s.qty, "avg_price": s.avg_price,
         "start_price": s.current_price or s.avg_price}
        for s in holdings
    ]
    sim = PaperSim(
        name=name or f"모의투자 {today}",
        started_at=today,
        initial_cash=max(extra_cash, 0),
        cash=max(extra_cash, 0),
        config=json.dumps(cfg, ensure_ascii=False),
        baseline=json.dumps(baseline, ensure_ascii=False),
    )
    db.add(sim)
    db.flush()
    for b in baseline:
        db.add(PaperPosition(
            sim_id=sim.id, symbol=b["symbol"], name=b["name"], qty=b["qty"],
            avg_price=b["avg_price"], current_price=b["start_price"],
            origin="holding", entry_date=today,
        ))
    db.flush()
    _snapshot(db, sim, today, baseline, {b["symbol"]: b["start_price"] for b in baseline})
    sim.last_run_at = datetime.utcnow()
    db.commit()
    return sim


def run_all_active(db: Session) -> dict:
    n = 0
    for sim in db.query(PaperSim).filter(PaperSim.status == "active").all():
        try:
            refresh_sim(db, sim)
            n += 1
        except Exception as e:  # 한 시뮬레이션 실패가 나머지를 막지 않게
            db.rollback()
            logger.warning("모의투자 #%s 평가 실패: %s", sim.id, e)
    return {"evaluated": n}


# ─────────────────────────────────────────────
# 조회 (요약·비교)
# ─────────────────────────────────────────────
def _pct(a: float, b: float) -> Optional[float]:
    return round((a / b - 1) * 100, 2) if b else None


def _comparison(db: Session, sim: PaperSim, baseline: list[dict], positions: list[PaperPosition],
                trades: list[PaperTrade]) -> list[dict]:
    """종목별로 '실제(기존) 보유'와 '모의 보유'를 수량으로 비교한다."""
    base = {b["symbol"]: b for b in baseline}
    pos = {p.symbol: p for p in positions}
    symbols = list(dict.fromkeys([*base, *pos, *[t.symbol for t in reversed(trades)]]))
    real_rows = {s.symbol: s for s in db.query(Stock).filter(
        Stock.symbol.in_(symbols), Stock.is_active == True, Stock.qty > 0).all()}  # noqa: E712
    out = []
    for sym in symbols:
        p, b, r = pos.get(sym), base.get(sym), real_rows.get(sym)
        ts = [t for t in trades if t.symbol == sym]
        name = (p.name if p else b["name"] if b else ts[0].name if ts else sym)
        price = p.current_price if p else (r.current_price if r else None) or (ts[0].latest_price if ts else None)
        sim_qty = p.qty if p else 0.0
        real_qty = r.qty if r else 0.0
        out.append({
            "symbol": sym, "name": name,
            "real_qty": real_qty, "real_avg_price": r.avg_price if r else None,
            "start_qty": b["qty"] if b else 0.0,
            "sim_qty": sim_qty, "sim_avg_price": p.avg_price if p else None,
            "qty_diff": sim_qty - real_qty,
            "bought_qty": sum(t.qty for t in ts if t.side == "BUY"),
            "sold_qty": sum(t.qty for t in ts if t.side == "SELL"),
            "current_price": price,
            "real_value": round(real_qty * price) if price else None,
            "sim_value": round(sim_qty * price) if price else None,
            "trades": [
                {"id": t.id, "side": t.side, "reason_label": REASON_LABEL.get(t.reason, t.reason),
                 "qty": t.qty, "price": t.price, "fee": round(t.fee or 0), "tax": round(t.tax or 0),
                 "pnl": round(t.pnl) if t.pnl is not None else None, "traded_at": t.traded_at}
                for t in ts
            ],
        })
    return out


def stock_detail(db: Session, sim: PaperSim, symbol: str) -> dict:
    """모의투자 안의 한 종목 상세 — 신호·가격 위치, 기존 보유와의 수량 관계, 이 종목에서 내 매매의 효과,
    증권사 목표가, 매매 내역과 비용."""
    cfg = normalize_config(json.loads(sim.config))
    baseline = json.loads(sim.baseline)
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all()
    trades = (db.query(PaperTrade).filter(PaperTrade.sim_id == sim.id)
              .order_by(PaperTrade.id.desc()).all())
    comp = next((c for c in _comparison(db, sim, baseline, positions, trades) if c["symbol"] == symbol), None)
    if not comp:
        raise ValueError("이 모의투자에 없는 종목입니다.")

    pos = next((p for p in positions if p.symbol == symbol), None)
    stock = db.query(Stock).filter(Stock.symbol == symbol).first()
    base = next((b for b in baseline if b["symbol"] == symbol), None)
    price = comp["current_price"] or (stock.current_price if stock else None)

    sig = position_signal(pos, cfg) if pos else None
    levels = None
    if pos and sig:
        levels = {
            "avg_price": pos.avg_price, "stop_price": sig["stop_price"], "tp_price": sig["tp_price"],
            "stop_is_breakeven": sig["stop_is_breakeven"], "signal": sig["signal"],
            "suggested_qty": sig["suggested_qty"],
            "stop_gap_pct": round((sig["stop_price"] / price - 1) * 100, 2) if price else None,
            "tp_gap_pct": round((sig["tp_price"] / price - 1) * 100, 2) if price else None,
        }

    since = datetime.utcnow() - timedelta(days=120)
    tgt_rows = (db.query(StockPriceTarget)
                .filter(StockPriceTarget.symbol == symbol, StockPriceTarget.fetched_at >= since,
                        StockPriceTarget.currency == "KRW", StockPriceTarget.target_price > 0)
                .order_by(StockPriceTarget.fetched_at.desc()).all())
    targets = None
    if tgt_rows:
        avg_t = sum(r.target_price for r in tgt_rows) / len(tgt_rows)
        targets = {
            "avg_target": round(avg_t), "count": len(tgt_rows),
            "upside_pct": round((avg_t / price - 1) * 100, 1) if price else None,
            "meets_reinvest_rule": bool(price and (avg_t / price - 1) * 100 >= cfg["min_upside_pct"]),
            "items": [{"source": r.source, "target_price": r.target_price, "rating": r.rating,
                       "report_date": r.report_date or r.fetched_at.strftime("%Y-%m-%d")}
                      for r in tgt_rows[:6]],
        }

    ts = [t for t in trades if t.symbol == symbol]
    buy_cost_total = sum(t.qty * t.price + (t.fee or 0) for t in ts if t.side == "BUY")
    sell_net_total = sum(t.qty * t.price - (t.fee or 0) - (t.tax or 0) for t in ts if t.side == "SELL")
    effect = None
    if price:
        sim_total = comp["sim_qty"] * price + sell_net_total - buy_cost_total
        hold_total = comp["start_qty"] * price
        effect = {
            "sim_total": round(sim_total), "hold_total": round(hold_total),
            "diff": round(sim_total - hold_total),
            "diff_pct": round((sim_total / hold_total - 1) * 100, 2) if hold_total else None,
        }

    return {
        "sim_id": sim.id, "sim_name": sim.name, "status": sim.status, "symbol": symbol,
        "name": comp["name"], "current_price": price,
        "change_rate": stock.change_rate if stock else None,
        "start_price": base["start_price"] if base else None,
        "position": ({
            "qty": pos.qty, "avg_price": pos.avg_price, "value": round(pos.qty * pos.current_price),
            "profit_rate": _pct(pos.current_price, pos.avg_price),
            "profit_amount": round((pos.current_price - pos.avg_price) * pos.qty),
            "origin": pos.origin, "entry_date": pos.entry_date, "last_tp_price": pos.last_tp_price,
        } if pos else None),
        "levels": levels,
        "comparison": {k: v for k, v in comp.items() if k != "trades"},
        "effect": effect,
        "targets": targets,
        "totals": {
            "bought_qty": comp["bought_qty"], "sold_qty": comp["sold_qty"],
            "fees": round(sum(t.fee or 0 for t in ts)), "taxes": round(sum(t.tax or 0 for t in ts)),
            "realized_pnl": round(sum(t.pnl or 0 for t in ts if t.side == "SELL")),
        },
        "trades": [
            {"id": t.id, "side": t.side, "reason": t.reason, "reason_label": REASON_LABEL.get(t.reason, t.reason),
             "qty": t.qty, "price": t.price, "fee": round(t.fee or 0), "tax": round(t.tax or 0),
             "pnl": round(t.pnl) if t.pnl is not None else None,
             "pnl_pct": round(t.pnl_pct, 2) if t.pnl_pct is not None else None,
             "after_pct": _pct(t.latest_price, t.price) if t.latest_price and t.price else None,
             "note": t.note, "traded_at": t.traded_at}
            for t in ts
        ],
    }


def sim_summary(db: Session, sim: PaperSim) -> dict:
    baseline = json.loads(sim.baseline)
    snaps = (db.query(PaperSnapshot).filter(PaperSnapshot.sim_id == sim.id)
             .order_by(PaperSnapshot.date).all())
    start_value = sim.initial_cash + sum(b["qty"] * b["start_price"] for b in baseline)
    last = snaps[-1] if snaps else None
    sim_value = last.sim_value if last else start_value
    hold_value = last.hold_value if last else start_value

    positions = (db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all())
    trades = (db.query(PaperTrade).filter(PaperTrade.sim_id == sim.id)
              .order_by(PaperTrade.id.desc()).all())
    cfg = normalize_config(json.loads(sim.config))
    sells = [t for t in trades if t.side == "SELL"]
    stops = [t for t in sells if t.reason == "stop_loss"]
    tps = [t for t in sells if t.reason == "take_profit"]

    def after(t: PaperTrade) -> Optional[float]:
        return _pct(t.latest_price, t.price) if t.latest_price and t.price else None

    # 판단 품질: 손절 후 더 떨어졌으면 "잘한 손절", 익절 후 더 올랐으면 "아쉬운 익절"
    stop_after = [a for a in (after(t) for t in stops) if a is not None]
    tp_after = [a for a in (after(t) for t in tps) if a is not None]
    reinvest_buys = [t for t in trades if t.side == "BUY"]
    reinvest_ret = [a for a in (after(t) for t in reinvest_buys) if a is not None]

    realized = sum(t.pnl or 0 for t in sells)
    wins = [t for t in sells if (t.pnl or 0) > 0]

    return {
        "id": sim.id, "name": sim.name, "status": sim.status,
        "started_at": sim.started_at, "last_run_at": sim.last_run_at.isoformat() if sim.last_run_at else None,
        "last_eval_date": last.date if last else sim.started_at,
        "config": cfg,
        "start_value": round(start_value),
        "cash": round(sim.cash),
        "sim_value": round(sim_value), "hold_value": round(hold_value),
        "sim_return_pct": _pct(sim_value, start_value),
        "hold_return_pct": _pct(hold_value, start_value),
        "diff_pct": (round(_pct(sim_value, start_value) - _pct(hold_value, start_value), 2)
                     if start_value else None),
        "diff_amount": round(sim_value - hold_value),
        "sim_profit_amount": round(sim_value - start_value),
        "hold_profit_amount": round(hold_value - start_value),
        "stats": {
            "sell_count": len(sells), "stop_count": len(stops), "tp_count": len(tps),
            "buy_count": len(reinvest_buys),
            "realized_pnl": round(realized),
            "win_rate": round(len(wins) / len(sells) * 100, 1) if sells else None,
            "stop_avg_after_pct": round(sum(stop_after) / len(stop_after), 2) if stop_after else None,
            "tp_avg_after_pct": round(sum(tp_after) / len(tp_after), 2) if tp_after else None,
            "reinvest_avg_return_pct": round(sum(reinvest_ret) / len(reinvest_ret), 2) if reinvest_ret else None,
        },
        "curve": [{"date": s.date, "sim": round(s.sim_value), "hold": round(s.hold_value)} for s in snaps],
        "positions": [
            {"symbol": p.symbol, "name": p.name, "qty": p.qty, "avg_price": p.avg_price,
             "current_price": p.current_price, "origin": p.origin, "entry_date": p.entry_date,
             "profit_rate": _pct(p.current_price, p.avg_price),
             "profit_amount": round((p.current_price - p.avg_price) * p.qty),
             "value": round(p.qty * p.current_price),
             "target_upside_pct": p.target_upside_pct, "last_tp_price": p.last_tp_price,
             **position_signal(p, cfg)}
            for p in sorted(positions, key=lambda x: -x.qty * x.current_price)
        ],
        "comparison": _comparison(db, sim, baseline, positions, trades),
        "baseline": [
            {"symbol": b["symbol"], "name": b["name"], "qty": b["qty"], "avg_price": b["avg_price"],
             "start_price": b["start_price"]}
            for b in baseline
        ],
        "trades": [
            {"id": t.id, "symbol": t.symbol, "name": t.name, "side": t.side, "reason": t.reason,
             "reason_label": REASON_LABEL.get(t.reason, t.reason), "qty": t.qty, "price": t.price,
             "pnl": round(t.pnl) if t.pnl is not None else None,
             "pnl_pct": round(t.pnl_pct, 2) if t.pnl_pct is not None else None,
             "after_pct": after(t), "note": t.note, "traded_at": t.traded_at,
             "fee": round(t.fee or 0), "tax": round(t.tax or 0)}
            for t in trades
        ],
    }
