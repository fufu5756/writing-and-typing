import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  EditorSelection,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  keymap,
  placeholder,
  showTooltip,
  type DecorationSet,
  type Tooltip,
} from "@codemirror/view";

import { nameCompletion, type NameCompletionOptions } from "./nameCompletion";

/** 标记「外部同步」的事务（全书替换、恢复版本），不再触发自动保存 */
export const externalSync = Annotation.define<boolean>();

/**
 * 「插入到光标处」的事务：插在编辑器失焦前记下的光标处（有选区时插在选区末尾，不替换选中的文字）；
 * 没有记下的位置时用当前选区末尾。作为一次普通输入进入撤销历史，Ctrl+Z 一步撤回。
 */
export function aiInsertTransaction(
  state: EditorState,
  text: string,
  saved: { anchor: number; head: number } | null,
): TransactionSpec {
  const at = saved ? Math.max(saved.anchor, saved.head) : state.selection.main.to;
  const pos = Math.min(Math.max(at, 0), state.doc.length);
  return {
    changes: { from: pos, insert: text },
    selection: EditorSelection.cursor(pos + text.length),
    scrollIntoView: true,
    userEvent: "input.ai",
  };
}

/** §5.5.2a：发送时短暂标出附带给 AI 的原文范围；传 null 清除 */
export const flashRangeEffect = StateEffect.define<{ from: number; to: number } | null>();

const flashMark = Decoration.mark({ class: "cm-ai-flash" });

const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(flashRangeEffect)) continue;
      const range = effect.value;
      next =
        range && range.to > range.from
          ? Decoration.set([flashMark.range(range.from, range.to)])
          : Decoration.none;
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** 选中文字旁边的「问 AI」按钮（不用 Ctrl+Shift+A，那个只用于开关小窗口） */
function askAiTooltip(onAskAi: (view: EditorView) => void): Extension {
  const create = (state: EditorState): Tooltip | null => {
    const range = state.selection.main;
    if (range.empty || state.readOnly) return null;
    if (!state.sliceDoc(range.from, range.to).trim()) return null;
    return {
      pos: range.head,
      above: range.head === range.from,
      arrow: false,
      create: (view) => {
        const dom = document.createElement("div");
        dom.className = "cm-ask-ai";
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "问 AI";
        button.title = "带着选中的文字问 AI";
        // 不让按钮抢走焦点，否则选区会丢
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => onAskAi(view));
        dom.appendChild(button);
        return { dom };
      },
    };
  };
  return StateField.define<Tooltip | null>({
    create,
    update: (value, tr) => (tr.docChanged || tr.selection ? create(tr.state) : value),
    provide: (field) => showTooltip.from(field),
  });
}

const SEARCH_PHRASES = {
  Find: "查找",
  Replace: "替换为",
  next: "下一个",
  previous: "上一个",
  all: "全部",
  "match case": "区分大小写",
  regexp: "正则",
  "by word": "整词",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
  "current match": "当前匹配",
  "replaced $ matches": "已替换 $ 处",
  "replaced match on line $": "已替换第 $ 行的匹配",
  "on line": "在第",
  "Go to line": "跳到行",
  go: "跳转",
  "Selection deleted": "已删除选中内容",
  "Control character": "控制字符",
};

/**
 * 纯文本编辑器（§14：正文不做 Markdown 渲染）。外观全部来自外层 CSS 变量，切换主题不用重建状态。
 * 撤销 / 重做：Mod-z、Mod-y、Mod-Shift-z 来自 historyKeymap；查找替换：Mod-f 打开本章查找面板。
 * 不绑定 Ctrl+Shift+A（留给 AI 小窗口，§14）。
 */
export function createEditorExtensions(options: {
  onSave: () => void;
  onUpdate: Extension;
  onAskAi?: (view: EditorView) => void;
  completion?: NameCompletionOptions;
}): Extension[] {
  return [
    flashField,
    ...(options.completion ? [nameCompletion(options.completion)] : []),
    ...(options.onAskAi ? [askAiTooltip(options.onAskAi)] : []),
    history(),
    drawSelection(),
    highlightSelectionMatches(),
    search({ top: true }),
    EditorView.lineWrapping,
    EditorState.phrases.of(SEARCH_PHRASES),
    placeholder("从这里开始写作……"),
    keymap.of([
      {
        key: "Mod-s",
        preventDefault: true,
        run: () => {
          options.onSave();
          return true;
        },
      },
      ...searchKeymap,
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": "正文" }),
    options.onUpdate,
  ];
}
