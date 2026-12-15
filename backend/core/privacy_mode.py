"""
core/privacy_mode.py
가림 모드 — 실제 DB를 복사해 보유·거래·재정 값을 가짜로 바꾼 더미 DB를 화면(HTTP 요청)에만 연결한다.
스케줄러 등 백그라운드 작업은 계속 실제 DB를 쓴다. 실제 DB는 읽기만 한다.
기존 데모 모드(core/demo_mode.py, 공개 배포용)와는 별개다.
"""
from __future__ import annotations

import json
import random
import sqlite3
from pathlib import Path

from starlette.responses import JSONResponse

from config.database import DUMMY_DB_PATH, dummy_context, real_db_path

_DATA = Path(__file__).resolve().parent.parent / "data"
_FLAG = _DATA / "privacy_mode.on"
DUMMY_INBOX = _DATA / "ledger_inbox.demo.json"

# 실제 계좌·실제 DB 파일을 다루는 경로 — 가림 모드에서는 차단
_BLOCKED = (
    "/api/portfolio/sync",
    "/api/finance/broker-deposits",
    "/api/finance/sync-broker-deposits",
    "/api/finance/openbanking",
    "/api/system",
    "/api/cron",
)
_BLOCKED_WRITES = ("/api/autotrade",)

_HIDDEN = "(가림 모드 — 내용 숨김)"


def is_on() -> bool:
    return _FLAG.exists()


def enable() -> None:
    build_dummy_db()
    _DATA.mkdir(parents=True, exist_ok=True)
    _FLAG.touch()


def disable() -> None:
    _FLAG.unlink(missing_ok=True)
    DUMMY_INBOX.unlink(missing_ok=True)
    for suffix in ("", "-wal", "-shm"):
        Path(f"{DUMMY_DB_PATH}{suffix}").unlink(missing_ok=True)


# ── 더미 DB 생성 ──────────────────────────────

def build_dummy_db() -> None:
    tmp = Path(f"{DUMMY_DB_PATH}.building")
    tmp.unlink(missing_ok=True)
    src = sqlite3.connect(f"file:{real_db_path()}?mode=ro", uri=True)
    dst = sqlite3.connect(tmp)
    try:
        src.backup(dst)
        _anonymize(dst, random.Random())
        dst.commit()
        dst.execute("PRAGMA journal_mode=DELETE")
        dst.execute("VACUUM")  # 지운 실제 값이 파일에 남지 않도록
    except Exception:
        dst.close()
        tmp.unlink(missing_ok=True)
        raise
    finally:
        src.close()
    dst.close()
    for suffix in ("-wal", "-shm"):
        Path(f"{DUMMY_DB_PATH}{suffix}").unlink(missing_ok=True)
    tmp.replace(DUMMY_DB_PATH)
    DUMMY_INBOX.unlink(missing_ok=True)


