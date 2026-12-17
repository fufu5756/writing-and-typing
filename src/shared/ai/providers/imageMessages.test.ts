import { describe, expect, it } from "vitest";
import { AI_IMAGE_TOKEN_ESTIMATE } from "../../constants";
import { createDefaultSettings } from "../../settings/types";
import { estimateMessagesTokens } from "../../utils/tokenEstimate";
import type { AiMessage } from "../types";
import { guessModelSupportsImages, modelSupportsImages } from "../vision";
import { splitSystem } from "./gemini";
import { toOpenAiMessages } from "./openaiCompatible";

const withImage: AiMessage[] = [
  { role: "system", content: "sys" },
  { role: "assistant", content: "earlier" },
  { role: "user", content: "看图", images: [{ mimeType: "image/jpeg", dataBase64: "QUJD" }] },
];

describe("image messages", () => {
  it("OpenAI-compatible: messages with images use content parts with data URLs, others stay text", () => {
    expect(toOpenAiMessages(withImage)).toEqual([
      { role: "system", content: "sys" },
      { role: "assistant", content: "earlier" },
      {
        role: "user",
        content: [
          { type: "text", text: "看图" },
          { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
        ],
      },
    ]);
  });

  it("Gemini: images become inlineData parts after the text", () => {
    const { systemInstruction, contents } = splitSystem(withImage);
    expect(systemInstruction).toEqual({ parts: [{ text: "sys" }] });
    expect(contents).toEqual([
      { role: "model", parts: [{ text: "earlier" }] },
      {
        role: "user",
        parts: [{ text: "看图" }, { inlineData: { mimeType: "image/jpeg", data: "QUJD" } }],
      },
    ]);
  });

  it("counts each image in the token estimate", () => {
    const text = estimateMessagesTokens([{ content: "看图" }]);
    expect(estimateMessagesTokens([withImage[2]!])).toBe(text + AI_IMAGE_TOKEN_ESTIMATE);
  });
});

describe("vision support", () => {
  it("guesses by provider and model name", () => {
    expect(guessModelSupportsImages("gemini", "gemini-2.0-flash")).toBe(true);
    expect(guessModelSupportsImages("grok", "grok-3-mini")).toBe(false);
    expect(guessModelSupportsImages("grok", "grok-2-vision-1212")).toBe(true);
    expect(guessModelSupportsImages("grok", "grok-4")).toBe(true);
    expect(guessModelSupportsImages("deepseek", "deepseek-chat")).toBe(false);
  });

  it("the settings override wins over the guess", () => {
    const settings = createDefaultSettings();
    expect(modelSupportsImages("deepseek", settings.providers.deepseek)).toBe(false);
    expect(modelSupportsImages("deepseek", { ...settings.providers.deepseek, vision: "yes" })).toBe(
      true,
    );
    expect(modelSupportsImages("gemini", { ...settings.providers.gemini, vision: "no" })).toBe(
      false,
    );
  });
});
