"""네이버 증권 종목토론방 하루치 글 수집 + AI 요약.

기본: ego lite 브라우저(로그인 세션)로 '주주글만'(주주방) 글을 수집. 브라우저 사용 불가 시 공개 API(전체 글)로 대체.
"""
from __future__ import annotations

import html
import json
import logging
import re
import shutil
import subprocess
import time
from collections import Counter
from pathlib import Path
from typing import Optional

import requests

from config.settings import get_settings
from core.gemini_client import GeminiClient

logger = logging.getLogger(__name__)

_API = "https://stock.naver.com/api/community/discussion/posts"
_HEADERS = {"User-Agent": "Mozilla/5.0"}
_MAX_PAGES = 60  # pageSize 100 기준 최대 6,000건
_BULL = ("상승", "매수", "반등", "가즈아", "떡상", "저점", "불타", "급등", "돌파")
_BEAR = ("하락", "매도", "손절", "폭락", "물렸", "물려", "공매", "추락", "빠지", "박살", "개판")
_STOP = {"있다", "있는", "있습니다", "이제", "진짜", "그냥", "지금", "이게", "더보기", "오늘", "이번"}


def is_kr_code(symbol: str) -> bool:
    return bool(re.fullmatch(r"[0-9A-Z]{6}", symbol or ""))


_EGO_SCRIPT = r"""
const task = await taskSpace("stockdashboard-board-digest");
const page = task.page("p1");
const code = %(code)s, day = %(day)s;
await page.goto("https://stock.naver.com/domestic/stock/" + code + "/discussion?filter=stock");
await page.waitForLoadState();
const out = [];
let offset = null, err = null;
for (let i = 0; i < %(max_pages)d; i++) {
  let url = "https://stock.naver.com/api/community/discussion/posts?itemCode=" + code +
    "&discussionType=domesticStock&isHolderOnly=true&excludesItemNews=false&isItemNewsOnly=false&pageSize=100";
  if (offset) url += "&offset=" + encodeURIComponent(offset);
  const r = await page.fetch(url, { timeout: 15000 });
  if (!r.ok) { err = "HTTP " + r.status; break; }
  const data = JSON.parse(r.body);
  const batch = data.posts || [];
  if (!batch.length) break;
  let older = false;
  for (const p of batch) {
    const d = (p.writtenAt || "").slice(0, 10);
    if (d === day) out.push(p); else if (d < day) older = true;
  }
  offset = data.lastOffset;
  if (older || !offset) break;
  await page.waitForTimeout(200);
}
await task.finish({ keep: [] });
console.log("EGO_RESULT:" + JSON.stringify({ posts: out, error: err }));
"""


def fetch_day_posts_holder(code: str, day: str) -> list[dict]:
    """ego lite 브라우저로 '주주글만'(주주방) 글을 수집. 실패 시 예외."""
    exe = shutil.which("ego-browser") or str(Path.home() / ".local/bin/ego-browser")
    script = _EGO_SCRIPT % {"code": json.dumps(code), "day": json.dumps(day), "max_pages": _MAX_PAGES}
    proc = subprocess.run([exe, "nodejs"], input=script, capture_output=True, text=True, timeout=180)
    # ego-browser는 console.log를 stderr로 내보낼 수 있어 두 스트림 모두 확인
    line = next((l for l in (proc.stdout + "\n" + proc.stderr).splitlines() if l.startswith("EGO_RESULT:")), None)
    if proc.returncode != 0 or not line:
        raise RuntimeError(f"ego-browser 실행 실패: {(proc.stderr or proc.stdout)[:300]}")
    data = json.loads(line[len("EGO_RESULT:"):])
    if data.get("error"):
        raise RuntimeError(f"주주방 API 오류: {data['error']}")
    return data["posts"]


def fetch_day_posts(code: str, day: str) -> list[dict]:
    """주주방 글 우선(ego lite), 실패 시 공개 API 전체 글로 대체."""
    try:
        return fetch_day_posts_holder(code, day)
    except Exception as e:  # noqa: BLE001
        logger.warning("주주방(ego lite) 수집 실패, 공개 API로 대체: %s", e)
        return fetch_day_posts_public(code, day)