def _anonymize(db: sqlite3.Connection, rnd: random.Random) -> None:
    db.row_factory = sqlite3.Row
    jitter = lambda v, lo=0.8, hi=1.2: None if v is None else round(v * rnd.uniform(lo, hi), 2)
    count = lambda v: 0 if not v else max(1, round(v))

    # 보유 종목: 수량은 실제와 무관하게 평가금액을 새로 정해 계산
    holdings: dict[str, tuple[float, float]] = {}  # symbol -> (qty, avg)
    factor: dict[int, float] = {}  # stock_id -> 거래 수량 배율
    value_old = value_new = cost_old = cost_new = 0.0
    for s in db.execute("select * from stocks").fetchall():
        qty, avg = s["qty"] or 0, s["avg_price"] or 0
        if qty <= 0:
            factor[s["id"]] = rnd.uniform(0.2, 3.0)
            continue
        price = s["current_price"] or avg or 10000
        usd = (s["currency"] or "KRW") != "KRW"
        target = rnd.uniform(1_000_000, 20_000_000) / (1400 if usd else 1)
        new_qty = count(target / price)
        new_avg = round(price * rnd.uniform(0.75, 1.25), 2 if usd else 0)
        holdings[s["symbol"]] = (new_qty, new_avg)
        factor[s["id"]] = new_qty / qty
        fx = 1400 if usd else 1
        value_old += qty * price * fx
        value_new += new_qty * price * fx
        cost_old += qty * avg * fx
        cost_new += new_qty * new_avg * fx
        db.execute(
            "update stocks set qty=?, avg_price=?, purchase_amount=? where id=?",
            (new_qty, new_avg, new_qty * new_avg, s["id"]),
        )
    db.execute("update stocks set memo=null")
    kv = value_new / value_old if value_old else 1.0
    kc = cost_new / cost_old if cost_old else 1.0

    for t in db.execute("select id, stock_id, qty, price, avg_price_before from portfolio_trades").fetchall():
        f = factor.get(t["stock_id"], 1.0)
        db.execute(
            "update portfolio_trades set qty=?, price=?, avg_price_before=?, memo=null, external_id=null where id=?",
            (count((t["qty"] or 0) * f), jitter(t["price"], 0.92, 1.08), jitter(t["avg_price_before"], 0.85, 1.15), t["id"]),
        )

    for r in db.execute("select id, total_value, total_purchase from portfolio_snapshots").fetchall():
        value = round((r["total_value"] or 0) * kv)
        cost = round((r["total_purchase"] or 0) * kc)
        db.execute(
            "update portfolio_snapshots set total_value=?, total_purchase=?, total_profit=?, total_profit_rate=? where id=?",
            (value, cost, value - cost, round((value - cost) / cost * 100, 2) if cost else 0, r["id"]),
        )

    for r in db.execute("select id, amount, tax_amount from realized_gains").fetchall():
        f = rnd.uniform(0.2, 2.0)
        db.execute(
            "update realized_gains set amount=?, tax_amount=?, note=null where id=?",
            (round((r["amount"] or 0) * f), round((r["tax_amount"] or 0) * f), r["id"]),
        )

    for r in db.execute("select id, sell_qty, buy_qty, position_qty_before, sell_avg_price from trade_what_ifs").fetchall():
        f = rnd.uniform(0.2, 2.0)
        db.execute(
            "update trade_what_ifs set sell_qty=?, buy_qty=?, position_qty_before=?, sell_avg_price=?, memo=null where id=?",
            (count((r["sell_qty"] or 0) * f), count((r["buy_qty"] or 0) * f),
             count((r["position_qty_before"] or 0) * f), jitter(r["sell_avg_price"]), r["id"]),
        )

    # 모의투자 (시작 시점의 실제 보유를 복제해 두므로 함께 바꾼다)
    for r in db.execute("select id, initial_cash, cash, baseline from paper_sims").fetchall():
        baseline = json.loads(r["baseline"] or "[]")
        for b in baseline:
            b["qty"], b["avg_price"] = holdings.get(b.get("symbol"), (rnd.randint(1, 100), jitter(b.get("avg_price") or 0)))
        db.execute(
            "update paper_sims set initial_cash=?, cash=?, baseline=?, pending='[]' where id=?",
            (round((r["initial_cash"] or 0) * kv), round((r["cash"] or 0) * kv), json.dumps(baseline, ensure_ascii=False), r["id"]),
        )
    for r in db.execute("select id, symbol, qty, avg_price from paper_positions").fetchall():
        qty, avg = holdings.get(r["symbol"], (count((r["qty"] or 0) * kv), jitter(r["avg_price"])))
        db.execute("update paper_positions set qty=?, avg_price=? where id=?", (qty, avg, r["id"]))
    db.execute("update paper_snapshots set sim_value=round(sim_value*?), hold_value=round(hold_value*?)", (kv, kv))
    for r in db.execute("select id, qty, cost_basis, pnl, fee, tax from paper_trades").fetchall():
        db.execute(
            "update paper_trades set qty=?, cost_basis=?, pnl=?, fee=?, tax=?, note=null where id=?",
            (count((r["qty"] or 0) * kv), jitter(r["cost_basis"]), jitter(r["pnl"]), jitter(r["fee"]), jitter(r["tax"]), r["id"]),
        )

    # 재정·가계부
    scrub = _JsonScrubber(rnd)
    ratio: dict[str, float] = {}  # 자산 분류별 가짜/실제 합계 비율
    for r in db.execute("select id, store_key, data_json from finance_json_store").fetchall():
        real = json.loads(r["data_json"])
        data = [] if r["store_key"] == "ledger_inbox" else scrub.walk(real)
        if r["store_key"] == "finance":
            for group, field in (
                ("cashAssets", "amount"), ("illiquidAssets", "estimatedValue"),
                ("realEstateAssets", "estimatedValue"), ("liabilities", "principal"),
            ):
                total = sum(x.get(field) or 0 for x in real.get(group) or [])
                if total:
                    ratio[group] = sum(x.get(field) or 0 for x in data.get(group) or []) / total
        db.execute("update finance_json_store set data_json=? where id=?", (json.dumps(data, ensure_ascii=False), r["id"]))

    # 자산 추이: 마지막 값이 화면의 가짜 자산 합계와 이어지도록 같은 비율을 적용
    latest = db.execute("select liquid_assets from finance_asset_snapshots order by date desc limit 1").fetchone()
    fl = ratio.get("cashAssets", 1.0)
    if latest and latest["liquid_assets"]:
        real_finance_cash = latest["liquid_assets"] - value_old  # 유동자산 = 현금 + 주식 평가액
        if real_finance_cash > 0:
            fl = (real_finance_cash * fl + value_new) / latest["liquid_assets"]
    fi = ratio.get("illiquidAssets", 1.0)
    fr = ratio.get("realEstateAssets", 1.0)
    fd = ratio.get("liabilities", 1.0)
    for r in db.execute("select * from finance_asset_snapshots").fetchall():
        liquid = round((r["liquid_assets"] or 0) * fl)
        illiquid = round((r["illiquid_assets"] or 0) * fi)
        estate = round((r["real_estate_assets"] or 0) * fr)
        debt = round((r["total_liabilities"] or 0) * fd)
        db.execute(
            "update finance_asset_snapshots set total_assets=?, liquid_assets=?, illiquid_assets=?,"
            " real_estate_assets=?, total_liabilities=?, liquid_net_worth=? where id=?",
            (liquid + illiquid + estate, liquid, illiquid, estate, debt, liquid - debt, r["id"]),
        )

    # 자유 입력 글
    db.execute("update trade_journal_entries set buy_reason=?, sell_reason=?, note=null", (_HIDDEN, _HIDDEN))
    db.execute("update chart_date_memos set body=?", (_HIDDEN,))
    db.execute("update investment_theses set title=?, body=?", (_HIDDEN, _HIDDEN))
    db.execute("update watchlist set memo=null")
    db.execute("update etf_memos set memo=''")
    db.execute("update study_cards set user_note=null")
    db.execute("update intel_contents set user_highlights=null")
    db.execute("update intel_daily_digests set portfolio_highlight=null")
    for table in (
        "portfolio_ai_snapshots", "autotrade_rules", "autotrade_events",
        "auction_tenant_records", "auction_source_documents",
    ):
        db.execute(f"delete from {table}")


