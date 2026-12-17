import { PRESET_ISSUE_SAMPLE_LIMIT } from "../constants";

/**
 * 开始测试前对预设内容的检查（计划书 §6.1.1、§16.4）。只提示，除了空内容外都不阻止开始。
 */

export type PresetIssueKind =
  "empty" | "special-whitespace" | "confusable" | "non-english" | "edge-whitespace";

export interface PresetIssue {
  kind: PresetIssueKind;
  message: string;
  /** 出现的不同字符（去重，最多 PRESET_ISSUE_SAMPLE_LIMIT 个） */
  samples: string[];
}

export interface PresetCheckResult {
  /** 实际用于测试的内容：统一换行，Tab / 全角空格等转换为普通空格 */
  content: string;
  issues: PresetIssue[];
  canStart: boolean;
}

/** Tab、全角空格、不换行空格以及其他 Unicode 空白：§16.4 统一转换为普通空格 */
const SPECIAL_WHITESPACE = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;

/**
 * 弯引号、破折号、省略号、全角标点等：§16.4 与键盘上的直引号、半角标点视为不同字符，开始前提示。
 * 全角字母数字（U+FF01–FF5E）也归入此类：看起来像英文，键盘上却打不出。
 */
const CONFUSABLE =
  /[\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u2032\u2033\u2010-\u2015\u2026\u00b4\u02bc\uff01-\uff5e\u3001\u3002\u300c-\u300f\u3010\u3011\u00ab\u00bb]/u;

/** 可打印的英文字符、数字、标点、空格和换行（§6.1.1） */
const TYPABLE = /^[\x20-\x7e\n]$/;

/** 统一换行：Windows 的 \r\n 和旧 Mac 的 \r 都按一次 Enter（\n）计算 */
export function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function convertSpecialWhitespace(text: string): string {
  return text.replace(SPECIAL_WHITESPACE, " ");
}

function uniqueSamples(chars: Iterable<string>): string[] {
  return [...new Set(chars)].slice(0, PRESET_ISSUE_SAMPLE_LIMIT);
}

function describeChar(char: string): string {
  if (char === "\t") return "Tab";
  if (char === "\u3000") return "全角空格";
  if (char === "\u00a0") return "不换行空格";
  return char;
}

function edgeWhitespaceIssue(content: string): PresetIssue | null {
  const leading = /^[ \n]+/.exec(content)?.[0] ?? "";
  const trailing = /[ \n]+$/.exec(content)?.[0] ?? "";
  if (!leading && !trailing) return null;
  const parts = [leading ? "开头" : null, trailing ? "结尾" : null].filter(Boolean).join("和");
  return {
    kind: "edge-whitespace",
    message: `内容${parts}有空格或换行，会原样保留，测试时也要打出来。`,
    samples: [],
  };
}

export function checkPreset(raw: string): PresetCheckResult {
  const lineNormalized = normalizeLineBreaks(raw);
  if (lineNormalized.length === 0) {
    return {
      content: "",
      issues: [{ kind: "empty", message: "请先输入或粘贴要测试的内容。", samples: [] }],
      canStart: false,
    };
  }

  const issues: PresetIssue[] = [];
  const special = lineNormalized.match(SPECIAL_WHITESPACE) ?? [];
  if (special.length > 0) {
    issues.push({
      kind: "special-whitespace",
      message: `有 ${special.length} 个 Tab 或全角空格等特殊空白，开始时会统一转换为普通空格。`,
      samples: uniqueSamples(special.map(describeChar)),
    });
  }

  const content = convertSpecialWhitespace(lineNormalized);
  const chars = [...content];
  const confusable = chars.filter((char) => CONFUSABLE.test(char));
  if (confusable.length > 0) {
    issues.push({
      kind: "confusable",
      message:
        "含有弯引号、破折号、省略号或全角标点，和键盘上的直引号、半角标点算作不同字符，打键盘上的字符会记为错误。",
      samples: uniqueSamples(confusable),
    });
  }

  const other = chars.filter((char) => !TYPABLE.test(char) && !CONFUSABLE.test(char));
  if (other.length > 0) {
    issues.push({
      kind: "non-english",
      message: "含有中文或其他非英文字符，测试区只能输入英文，这些位置会记为错误。",
      samples: uniqueSamples(other),
    });
  }

  const edge = edgeWhitespaceIssue(content);
  if (edge) issues.push(edge);

  return { content, issues, canStart: true };
}

/** 历史列表和结果里显示的摘要：换行显示为空格，超长截断 */
export function summarizePreset(content: string, maxLength: number): string {
  const flat = content.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  return chars.length > maxLength ? `${chars.slice(0, maxLength).join("")}…` : flat;
}
