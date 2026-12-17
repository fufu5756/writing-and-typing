/**
 * §5.5.3 按需检索。中文没有空格分词，SQLite FTS5 的 trigram 分词至少要 3 个字才能匹配，
 * 「林雨」这类两字人名会漏掉，所以这里在内存里检索：
 * - 人名、设定名、章节标题、小说标题按整词匹配，权重最高；
 * - 其余中文按相邻两字（bigram）切分，用 IDF 压低到处都有的词；
 * - 英文和数字按整词匹配。
 */

export interface SearchTerm {
  text: string;
  weight: number;
  entity: boolean;
}

export interface RetrievalQuery {
  /** 作者这次的提问 */
  question: string;
  /** 光标附近原文或选中文字，权重低于提问 */
  nearbyText?: string;
  /** 人名、设定名、章节标题等专名 */
  entities: string[];
}

export interface ScoredDocument<T> {
  item: T;
  score: number;
  matched: string[];
}

const ENTITY_WEIGHT = 6;
const NEARBY_ENTITY_WEIGHT = 2;
const BIGRAM_WEIGHT = 1;
const NEARBY_BIGRAM_WEIGHT = 0.3;
const MAX_COUNT_PER_TERM = 5;

/**
 * 虚词、代词和数字：包含这些字的两字组合不参与检索。
 * 动词、方位字（写、看、下、中……）不能放这里，否则「续写」「下雨」「雨中」都会被丢掉；
 * 这类字组成的常用搭配放进 STOP_BIGRAMS，其余交给 IDF 降权。
 */
const STOP_CHARS = new Set(
  "的了吗呢吧啊呀么是在我你他她它们这那哪个和与及或也都就还又把被给让对从向到于着得地之其所而些很太更最有没不一二三四五六七八九十几次章段话".split(
    "",
  ),
);

const STOP_BIGRAMS = new Set([
  "可以",
  "可能",
  "帮忙",
  "帮我",
  "请你",
  "请问",
  "说过",
  "提过",
  "讲过",
  "聊过",
  "看看",
  "想想",
  "说说",
  "写写",
  "下来",
  "上来",
  "起来",
  "出来",
  "过来",
  "过去",
  "下去",
  "上去",
  "后来",
  "什么",
  "怎么",
  "为何",
  "如何",
  "怎样",
  "知道",
  "告诉",
  "记得",
  "之前",
  "以前",
  "然后",
  "因为",
  "所以",
  "如果",
  "但是",
  "现在",
  "已经",
  "应该",
  "觉得",
  "感觉",
  "时候",
  "事情",
  "问题",
  "内容",
  "小说",
  "章节",
  "人物",
  "设定",
  "剧情",
  "情节",
  "作者",
  "一下",
  "这样",
  "那样",
  "自己",
  "东西",
  "地方",
  "出现",
  "发生",
]);

const RECALL_CUE = /之前|以前|上次|说过|提过|讲过|聊过|记得|还记|那个伏笔|曾经|当时/;

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

export function hasRecallCue(text: string): boolean {
  return RECALL_CUE.test(text);
}

function cjkBigrams(text: string): string[] {
  const result: string[] = [];
  const runs = text.match(/[\u3400-\u9fff\uf900-\ufaff]+/g) ?? [];
  for (const run of runs) {
    for (let i = 0; i + 1 < run.length; i++) {
      const pair = run.slice(i, i + 2);
      if (STOP_CHARS.has(pair[0]!) || STOP_CHARS.has(pair[1]!)) continue;
      if (STOP_BIGRAMS.has(pair)) continue;
      result.push(pair);
    }
  }
  return result;
}

function latinWords(text: string): string[] {
  return (text.match(/[A-Za-z][A-Za-z0-9_-]{2,}|\d{2,}/g) ?? []).map((w) => w.toLowerCase());
}

function addTerm(map: Map<string, SearchTerm>, text: string, weight: number, entity: boolean) {
  const existing = map.get(text);
  if (!existing || existing.weight < weight) {
    map.set(text, { text, weight, entity: entity || (existing?.entity ?? false) });
  }
}

