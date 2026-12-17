import { create } from "zustand";

/** 设置页点「开始测试」时交给测试页的内容（已检查并转换过特殊空白） */
export interface ActiveTypingTest {
  content: string;
  presetId: string | null;
}

interface TypingTestState {
  active: ActiveTypingTest | null;
  start: (test: ActiveTypingTest) => void;
  clear: () => void;
}

export const useTypingTestStore = create<TypingTestState>((set) => ({
  active: null,
  start: (test) => set({ active: test }),
  clear: () => set({ active: null }),
}));
