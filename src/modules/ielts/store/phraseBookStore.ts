import { create } from "zustand";

interface PhraseBookState {
  version: number;
  bump: () => void;
}

export const usePhraseBookStore = create<PhraseBookState>((set, get) => ({
  version: 0,
  bump: () => set({ version: get().version + 1 }),
}));