class _JsonScrubber:
    """재정·가계부 JSON. 아래에 적은 키의 글자만 남기고 나머지 글자는 가짜 이름, 숫자는 가짜 값으로 바꾼다."""

    KEEP = {
        "id", "date", "type", "category", "subcategory", "sub", "accounttype", "realestatetype",
        "valuationtype", "lendertype", "source", "syncsource", "createdat", "updatedat", "created_at",
        "week_of", "color", "maturitydate", "startdate", "duedate", "month", "frequency", "cycle", "status",
    }
    LABELS = {
        "name": "항목", "institution": "가상은행", "lender": "가상은행", "address": "가상시 샘플로",
        "memo": "메모", "users": "사용자", "cardissuers": "카드", "paymentmethod": "결제수단",
    }

    def __init__(self, rnd: random.Random):
        self.rnd = rnd
        self.names: dict[tuple[str, str], str] = {}
        self.scale = rnd.uniform(0.3, 1.8)

    def walk(self, value, key: str = "", parent: str = ""):
        if isinstance(value, dict):
            return {k: self.walk(v, k.lower(), key) for k, v in value.items() if k != "syncMeta"}
        if isinstance(value, list):
            return [self.walk(v, key, parent) for v in value]
        if isinstance(value, bool) or value is None:
            return value
        if isinstance(value, (int, float)):
            if "rate" in key or "pct" in key:
                return round(self.rnd.uniform(2, 7), 2)
            if key.endswith(("day", "month", "year", "order")) and 0 <= value <= 2100:
                return value
            fake = value * self.scale * self.rnd.uniform(0.7, 1.3)
            return int(round(fake, -3)) if abs(value) >= 10_000 else round(fake)
        # 가계부 분류 이름은 분류 설정이라 유지
        if key in self.KEEP or (key == "name" and parent == "categories") or not value:
            return value
        label = self.LABELS.get(key, "내용")
        # 같은 원본은 같은 가짜 이름 (결제수단·사용자 연결 유지)
        group = "payer" if key in ("users", "cardissuers", "paymentmethod", "user") else key
        if (group, value) not in self.names:
            n = sum(1 for g, _ in self.names if g == group) + 1
            self.names[(group, value)] = f"{label} {n}"
        return self.names[(group, value)]


# ── 요청 미들웨어 ──────────────────────────────

class PrivacyMiddleware:
    """가림 모드면 요청의 DB를 더미로 바꾸고, 화면과 서버의 모드가 어긋난 쓰기를 막는다."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] != "http" or path.startswith("/api/privacy"):
            await self.app(scope, receive, send)
            return

        on = is_on()
        mode = "dummy" if on else "real"
        method = scope["method"]
        writing = method not in ("GET", "HEAD", "OPTIONS")
        client_mode = dict(scope["headers"]).get(b"x-data-mode", b"").decode()
        headers = {"X-Data-Mode": mode}

        if writing and client_mode and client_mode != mode:
            response = JSONResponse(
                {"detail": "가림 모드가 바뀌었습니다. 새로고침 후 다시 시도하세요."}, status_code=409, headers=headers
            )
            await response(scope, receive, send)
            return
        if on and (path.startswith(_BLOCKED) or (writing and path.startswith(_BLOCKED_WRITES))):
            response = JSONResponse(
                {"detail": "가림 모드에서는 계좌 연동·자동매매·DB 관리를 사용할 수 없습니다."},
                status_code=403,
                headers=headers,
            )
            await response(scope, receive, send)
            return

        async def send_with_mode(message):
            if message["type"] == "http.response.start":
                message["headers"] = [*message.get("headers", []), (b"x-data-mode", mode.encode())]
            await send(message)

        token = dummy_context.set(on)
        try:
            await self.app(scope, receive, send_with_mode)
        finally:
            dummy_context.reset(token)
