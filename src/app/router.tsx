import { createBrowserRouter, Navigate, type RouteObject } from "react-router-dom";
import { HomePage } from "./HomePage";
import { SettingsPage } from "../shared/settings/SettingsPage";
import { BookshelfPage, NovelModuleLayout, WorkbenchPage } from "../modules/novel";
import {
  FreePracticePage,
  EnglishHomePage,
  TypingHistoryPage,
  TypingSetupPage,
  TypingTestPage,
} from "../modules/english";
import { IeltsEssayPage, IeltsHomePage, IeltsLevelPage, IeltsPhrasePage } from "../modules/ielts";
import { ErrorBoundary } from "./ErrorBoundary";
import { RootLayout } from "./RootLayout";

/** 数据路由：页面可用 useBlocker 在离开前先保存（小说工作台） */
export const appRoutes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      {
        path: "/",
        element: (
          <ErrorBoundary>
            <HomePage />
          </ErrorBoundary>
        ),
      },
      {
        path: "/settings",
        element: (
          <ErrorBoundary moduleName="设置">
            <SettingsPage />
          </ErrorBoundary>
        ),
      },
      {
        path: "/novel",
        element: (
          <ErrorBoundary moduleName="中文写作">
            <NovelModuleLayout />
          </ErrorBoundary>
        ),
        children: [
          {
            index: true,
            element: (
              <ErrorBoundary moduleName="中文写作">
                <BookshelfPage />
              </ErrorBoundary>
            ),
          },
          {
            path: ":novelId",
            element: (
              <ErrorBoundary moduleName="中文写作">
                <WorkbenchPage />
              </ErrorBoundary>
            ),
          },
        ],
      },
      { path: "/english", element: <EnglishHomePage /> },
      { path: "/english/test", element: <TypingSetupPage /> },
      { path: "/english/test/run", element: <TypingTestPage /> },
      { path: "/english/history", element: <TypingHistoryPage /> },
      { path: "/english/free", element: <FreePracticePage /> },
      { path: "/ielts", element: <IeltsHomePage /> },
      { path: "/ielts/essays/:essayId", element: <IeltsEssayPage /> },
      { path: "/ielts/level", element: <IeltsLevelPage /> },
      { path: "/ielts/phrases", element: <IeltsPhrasePage /> },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}