export function extractSearchTerms(query: RetrievalQuery): SearchTerm[] {
  const terms = new Map<string, SearchTerm>();
  const entities = [...new Set(query.entities.map((e) => e.trim()).filter((e) => e.length >= 2))];
  const nearby = query.nearbyText ?? "";
  for (const entity of entities) {
    const key = CJK.test(entity) ? entity : entity.toLowerCase();
    const haystackQuestion = CJK.test(entity) ? query.question : query.question.toLowerCase();
    const haystackNearby = CJK.test(entity) ? nearby : nearby.toLowerCase();
    if (haystackQuestion.includes(key)) addTerm(terms, key, ENTITY_WEIGHT, true);
    else if (haystackNearby.includes(key)) addTerm(terms, key, NEARBY_ENTITY_WEIGHT, true);
  }
  const entityTexts = [...terms.keys()];
  const coveredByEntity = (bigram: string) => entityTexts.some((e) => e.includes(bigram));
  for (const bigram of cjkBigrams(query.question)) {
    if (!coveredByEntity(bigram)) addTerm(terms, bigram, BIGRAM_WEIGHT, false);
  }
  for (const word of latinWords(query.question)) addTerm(terms, word, BIGRAM_WEIGHT, false);
  for (const bigram of cjkBigrams(nearby)) {
    if (!coveredByEntity(bigram)) addTerm(terms, bigram, NEARBY_BIGRAM_WEIGHT, false);
  }
  return [...terms.values()];
}

function countOccurrences(text: string, term: string): number {
  if (!term) return 0;
  let count = 0;
  let from = 0;
  while (count < MAX_COUNT_PER_TERM) {
    const at = text.indexOf(term, from);
    if (at < 0) break;
    count++;
    from = at + term.length;
  }
  return count;
}

function normalize(text: string): string {
  return text.toLowerCase();
}

/**
 * 给一组文档打分。IDF 以这组文档为语料：出现在几乎每篇里的词几乎不加分。
 * 只返回得分达到 minScore 的文档，分高的在前。
 */
export function rankDocuments<T>(
  docs: T[],
  textOf: (doc: T) => string,
  terms: SearchTerm[],
  minScore = 2,
): ScoredDocument<T>[] {
  if (terms.length === 0 || docs.length === 0) return [];
  const texts = docs.map((doc) => normalize(textOf(doc)));
  const df = new Map<string, number>();
  for (const term of terms) {
    df.set(term.text, texts.filter((text) => text.includes(term.text)).length);
  }
  const n = docs.length;
  const scored = docs.map((item, index) => {
    const text = texts[index]!;
    let score = 0;
    const matched: string[] = [];
    for (const term of terms) {
      const count = countOccurrences(text, term.text);
      if (count === 0) continue;
      const idf = Math.log(1 + (n + 1) / (1 + (df.get(term.text) ?? 0)));
      // 专名不因常见而降权：作者问到的人物出现在哪几章都要找
      const factor = term.entity ? Math.max(idf, 1) : idf;
      score += term.weight * factor * (1 + Math.log(count));
      matched.push(term.text);
    }
    matched.sort((a, b) => {
      const ta = terms.find((t) => t.text === a)!;
      const tb = terms.find((t) => t.text === b)!;
      return Number(tb.entity) - Number(ta.entity) || tb.weight - ta.weight;
    });
    return { item, score, matched };
  });
  return scored
    .filter((s) => s.score >= minScore)
    .sort((a, b) => b.score - a.score || docs.indexOf(a.item) - docs.indexOf(b.item));
}

/** 命中原因，例如「命中：林雨、旧码头」 */
export function describeMatch(matched: string[], limit = 4): string {
  return `命中：${matched.slice(0, limit).join("、")}`;
}

/** 取第一个命中词附近的一段原文 */
export function snippetAround(text: string, matched: string[], radius = 150): string {
  const lower = normalize(text);
  let at = -1;
  for (const term of matched) {
    at = lower.indexOf(term);
    if (at >= 0) break;
  }
  if (at < 0 || text.length <= radius * 2) return text.slice(0, radius * 2);
  const from = Math.max(0, at - radius);
  const to = Math.min(text.length, at + radius);
  return `${from > 0 ? "……" : ""}${text.slice(from, to)}${to < text.length ? "……" : ""}`;
}
