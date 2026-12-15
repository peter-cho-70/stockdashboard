"""
core/trade_costs.py
한국투자증권(한투) 국내주식 거래 방식의 비용·호가 계산 — 모의투자용.

- 호가단위(tick): 주문 가격은 호가단위에 맞아야 한다 (2023.1 개편, 코스피·코스닥 통합).
    주식: <2,000:1 · <5,000:5 · <20,000:10 · <50,000:50 · <200,000:100 · <500,000:500 · ≥500,000:1,000원
    ETF/ETN: <2,000:1 · ≥2,000:5원
- 매매수수료: 매수·매도 모두 거래대금 × 수수료율 (기본 0.0140527% = 한투 다이렉트(비대면) 계좌 KRX 온라인).
    영업점 개설 계좌는 0.147% + 유관기관 제비용 0.0036396%. 계좌에 따라 달라 설정에서 바꿀 수 있다.
- 매도 시 세금: 증권거래세+농어촌특별세 합계 0.20% (2026.1.1~, 코스피·코스닥). ETF는 거래세 면제(0%).
- 원 미만 절사 (정확한 절사 단위는 증권사 정산마다 다를 수 있어 확인 필요).

기준: 한국투자증권 수수료 안내(2025.10.27 기준), 2026년 증권거래세율 개정(세계일보 2026-01-05).
세율·수수료가 바뀌면 이 파일의 상수와 모의투자 설정(fee_rate_pct)만 고치면 된다.
"""
from __future__ import annotations

import logging
import math
import time
from typing import Optional

logger = logging.getLogger(__name__)

DEFAULT_FEE_RATE_PCT = 0.0140527   # %, 한투 다이렉트 계좌 KRX 온라인
SELL_TAX_RATE_STOCK = 0.0020        # 거래세 0.05% + 농특세 0.15% (코스피) / 거래세 0.20% (코스닥)
SELL_TAX_RATE_ETF = 0.0

_STOCK_TICKS = [(2_000, 1), (5_000, 5), (20_000, 10), (50_000, 50), (200_000, 100), (500_000, 500)]


def tick_size(price: float, is_etf: bool = False) -> int:
    if is_etf:
        return 1 if price < 2_000 else 5
    for limit, tick in _STOCK_TICKS:
        if price < limit:
            return tick
    return 1_000


def round_to_tick(price: float, mode: str, is_etf: bool = False) -> int:
    """mode: up(매수 불리하게 올림) | down(매도 불리하게 내림) | nearest(사용자 입력 보정)"""
    t = tick_size(price, is_etf)
    q = price / t
    n = math.ceil(q - 1e-9) if mode == "up" else math.floor(q + 1e-9) if mode == "down" else round(q)
    out = int(n * t)
    # 올림/내림으로 구간 경계를 넘으면 새 구간의 호가단위에 다시 맞춘다
    t2 = tick_size(out, is_etf)
    return out if out % t2 == 0 else int(math.ceil(out / t2) * t2)


_etf_cache: dict = {"at": 0.0, "set": set()}


def is_etf(symbol: str) -> bool:
    """pykrx ETF 종목 목록으로 판별 (하루 캐시). 조회 실패 시 일반 주식으로 간주."""
    now = time.time()
    if now - _etf_cache["at"] > 86_400 or not _etf_cache["set"]:
        try:
            from pykrx import stock as krx

            tickers = krx.get_etf_ticker_list()
            if tickers:
                _etf_cache.update(at=now, set=set(tickers))
        except Exception as e:
            logger.warning("ETF 목록 조회 실패 — 일반 주식으로 처리: %s", e)
            _etf_cache["at"] = now - 86_400 + 600  # 10분 뒤 재시도
    return symbol in _etf_cache["set"]


def buy_cost(qty: float, price: float, fee_rate_pct: float) -> dict:
    amount = qty * price
    fee = math.floor(amount * fee_rate_pct / 100)
    return {"amount": round(amount), "fee": fee, "tax": 0, "total": round(amount) + fee}


def sell_proceeds(qty: float, price: float, fee_rate_pct: float, etf: bool = False) -> dict:
    amount = qty * price
    fee = math.floor(amount * fee_rate_pct / 100)
    tax = math.floor(amount * (SELL_TAX_RATE_ETF if etf else SELL_TAX_RATE_STOCK))
    return {"amount": round(amount), "fee": fee, "tax": tax, "net": round(amount) - fee - tax}


# ─────────────────────────────────────────────
# 실시간 시세 (KIS 우선) — 실패하면 앱 DB의 마지막 값/종가로 대체
# ─────────────────────────────────────────────
_quote_cache: dict[str, tuple[float, float]] = {}
_client = {"obj": None, "at": 0.0}


def get_live_price(symbol: str) -> Optional[float]:
    """KIS(없으면 키움) 현재가. 5초 캐시. 미설정·실패 시 None."""
    hit = _quote_cache.get(symbol)
    if hit and time.time() - hit[1] < 5:
        return hit[0]
    try:
        from core.portfolio import create_quote_client_from_settings

        if _client["obj"] is None or time.time() - _client["at"] > 1800:
            _client["obj"] = create_quote_client_from_settings()
            _client["at"] = time.time()
        pd = _client["obj"].get_domestic_price(symbol)
        if pd and pd.current_price > 0:
            _quote_cache[symbol] = (float(pd.current_price), time.time())
            return float(pd.current_price)
    except Exception as e:
        _client["obj"] = None
        logger.info("실시간 시세 조회 실패(%s) — 대체 시세 사용: %s", symbol, e)
    return None
