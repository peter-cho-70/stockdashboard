"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, type StockNote, type StockNoteResponse, type StockNoteVersionInfo, type StockReportJob } from "@/lib/api";
import { MarkdownLite, markdownGlossary } from "@/components/markdown-lite";
import { StockNoteReader } from "@/components/chart/stock-note-reader";
import { noteChartRenderer } from "@/components/chart/stock-note-charts";

const TEMPLATE = `## 사업 개요

## 주력 제품·매출 비중

| 사업부 | 매출 비중 | 비고 |
| --- | --- | --- |
|  |  |  |

## 투자 포인트

-

## 리스크

-

## 확인할 일정

- 
`;

/** UTF-8이 아니면 EUC-KR(CP949)로 다시 읽는다 */
async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("euc-kr").decode(buf);
  }
}

const stripFrontmatter = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/, "");

const versionLabel = (savedAt: string, filename: string | null) =>
  `${new Date(savedAt).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" })} ${filename ?? "직접 작성"}`;

const btn =
  "rounded-md border border-[var(--border-subtle)] px-3 py-1.5 text-xs text-neutral-600 hover:bg-[var(--surface)] disabled:opacity-50 dark:text-neutral-300";
const primaryBtn = "rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:opacity-50";

/** 종목별 상세정보 마크다운 문서. 종목이 바뀌면 key로 다시 마운트해서 사용한다. */
export function StockNoteCard({ symbol }: { symbol: string }) {
  const [note, setNote] = useState<StockNote | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<string | null>(null); // null이면 보기 모드
  const [draftFile, setDraftFile] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false); // 편집 중: 미리보기 / 원문
  const [reading, setReading] = useState(false);
  const [versions, setVersions] = useState<StockNoteVersionInfo[]>([]);
  const [old, setOld] = useState<(StockNote & { id: number }) | null>(null); // 보고 있는 이전 버전
  const [job, setJob] = useState<StockReportJob>({ state: "idle" });
  const fileRef = useRef<HTMLInputElement>(null);
  const generating = job.state === "running";

  function apply(r: StockNoteResponse) {
    setNote(r.note);
    setVersions(r.versions);
    setOld(null);
  }

  useEffect(() => {
    let alive = true;
    api
      .getStockNote(symbol)
      .then((r) => alive && apply(r))
      .catch((e) => {
        if (!alive) return;
        setLoadFailed(true);
        setError(e instanceof Error ? e.message : "상세정보 조회 실패");
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [symbol]);

  // 다른 종목에 갔다 와도 생성 중이면 이어서 표시한다
  useEffect(() => {
    api.getStockReportJob(symbol).then(setJob).catch(() => {});
  }, [symbol]);

  useEffect(() => {
    if (!generating) return;
    const timer = setInterval(async () => {
      try {
        const next = await api.getStockReportJob(symbol);
        if (next.state === "running") return;
        if (next.state !== "error") apply(await api.getStockNote(symbol));
        setJob(next);
      } catch {
        /* 일시적 오류는 다음 주기에 다시 확인 */
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [generating, symbol]);

  async function generate() {
    if (note && !window.confirm("새 보고서가 현재 문서를 대신합니다. (지금 문서는 이전 버전으로 보관됩니다) 계속할까요?")) return;
    setError("");
    try {
      setJob(await api.generateStockReport(symbol));
    } catch (e) {
      setError(e instanceof Error ? e.message : "보고서 생성 시작 실패");
    }
  }

  async function showVersion(id: number) {
    setError("");
    if (!id) {
      setOld(null);
      return;
    }
    try {
      setOld({ ...(await api.getStockNoteVersion(symbol, id)), id });
    } catch (e) {
      setError(e instanceof Error ? e.message : "이전 버전 조회 실패");
    }
  }

  async function restore() {
    if (!old) return;
    setBusy(true);
    setError("");
    try {
      apply(await api.restoreStockNote(symbol, old.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "되돌리기 실패");
    } finally {
      setBusy(false);
    }
  }

  async function pickFile(file: File | undefined) {
    if (!file) return;
    setError("");
    if (!/\.(md|markdown|txt)$/i.test(file.name)) {
      setError("마크다운(.md) 파일만 등록할 수 있습니다.");
      return;
    }
    const text = await readText(file);
    // 저장 전에 읽기 좋은 미리보기로 확인하게 한다
    setPreview(true);
    setDraft(text);
    setDraftFile(file.name);
  }

  async function save() {
    if (draft === null) return;
    setBusy(true);
    setError("");
    try {
      apply(await api.saveStockNote(symbol, draft, draftFile));
      setDraft(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장 실패");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("현재 문서를 삭제할까요? (이전 버전 목록에는 남습니다)")) return;
    setBusy(true);
    setError("");
    try {
      apply(await api.deleteStockNote(symbol));
    } catch (e) {
      setError(e instanceof Error ? e.message : "삭제 실패");
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!note) return;
    const url = URL.createObjectURL(new Blob([note.body], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = note.filename || `${symbol}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const editing = draft !== null;
  const viewing = old ?? note; // 화면에 보이는 문서
  const shown = stripFrontmatter(draft ?? viewing?.body ?? "");
  const terms = useMemo(() => markdownGlossary(shown), [shown]);
  const renderChart = useMemo(() => noteChartRenderer(symbol), [symbol]);
  const ready = !loading && !loadFailed;

  return (
    <div
      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] overflow-hidden"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (ready) void pickFile(e.dataTransfer.files[0]);
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300">종목 상세정보</h2>
          <p className="mt-0.5 text-xs text-neutral-400">
            {note
              ? `${note.filename ?? "직접 작성"} · ${new Date(note.updated_at).toLocaleString("ko-KR")} 갱신`
              : "마크다운(.md) 파일을 등록하거나 직접 작성해 이 종목의 기초정보를 관리합니다"}
          </p>
        </div>
        {ready && !editing && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primaryBtn} onClick={generate} disabled={busy || generating}>
              {generating ? "보고서 작성 중…" : "✨ Claude로 최신 보고서"}
            </button>
            <button type="button" className={btn} onClick={() => fileRef.current?.click()} disabled={busy}>
              {note ? "MD 파일로 갱신" : "MD 파일 등록"}
            </button>
            <button
              type="button"
              className={btn}
              disabled={busy}
              onClick={() => {
                setPreview(false);
                setDraft(note?.body ?? TEMPLATE);
                setDraftFile(note?.filename ?? null);
              }}
            >
              {note ? "편집" : "직접 작성"}
            </button>
            {note && (
              <>
                <button type="button" className={btn} onClick={download}>내려받기</button>
                <button type="button" className={`${btn} !text-red-500`} onClick={remove} disabled={busy}>삭제</button>
              </>
            )}
            {viewing && (
              <button type="button" className={primaryBtn} onClick={() => setReading(true)}>📖 읽기 모드</button>
            )}
          </div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".md,.markdown,.txt,text/markdown"
          className="hidden"
          onChange={(e) => {
            void pickFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <div className="p-4 space-y-3">
        {error && <p className="text-xs text-red-500">{error}</p>}
        {generating && (
          <p className="text-xs text-sky-600">
            Claude가 웹에서 최신 정보를 찾아 보고서를 쓰고 있습니다. 5~15분 걸리며, 다른 화면에 가도 계속 진행됩니다.
            {job.started_at && ` (${new Date(job.started_at).toLocaleTimeString("ko-KR")} 시작)`}
          </p>
        )}
        {job.state === "error" && <p className="text-xs text-red-500">{job.error}</p>}
        {job.state === "done" && <p className="text-xs text-emerald-600">새 보고서를 등록했습니다. AI가 작성한 자료이니 중요한 수치는 출처에서 확인하세요.</p>}
        {!editing && versions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-2 text-neutral-500">
              문서 버전
              <select
                value={old?.id ?? 0}
                onChange={(e) => void showVersion(Number(e.target.value))}
                className="max-w-full rounded-md border border-[var(--border-subtle)] bg-[var(--surface)] px-2 py-1"
              >
                <option value={0}>{note ? `현재 · ${versionLabel(note.updated_at, note.filename)}` : "현재 문서 없음"}</option>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {versionLabel(v.saved_at, v.filename)}
                  </option>
                ))}
              </select>
            </label>
            {old && (
              <>
                <span className="font-medium text-amber-600">이전 버전을 보는 중</span>
                <button type="button" className={btn} onClick={restore} disabled={busy || generating}>
                  이 버전을 현재 문서로
                </button>
              </>
            )}
          </div>
        )}
        {loading && <p className="text-xs text-neutral-400">불러오는 중…</p>}
        {editing ? (
          <>
            <p className="text-xs font-medium text-amber-600">
              아직 저장 전입니다. 아래 &lsquo;저장&rsquo;을 눌러야 등록됩니다.{note && " 기존 내용은 덮어씁니다."}
            </p>
            {preview ? (
              <div className="max-h-[32rem] overflow-y-auto rounded-md border border-dashed border-[var(--border-subtle)] p-3">
                <MarkdownLite markdown={shown} terms={terms} renderChart={renderChart} />
              </div>
            ) : (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={16}
                className="w-full rounded-md border border-[var(--border-subtle)] bg-transparent p-3 font-mono text-xs"
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className={`${btn} mr-auto`} onClick={() => setPreview((v) => !v)}>
                {preview ? "원문 편집" : "미리보기"}
              </button>
              <button type="button" className={btn} onClick={() => { setDraft(null); setError(""); }} disabled={busy}>
                취소
              </button>
              <button type="button" className={primaryBtn} onClick={save} disabled={busy || !draft.trim()}>
                {busy ? "저장 중…" : "저장"}
              </button>
            </div>
          </>
        ) : viewing ? (
          <div className="max-h-[32rem] overflow-y-auto">
            <MarkdownLite markdown={shown} terms={terms} renderChart={renderChart} />
          </div>
        ) : (
          ready && <p className="text-xs text-neutral-400">등록된 문서가 없습니다. 파일을 이 카드로 끌어다 놓아도 됩니다.</p>
        )}
      </div>
      {reading && viewing && <StockNoteReader markdown={shown} terms={terms} renderChart={renderChart} onClose={() => setReading(false)} />}
    </div>
  );
}
