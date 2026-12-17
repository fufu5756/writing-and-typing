import {
  EditorSelection,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";

/**
 * 人名、地名自动补全（计划书 §5.4）。中文没有词边界，所以不用通用的单词补全：
 * 只看光标前一两个字，在当前小说的人物名和设定名里找以它们开头的名字。
 *
 * - 输入法组合期间（还没选字）不弹出，也不拦截任何按键；组合结束、字上屏后再检查。
 * - Tab 确认；先用 ↑↓ 选过候选后 Enter 也能确认。没选过时 Enter 照常换行，
 *   免得句末恰好是名字的第一个字时换不了行。Esc 关闭。
 * - 不占用任何 Ctrl 组合键，不和已有快捷键冲突。
 */
export interface NameCompletionOptions {
  getNames: () => readonly string[];
  isEnabled: () => boolean;
}

export const NAME_COMPLETION_MAX = 8;
const PREFIX_LENGTHS = [2, 1] as const;

export interface CompletionState {
  from: number;
  to: number;
  options: string[];
  selected: number;
  /** 用户按过 ↑↓ 后 Enter 才作为确认键 */
  navigated: boolean;
}

const checkEffect = StateEffect.define<null>();
const moveEffect = StateEffect.define<number>();
const closeEffect = StateEffect.define<null>();

/** 名字的开头不会是空白或标点 */
function isNameChar(char: string): boolean {
  return /[\p{L}\p{N}]/u.test(char);
}

export function findNameCandidates(
  textBefore: string,
  names: readonly string[],
): { prefix: string; options: string[] } | null {
  const chars = Array.from(textBefore);
  for (const length of PREFIX_LENGTHS) {
    if (chars.length < length) continue;
    const prefixChars = chars.slice(-length);
    if (!prefixChars.every(isNameChar)) continue;
    const prefix = prefixChars.join("");
    const seen = new Set<string>();
    const options: string[] = [];
    for (const raw of names) {
      const name = raw.trim();
      if (!name || seen.has(name) || name === prefix || !name.startsWith(prefix)) continue;
      seen.add(name);
      options.push(name);
      if (options.length >= NAME_COMPLETION_MAX) break;
    }
    if (options.length > 0) return { prefix, options };
  }
  return null;
}

function compute(state: EditorState, options: NameCompletionOptions): CompletionState | null {
  if (!options.isEnabled() || state.readOnly) return null;
  const range = state.selection.main;
  if (!range.empty || state.selection.ranges.length > 1) return null;
  const line = state.doc.lineAt(range.head);
  const before = state.sliceDoc(Math.max(line.from, range.head - 4), range.head);
  const found = findNameCandidates(before, options.getNames());
  if (!found) return null;
  return {
    from: range.head - found.prefix.length,
    to: range.head,
    options: found.options,
    selected: 0,
    navigated: false,
  };
}

function isComposeInput(tr: Transaction): boolean {
  return tr.isUserEvent("input.type.compose");
}

export function nameCompletion(options: NameCompletionOptions): Extension {
  const field = StateField.define<CompletionState | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(closeEffect)) return null;
        if (effect.is(checkEffect)) return compute(tr.state, options);
        if (effect.is(moveEffect) && value) {
          const count = value.options.length;
          return {
            ...value,
            selected: (value.selected + effect.value + count) % count,
            navigated: true,
          };
        }
      }
      if (tr.docChanged) {
        if (isComposeInput(tr)) return null;
        return tr.isUserEvent("input.type") ? compute(tr.state, options) : null;
      }
      return tr.selection ? null : value;
    },
    provide: (f) =>
      showTooltip.from(f, (value): Tooltip | null =>
        value
          ? {
              pos: value.to,
              above: false,
              arrow: false,
              create: (view) => renderList(view, value),
            }
          : null,
      ),
  });

  function accept(view: EditorView, index?: number): boolean {
    const value = view.state.field(field);
    if (!value) return false;
    const name = value.options[index ?? value.selected];
    if (name === undefined) return false;
    view.dispatch({
      changes: { from: value.from, to: value.to, insert: name },
      selection: EditorSelection.cursor(value.from + name.length),
      effects: closeEffect.of(null),
      userEvent: "input.complete",
      scrollIntoView: true,
    });
    return true;
  }

  function renderList(view: EditorView, value: CompletionState) {
    const dom = document.createElement("ul");
    dom.className = "cm-name-completion";
    dom.setAttribute("role", "listbox");
    dom.setAttribute("aria-label", "人名、地名补全");
    value.options.forEach((name, index) => {
      const item = document.createElement("li");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(index === value.selected));
      item.className = index === value.selected ? "cm-name-option active" : "cm-name-option";
      item.textContent = name;
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        accept(view, index);
      });
      dom.appendChild(item);
    });
    const hint = document.createElement("li");
    hint.className = "cm-name-hint";
    hint.setAttribute("aria-hidden", "true");
    hint.textContent = "Tab 补全 · ↑↓ 选择 · Esc 关闭";
    dom.appendChild(hint);
    return { dom };
  }

  const active = (view: EditorView) => !view.composing && view.state.field(field) !== null;

  const keys = Prec.highest(
    keymap.of([
      { key: "Tab", run: (view) => active(view) && accept(view) },
      {
        key: "Enter",
        run: (view) => active(view) && view.state.field(field)!.navigated && accept(view),
      },
      {
        key: "ArrowDown",
        run: (view) => {
          if (!active(view)) return false;
          view.dispatch({ effects: moveEffect.of(1) });
          return true;
        },
      },
      {
        key: "ArrowUp",
        run: (view) => {
          if (!active(view)) return false;
          view.dispatch({ effects: moveEffect.of(-1) });
          return true;
        },
      },
      {
        key: "Escape",
        run: (view) => {
          if (!active(view)) return false;
          view.dispatch({ effects: closeEffect.of(null) });
          return true;
        },
      },
    ]),
  );

  // 拼音上屏后的那次修改仍标记为组合输入；等组合真正结束再检查一次
  const composition = EditorView.domEventHandlers({
    compositionend: (_event, view) => {
      setTimeout(() => {
        if (!view.composing && view.dom.isConnected) {
          view.dispatch({ effects: checkEffect.of(null) });
        }
      }, 0);
      return false;
    },
    blur: (_event, view) => {
      if (view.state.field(field, false)) {
        setTimeout(() => {
          if (view.dom.isConnected) view.dispatch({ effects: closeEffect.of(null) });
        }, 0);
      }
      return false;
    },
  });

  return [field, keys, composition];
}

/** 测试用：读出当前补全状态 */
export function readCompletion(state: EditorState, extension: Extension): CompletionState | null {
  const [field] = extension as [StateField<CompletionState | null>];
  return state.field(field, false) ?? null;
}
