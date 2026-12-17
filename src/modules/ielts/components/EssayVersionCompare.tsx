import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../shared/components/Button";
import { actionLabel, countChanges, diffEssays, type DiffOp } from "../logic/essayVersions";
import type { IeltsEssayVersion } from "../types";

const CURRENT = "current";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false });
}

/** 旧版本在左、新版本在右；删掉的词在左边标红，新加的词在右边标绿 */
function DiffColumn({ ops, side }: { ops: DiffOp[]; side: "before" | "after" }) {
  const hidden = side === "before" ? "ins" : "del";
  const marked = side === "before" ? "del" : "ins";
  return (
    <div className={`essay-diff-text essay-diff-${side}`}>
      {ops.map((op, index) =>
        op.type === hidden ? null : op.type === marked ? (
          side === "before" ? (
            <del key={index}>{op.text}</del>
          ) : (
            <ins key={index}>{op.text}</ins>
          )
        ) : (
          <span key={index}>{op.text}</span>
        ),
      )}
    </div>
  );
}

/**
 * 修改前后对比（§7.3）：默认把本次和上一次批改时的正文并排显示；
 * 只批改过一次时，和现在的正文比较。
 */
export function EssayVersionCompare({
  versions,
  getCurrent,
  onClose,
}: {
  /** 最新的在前，至少一个 */
  versions: IeltsEssayVersion[];
  getCurrent: () => string;
  onClose: () => void;
}) {
  const total = versions.length;
  const label = (v: IeltsEssayVersion) => {
    const index = total - versions.indexOf(v);
    return `第 ${index} 次批改 · ${formatTime(v.createdAt)} · ${actionLabel(v.action)} · ${v.wordCount} 词`;
  };
  const [beforeId, setBeforeId] = useState(versions[1]?.id ?? versions[0]!.id);
  const [afterId, setAfterId] = useState(total > 1 ? versions[0]!.id : CURRENT);
  const [current] = useState(getCurrent);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  const ops = useMemo(() => {
    const textOf = (id: string) =>
      id === CURRENT ? current : (versions.find((v) => v.id === id)?.content ?? "");
    return diffEssays(textOf(beforeId), textOf(afterId));
  }, [beforeId, afterId, versions, current]);
  const changes = countChanges(ops);

  return (
    <div
      className="dialog-backdrop"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        className="dialog essay-compare-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="修改前后对比"
      >
        <div className="essay-compare-header">
          <h2 className="dialog-title">修改前后对比</h2>
          <span className="muted">{changes === 0 ? "两版正文相同" : `${changes} 处改动`}</span>
          <Button ref={closeRef} variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="essay-compare-columns">
          <label className="essay-compare-pick">
            修改前
            <select value={beforeId} onChange={(e) => setBeforeId(e.target.value)}>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {label(v)}
                </option>
              ))}
            </select>
          </label>
          <label className="essay-compare-pick">
            修改后
            <select value={afterId} onChange={(e) => setAfterId(e.target.value)}>
              <option value={CURRENT}>现在的正文</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {label(v)}
                </option>
              ))}
            </select>
          </label>
          <DiffColumn ops={ops} side="before" />
          <DiffColumn ops={ops} side="after" />
        </div>
        <p className="muted essay-compare-legend">
          <del>红色删除线</del> 是改掉的词，<ins>绿色</ins> 是新写的词。
        </p>
      </div>
    </div>
  );
}
