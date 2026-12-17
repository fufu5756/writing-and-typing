import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { formatAiErrorMessage } from "../../../shared/ai/types";
import { listChaptersForAi, type ChapterForAi } from "../data/chapterRepository";
import { listNovelSummaries } from "../data/novelRepository";
import { listAllChatRecords, searchChatRecords } from "../logic/chatHistoryService";
import { USER_LINES_HEADING } from "../logic/coreMemory";
import {
  addAuthorNote,
  deleteAuthorNote,
  getCoreMemory,
  listAuthorNotes,
  listCoreMemoryVersions,
  restoreCoreMemoryVersion,
  saveCoreMemoryByUser,
  updateAuthorNote,
} from "../logic/memoryService";
import { chapterNumberLabel } from "../logic/position";
import { generateChapterSummary } from "../logic/summaryService";
import { runMemoryTask, useAiAssistantStore, type MemoryTab } from "../store/aiAssistantStore";
import type { AuthorNote, CoreMemoryVersion, NovelChatRecord, NovelSummary } from "../types";
import { formatDateTime } from "./format";

interface NovelMemoryDialogProps {
  currentNovelId: string | null;
  currentChapterId: string | null;
}

const TABS: Array<{ id: MemoryTab; label: string }> = [
  { id: "notes", label: "交代清单" },
  { id: "core", label: "核心记忆" },
  { id: "summaries", label: "章节摘要" },
  { id: "history", label: "对话记录" },
];

interface NovelWithChapters {
  novel: NovelSummary;
  chapters: ChapterForAi[];
}

async function loadLibrary(): Promise<NovelWithChapters[]> {
  const novels = await listNovelSummaries();
  return Promise.all(
    novels.map(async (novel) => ({ novel, chapters: await listChaptersForAi(novel.id) })),
  );
}

function chapterNames(library: NovelWithChapters[]) {
  const novels = new Map(library.map((n) => [n.novel.id, n.novel.title]));
  const chapters = new Map(
    library.flatMap((n) =>
      n.chapters.map((c, i) => [c.id, chapterNumberLabel(i, c.title)] as const),
    ),
  );
  return {
    novel: (id: string | null) => (id ? (novels.get(id) ?? "（已删除的小说）") : null),
    chapter: (id: string | null) => (id ? (chapters.get(id) ?? null) : null),
  };
}

/** §5.5.3「记忆」面板：交代清单、核心记忆（含历史版本）、章节摘要、全部对话记录（含已归档） */
export function NovelMemoryDialog({ currentNovelId, currentChapterId }: NovelMemoryDialogProps) {
  const dialog = useAiAssistantStore((s) => s.memoryDialog);
  const openMemory = useAiAssistantStore((s) => s.openMemory);
  const closeMemory = useAiAssistantStore((s) => s.closeMemory);
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const [library, setLibrary] = useState<NovelWithChapters[]>([]);

  const reloadLibrary = useCallback(() => {
    loadLibrary().then(setLibrary, (error: unknown) =>
      showToast(`读取小说资料失败：${errorMessage(error)}`, "error"),
    );
  }, []);

  useEffect(() => {
    reloadLibrary();
  }, [reloadLibrary, memoryVersion]);

  const names = useMemo(() => chapterNames(library), [library]);
  if (!dialog) return null;

  return (
    <div
      className="dialog-backdrop memory-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          closeMemory();
        }
      }}
    >
      <div className="dialog memory-dialog" role="dialog" aria-modal="true" aria-label="AI 记忆">
        <div className="memory-header">
          <h2 className="dialog-title">AI 记忆</h2>
          <div className="memory-tabs" role="tablist">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={dialog.tab === tab.id}
                className={`memory-tab ${dialog.tab === tab.id ? "memory-tab-active" : ""}`}
                onClick={() => openMemory(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <Button variant="ghost" onClick={closeMemory}>
            关闭
          </Button>
        </div>
        <div className="memory-body">
          {dialog.tab === "notes" ? (
            <NotesTab
              names={names}
              library={library}
              editNoteId={dialog.editNoteId}
              currentNovelId={currentNovelId}
              currentChapterId={currentChapterId}
            />
          ) : null}
          {dialog.tab === "core" ? <CoreMemoryTab /> : null}
          {dialog.tab === "summaries" ? (
            <SummariesTab library={library} onChanged={reloadLibrary} />
          ) : null}
          {dialog.tab === "history" ? <HistoryTab names={names} /> : null}
        </div>
      </div>
    </div>
  );
}

