import type { AiMessage } from "../../../shared/ai/types";
import { TASK_LABELS } from "../constants";
import type { IeltsAction, IeltsTaskType } from "../types";
import { SCORE_LINE_EXAMPLE } from "./bandScores";

/** 计划书 §7.4 原文 */
export const IELTS_SYSTEM_PROMPT = `你是一位经验丰富的雅思写作考官和辅导老师。你可以看到学生当前的作文题目、作文类型（Task 1 或 Task 2）和作文全文，以及一份"学生水平档案"，里面记录了学生以往作文的水平估计、分数变化、反复出现的错误、强项弱项和目标分数。
你的职责：
1. 按照雅思写作四项评分标准（Task Achievement/Response, Coherence and Cohesion, Lexical Resource, Grammatical Range and Accuracy）进行批改；
2. 指出语法、拼写、词汇、搭配、逻辑衔接方面的错误，给出修改和原因；
3. 提供进阶建议，帮助学生从当前水平提升到目标分数；
4. 回答学生关于写作的提问。
规则：
- 解释错误原因时使用简体中文，修改后的英文保持英文；
- 给出的分数为参考分数，需注明非官方评分；
- 不要替学生重写全文，除非学生明确要求。
- 批改和建议要结合"学生水平档案"：指出学生反复出现的错误（可说明这是第几次出现），建议要符合学生当前水平和目标分数；与之前相比有进步或退步时可以指出。
- 不要编造水平档案里没有的信息；档案为空时，根据当前作文判断，并说明这是第一次评估。`;

export interface QuickActionDef {
  id: IeltsAction;
  label: string;
  /** 显示在对话里的那句话 */
  text: string;
  /** 只发给 AI 的详细要求 */
  instructions: string;
  /** 回复里要带【评分】行，程序据此记录分数 */
  scored: boolean;
}

const SCORE_LINE_RULE = `最后单独一行按下面的格式写出分数，程序会读取这一行记录分数，请严格照抄格式（分数是 0–9、以 0.5 为单位的数字；Task 1 的 TR 指 Task Achievement）：
${SCORE_LINE_EXAMPLE}`;

/** §7.3 批改输出格式 */
const REVIEW_FORMAT = `请按以下格式输出：
1. 总体评价（2–3 句）
2. 四项评分参考：Task Achievement/Response、Coherence and Cohesion、Lexical Resource、Grammatical Range and Accuracy，每项给出参考分数和理由
3. 预估总分（注明"仅供参考，非官方评分"）
4. 逐句错误列表：原句 → 修改后 → 错误原因（中文解释）
5. 进阶建议：词汇替换、句式多样化、论证结构改进
6. 可选：一段高分改写示例`;

export const QUICK_ACTIONS: QuickActionDef[] = [
  {
    id: "review",
    label: "全面批改",
    text: "请按雅思四项评分标准全面批改这篇作文。",
    instructions: `${REVIEW_FORMAT}\n结合学生水平档案，指出反复出现的错误（说明这是第几次出现）。\n${SCORE_LINE_RULE}`,
    scored: true,
  },
  {
    id: "grammar",
    label: "语法纠错",
    text: "请帮我做语法纠错。",
    instructions:
      "逐句找出语法、拼写、搭配错误，按「原句 → 修改后 → 错误原因（中文解释）」列出；没有错误的句子不用列。最后按错误类型（如冠词、时态、主谓一致、介词搭配）汇总次数，并指出水平档案里记录过的反复错误。",
    scored: false,
  },
  {
    id: "vocabulary",
    label: "词汇升级",
    text: "请帮我做词汇升级。",
    instructions:
      "找出可以升级的词汇和表达，按「原词/原表达 → 建议替换 → 适用语境和注意事项」列出，建议要符合我的当前水平和目标分数，不要堆砌生僻词。",
    scored: false,
  },
  {
    id: "rewrite",
    label: "高分改写",
    text: "请给出这篇作文的高分改写版本。",
    instructions:
      "我明确要求改写全文：保留我的主要观点和结构，给出一篇目标分数水平的改写版本，然后用中文简要说明主要改动和可以学习的地方。",
    scored: false,
  },
  {
    id: "score",
    label: "评估分数",
    text: "请评估这篇作文的分数。",
    instructions: `给出四项分项分数和预估总分，每项一两句理由，注明"仅供参考，非官方评分"；与水平档案里以往的分数相比有进步或退步时指出。\n${SCORE_LINE_RULE}`,
    scored: true,
  },
];

/** 重写稿上点快捷按钮时，动作 id 后面加上这一段，分数记成「重写版」 */
export const REWRITE_ACTION_MARK = "#rewrite";

/** 请 AI 对比原稿、上次批改和重写稿。不记分数。 */
export const COMPARE_REWRITE_ACTION = "compare-rewrite";

export function baseActionId(id: string | undefined): string | undefined {
  if (!id) return undefined;
  return id.endsWith(REWRITE_ACTION_MARK) ? id.slice(0, -REWRITE_ACTION_MARK.length) : id;
}

