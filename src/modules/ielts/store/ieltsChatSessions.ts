import type {
  ChatPersistence,
  ChatSession,
  ChatTurn,
} from "../../../shared/components/AiChatWindow/chatSession";
import { ChatSessionRegistry } from "../../../shared/components/AiChatWindow/sessionRegistry";
import { CLOSE_ORDER_STOP_AI } from "../constants";
import { createIeltsChatPersistence } from "../logic/chatPersistence";

type PersistenceFactory = (essayId: string) => ChatPersistence;
type TurnHandler = (essayId: string, turn: ChatTurn) => void;

let persistenceFactory: PersistenceFactory = createIeltsChatPersistence;
const turnHandlers = new Set<TurnHandler>();
let beforeClose: () => void = () => undefined;
let registry: ChatSessionRegistry | null = null;

function getRegistry(): ChatSessionRegistry {
  registry ??= new ChatSessionRegistry({
    createPersistence: (essayId) => persistenceFactory(essayId),
    onTurnComplete: (essayId, turn) => {
      for (const handler of turnHandlers) handler(essayId, turn);
    },
    closeOrder: CLOSE_ORDER_STOP_AI,
    beforeClose: () => beforeClose(),
  });
  return registry;
}

/**
 * 雅思区每篇作文一段对话（§7.3），和小说区同样的请求生命周期（§5.5.1）：
 * 离开页面、切换作文、收起小窗口都不中断，回复继续生成并写进那篇作文自己的对话；
 * 只有关闭软件（先写入已生成的部分）或点「停止」才结束。
 */
export function getIeltsChatSession(essayId: string): ChatSession {
  return getRegistry().get(essayId);
}

export function ieltsChatRegistry(): ChatSessionRegistry {
  return getRegistry();
}

export function configureIeltsChat(options: {
  persistence?: PersistenceFactory;
  onTurnComplete?: TurnHandler;
  beforeClose?: () => void;
}): () => void {
  if (options.persistence) persistenceFactory = options.persistence;
  if (options.beforeClose) beforeClose = options.beforeClose;
  const handler = options.onTurnComplete;
  if (handler) turnHandlers.add(handler);
  return () => {
    if (handler) turnHandlers.delete(handler);
  };
}

export function resetIeltsChatForTests(): void {
  registry?.disposeAll();
  registry = null;
  persistenceFactory = createIeltsChatPersistence;
  turnHandlers.clear();
  beforeClose = () => undefined;
}
