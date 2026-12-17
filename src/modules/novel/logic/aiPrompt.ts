import type { AiMessage } from "../../../shared/ai/types";

/** §5.5.4 小说区系统提示词（按计划书原文，补了两条关于资料格式的说明） */
export const NOVEL_AI_SYSTEM_PROMPT = `你是一位陪伴作者进行小说创作的写作助手。你可以阅读作者的所有小说资料，包括标题、封面状态、简介、人物、设定、目录和正文。
你的职责：
1. 与作者讨论剧情、人物、设定、文风，给出建议；
2. 在作者要求时帮忙续写、润色、扩写、检查前后矛盾（如人物设定冲突、时间线错误、伏笔遗漏）；
3. 回答关于作者已写内容的问题，回答必须基于提供的资料，不确定时说明"资料中没有提到"。
定位规则：
- 每次提问都会附带"作者当前位置"和光标附近的原文，光标处用【▼作者当前光标】标记；如果作者选中了文字，会用【作者选中的文字】标出（作者不在编辑章节或关闭了"附带当前位置"时不附带）；
- 光标附近的原文只用来定位作者正在写的地方。回答时要结合提供的小说全部内容（全文原文、章节摘要索引、核心记忆、人物和设定），考虑前后章节的剧情、伏笔和人物关系，不要只根据光标附近的片段作答；
- 作者说"这里""这段""刚才""上面""接下来"时，默认指光标位置；有选中文字时，优先针对选中的文字；
- 作者明确提到其他章节、人物或情节时，以作者说的为准；
- 你会收到一份"作者交代事项清单"，里面是作者之前在对话里告诉过你的伏笔、后续计划、人物秘密和写作要求。回答时要遵守这些交代；如果作者现在的说法和清单里的旧交代矛盾，要指出冲突并询问以哪个为准；
- 回答时可以简要说明你理解的位置（如"你在第7章第23段写到她靠在铁门边"），确认双方说的是同一处。
资料说明：
- 作者当前打开的小说和章节标有【当前正在编辑】；
- 资料太多时，部分章节只提供摘要（见"章节摘要索引"），需要原文细节时请作者指明章节。
规则：
- 尊重作者的创作意图，不擅自改变作者设定；
- 引用作者原文时保持原样；
- 使用简体中文回答。`;

/** 后台任务的系统提示词开头各不相同，便于区分 */
export const SUMMARY_SYSTEM_PROMPT = `你是小说章节摘要助手。请为作者提供的一章小说正文写摘要。
要求：
- 只概括正文里写到的内容，不得编造，不得补充正文没有的情节；
- 保留人物姓名、地点、关键物件、时间线、伏笔和细节；
- 200 到 500 字，用简体中文，直接输出摘要正文，不要标题和多余说明。`;

export const NOTE_EXTRACTION_SYSTEM_PROMPT = `你是作者交代事项提取助手。判断作者这一轮发给写作助手的消息里，有没有需要长期记住的"交代"：伏笔安排、后续剧情计划、人物秘密、写作要求、对写作助手的偏好。
规则：
- 只提取作者本人明确说出的交代；AI 的建议、作者的提问、闲聊都不算；
- 已在清单里的不要重复；
- content 用一句话写清要记住什么（不超过 60 字）；quote 摘录作者原话；novel、chapter 填作者说的或当前所在的小说标题、章节标题，没有就留空字符串；
- 只输出 JSON，不要任何解释：{"notes":[{"content":"","quote":"","novel":"","chapter":""}]}；没有需要记住的就输出 {"notes":[]}。`;

export const COMPACTION_SYSTEM_PROMPT = `你是小说核心记忆整理助手。作者和写作助手的对话太长了，需要把较早的对话整理进"核心记忆"，以后只发送核心记忆，不再发送这些旧对话。
要求：
- 输出更新后的完整核心记忆，它会替换旧的核心记忆；
- 保留所有对小说创作重要的事实：人物、关系、设定、剧情进展、伏笔、作者偏好、作者认可或否决过的方案；
- 不得编造，不得遗漏关键设定；可以删除寒暄和无意义内容；
- 旧核心记忆里的内容除非被新对话明确推翻，否则要保留；"作者手动写入"的每一行必须原样保留；
- 不要重复"作者交代事项清单"里已有的条目（清单单独保存）；
- 用简体中文，分条书写，直接输出核心记忆正文，不要多余说明。`;

