import { describe, expect, it } from "vitest";
import { buildNovelMarkdown, buildNovelTxt, exportFileName } from "./novelExport";

const source = {
  title: "雨城",
  synopsis: "一座总在下雨的城。",
  chapters: [
    {
      title: "第一章 雨夜",
      content: "　　雨下了一夜。\n# 不是标题\n- 也不是列表\r\n\n1. 不是编号",
    },
    { title: "第二章", content: "" },
  ],
};

describe("novel export (§16.2.6)", () => {
  it("TXT keeps the text as written, chapters in order with titles", () => {
    expect(buildNovelTxt(source)).toBe(
      "雨城\n\n\n简介：\n一座总在下雨的城。\n\n\n第一章 雨夜\n\n　　雨下了一夜。\n# 不是标题\n- 也不是列表\n\n1. 不是编号\n\n\n第二章\n\n\n",
    );
  });

  it("Markdown uses headings, one paragraph per line, and escapes markup at line starts", () => {
    expect(buildNovelMarkdown(source)).toBe(
      "# 雨城\n\n> 一座总在下雨的城。\n\n## 第一章 雨夜\n\n　　雨下了一夜。\n\n\\# 不是标题\n\n\\- 也不是列表\n\n\\1. 不是编号\n\n## 第二章\n",
    );
  });

  it("makes a safe file name", () => {
    expect(exportFileName('雨城：上/下*"', "txt")).toBe("雨城：上_下__.txt");
    expect(exportFileName("  ", "md")).toBe("未命名小说.md");
  });
});
