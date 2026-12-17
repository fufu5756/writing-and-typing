import { useRef, useState } from "react";
import { Button } from "../../../shared/components/Button";
import {
  confirmDialog,
  errorMessage,
  showToast,
} from "../../../shared/components/feedback/feedbackStore";
import { CHARACTER_FIELD_LABELS, COVER_ACCEPTED_TYPES } from "../constants";
import { isLargeCoverFile, removeNovelCover, setNovelCover } from "../logic/coverService";
import * as infoService from "../logic/infoService";
import { exportNovel, type NovelExportFormat } from "../logic/novelExport";
import { renameNovel, updateSynopsis } from "../logic/novelService";
import { useWorkbenchStore } from "../store/workbenchStore";
import type { CharacterFields, NovelCharacter, NovelSettingEntry } from "../types";
import { AutoSaveField } from "./AutoSaveField";
import { NovelCover } from "./NovelCover";

type Tab = "basic" | "characters" | "settings";

const CHARACTER_FIELDS: Array<{ key: keyof CharacterFields; label: string; multiline?: boolean }> =
  [
    { key: "name", label: CHARACTER_FIELD_LABELS.name },
    { key: "role", label: CHARACTER_FIELD_LABELS.role },
    { key: "appearance", label: CHARACTER_FIELD_LABELS.appearance, multiline: true },
    { key: "personality", label: CHARACTER_FIELD_LABELS.personality, multiline: true },
    { key: "background", label: CHARACTER_FIELD_LABELS.background, multiline: true },
    { key: "relationships", label: CHARACTER_FIELD_LABELS.relationships, multiline: true },
    { key: "notes", label: CHARACTER_FIELD_LABELS.notes, multiline: true },
  ];

