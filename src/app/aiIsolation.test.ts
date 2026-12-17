import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDatabaseForTests } from "../shared/db/client";
import { useFreshTestDatabase } from "../shared/db/testing";
import { createIeltsChatPersistence } from "../modules/ielts/logic/chatPersistence";
import { insertPhrase } from "../modules/ielts/data/phraseBookRepository";
import { buildIeltsRequest } from "../modules/ielts/logic/contextAssembly";
import { createEssay, saveEssayContent } from "../modules/ielts/logic/essayService";
import { saveProfileByUser } from "../modules/ielts/logic/profileService";
import { buildNovelAiRequest } from "../modules/novel/logic/aiContextService";
import * as chapterService from "../modules/novel/logic/chapterService";
import { saveCoreMemoryByUser } from "../modules/novel/logic/memoryService";
import * as novelService from "../modules/novel/logic/novelService";

/** §12.2 / §7.5：雅思水平档案只用于雅思区，小说区的资料也不会进雅思区的请求 */
describe("AI context isolation between modules", () => {
  beforeEach(async () => {
    await useFreshTestDatabase();
  });
  afterEach(() => setDatabaseForTests(null));

  async function seed() {
    const novel = await novelService.createNovel("长夜");
    const [chapter] = await chapterService.listChapters(novel.id);
    await chapterService.saveChapterContent(novel.id, chapter!.id, "NOVEL-TEXT-MARKER");
    await saveCoreMemoryByUser("NOVEL-MEMORY-MARKER");

    await saveProfileByUser("IELTS-PROFILE-MARKER", 7);
    await insertPhrase({ category: "vocab", content: "IELTS-PHRASE-MARKER" });
    const essay = await createEssay("task2", "IELTS-TOPIC-MARKER");
    await saveEssayContent(essay.id, "IELTS essay body marker");
    await createIeltsChatPersistence(essay.id).append(
      {
        id: "u1",
        role: "user",
        content: "IELTS-CHAT-MARKER",
        status: "done",
        createdAt: "2026-12-11T00:00:00.000Z",
        images: [{ id: "img1", mimeType: "image/jpeg", dataBase64: "QUJD" }],
      },
      {},
    );
    return { novel, chapter: chapter!, essay };
  }

  it("the novel AI request never contains the IELTS profile, essays, chat or images", async () => {
    const { novel, chapter } = await seed();
    const result = await buildNovelAiRequest({
      history: [],
      question: "林雨是谁？",
      contextLimit: 64000,
      scope: "all",
      currentNovelId: novel.id,
      currentChapterId: chapter.id,
    });
    const all = result.messages.map((m) => m.content).join("\n");
    expect(all).toContain("NOVEL-TEXT-MARKER");
    for (const marker of [
      "IELTS-PROFILE-MARKER",
      "IELTS-TOPIC-MARKER",
      "IELTS essay body marker",
      "IELTS-CHAT-MARKER",
      "IELTS-PHRASE-MARKER",
    ]) {
      expect(all).not.toContain(marker);
    }
    expect(result.messages.some((m) => m.images?.length)).toBe(false);
  });

  it("the IELTS AI request never contains novel text or the novel memory", async () => {
    const { essay } = await seed();
    const plan = await buildIeltsRequest(essay.id, {
      text: "全面批改",
      history: [],
      contextLimit: 64000,
      images: [],
      supportsImages: true,
    });
    const all = plan.messages.map((m) => m.content).join("\n");
    expect(all).toContain("IELTS-PROFILE-MARKER");
    expect(all).not.toContain("NOVEL-TEXT-MARKER");
    expect(all).not.toContain("NOVEL-MEMORY-MARKER");
  });
});
