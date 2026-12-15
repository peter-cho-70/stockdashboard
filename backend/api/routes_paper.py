"""
api/routes_paper.py — 모의투자 (보유종목 기준 손절·익절·재투자 규칙 vs 보유 유지 비교)
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from config.database import PaperPosition, PaperSim, PaperSnapshot, PaperTrade, get_db
from core.demo_mode import demo_write_blocked
from core.paper_discovery import discover, refresh_pool, search_stocks
from core.paper_theme import theme_discover
from core.paper_trading import (
    DEFAULT_CONFIG, create_sim, find_reinvest_candidates, manual_buy, manual_sell, refresh_sim,
    sim_candidates, sim_summary, stock_detail, trade_preview,
)

paper_router = APIRouter(prefix="/portfolio/paper", tags=["paper-trading"])


class PaperConfig(BaseModel):
    stop_loss_pct: Optional[float] = None
    stop_loss_ratio: Optional[float] = None
    take_profit_pct: Optional[float] = None
    take_profit_ratio: Optional[float] = None
    breakeven_after_tp: Optional[bool] = None
    reinvest: Optional[bool] = None
    min_upside_pct: Optional[float] = None
    max_new_positions: Optional[int] = None
    max_position_pct: Optional[float] = None
    cooldown_days: Optional[int] = None
    slippage_pct: Optional[float] = None
    fee_rate_pct: Optional[float] = None


class PaperCreate(BaseModel):
    name: Optional[str] = None
    extra_cash: float = 0
    config: Optional[PaperConfig] = None


def _get_sim(db: Session, sim_id: int) -> PaperSim:
    sim = db.query(PaperSim).filter(PaperSim.id == sim_id).first()
    if not sim:
        raise HTTPException(status_code=404, detail="모의투자를 찾을 수 없습니다.")
    return sim


@paper_router.get("")
def list_sims(db: Session = Depends(get_db)):
    sims = db.query(PaperSim).order_by(PaperSim.id.desc()).all()
    out = []
    for s in sims:
        d = sim_summary(db, s)
        out.append({k: d[k] for k in (
            "id", "name", "status", "started_at", "sim_return_pct", "hold_return_pct", "diff_pct", "diff_amount")})
    return {"sims": out, "default_config": DEFAULT_CONFIG}


@paper_router.post("")
def create(body: PaperCreate, db: Session = Depends(get_db)):
    demo_write_blocked()
    try:
        cfg = body.config.model_dump(exclude_none=True) if body.config else None
        sim = create_sim(db, body.name, body.extra_cash, cfg)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return sim_summary(db, sim)


@paper_router.get("/search")
def search(q: str = "", db: Session = Depends(get_db)):
    """종목 검색 — 이름(일부)·6자리 코드. 보유·관심종목이 먼저, 전체 종목 목록은 백그라운드로 준비"""
    return search_stocks(db, q)


@paper_router.get("/candidates")
def candidates(min_upside_pct: float = 15.0, db: Session = Depends(get_db)):
    """재투자 후보 미리보기 — 증권사 목표가 평균 대비 상승여력 순"""
    return {"candidates": find_reinvest_candidates(db, set(), min_upside_pct)}


@paper_router.get("/{sim_id}")
def get_sim(sim_id: int, db: Session = Depends(get_db)):
    return sim_summary(db, _get_sim(db, sim_id))


@paper_router.post("/{sim_id}/run")
def run(sim_id: int, db: Session = Depends(get_db)):
    """현재가를 반영하고 신호(손절·익절 기준 도달)를 갱신 — 자동 매매는 하지 않는다"""
    demo_write_blocked()
    sim = _get_sim(db, sim_id)
    if sim.status != "active":
        raise HTTPException(status_code=400, detail="종료된 모의투자입니다.")
    result = refresh_sim(db, sim)
    return {**result, "summary": sim_summary(db, sim)}


class PaperSell(BaseModel):
    symbol: str
    qty: float
    price: Optional[float] = None  # 비우면 현재가에서 슬리피지 적용


class PaperBuy(BaseModel):
    symbol: str
    qty: float
    price: Optional[float] = None
    name: Optional[str] = None
    upside_pct: Optional[float] = None  # 재투자 후보에서 산 경우 후보의 상승여력
    tags: Optional[list[str]] = None    # 종목 발굴에서 산 경우 발굴 근거 태그


@paper_router.get("/{sim_id}/discover")
def discover_stocks(sim_id: int, source: str = "all", refresh: bool = False, db: Session = Depends(get_db)):
    """종목 발굴 — 상승여력·관심종목·AI 신호·외국인/기관 수급·급등/거래량 후보를 점수순으로"""
    if refresh:
        refresh_pool()
    return discover(db, _get_sim(db, sim_id), source)


@paper_router.get("/{sim_id}/theme-discover")
def theme_discover_stocks(sim_id: int, theme: str, refresh: bool = False, db: Session = Depends(get_db)):
    """테마 발굴 — 주제 관련 최근 뉴스를 AI가 분석해 수혜·피해 예상 종목을 반환 (30분 캐시)"""
    try:
        return theme_discover(db, _get_sim(db, sim_id), theme, refresh)
    except ValueError as e:
        raise HTTPException(400, str(e))


@paper_router.get("/{sim_id}/candidates")
def sim_candidate_list(sim_id: int, db: Session = Depends(get_db)):
    """이 모의투자의 재투자 후보 — 상승여력 순, 권장 매수 금액·수량 포함"""
    return {"candidates": sim_candidates(db, _get_sim(db, sim_id))}


@paper_router.get("/{sim_id}/stocks/{symbol}")
def stock_detail_view(sim_id: int, symbol: str, db: Session = Depends(get_db)):
    """모의투자 종목 상세 — 신호·가격 위치, 기존 보유와의 수량 관계, 이 종목에서 내 매매의 효과"""
    try:
        return stock_detail(db, _get_sim(db, sim_id), symbol)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@paper_router.get("/{sim_id}/quote")
def quote(sim_id: int, symbol: str, side: str = "BUY", qty: float = 0, price: Optional[float] = None,
          db: Session = Depends(get_db)):
    """매수·매도 창용 미리보기 — 실시간 현재가, 호가단위 보정 체결가, 수수료·세금, 기존 보유와의 관계"""
    try:
        return trade_preview(db, _get_sim(db, sim_id), symbol.strip(), side, qty, price)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@paper_router.post("/{sim_id}/sell")
def sell(sim_id: int, body: PaperSell, db: Session = Depends(get_db)):
    demo_write_blocked()
    try:
        manual_sell(db, _get_sim(db, sim_id), body.symbol, body.qty, body.price)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return sim_summary(db, _get_sim(db, sim_id))


@paper_router.post("/{sim_id}/buy")
def buy(sim_id: int, body: PaperBuy, db: Session = Depends(get_db)):
    demo_write_blocked()
    try:
        manual_buy(db, _get_sim(db, sim_id), body.symbol, body.qty, body.price, body.name, body.upside_pct, body.tags)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return sim_summary(db, _get_sim(db, sim_id))


@paper_router.post("/{sim_id}/close")
def close(sim_id: int, db: Session = Depends(get_db)):
    from datetime import datetime

    demo_write_blocked()
    sim = _get_sim(db, sim_id)
    sim.status = "closed"
    sim.closed_at = datetime.utcnow()
    db.commit()
    return sim_summary(db, sim)


@paper_router.delete("/{sim_id}")
def delete(sim_id: int, db: Session = Depends(get_db)):
    demo_write_blocked()
    sim = _get_sim(db, sim_id)
    for model in (PaperTrade, PaperPosition, PaperSnapshot):
        db.query(model).filter(model.sim_id == sim_id).delete()
    db.delete(sim)
    db.commit()
    return {"message": "삭제 완료"}
