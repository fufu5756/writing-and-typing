import { useEffect, useRef } from "react";
import { useBlocker } from "react-router-dom";
import { errorMessage, showToast } from "../../../shared/components/feedback/feedbackStore";
import {
  registerBeforeClose,
  type CloseContext,
  type CloseProblem,
} from "../../../shared/utils/closeGuard";
import { discardAllFieldSavers, hasDirtyFieldSavers } from "../logic/fieldSaver";
import { CLOSE_ORDER_SAVE_CONTENT } from "../constants";
import { useWorkbenchStore } from "../store/workbenchStore";

/** 写入正文和小说信息/人物/设定里所有未保存内容。失败时提示并返回 false。 */
export async function saveBeforeLeave(outcome: string): Promise<boolean> {
  try {
    await useWorkbenchStore.getState().flushAll();
    return true;
  } catch (error) {
    showToast(`有内容保存失败，${outcome}。${errorMessage(error)}`, "error");
    return false;
  }
}

/**
 * 关闭软件前等保存完成；保存失败则不关窗（§16.2.1），交给关窗提示让我选择：
 * 重试、先关闭（正文已另存恢复记录时，下次打开自动恢复）、或放弃未保存内容。
 * 小说信息、人物、设定的输入没有恢复记录，它们没保存时只能重试或放弃。
 */
export async function saveBeforeWindowClose(context: CloseContext): Promise<true | CloseProblem> {
  if (context.force) return true;
  try {
    await useWorkbenchStore.getState().flushAll();
    return true;
  } catch (error) {
    const { editor } = useWorkbenchStore.getState();
    const editorRecoverable = editor ? await editor.prepareRecovery() : true;
    return {
      label: "小说",
      reason: errorMessage(error),
      recoverable: editorRecoverable && !hasDirtyFieldSavers(),
      discard: async () => {
        await editor?.discardUnsaved();
        discardAllFieldSavers();
      },
    };
  }
}

/**
 * 工作台的离开保护：关闭窗口、返回书架或跳到其他页面前，先把未保存内容写入数据库，
 * 写完再放行；任何一项保存失败都留在当前页面并提示。
 */
export function useSaveBeforeLeave(): void {
  useEffect(() => {
    return registerBeforeClose(saveBeforeWindowClose, CLOSE_ORDER_SAVE_CONTENT);
  }, []);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname,
  );
  const blockerRef = useRef(blocker);
  blockerRef.current = blocker;

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void saveBeforeLeave("已留在当前页面").then((ok) => {
      const current = blockerRef.current;
      if (current.state !== "blocked") return;
      if (ok) current.proceed();
      else current.reset();
    });
  }, [blocker.state]);
}
