"""
core/paper_discovery.py
모의투자 종목 검색 + 종목 발굴.

발굴은 여러 데이터원에서 후보를 모아 점수를 매기고, "왜 후보인지"를 태그로 보여준다.
  upside  증권사 목표가 평균 대비 상승여력 (기준 이상일 때)
  watch   내 관심종목 (매수 희망가 도달 시 가점)
  signal  AI 인텔리전스(영상·뉴스 분석)의 종목 신호 — 최근 14일 긍정/부정 언급
  flow    외국인·기관 순매수 상위 (네이버 금융 스냅샷)
  hot     급등·거래량 상위 (추격매수 위험이 있어 가점이 작다)

점수는 정렬용 참고값이며 매수 추천이 아니다. 최종 판단은 사용자가 한다.
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timedelta
from typing import Optional

from sqlalchemy.orm import Session

from config.database import (
    PaperPosition, PaperSim, PaperTrade, Stock, StockPriceTarget, StockSignal, WatchlistItem,
)
from core.paper_trading import _get_prices, _lookup_name, normalize_config
from core.trade_costs import is_etf, round_to_tick

logger = logging.getLogger(__name__)

SOURCES = ("upside", "watch", "signal", "flow", "hot")
POOL_TTL = 300  # 초
_pool_cache: dict = {"at": 0.0, "key": None, "items": []}
_krx_thread: dict = {"started": False}


# ─────────────────────────────────────────────
# 종목 검색 (이름·코드)
# ─────────────────────────────────────────────
def _ensure_krx_names() -> bool:
    """전체 종목명 목록은 로딩이 느려서 백그라운드로 한 번만 불러온다. 준비되면 True."""
    from core import stock_resolver as sr

    if sr._krx_loaded and sr._krx_ticker_map:
        return True
    if not _krx_thread["started"]:
        _krx_thread["started"] = True
        threading.Thread(target=sr._load_krx_tickers, daemon=True).start()
    return False


def search_stocks(db: Session, q: str, limit: int = 10) -> dict:
    q = (q or "").strip()
    if not q:
        return {"results": [], "krx_ready": True}
    ql = q.lower()
    found: dict[str, dict] = {}

    def add(sym: str, name: str, src: str) -> None:
        if sym and sym.isdigit() and len(sym) == 6 and sym not in found:
            found[sym] = {"symbol": sym, "name": name, "source": src}

    if q.isdigit() and len(q) == 6:
        add(q, _lookup_name(db, q) or q, "코드")
    for s in db.query(Stock).filter(Stock.currency == "KRW").all():
        if ql in s.name.lower() or ql in s.symbol:
            add(s.symbol, s.name, "보유")
    for w in db.query(WatchlistItem).filter(WatchlistItem.symbol.isnot(None)).all():
        if ql in w.stock_name.lower() or ql in (w.symbol or ""):
            add(w.symbol, w.stock_name, "관심")

    from core import stock_resolver as sr

    ready = _ensure_krx_names()
    pool = {**{k: v for k, v in sr._STATIC_MAP.items()}, **{n.lower(): c for n, c in sr._krx_ticker_map.items()}}
    names = {c: n for n, c in sr._krx_ticker_map.items()}
    for name_l, code in pool.items():
        if ql in name_l:
            add(code, names.get(code) or name_l, "전체")

    def rank(r: dict) -> tuple:
        n = r["name"].lower()
        return (0 if n == ql else 1 if n.startswith(ql) else 2, 0 if r["source"] in ("보유", "관심") else 1, len(n))

    results = sorted(found.values(), key=rank)[:limit]
    return {"results": results, "krx_ready": ready}


# ─────────────────────────────────────────────
# 후보 풀 수집
# ─────────────────────────────────────────────
def _snapshot() -> dict:
    from core.kr_market_snapshot import fetch_kr_market_snapshot

    try:
        snap = fetch_kr_market_snapshot()
        empty = not (snap.get("movers", {}).get("hot_gainers") or snap.get("rankings", {}).get("volume", {}).get("kospi"))
        if empty and time.time() - _pool_cache.get("snap_retry", 0) > 600:
            _pool_cache["snap_retry"] = time.time()
            snap = fetch_kr_market_snapshot(force=True)
        return snap
    except Exception as e:
        logger.warning("시장 스냅샷 조회 실패 — 수급·급등 후보 제외: %s", e)
        return {}


def _fetch_up_movers(per_market: int = 20) -> list[dict]:
    """네이버 모바일 API 상승률 상위 (네이버 금융 PC 페이지가 막혀 이쪽으로 대체). 일반 주식만."""
    import httpx

    out: list[dict] = []
    for mk in ("KOSPI", "KOSDAQ"):
        try:
            r = httpx.get(f"https://m.stock.naver.com/api/stocks/up/{mk}",
                          params={"page": 1, "pageSize": per_market},
                          headers={"User-Agent": "Mozilla/5.0"}, timeout=10.0)
            r.raise_for_status()
            for x in r.json().get("stocks", []):
                if x.get("stockEndType") != "stock":
                    continue
                try:
                    out.append({
                        "symbol": x["itemCode"], "name": x["stockName"],
                        "close": float(str(x["closePrice"]).replace(",", "")),
                        "change_pct": float(x["fluctuationsRatio"]),
                        "value_억": round(float(str(x.get("accumulatedTradingValue", "0")).replace(",", "")) / 100, 0),
                    })
                except (KeyError, ValueError):
                    continue
        except Exception as e:
            logger.warning("%s 상승률 상위 조회 실패: %s", mk, e)
    return out


def _build_pool(db: Session, min_upside: float) -> list[dict]:
    items: dict[str, dict] = {}
    notes: list[str] = []

    def get(sym: str, name: Optional[str] = None) -> Optional[dict]:
        if not (sym and sym.isdigit() and len(sym) == 6):
            return None
        it = items.setdefault(sym, {"symbol": sym, "name": name or sym, "price": None, "change_pct": None,
                                    "tags": [], "sources": set(), "score": 0.0})
        if name and it["name"] == sym:
            it["name"] = name
        return it

    def tag(it: dict, src: str, label: str, kind: str, score: float) -> None:
        it["tags"].append({"src": src, "label": label, "kind": kind})
        it["sources"].add(src)
        it["score"] += score

    # 관심종목
    watch_targets: dict[str, float] = {}
    for w in db.query(WatchlistItem).filter(WatchlistItem.symbol.isnot(None)).all():
        it = get(w.symbol, w.stock_name)
        if it:
            tag(it, "watch", "관심종목", "info", 1.0)
            if w.target_buy_price:
                watch_targets[w.symbol] = w.target_buy_price

    # AI 인텔리전스 신호 (최근 14일)
    since = datetime.utcnow() - timedelta(days=14)
    pos_n: dict[str, int] = {}
    neg_n: dict[str, int] = {}
    for sg in db.query(StockSignal).filter(StockSignal.created_at >= since, StockSignal.symbol.isnot(None)).all():
        it = get(sg.symbol, sg.stock_name)
        if not it:
            continue
        s = (sg.sentiment or "").upper()
        if s == "POSITIVE":
            pos_n[sg.symbol] = pos_n.get(sg.symbol, 0) + 1
        elif s == "NEGATIVE":
            neg_n[sg.symbol] = neg_n.get(sg.symbol, 0) + 1
    for sym, n in pos_n.items():
        tag(items[sym], "signal", f"AI 신호 긍정 {n}건", "good", min(n, 3) * 0.8)
    for sym, n in neg_n.items():
        tag(items[sym], "signal", f"AI 신호 부정 {n}건", "warn", -1.5)

    # 시장 수급·급등 (네이버 스냅샷)
    snap = _snapshot()
    for who, label in (("foreign", "외국인"), ("institution", "기관")):
        for r in snap.get("investor_flow", {}).get(who, {}).get("buy", []):
            it = get(r.get("symbol"), r.get("name"))
            if it:
                amt = r.get("net_amount_억")
                tag(it, "flow", f"{label} 순매수{f' {amt:,.0f}억' if amt else ''}", "good", 1.5)
    ups = _fetch_up_movers()
    for r in sorted(ups, key=lambda x: -x["change_pct"])[:15]:
        if r["change_pct"] < 3:
            continue
        it = get(r["symbol"], r["name"])
        if it:
            it["price"] = it["price"] or r["close"]
            it["change_pct"] = r["change_pct"]
            tag(it, "hot", f"급등 {r['change_pct']:+.1f}% · 추격 주의", "warn", 0.3)
            if r["value_억"] >= 100:
                tag(it, "hot", f"거래대금 {r['value_억']:,.0f}억", "info", 0.5)
    if not ups:
        notes.append("급등 상위 종목을 가져오지 못했습니다.")
    for mk in ("kospi", "kosdaq"):
        for r in snap.get("rankings", {}).get("volume", {}).get(mk, []):
            it = get(r.get("symbol"), r.get("name"))
            if it:
                it["price"] = it["price"] or r.get("close")
                it["change_pct"] = it["change_pct"] if it["change_pct"] is not None else r.get("change_pct")
                tag(it, "hot", "거래량 상위", "info", 0.5)

    if not any(t["src"] == "flow" for it in items.values() for t in it["tags"]):
        notes.append("외국인·기관 순매수와 거래량 상위는 데이터원(네이버 금융 페이지)이 변경돼 현재 가져오지 못합니다.")

    # 증권사 목표가 — 풀에 있는 종목 + 목표가 많은 종목 일부
    since_t = datetime.utcnow() - timedelta(days=120)
    tgt: dict[str, list[float]] = {}
    for r in db.query(StockPriceTarget).filter(
            StockPriceTarget.fetched_at >= since_t, StockPriceTarget.currency == "KRW",
            StockPriceTarget.target_price > 0).all():
        if r.rating and any(w in r.rating for w in ("매도", "Sell", "SELL", "Underperform")):
            continue
        tgt.setdefault(r.symbol, []).append(r.target_price)
    for sym in sorted(tgt, key=lambda s: -len(tgt[s]))[:20]:
        get(sym)

    # 가격: 사전 점수 상위 50개만 조회 (스냅샷에서 이미 아는 값은 재사용)
    pool = sorted(items.values(), key=lambda x: -x["score"])[:50]
    need = {it["symbol"] for it in pool if not it["price"]}
    prices = _get_prices(db, need) if need else {}
    names = {s.symbol: s.name for s in db.query(Stock).filter(Stock.symbol.in_({i["symbol"] for i in pool})).all()}
    for it in pool:
        if not it["price"]:
            it["price"] = prices.get(it["symbol"])
        if it["name"] == it["symbol"] and names.get(it["symbol"]):
            it["name"] = names[it["symbol"]]
        ts = tgt.get(it["symbol"])
        it["upside_pct"] = it["avg_target"] = it["target_count"] = None
        if ts and it["price"]:
            avg = sum(ts) / len(ts)
            up = (avg / it["price"] - 1) * 100
            it["upside_pct"], it["avg_target"], it["target_count"] = round(up, 1), round(avg), len(ts)
            if up >= min_upside:
                tag(it, "upside", f"상승여력 {up:+.0f}%", "good", min(up, 60) / 60 * 4)
        bt = watch_targets.get(it["symbol"])
        if bt and it["price"] and it["price"] <= bt:
            tag(it, "watch", "매수 희망가 도달", "good", 1.5)
    _pool_cache["notes"] = notes
    return [it for it in pool if it["price"] and it["tags"]]


def discover(db: Session, sim: PaperSim, source: str = "all", limit: int = 40) -> dict:
    cfg = normalize_config(__import__("json").loads(sim.config))
    key = cfg["min_upside_pct"]
    if _pool_cache["key"] != key or time.time() - _pool_cache["at"] > POOL_TTL:
        _pool_cache.update(items=_build_pool(db, key), key=key, at=time.time())
    pool = _pool_cache["items"]

    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all()
    cutoff = (datetime.utcnow() - timedelta(days=cfg["cooldown_days"])).strftime("%Y-%m-%d")
    cooling = {t.symbol for t in db.query(PaperTrade).filter(
        PaperTrade.sim_id == sim.id, PaperTrade.reason == "stop_loss", PaperTrade.traded_at >= cutoff).all()}
    held = {p.symbol for p in positions}
    equity = sim.cash + sum(p.qty * p.current_price for p in positions)
    n = max(1, int(cfg["max_new_positions"]))
    amount = min(sim.cash / n, equity * cfg["max_position_pct"] / 100)
    slip = cfg["slippage_pct"] / 100

    out = []
    for it in pool:
        if it["symbol"] in held or it["symbol"] in cooling:
            continue
        if source != "all" and source not in it["sources"]:
            continue
        fill = round_to_tick(it["price"] * (1 + slip), "up", is_etf(it["symbol"]))
        qty = int(amount // (fill * (1 + cfg["fee_rate_pct"] / 100))) if amount > 0 else 0
        out.append({**it, "sources": sorted(it["sources"]), "score": round(it["score"], 1),
                    "suggested_qty": max(qty, 0), "suggested_amount": round(amount)})
    out.sort(key=lambda x: -x["score"])
    counts = {s: sum(1 for it in pool if s in it["sources"] and it["symbol"] not in held and it["symbol"] not in cooling)
              for s in SOURCES}
    return {"items": out[:limit], "counts": counts, "notes": _pool_cache.get("notes", []),
            "updated_at": datetime.fromtimestamp(_pool_cache["at"]).strftime("%H:%M:%S")}


def refresh_pool() -> None:
    _pool_cache["at"] = 0.0
