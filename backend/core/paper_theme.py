"""
core/paper_theme.py
모의투자 테마 발굴 — 주제(예: "HBM", "전력설비", "금리 인하")를 넣으면
최근 뉴스(구글 뉴스 RSS)를 근거로 주가 변동이 예상되는 한국 종목을 Gemini로 추려 낸다.

  direction  benefit(수혜 · 상승 기대) / risk(피해 · 하락 우려) / mixed
  뉴스에 근거가 없는 종목은 만들지 않도록 프롬프트에서 제한하고, KRX에서 확인되지 않는 이름은 버린다.
결과는 참고용이며 매수 추천이 아니다.
"""
from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from config.database import PaperPosition, PaperSim, PaperTrade, Stock
from config.settings import get_settings
from core.gemini_client import GeminiClient
from core.paper_trading import _get_prices, normalize_config
from core.stock_group_discovery import _fetch_rss_query, _format_articles_block
from core.stock_resolver import resolve_symbol
from core.trade_costs import is_etf, round_to_tick

logger = logging.getLogger(__name__)

THEME_QUERIES = ["{t} 관련주", "{t} 수혜주", "{t} 주가 전망", "{t} 피해주"]
MAX_ARTICLES = 24
MAX_STOCKS = 12
CACHE_TTL = 1800  # 초 — Gemini 호출 비용 절약
_cache: dict[str, dict] = {}

SYSTEM = """당신은 한국 증시 테마·이슈 분석 애널리스트입니다.
제공된 뉴스 제목·요약만 근거로 판단하고, 뉴스에 없는 사실은 만들지 마세요.
실제 한국거래소(KRX) 상장 종목명만 사용하고, 확신이 없으면 포함하지 마세요.
수혜(주가 상승 기대)와 피해(하락 우려)를 구분하고, 이미 많이 올랐다는 언급이 있으면 reason에 반영하세요."""

PROMPT = """주제: {theme}

뉴스 목록:
{articles}

위 뉴스를 근거로, 이 주제와 관련해 주가 변동이 예상되는 한국 상장 종목을 최대 {max_n}개 JSON으로 반환하세요.
수혜 종목을 우선하되 피해가 뚜렷하면 포함하세요. 관련 종목이 없으면 빈 배열.

{{
  "summary": "주제 한 줄 요약 (40자 이내)",
  "stocks": [
    {{"name": "종목명", "direction": "benefit|risk|mixed", "confidence": 1~5,
      "reason": "근거 15단어 이내", "article_idx": 뉴스 번호(정수)}}
  ]
}}
"""


def _collect_articles(theme: str) -> list[dict[str, str]]:
    seen: set[str] = set()
    out: list[dict[str, str]] = []
    for q in THEME_QUERIES:
        for a in _fetch_rss_query(q.format(t=theme), max_per_query=8):
            norm = re.sub(r"\s+", "", a["title"].lower())
            if norm not in seen:
                seen.add(norm)
                out.append(a)
    return out[:MAX_ARTICLES]


def _analyze(db: Session, theme: str, force: bool) -> dict[str, Any]:
    key = theme.lower()
    hit = _cache.get(key)
    if hit and not force and time.time() - hit["at"] < CACHE_TTL:
        return hit

    settings = get_settings()
    if not settings.gemini_api_key:
        raise ValueError("Gemini API 키가 설정되지 않아 테마 발굴을 쓸 수 없습니다.")
    articles = _collect_articles(theme)
    if not articles:
        raise ValueError("이 주제의 최근 뉴스를 찾지 못했습니다. 다른 표현으로 시도해 보세요.")

    client = GeminiClient(api_key=settings.gemini_api_key, model=settings.gemini_model)
    data = client.generate_json(
        PROMPT.format(theme=theme, articles=_format_articles_block(articles), max_n=MAX_STOCKS),
        purpose="테마 종목 발굴", system_instruction=SYSTEM,
    ) or {}

    stocks: list[dict] = []
    seen_sym: set[str] = set()
    for it in data.get("stocks") or []:
        if not isinstance(it, dict):
            continue
        name = str(it.get("name") or "").strip()
        sym = resolve_symbol(name, db) if name else None
        if not sym or sym in seen_sym or not (sym.isdigit() and len(sym) == 6):
            continue
        seen_sym.add(sym)
        d = it.get("direction") if it.get("direction") in ("benefit", "risk", "mixed") else "mixed"
        try:
            conf = max(1, min(5, int(it.get("confidence") or 3)))
        except (TypeError, ValueError):
            conf = 3
        idx = it.get("article_idx")
        art = articles[idx] if isinstance(idx, int) and 0 <= idx < len(articles) else None
        stocks.append({
            "symbol": sym, "name": name, "direction": d, "confidence": conf,
            "reason": str(it.get("reason") or "").strip()[:100],
            "article": {"title": art["title"], "url": art["url"]} if art else None,
        })
    res = {"at": time.time(), "summary": str(data.get("summary") or "")[:80],
           "stocks": stocks, "article_count": len(articles)}
    _cache[key] = res
    return res


def theme_discover(db: Session, sim: PaperSim, theme: str, force: bool = False) -> dict[str, Any]:
    theme = (theme or "").strip()[:40]
    if len(theme) < 2:
        raise ValueError("주제를 2자 이상 입력하세요.")
    res = _analyze(db, theme, force)

    cfg = normalize_config(json.loads(sim.config))
    positions = db.query(PaperPosition).filter(PaperPosition.sim_id == sim.id, PaperPosition.qty > 0).all()
    held = {p.symbol for p in positions}
    cutoff = (datetime.utcnow() - timedelta(days=cfg["cooldown_days"])).strftime("%Y-%m-%d")
    cooling = {t.symbol for t in db.query(PaperTrade).filter(
        PaperTrade.sim_id == sim.id, PaperTrade.reason == "stop_loss", PaperTrade.traded_at >= cutoff).all()}
    equity = sim.cash + sum(p.qty * p.current_price for p in positions)
    amount = min(sim.cash / max(1, int(cfg["max_new_positions"])), equity * cfg["max_position_pct"] / 100)
    slip = cfg["slippage_pct"] / 100

    syms = {s["symbol"] for s in res["stocks"]}
    prices = _get_prices(db, syms) if syms else {}
    db_names = {s.symbol: s.name for s in db.query(Stock).filter(Stock.symbol.in_(syms)).all()}

    items = []
    for s in res["stocks"]:
        price = prices.get(s["symbol"])
        if not price:
            continue
        fill = round_to_tick(price * (1 + slip), "up", is_etf(s["symbol"]))
        qty = int(amount // (fill * (1 + cfg["fee_rate_pct"] / 100))) if amount > 0 else 0
        label = {"benefit": "수혜", "risk": "피해 우려", "mixed": "혼재"}[s["direction"]]
        items.append({
            **s, "name": db_names.get(s["symbol"], s["name"]), "price": price,
            "held": s["symbol"] in held, "cooling": s["symbol"] in cooling,
            "suggested_qty": max(qty, 0), "suggested_amount": round(amount),
            "tags": [{"src": "theme", "label": f"테마 {label}: {theme}",
                      "kind": "good" if s["direction"] == "benefit" else "warn" if s["direction"] == "risk" else "info"}],
        })
    items.sort(key=lambda x: ({"benefit": 0, "mixed": 1, "risk": 2}[x["direction"]], -x["confidence"]))
    return {"theme": theme, "summary": res["summary"], "article_count": res["article_count"],
            "items": items, "updated_at": datetime.fromtimestamp(res["at"]).strftime("%H:%M:%S")}