/** §16.2.6：导出前先写完未保存的输入，导出的是最新内容 */
function ExportButtons({ novelId }: { novelId: string }) {
  const flushAll = useWorkbenchStore((s) => s.flushAll);
  const [busy, setBusy] = useState(false);
  const run = async (format: NovelExportFormat) => {
    setBusy(true);
    try {
      await flushAll();
      const path = await exportNovel(novelId, format);
      if (path) showToast(`已导出：${path}`, "success");
    } catch (error) {
      showToast(`导出失败：${errorMessage(error)}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="info-export">
      <span className="info-export-label">导出全书</span>
      <Button disabled={busy} onClick={() => void run("txt")}>
        TXT
      </Button>
      <Button disabled={busy} onClick={() => void run("md")}>
        Markdown
      </Button>
      <p className="muted info-hint">
        按目录顺序导出全部章节（不含回收站里的章节），文字为 UTF-8。
      </p>
    </div>
  );
}

function BasicInfo() {
  const novel = useWorkbenchStore((s) => s.novel);
  const refreshNovel = useWorkbenchStore((s) => s.refreshNovel);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!novel) return null;

  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    if (isLargeCoverFile(file.size)) {
      showToast("图片超过 10MB，已自动压缩后保存。");
    }
    setBusy(true);
    try {
      await setNovelCover(novel.id, file);
      await refreshNovel();
    } catch (error) {
      showToast(errorMessage(error), "error");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const removeCover = async () => {
    const ok = await confirmDialog({
      title: "删除封面？",
      message: "删除后显示默认封面，可随时重新上传。",
      confirmLabel: "删除封面",
      danger: true,
    });
    if (!ok) return;
    await removeNovelCover(novel.id);
    await refreshNovel();
  };

  return (
    <div className="info-section">
      <div className="info-cover-row">
        <NovelCover title={novel.title} coverFile={novel.coverFile} className="info-cover" />
        <div className="info-cover-actions">
          <input
            ref={fileRef}
            type="file"
            accept={COVER_ACCEPTED_TYPES.join(",")}
            hidden
            onChange={(event) => void pickCover(event.target.files?.[0])}
          />
          <Button onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? "处理中…" : novel.coverFile ? "更换封面" : "上传封面"}
          </Button>
          {novel.coverFile ? (
            <Button variant="ghost" onClick={() => void removeCover()}>
              删除封面
            </Button>
          ) : null}
          <p className="muted info-hint">支持 jpg / png / webp，自动缩放保存。</p>
        </div>
      </div>
      <AutoSaveField
        label="标题"
        value={novel.title}
        placeholder="未命名小说"
        onSave={async (value) => {
          await renameNovel(novel.id, value);
          await refreshNovel();
        }}
      />
      <AutoSaveField
        label="简介"
        value={novel.synopsis}
        multiline
        rows={6}
        placeholder="一段小说简介（可选）"
        onSave={(value) => updateSynopsis(novel.id, value)}
      />
      <ExportButtons novelId={novel.id} />
    </div>
  );
}

function CharacterCard({
  character,
  index,
  total,
}: {
  character: NovelCharacter;
  index: number;
  total: number;
}) {
  const characters = useWorkbenchStore((s) => s.characters);
  const setCharacters = useWorkbenchStore((s) => s.setCharacters);
  const reloadInfo = useWorkbenchStore((s) => s.reloadInfo);
  const [expanded, setExpanded] = useState(false);

  const move = async (offset: -1 | 1) => {
    const ids = await infoService.moveCharacter(characters, character.id, offset);
    const byId = new Map(characters.map((c) => [c.id, c]));
    setCharacters(ids.map((id) => byId.get(id)).filter((c): c is NovelCharacter => !!c));
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: `删除人物「${character.name || "未命名"}」？`,
      message: "会移到回收站，可以恢复。",
      confirmLabel: "移到回收站",
      danger: true,
    });
    if (!ok) return;
    await infoService.deleteCharacter(character.id);
    await reloadInfo();
  };

  return (
    <div className="info-card">
      <div className="info-card-header">
        <button type="button" className="info-card-toggle" onClick={() => setExpanded((v) => !v)}>
          <span>{expanded ? "▾" : "▸"}</span>
          <strong>{character.name || "未命名人物"}</strong>
          {character.role ? <span className="muted">{character.role}</span> : null}
        </button>
        <div className="info-card-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={index === 0}
            onClick={() => void move(-1)}
            aria-label="上移"
          >
            ↑
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={index === total - 1}
            onClick={() => void move(1)}
            aria-label="下移"
          >
            ↓
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            onClick={() => void remove()}
            aria-label="删除人物"
          >
            ×
          </button>
        </div>
      </div>
      {expanded ? (
        <div className="info-card-body">
          {CHARACTER_FIELDS.map((field) => (
            <AutoSaveField
              key={field.key}
              label={field.label}
              value={character[field.key]}
              multiline={field.multiline}
              onSave={async (value) => {
                await infoService.updateCharacter(character, field.key, value);
                setCharacters(
                  useWorkbenchStore
                    .getState()
                    .characters.map((c) =>
                      c.id === character.id ? { ...c, [field.key]: value } : c,
                    ),
                );
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Characters() {
  const novel = useWorkbenchStore((s) => s.novel);
  const characters = useWorkbenchStore((s) => s.characters);
  const reloadInfo = useWorkbenchStore((s) => s.reloadInfo);
  if (!novel) return null;
  return (
    <div className="info-section">
      {characters.length === 0 ? <p className="muted">还没有人物。</p> : null}
      {characters.map((character, index) => (
        <CharacterCard
          key={character.id}
          character={character}
          index={index}
          total={characters.length}
        />
      ))}
      <Button
        onClick={async () => {
          await infoService.addCharacter(novel.id);
          await reloadInfo();
        }}
      >
        + 新增人物
      </Button>
    </div>
  );
}

function SettingCard({
  entry,
  index,
  total,
}: {
  entry: NovelSettingEntry;
  index: number;
  total: number;
}) {
  const entries = useWorkbenchStore((s) => s.settingEntries);
  const setSettingEntries = useWorkbenchStore((s) => s.setSettingEntries);
  const reloadInfo = useWorkbenchStore((s) => s.reloadInfo);

  const move = async (offset: -1 | 1) => {
    const ids = await infoService.moveSettingEntry(entries, entry.id, offset);
    const byId = new Map(entries.map((e) => [e.id, e]));
    setSettingEntries(ids.map((id) => byId.get(id)).filter((e): e is NovelSettingEntry => !!e));
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: `删除设定「${entry.name || "未命名"}」？`,
      message: "会移到回收站，可以恢复。",
      confirmLabel: "移到回收站",
      danger: true,
    });
    if (!ok) return;
    await infoService.deleteSettingEntry(entry.id);
    await reloadInfo();
  };

  const patchLocal = (field: "name" | "content", value: string) =>
    setSettingEntries(
      useWorkbenchStore
        .getState()
        .settingEntries.map((e) => (e.id === entry.id ? { ...e, [field]: value } : e)),
    );

  return (
    <div className="info-card">
      <div className="info-card-header">
        <span className="muted">设定 {index + 1}</span>
        <div className="info-card-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={index === 0}
            onClick={() => void move(-1)}
            aria-label="上移"
          >
            ↑
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={index === total - 1}
            onClick={() => void move(1)}
            aria-label="下移"
          >
            ↓
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            onClick={() => void remove()}
            aria-label="删除设定"
          >
            ×
          </button>
        </div>
      </div>
      <div className="info-card-body">
        <AutoSaveField
          label="设定名称"
          value={entry.name}
          placeholder="如：魔法体系、时代背景、地理"
          onSave={async (value) => {
            await infoService.updateSettingEntry(entry, "name", value);
            patchLocal("name", value);
          }}
        />
        <AutoSaveField
          label="设定内容"
          value={entry.content}
          multiline
          rows={5}
          onSave={async (value) => {
            await infoService.updateSettingEntry(entry, "content", value);
            patchLocal("content", value);
          }}
        />
      </div>
    </div>
  );
}

function Settings() {
  const novel = useWorkbenchStore((s) => s.novel);
  const entries = useWorkbenchStore((s) => s.settingEntries);
  const reloadInfo = useWorkbenchStore((s) => s.reloadInfo);
  if (!novel) return null;
  return (
    <div className="info-section">
      {entries.length === 0 ? <p className="muted">还没有设定条目。</p> : null}
      {entries.map((entry, index) => (
        <SettingCard key={entry.id} entry={entry} index={index} total={entries.length} />
      ))}
      <Button
        onClick={async () => {
          await infoService.addSettingEntry(novel.id);
          await reloadInfo();
        }}
      >
        + 新增设定
      </Button>
    </div>
  );
}

/** §5.2：右侧可折叠抽屉，查看和编辑小说信息、人物、设定 */
export function InfoDrawer() {
  const [tab, setTab] = useState<Tab>("basic");
  const characters = useWorkbenchStore((s) => s.characters);
  const settingEntries = useWorkbenchStore((s) => s.settingEntries);
  return (
    <div className="side-panel-content">
      <div className="info-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "basic"}
          className={tab === "basic" ? "active" : ""}
          onClick={() => setTab("basic")}
        >
          基本信息
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "characters"}
          className={tab === "characters" ? "active" : ""}
          onClick={() => setTab("characters")}
        >
          人物 {characters.length}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "settings"}
          className={tab === "settings" ? "active" : ""}
          onClick={() => setTab("settings")}
        >
          设定 {settingEntries.length}
        </button>
      </div>
      {tab === "basic" ? <BasicInfo /> : null}
      {tab === "characters" ? <Characters /> : null}
      {tab === "settings" ? <Settings /> : null}
    </div>
  );
}