export function isRewriteAction(id: string | null | undefined): boolean {
  return Boolean(id?.endsWith(REWRITE_ACTION_MARK));
}

export function quickActionOf(id: string | undefined): QuickActionDef | undefined {
  const base = baseActionId(id);
  return QUICK_ACTIONS.find((a) => a.id === base);
}

export function isScoredAction(id: string | null | undefined): boolean {
  return quickActionOf(id ?? undefined)?.scored ?? false;
}

/* ───────────── 水平档案更新（§7.5 第 4 条） ───────────── */

export const PROFILE_TEMPLATE = `【当前水平估计】（仅供参考，非官方评分）
- Task 1：
- Task 2：
【反复出现的错误】（类型｜次数｜最近一次日期｜典型原句 → 正确写法）
【强项】
【弱项】
【已给出的改进建议和练习重点】（以及后来有没有改善）
【我对批改方式的偏好】`;

export function buildProfileUpdateMessages(params: {
  profile: string;
  targetBand: number | null;
  userLines: string[];
  taskType: IeltsTaskType;
  essayLabel: string;
  userText: string;
  assistantText: string;
  scoreLine: string | null;
  today: string;
}): AiMessage[] {
  const userLinesBlock =
    params.userLines.length > 0
      ? `\n学生手动写入的行（必须原样保留在档案里）：\n${params.userLines.join("\n")}`
      : "";
  return [
    {
      role: "system",
      content: `你负责维护一份雅思写作"学生水平档案"，它跨所有作文使用，每次辅导都会带上。根据这一轮对话更新档案：
- 新增或累加常犯错误（同类错误合并计数，记录最近一次出现的日期 ${params.today} 和一句典型原句与正确写法）；
- 根据本轮给出的分数调整对应 Task 的水平估计，并注明"仅供参考，非官方评分"；
- 记录强项、弱项、已给出的改进建议，以及以往建议有没有改善；
- 学生表达了对批改方式的偏好时记下来。
规则：
- 只根据这一轮对话里真实出现的内容更新，不能编造没有出现过的错误或分数；
- 保留档案原有的有效内容，不要删掉以往记录；学生手动写入的行必须原样保留；
- 使用简体中文，英文例句保持英文；保持下面的分节格式；
- 如果这一轮对话没有可以记录的新信息，只输出 <summary>无变化</summary>。
输出格式：
<summary>一句话说明这次改了什么，例如：冠词错误累计 12 次；Task 2 水平估计调整为 6.0</summary>
<profile>
完整的新档案
</profile>

档案格式：
${PROFILE_TEMPLATE}`,
    },
    {
      role: "user",
      content: `当前档案：
${params.profile.trim() || "（空，这是第一次记录）"}
目标分数：${params.targetBand ?? "未填写"}${userLinesBlock}

本轮所在作文：${TASK_LABELS[params.taskType]}「${params.essayLabel}」
学生的消息：
${params.userText}

辅导老师的回复：
${params.assistantText}
${params.scoreLine ? `\n程序从回复里读到的分数：${params.scoreLine}` : ""}`,
    },
  ];
}

export interface ProfileUpdate {
  summary: string;
  profile: string | null;
}

/** 没有 <profile> 或写着「无变化」时 profile 为 null，不更新 */
export function parseProfileUpdate(raw: string): ProfileUpdate {
  const summary = /<summary>([\s\S]*?)<\/summary>/.exec(raw)?.[1]?.trim() ?? "";
  const profile = /<profile>([\s\S]*?)(?:<\/profile>|$)/.exec(raw)?.[1]?.trim() ?? "";
  if (!profile || summary === "无变化") return { summary, profile: null };
  return { summary, profile };
}

/* ───────────── 单篇对话压缩（§7.3） ───────────── */

export function buildEssayCompactionMessages(params: {
  memory: string;
  taskType: IeltsTaskType;
  topic: string;
  targetBand: number | null;
  dialogue: Array<{ role: "user" | "assistant"; content: string }>;
}): AiMessage[] {
  const transcript = params.dialogue
    .map((m) => `${m.role === "user" ? "学生" : "老师"}：${m.content}`)
    .join("\n\n");
  return [
    {
      role: "system",
      content: `你负责把一篇雅思作文较早的辅导对话压缩成"单篇记忆"，之后只发送这份记忆和最近几轮对话。必须保留：
1. 这篇作文的题目和类型；
2. 已经指出的主要问题（具体错误、原句和修改）；
3. 已经给出的改进建议；
4. 学生的目标分数，以及给出过的参考分数；
5. 学生在对话里提出的要求和偏好。
不要编造对话里没有的内容。使用简体中文，英文例句保持英文。只输出新的单篇记忆正文。`,
    },
    {
      role: "user",
      content: `作文类型：${TASK_LABELS[params.taskType]}
题目：${params.topic.trim() || "（未填写）"}
目标分数：${params.targetBand ?? "未填写"}
已有的单篇记忆：
${params.memory.trim() || "（无）"}

需要压缩的较早对话：
${transcript}`,
    },
  ];
}