def fetch_day_posts_public(code: str, day: str) -> list[dict]:
    """day(YYYY-MM-DD, KST)에 작성된 글을 최신순으로 수집."""
    posts: list[dict] = []
    offset: Optional[str] = None
    for _ in range(_MAX_PAGES):
        params = {
            "itemCode": code,
            "discussionType": "domesticStock",
            "isHolderOnly": "false",
            "excludesItemNews": "false",
            "isItemNewsOnly": "false",
            "pageSize": 100,
        }
        if offset:
            params["offset"] = offset
        r = requests.get(_API, params=params, headers=_HEADERS, timeout=10)
        r.raise_for_status()
        data = r.json()
        batch = data.get("posts") or []
        if not batch:
            break
        reached_older = False
        for p in batch:
            written = (p.get("writtenAt") or "")[:10]
            if written == day:
                posts.append(p)
            elif written < day:
                reached_older = True
        offset = data.get("lastOffset")
        if reached_older or not offset:
            break
        time.sleep(0.2)
    return posts


def _text(p: dict) -> str:
    t = (p.get("title") or "").strip()
    c = (p.get("contentSwReplacedButImg") or p.get("contentSwReplaced") or "").strip()
    raw = f"{t} {c}" if t and t not in c else c
    raw = html.unescape(re.sub(r"<[^>]+>", " ", raw))
    return re.sub(r"\s+", " ", raw).strip()


def _summarize_claude(prompt: str) -> Optional[dict]:
    settings = get_settings()
    if not settings.anthropic_api_key:
        return None
    import anthropic

    client = anthropic.Anthropic(api_key=settings.anthropic_api_key)
    msg = client.messages.create(
        model=settings.anthropic_model, max_tokens=1500,
        messages=[{"role": "user", "content": prompt}],
    )
    text = "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
    m = re.search(r"\{.*\}", text, re.S)
    return json.loads(m.group(0)) if m else None


def _summarize_claude_cli(prompt: str) -> Optional[dict]:
    """로컬에 로그인된 Claude Code CLI(`claude -p`)로 분석 (API 키 불필요)."""
    exe = shutil.which("claude") or str(Path.home() / ".local/bin/claude")
    proc = subprocess.run([exe, "-p", "--model", "haiku"], input=prompt, capture_output=True, text=True, timeout=150)
    if proc.returncode != 0:
        raise RuntimeError((proc.stderr or proc.stdout)[:200])
    m = re.search(r"\{.*\}", proc.stdout, re.S)
    return json.loads(m.group(0)) if m else None


def _summarize_gemini(prompt: str) -> Optional[dict]:
    settings = get_settings()
    if not settings.gemini_api_key:
        return None
    client = GeminiClient(api_key=settings.gemini_api_key, model=settings.gemini_model)
    return client.generate_json(prompt, purpose="토론방 분석") if client.ready else None


def _summarize(prompt: str) -> Optional[dict]:
    """Claude 우선, 실패 시 Gemini로 대체 (각각 일시 장애 대비 재시도)."""
    for label, fn in (("Claude", _summarize_claude), ("Claude CLI", _summarize_claude_cli), ("Gemini", _summarize_gemini)):
        for attempt in range(3):
            try:
                result = fn(prompt)
            except Exception as e:  # noqa: BLE001
                logger.warning("토론방 AI 요약 실패(%s): %s", label, e)
                result = None
                if "401" in str(e) or "authentication" in str(e).lower():
                    break  # 인증 오류는 재시도 무의미
            if result:
                result["provider"] = label
                return result
            time.sleep(3 * (attempt + 1))
    return None


