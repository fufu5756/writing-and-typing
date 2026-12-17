# 如何扩展

## 新增一个功能模块

1. 在 `src/modules/<id>/` 下按 `components/`、`logic/`、`data/`、`store/`、`pages/` 建目录。
2. 在模块根目录建 `index.ts`，只导出页面、首页统计函数和可选的启动钩子（参考 `modules/novel/index.ts`）。
3. 在 `src/app/modules.ts` 的 `APP_MODULES` 增加一项（名称、路由、简介、`getStatLabel`、可选 `onStartup`），并按需要填：
   - `importSpec`（必填）：本模块每张表在「导入备份 → 合并」时怎么处理（见下文「导入合并规则」）；
   - `recoverUnsaved`：有自动保存的正文时，启动时写回异常退出前没保存的内容（见下文「异常退出恢复」）；
   - `describeResume`：有写作内容时，把 `shared/resume/lastWriting` 记下的位置解析成首页「继续上次写作」的入口（目标已删除时返回 `null`）。
4. 在 `src/app/router.tsx` 的 `appRoutes` 中增加路由，并用 `ErrorBoundary` 包裹（应用使用数据路由 `createBrowserRouter`，页面可用 `useBlocker` 在离开前保存）。
5. 删除操作复用公共 `recycle_bin` 表，写入时设置自己的 `module` 值，只读取自己的条目。
6. **不要**从其他业务模块 import；共用逻辑放 `src/shared`（`src/app/modules.test.ts` 会检查模块间引用）。

## 新增一家 AI 服务商

1. 在 `src/shared/ai/providers/` 新增适配器，实现 `AiProviderAdapter`。
2. 在 `providers/index.ts` 调用 `registerProviderAdapter`（或写入默认 registry）。
3. 扩展 `AiProviderId` 与设置页的服务商列表、默认 baseUrl。
4. 支持图片时，把 `AiMessage.images` 转成该服务商的图片格式（参考 `openaiCompatible.ts` 的 `toOpenAiMessages`、`gemini.ts` 的 `splitSystem`），并在 `shared/ai/vision.ts` 的 `guessModelSupportsImages` 里写明哪些模型能看图。

## 模块里的 AI 对话

- 需要「离开页面不中断」的对话用 `ChatSessionRegistry`（`shared/components/AiChatWindow/sessionRegistry.ts`）：每个 key 一个 `ChatSession`，传给 `AiChatWindow` 的 `session`；注册表在第一次使用时登记关窗钩子（停止并写入已生成的部分）。参考 `modules/ielts/store/ieltsChatSessions.ts`。
- 需要保存在数据目录里的新文件夹（如图片）：在 `src-tauri/src/app_files.rs` 的 `BACKED_UP_DIRS` 里登记，备份会一起复制；同时更新 `shared/backup/backupService.ts` 的 `BACKUP_CONTENTS`。

## 新增数据库字段 / 表

1. 新增 `src/shared/db/migrations/00N_*.ts`，实现 `up(db)`；每条语句单独 `execute`，`ALTER TABLE ADD COLUMN` 前先查 `PRAGMA table_info` 以便重跑。
2. 把迁移登记到 `shared/db/migrate.ts` 的 `MIGRATIONS` 数组。用户启动新版本时会先自动做一份升级前备份再执行它，迁移本身不需要再备份。
3. 补充迁移测试：用 `runMigrations(db, 旧版本号)` 建旧库、写入数据，再升级到最新，断言数据仍在（参考 `migrate.test.ts`）。
4. 新表必须登记到所属模块的 `importSpec`（`src/app/importMerge.test.ts` 会检查数据库里每张表都已登记），否则合并导入时这张表的数据会丢失。导出文件的格式版本就是 schema 版本：迁移登记后，旧备份导入时会先在副本上执行新迁移，来自更新版本的备份会被拒绝，不需要另外维护版本号。

## 导入合并规则（`shared/backup/importMerge.ts`）

- `tables`：本模块全部表，父表在前。`referencedBy` 列出其他表里存着本表 id 的列（不论有没有建外键），本表行换 id 时一起改；有 SQL 外键指向本表时设 `foreignKeyTarget`。
- `groups`：整组比较的数据（例如一本小说连同章节、快照、人物、设定、交代事项）。两边完全相同就只留一份；不同就把备份里的整组换新 id 另存，`copyRoot` 给根行加「（导入的副本）」，`files` 里的图片文件换新文件名。
- 其余表按行比较：相同的去掉，id 相同但内容不同的换新 id 另存；`histories`（按 version 递增的历史表）把导入的版本排在本机版本后面，再存一次本机的当前版本；`numbered`（范围内编号唯一）冲突时排到最后。
- 合并保留本机的设置（`app_settings`）；覆盖保留本机的 API Key。

## 异常退出恢复（`shared/recovery/recoveryJournal.ts`）

- 输入后调用 `recordUnsaved(target, 内容或取内容的函数)`（约 0.3 秒后写入 `recovery/<key>.json`），保存成功后调用 `markSaved(key, 已保存的内容)`；用户明确放弃时调用 `discardUnsaved(key)`。用 `shared/utils/pageSaver.ts` 的页面可以直接传 `recovery` 选项。
- 在模块定义里提供 `recoverUnsaved(entry)`：记录比数据库新（`isRecoveryStale` 为假）时写回并返回 `{ status: "restored", label }`，否则返回 `{ status: "skipped" }`。写回前先保存数据库里的版本，以防恢复错了还能找回。
- 关窗钩子（`registerBeforeClose`）保存失败时返回 `CloseProblem`：`recoverable` 表示恢复记录已写好（可以「关闭，下次打开时恢复」），`discard` 是用户选「放弃未保存内容并关闭」时要执行的清理。

## 确认框与提示

用 `shared/components/feedback/feedbackStore` 的 `confirmDialog` / `promptDialog` / `showToast`，不要用 `window.confirm` / `window.prompt`。所有删除操作都要二次确认。
