import { Outlet, useMatch } from "react-router-dom";
import { NovelAiAssistant } from "../components/NovelAiAssistant";
import { useWorkbenchStore } from "../store/workbenchStore";

/**
 * 小说区的外层：书架和工作台在 Outlet 里切换，AI 小窗口挂在这一层，切换页面时不重新挂载。
 * 对话本身放在全局（aiAssistantStore），离开小说区也不会中断正在生成的回复。
 */
export function NovelModuleLayout() {
  const match = useMatch("/novel/:novelId");
  const routeNovelId = match?.params.novelId ?? null;
  const loadedNovelId = useWorkbenchStore((s) => (s.novel ? s.novelId : null));
  const activeChapterId = useWorkbenchStore((s) => s.activeChapterId);
  // 工作台正在加载另一本小说时还没有资料，先按书架处理
  const currentNovelId = routeNovelId && loadedNovelId === routeNovelId ? routeNovelId : null;

  return (
    <>
      <Outlet />
      <NovelAiAssistant
        currentNovelId={currentNovelId}
        currentChapterId={currentNovelId ? activeChapterId : null}
      />
    </>
  );
}