def analyze_day(code: str, day: str, name: str = "") -> dict:
    posts = fetch_day_posts(code, day)
    if not posts:
        return {"date": day, "post_count": 0, "summary": None, "memo": f"{day} 토론방 글이 없습니다."}

    holder_only = all((p.get("writer") or {}).get("isHolderVerified") for p in posts)
    source = "주주방" if holder_only else "전체글(공개 API 대체)"
    rows = [{"text": _text(p), "likes": int(p.get("recommendCount") or 0),
             "comments": int(p.get("commentCount") or 0), "time": (p.get("writtenAt") or "")[11:16]}
            for p in posts]
    bull = sum(any(k in r["text"] for k in _BULL) for r in rows)
    bear = sum(any(k in r["text"] for k in _BEAR) for r in rows)
    words = Counter(w for r in rows for w in re.findall(r"[가-힣A-Za-z0-9]{2,}", r["text"])
                    if w not in _STOP and not w.isdigit())
    keywords = [w for w, _ in words.most_common(10)]

    # 공감·댓글 많은 글 우선 + 최신글 일부를 AI에 전달 (토큰 제한)
    top = sorted(rows, key=lambda r: r["likes"] * 3 + r["comments"], reverse=True)[:40]
    recent = rows[:40]
    seen, sample = set(), []
    for r in top + recent:
        if r["text"] and r["text"] not in seen:
            seen.add(r["text"])
            sample.append(f"[{r['time']} 👍{r['likes']} 💬{r['comments']}] {r['text'][:200]}")

    prompt = (
        f"다음은 {day} 네이버 증권 '{name or code}' 종목토론방 주주글 {len(rows)}건 중 대표 샘플이다.\n"
        "개인투자자 커뮤니티 글이므로 사실이 아닌 추측·욕설·홍보가 섞여 있다. 사실로 단정하지 말고 분위기와 쟁점만 정리하라.\n"
        'JSON으로만 답하라: {"mood":"낙관|중립|비관","one_line":"한 줄 요약(60자)",'
        '"issues":["주요 쟁점 3~5개"],"bull_points":["낙관 논거 최대 3"],"bear_points":["비관 논거 최대 3"],'
        '"caution":"홍보·선동·루머 등 주의할 점 한 줄"}\n\n' + "\n".join(sample[:70])
    )
    summary = _summarize(prompt)

    memo_lines = [f"[{source} {day}] 글 {len(rows)}건 · 낙관어 {bull} / 비관어 {bear}"]
    if summary:
        memo_lines.append(f"분위기: {summary.get('mood', '-')} — {summary.get('one_line', '')}")
        if summary.get("issues"):
            memo_lines.append("쟁점: " + " / ".join(summary["issues"]))
        if summary.get("caution"):
            memo_lines.append("주의: " + summary["caution"])
    memo_lines.append("키워드: " + ", ".join(keywords))
    return {
        "date": day, "source": source, "post_count": len(rows), "bull_count": bull, "bear_count": bear,
        "keywords": keywords, "summary": summary, "memo": "\n".join(memo_lines),
    }


def run_daily_digests(db, top_n: int = 10, min_gap: float = 20.0, max_gap: float = 60.0,
                      only_gainers: bool = True) -> list[dict]:
    """오늘 등락률이 높은 국내 종목 순으로 토론방(주주글)을 한 종목씩 차례로 분석·저장.

    네이버에 부담을 주지 않도록 종목 사이에 무작위 간격(기본 20~60초)을 두고 순차 실행한다.
    오늘 이미 분석된 종목은 건너뛴다.
    """
    import random
    from datetime import datetime as _dt

    from config.database import BoardDigest, Stock
    from core.datetime_kst import kst_today_str

    day = kst_today_str()
    q = db.query(Stock).filter(Stock.is_active == True)  # noqa: E712
    if only_gainers:
        q = q.filter(Stock.change_rate > 0)
    stocks = q.order_by(Stock.change_rate.desc()).all()
    targets = [s for s in stocks if is_kr_code(s.symbol)][:top_n]
    done = {r.symbol for r in db.query(BoardDigest).filter(BoardDigest.digest_date == day).all()}
    results: list[dict] = []
    first = True
    for s in targets:
        if s.symbol in done:
            continue
        if not first:
            time.sleep(random.uniform(min_gap, max_gap))
        first = False
        try:
            res = analyze_day(s.symbol, day, s.name or "")
            db.add(BoardDigest(symbol=s.symbol, digest_date=day, post_count=res["post_count"],
                               result_json=json.dumps(res, ensure_ascii=False), updated_at=_dt.utcnow()))
            db.commit()
            results.append({"symbol": s.symbol, "name": s.name, "change_rate": s.change_rate,
                            "post_count": res["post_count"]})
            logger.info("✅ 토론방 분석 %s(%s) +%.2f%% 글 %d건", s.name, s.symbol, s.change_rate or 0, res["post_count"])
        except Exception as e:  # noqa: BLE001
            db.rollback()
            logger.warning("토론방 분석 실패 %s: %s", s.symbol, e)
    return results