type Names = ReturnType<typeof chapterNames>;

function bump() {
  useAiAssistantStore.getState().bumpMemory();
}

/* ───────────── 交代清单 ───────────── */

function NotesTab({
  names,
  library,
  editNoteId,
  currentNovelId,
  currentChapterId,
}: {
  names: Names;
  library: NovelWithChapters[];
  editNoteId?: string;
  currentNovelId: string | null;
  currentChapterId: string | null;
}) {
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const [notes, setNotes] = useState<AuthorNote[] | null>(null);
  const [editing, setEditing] = useState<string | null>(editNoteId ?? null);
  const [draft, setDraft] = useState({ content: "", quote: "", target: "" });
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    listAuthorNotes().then(setNotes, (error: unknown) =>
      showToast(`读取交代清单失败：${errorMessage(error)}`, "error"),
    );
  }, [memoryVersion]);

  // 只在打开时定位一次；保存后清单重新读取，不能再次进入编辑
  const appliedEditId = useRef<string | null>(null);
  useEffect(() => {
    if (!editNoteId || !notes || appliedEditId.current === editNoteId) return;
    const note = notes.find((n) => n.id === editNoteId);
    if (note) {
      appliedEditId.current = editNoteId;
      setEditing(note.id);
      setDraft({
        content: note.content,
        quote: note.originalQuote,
        target: note.targetChapterId ?? "",
      });
    }
  }, [editNoteId, notes]);

  const editingNote = notes?.find((n) => n.id === editing) ?? null;
  const formNovelId = adding ? currentNovelId : (editingNote?.novelId ?? null);
  const formChapters = library.find((n) => n.novel.id === formNovelId)?.chapters ?? [];

  const startEdit = (note: AuthorNote) => {
    setAdding(false);
    setEditing(note.id);
    setDraft({
      content: note.content,
      quote: note.originalQuote,
      target: note.targetChapterId ?? "",
    });
  };

  const save = async () => {
    if (!draft.content.trim()) {
      showToast("内容不能为空", "error");
      return;
    }
    try {
      if (adding) {
        await addAuthorNote({
          novelId: currentNovelId,
          chapterId: currentChapterId,
          content: draft.content,
          originalQuote: draft.quote,
          status: "open",
          targetChapterId: draft.target || null,
        });
      } else if (editing) {
        await updateAuthorNote(editing, {
          content: draft.content.trim(),
          originalQuote: draft.quote.trim(),
          targetChapterId: draft.target || null,
        });
      }
      setAdding(false);
      setEditing(null);
      bump();
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
    }
  };

  const toggleStatus = async (note: AuthorNote) => {
    try {
      await updateAuthorNote(note.id, { status: note.status === "open" ? "resolved" : "open" });
      bump();
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
    }
  };

  const remove = async (note: AuthorNote) => {
    const ok = await confirmDialog({
      title: "删除这条交代？",
      message: "删除后进入回收站，30 天内可以恢复。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteAuthorNote(note.id, names.novel(note.novelId));
      bump();
      showToast("已删除，可在回收站恢复");
    } catch (error) {
      showToast(`删除失败：${errorMessage(error)}`, "error");
    }
  };

  const form = (
    <div className="memory-note-form">
      <label>
        要记住的事
        <textarea
          rows={2}
          value={draft.content}
          onChange={(e) => setDraft({ ...draft, content: e.target.value })}
        />
      </label>
      <label>
        作者原话（可留空）
        <textarea
          rows={2}
          value={draft.quote}
          onChange={(e) => setDraft({ ...draft, quote: e.target.value })}
        />
      </label>
      {formChapters.length > 0 || draft.target ? (
        <label>
          计划回收的章节（可不选；写到这一章时目录里会提示）
          <select
            value={draft.target}
            onChange={(e) => setDraft({ ...draft, target: e.target.value })}
          >
            <option value="">不设置</option>
            {draft.target && !formChapters.some((c) => c.id === draft.target) ? (
              <option value={draft.target}>计划回收的章节已删除</option>
            ) : null}
            {formChapters.map((chapter, index) => (
              <option key={chapter.id} value={chapter.id}>
                {chapterNumberLabel(index, chapter.title)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="memory-row-actions">
        <Button variant="primary" onClick={() => void save()}>
          保存
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setAdding(false);
            setEditing(null);
          }}
        >
          取消
        </Button>
      </div>
    </div>
  );

  return (
    <div className="memory-pane">
      <p className="memory-intro">
        你在对话里交代过的伏笔、计划、人物秘密和写作要求。每次提问都会完整发给
        AI，压缩记忆时不会改写。
      </p>
      {!adding ? (
        <Button
          variant="ghost"
          onClick={() => {
            setEditing(null);
            setAdding(true);
            setDraft({ content: "", quote: "", target: "" });
          }}
        >
          新增一条
        </Button>
      ) : (
        form
      )}
      {notes === null ? <p className="muted">正在读取…</p> : null}
      {notes?.length === 0 ? <p className="muted">还没有记录。</p> : null}
      <ol className="memory-list">
        {notes?.map((note) => {
          const where = [names.novel(note.novelId), names.chapter(note.chapterId)]
            .filter(Boolean)
            .join(" · ");
          const target = note.targetChapterId ? names.chapter(note.targetChapterId) : null;
          return (
            <li key={note.id} className={`memory-note memory-note-${note.status}`}>
              {editing === note.id ? (
                form
              ) : (
                <>
                  <div className="memory-note-main">
                    <span className={`memory-badge memory-badge-${note.status}`}>
                      {note.status === "open" ? "未回收" : "已回收"}
                    </span>
                    <span>{note.content}</span>
                  </div>
                  {note.originalQuote ? (
                    <div className="memory-quote">原话：「{note.originalQuote}」</div>
                  ) : null}
                  {note.targetChapterId ? (
                    <div className={`memory-target ${target ? "" : "memory-target-gone"}`}>
                      {target ? `计划在 ${target} 回收` : "计划回收的章节已删除"}
                    </div>
                  ) : null}
                  <div className="muted memory-meta">
                    {where ? `${where} · ` : ""}
                    {note.source === "auto" ? "AI 记录" : "手动添加"} ·{" "}
                    {formatDateTime(note.createdAt)}
                  </div>
                  <div className="memory-row-actions">
                    <button type="button" className="ai-msg-action" onClick={() => startEdit(note)}>
                      修改
                    </button>
                    <button
                      type="button"
                      className="ai-msg-action"
                      onClick={() => void toggleStatus(note)}
                    >
                      标为{note.status === "open" ? "已回收" : "未回收"}
                    </button>
                    <button
                      type="button"
                      className="ai-msg-action"
                      onClick={() => void remove(note)}
                    >
                      删除
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ───────────── 核心记忆 ───────────── */

const REASON_LABELS: Record<CoreMemoryVersion["reason"], string> = {
  compact: "压缩生成",
  manual: "手动修改",
  restore: "恢复旧版本",
};

function CoreMemoryTab() {
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const compactNow = useAiAssistantStore((s) => s.compactNow);
  const backgroundStatus = useAiAssistantStore((s) => s.backgroundStatus);
  const [current, setCurrent] = useState<CoreMemoryVersion | null>(null);
  const [versions, setVersions] = useState<CoreMemoryVersion[]>([]);
  const [draft, setDraft] = useState("");
  const [viewing, setViewing] = useState<CoreMemoryVersion | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [latest, all] = await Promise.all([getCoreMemory(), listCoreMemoryVersions()]);
        setCurrent(latest);
        setVersions(all);
        setDraft(latest?.content ?? "");
      } catch (error) {
        showToast(`读取核心记忆失败：${errorMessage(error)}`, "error");
      }
    })();
  }, [memoryVersion]);

  const dirty = draft.trim() !== (current?.content ?? "").trim();

  const save = async () => {
    try {
      await saveCoreMemoryByUser(draft);
      showToast("已保存。你写的内容以后压缩时会保留。", "success");
      bump();
    } catch (error) {
      showToast(`保存失败：${errorMessage(error)}`, "error");
    }
  };

  const restore = async (version: CoreMemoryVersion) => {
    const ok = await confirmDialog({
      title: `恢复第 ${version.version} 版？`,
      message: "会作为新版本保存，现在的内容仍保留在历史版本里。",
      confirmLabel: "恢复",
    });
    if (!ok) return;
    try {
      await restoreCoreMemoryVersion(version.id);
      setViewing(null);
      bump();
    } catch (error) {
      showToast(`恢复失败：${errorMessage(error)}`, "error");
    }
  };

  return (
    <div className="memory-pane">
      <p className="memory-intro">
        对话变长后，较早的对话会压缩进这里（原文归档保存，不删除）。你可以直接修改；你写进来的行，以后压缩时必须保留
        {current?.userLines.length ? `（目前 ${current.userLines.length} 行）` : ""}。
      </p>
      <textarea
        className="memory-core-editor"
        rows={12}
        value={draft}
        placeholder="暂无核心记忆。"
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="memory-row-actions">
        <Button variant="primary" disabled={!dirty} onClick={() => void save()}>
          保存修改
        </Button>
        <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(current?.content ?? "")}>
          放弃修改
        </Button>
        <Button
          variant="ghost"
          disabled={Boolean(backgroundStatus)}
          onClick={() => void compactNow()}
        >
          立即压缩记忆
        </Button>
        {backgroundStatus ? <span className="muted">{backgroundStatus}</span> : null}
      </div>
      {current?.userLines.length ? (
        <details className="memory-user-lines">
          <summary>{USER_LINES_HEADING.replace(/[【】]/g, "")}的行</summary>
          <ul>
            {current.userLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <h3 className="memory-subtitle">历史版本</h3>
      {versions.length === 0 ? <p className="muted">还没有历史版本。</p> : null}
      <ul className="memory-list">
        {versions.map((version) => (
          <li key={version.id} className="memory-version">
            <span>
              第 {version.version} 版 · {REASON_LABELS[version.reason]} ·{" "}
              {formatDateTime(version.createdAt)}
              {version.id === current?.id ? "（当前）" : ""}
            </span>
            <div className="memory-row-actions">
              <button
                type="button"
                className="ai-msg-action"
                onClick={() => setViewing(viewing?.id === version.id ? null : version)}
              >
                {viewing?.id === version.id ? "收起" : "查看"}
              </button>
              {version.id !== current?.id ? (
                <button
                  type="button"
                  className="ai-msg-action"
                  onClick={() => void restore(version)}
                >
                  恢复这一版
                </button>
              ) : null}
            </div>
            {viewing?.id === version.id ? (
              <pre className="memory-pre">{version.content}</pre>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────── 章节摘要 ───────────── */

function summaryStatus(chapter: ChapterForAi): { text: string; kind: string } {
  if (!chapter.content.trim()) return { text: "空章节", kind: "empty" };
  if (!chapter.summary) return { text: "未生成", kind: "missing" };
  if (chapter.summaryStale) return { text: "正文已修改，待更新", kind: "stale" };
  return { text: "最新", kind: "fresh" };
}

function SummariesTab({
  library,
  onChanged,
}: {
  library: NovelWithChapters[];
  onChanged: () => void;
}) {
  const backgroundStatus = useAiAssistantStore((s) => s.backgroundStatus);

  const update = (chapters: ChapterForAi[]) =>
    runMemoryTask(`正在更新 ${chapters.length} 章摘要…`, async (model, signal) => {
      let updated = 0;
      for (const chapter of chapters) {
        if (signal.aborted) break;
        try {
          const outcome = await generateChapterSummary({
            chapterId: chapter.id,
            complete: model.complete,
            contextLimit: model.contextLimit,
            signal,
          });
          if (outcome === "updated") updated++;
        } catch (error) {
          showToast(`「${chapter.title}」摘要生成失败：${formatAiErrorMessage(error)}`, "error");
          break;
        }
      }
      if (updated > 0) {
        showToast(`已更新 ${updated} 章摘要`, "success");
        bump();
        onChanged();
      }
    });

  const pending = library.flatMap((n) =>
    n.chapters.filter((c) => c.content.trim() && (!c.summary || c.summaryStale)),
  );

  return (
    <div className="memory-pane">
      <p className="memory-intro">
        每章一份 200–500 字的摘要。资料太多、装不下全部原文时，AI
        靠摘要知道每一章讲了什么。正文改过的章节会在停笔 2 分钟后由后台自动更新（可在设置里关闭后台
        AI 任务，改为在这里手动更新）。
      </p>
      <div className="memory-row-actions">
        <Button
          variant="primary"
          disabled={pending.length === 0 || Boolean(backgroundStatus)}
          onClick={() => void update(pending)}
        >
          更新全部待更新摘要（{pending.length}）
        </Button>
        {backgroundStatus ? <span className="muted">{backgroundStatus}</span> : null}
      </div>
      {library.map(({ novel, chapters }) => (
        <section key={novel.id} className="memory-summary-novel">
          <h3 className="memory-subtitle">《{novel.title}》</h3>
          {chapters.length === 0 ? <p className="muted">暂无章节。</p> : null}
          <ul className="memory-list">
            {chapters.map((chapter, index) => {
              const status = summaryStatus(chapter);
              return (
                <li key={chapter.id} className="memory-summary">
                  <div className="memory-note-main">
                    <strong>{chapterNumberLabel(index, chapter.title)}</strong>
                    <span className={`memory-badge memory-badge-${status.kind}`}>
                      {status.text}
                    </span>
                    {chapter.content.trim() ? (
                      <button
                        type="button"
                        className="ai-msg-action"
                        disabled={Boolean(backgroundStatus)}
                        onClick={() => void update([chapter])}
                      >
                        更新摘要
                      </button>
                    ) : null}
                  </div>
                  {chapter.summary ? (
                    <p className="memory-summary-text">{chapter.summary}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* ───────────── 对话记录 ───────────── */

function HistoryTab({ names }: { names: Names }) {
  const memoryVersion = useAiAssistantStore((s) => s.memoryVersion);
  const [records, setRecords] = useState<NovelChatRecord[] | null>(null);
  const [query, setQuery] = useState("");
  const [onlyArchived, setOnlyArchived] = useState(false);

  useEffect(() => {
    listAllChatRecords().then(setRecords, (error: unknown) =>
      showToast(`读取对话记录失败：${errorMessage(error)}`, "error"),
    );
  }, [memoryVersion]);

  const hits = useMemo(() => {
    const pool = (records ?? []).filter((r) => !onlyArchived || r.archived);
    return searchChatRecords(pool, query);
  }, [records, query, onlyArchived]);

  const archivedCount = records?.filter((r) => r.archived).length ?? 0;

  return (
    <div className="memory-pane">
      <p className="memory-intro">
        全部对话永久保存在本机，共 {records?.length ?? 0} 条，其中 {archivedCount}{" "}
        条已压缩归档（不再每次发送，但 AI 被问到「之前说过的」时会在这里检索原话）。
      </p>
      <div className="memory-row-actions">
        <input
          className="memory-search"
          type="search"
          placeholder="搜索对话内容…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="ai-attach-toggle">
          <input
            type="checkbox"
            checked={onlyArchived}
            onChange={(e) => setOnlyArchived(e.target.checked)}
          />
          只看已归档
        </label>
      </div>
      {records === null ? <p className="muted">正在读取…</p> : null}
      {records && hits.length === 0 ? <p className="muted">没有找到。</p> : null}
      <ul className="memory-list">
        {hits.map(({ record, snippet }) => (
          <li key={record.id} className={`memory-history memory-history-${record.role}`}>
            <div className="muted memory-meta">
              {record.role === "user" ? "作者" : "AI"} · {formatDateTime(record.createdAt)}
              {record.novelId ? ` · 《${names.novel(record.novelId)}》` : ""}
              {record.archived ? " · 已归档" : ""}
              {record.status === "stopped" ? " · 已停止" : ""}
              {record.status === "error" ? " · 出错" : ""}
            </div>
            <div className="memory-history-text">{query.trim() ? snippet : record.content}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
