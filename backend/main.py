"""
main.py
StockMind 앱 진입점
FastAPI 서버 + APScheduler 통합 실행
"""
import logging
import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config.database import init_db
from api.routes_privacy import privacy_router
from core import privacy_mode
from core.privacy_mode import PrivacyMiddleware
from core.demo_mode import ensure_demo_anchor_stocks, is_demo_mode
from config.settings import get_settings
from api.routes import router
from api.routes_gains import gains_router
from api.routes_youtube import youtube_router
from api.routes_knowledge import knowledge_router
from api.routes_signals import signals_router
from api.routes_watchlist import watchlist_router
from api.routes_groups import groups_router
from api.routes_digest import digest_router
from api.routes_market import market_router
from api.routes_morning import morning_router
from api.routes_system import system_router
from api.routes_study import study_router
from api.routes_finance import finance_router
from api.routes_retirement import retirement_router
from api.routes_openbanking import openbanking_router
from api.routes_auction import auction_router
from api.routes_cron import cron_router
from api.routes_autotrade import autotrade_router
from api.routes_etf import etf_router
from api.routes_portfolio import portfolio_router
from api.routes_trade_journal import trade_journal_router
from api.routes_paper import paper_router
from scheduler.jobs import create_scheduler

# 로깅 설정
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger(__name__)
get_settings.cache_clear()
settings = get_settings()
SERVERLESS = __import__("os").environ.get("SERVERLESS") == "1" or __import__("os").environ.get("VERCEL") == "1"


@asynccontextmanager
async def lifespan(app: FastAPI):
    """앱 시작/종료 이벤트"""
    logger.info("🚀 StockMind 시작 중... (serverless=%s)", SERVERLESS)

    init_db()
    if privacy_mode.is_on():
        privacy_mode.build_dummy_db()  # 코드 갱신으로 스키마가 바뀌었을 수 있어 새로 만든다
    if not SERVERLESS:
        from core.db_backup import maybe_auto_backup_on_startup

        auto = maybe_auto_backup_on_startup()
        if auto:
            logger.info("💾 DB 자동 백업: %s", auto.get("filename"))
    if is_demo_mode():
        from config.database import SessionLocal

        db = SessionLocal()
        try:
            ensure_demo_anchor_stocks(db)
            logger.info("✅ 데모 모드 — anchor 종목 준비 완료")
        finally:
            db.close()

    scheduler = None
    if not SERVERLESS:
        scheduler = create_scheduler()
        scheduler.start()
        logger.info("✅ 스케줄러 시작됨")

        # 로컬 스케줄러는 정확히 그 시각에 프로세스가 떠있어야만 도는데, 며칠 컴퓨터를
        # 꺼두면 그 사이 체결내역·시세 갱신이 통째로 빠진다 — 매번 시작할 때 한 번
        # 캐치업해서 이 갭을 줄인다. 서버 기동을 막지 않도록 백그라운드로 실행.
        from core.portfolio import run_startup_catchup_sync

        asyncio.create_task(asyncio.to_thread(run_startup_catchup_sync))
        logger.info("🔄 시작 시 체결내역·시세 캐치업 동기화 시작 (백그라운드)")
    else:
        logger.info("ℹ️ Serverless 모드 — 스케줄러 비활성")

    yield

    if scheduler:
        scheduler.shutdown()
    logger.info("👋 StockMind 종료")


app = FastAPI(
    title="StockMind API",
    description="AI 기반 개인 주식 인텔리전스 플랫폼",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS 설정 (Next.js 프론트엔드 + Vercel 배포)
_os = __import__("os")
_frontend_port = _os.environ.get("FRONTEND_PORT", "4000")
_cors_origins = [
    f"http://localhost:{_frontend_port}",
    f"http://127.0.0.1:{_frontend_port}",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
]
_frontend_url = _os.environ.get("FRONTEND_URL")
if _frontend_url:
    _cors_origins.append(_frontend_url)

# CORS보다 먼저 추가해야 CORS가 바깥에서 감싼다
app.add_middleware(PrivacyMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Data-Mode"],
)

# 라우터 등록
app.include_router(router, prefix="/api")
app.include_router(gains_router, prefix="/api")
app.include_router(youtube_router, prefix="/api")
app.include_router(signals_router, prefix="/api")
app.include_router(watchlist_router, prefix="/api")
app.include_router(groups_router, prefix="/api")
app.include_router(digest_router, prefix="/api")
app.include_router(knowledge_router, prefix="/api")
app.include_router(market_router, prefix="/api")
app.include_router(morning_router, prefix="/api")
app.include_router(system_router, prefix="/api")
app.include_router(study_router, prefix="/api")
app.include_router(finance_router, prefix="/api")
app.include_router(retirement_router, prefix="/api")
app.include_router(openbanking_router, prefix="/api")
app.include_router(auction_router, prefix="/api")
app.include_router(cron_router, prefix="/api")
app.include_router(autotrade_router, prefix="/api")
app.include_router(etf_router, prefix="/api")
app.include_router(portfolio_router, prefix="/api")
app.include_router(trade_journal_router, prefix="/api")
app.include_router(paper_router, prefix="/api")
app.include_router(privacy_router, prefix="/api")


@app.get("/")
def root():
    return {
        "service": "StockMind API",
        "version": "1.0.0",
        "docs": "/docs",
        "status": "running",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=settings.app_host,
        port=settings.app_port,
        reload=settings.debug,
        log_level="info",
    )