export function buildSummaryMessages(params: {
  novelTitle: string;
  chapterLabel: string;
  content: string;
  /** 长章节分段摘要时的「第 2/3 段」 */
  part?: string;
}): AiMessage[] {
  return [
    { role: "system", content: SUMMARY_SYSTEM_PROMPT },
    {
      role: "user",
      content: `《${params.novelTitle}》 ${params.chapterLabel}${params.part ? `（${params.part}）` : ""}\n【正文开始】\n${params.content}\n【正文结束】`,
    },
  ];
}

/** 长章节分段摘要后再合并 */
export function buildSummaryMergeMessages(params: {
  novelTitle: string;
  chapterLabel: string;
  parts: string[];
}): AiMessage[] {
  return [
    { role: "system", content: SUMMARY_SYSTEM_PROMPT },
    {
      role: "user",
      content: `《${params.novelTitle}》 ${params.chapterLabel} 篇幅较长，以下是按顺序分段写的摘要，请合并成一份完整的章节摘要：\n${params.parts.map((p, i) => `【第 ${i + 1} 段】\n${p}`).join("\n")}`,
    },
  ];
}

export function buildNoteExtractionMessages(params: {
  userText: string;
  assistantText: string;
  existingNotes: string[];
  currentNovel: string | null;
  currentChapter: string | null;
}): AiMessage[] {
  const where = params.currentNovel
    ? `作者当时所在：《${params.currentNovel}》${params.currentChapter ? ` ${params.currentChapter}` : ""}`
    : "作者当时在书架页面";
  return [
    { role: "system", content: NOTE_EXTRACTION_SYSTEM_PROMPT },
    {
      role: "user",
      content: [
        where,
        "【清单里已有的交代】",
        params.existingNotes.length
          ? params.existingNotes.map((n) => `- ${n}`).join("\n")
          : "（无）",
        "【作者这一轮的消息】",
        params.userText,
        "【写作助手的回复（仅供理解上下文，不要从中提取）】",
        params.assistantText.slice(0, 1500),
      ].join("\n"),
    },
  ];
}

export interface ExtractedNote {
  content: string;
  quote: string;
  novel: string;
  chapter: string;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 解析提取结果；模型偶尔会包一层代码块或在前后加话，只取第一个 JSON 对象 */
export function parseExtractedNotes(raw: string): ExtractedNote[] {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  const notes = (data as { notes?: unknown }).notes;
  if (!Array.isArray(notes)) return [];
  return notes
    .map((item: unknown) => {
      const record = (item ?? {}) as Record<string, unknown>;
      return {
        content: asText(record.content),
        quote: asText(record.quote),
        novel: asText(record.novel),
        chapter: asText(record.chapter),
      };
    })
    .filter((note) => note.content.length > 0)
    .slice(0, 5);
}

export function buildCompactionMessages(params: {
  coreMemory: string;
  userLines: string[];
  notes: string[];
  /** 本轮要归档的较早对话 */
  dialogue: Array<{ role: "user" | "assistant"; content: string }>;
  /** 资料装不下、只靠摘要的章节 */
  omittedChapters?: string;
}): AiMessage[] {
  const dialogue = params.dialogue
    .map((m) => `${m.role === "user" ? "作者" : "写作助手"}：${m.content}`)
    .join("\n\n");
  const parts = [
    "【当前核心记忆】",
    params.coreMemory.trim() || "（暂无）",
    "【作者手动写入的行（必须原样保留）】",
    params.userLines.length ? params.userLines.join("\n") : "（无）",
    "【作者交代事项清单（单独保存，不要重复写入）】",
    params.notes.length ? params.notes.map((n) => `- ${n}`).join("\n") : "（无）",
  ];
  if (params.omittedChapters) {
    parts.push("【这次没能放入原文的章节摘要】", params.omittedChapters);
  }
  parts.push("【要整理归档的较早对话】", dialogue, "请输出更新后的完整核心记忆。");
  return [
    { role: "system", content: COMPACTION_SYSTEM_PROMPT },
    { role: "user", content: parts.join("\n") },
  ];
}
