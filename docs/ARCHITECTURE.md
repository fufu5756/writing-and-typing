# 架构说明

## 分层（计划书 §12.1）

| 层          | 位置                                                     | 职责                                           |
| ----------- | -------------------------------------------------------- | ---------------------------------------------- |
| UI          | `**/components/**`、`**/pages/**`                        | 显示与交互；不直接读写数据库、不直接打 AI HTTP |
| Logic       | `**/logic/**`                                            | 纯函数/服务：WPM、上下文组装、字数等           |
| Data        | `**/data/**`、`shared/db`、`shared/settings/*Repository` | 数据库读写                                     |
| AI Provider | `shared/ai`                                              | `chat()` 统一入口 + 各服务商适配器             |

## 模块独立性

- `modules/novel`、`modules/english`、`modules/ielts` 互不 import。
- 首页卡片来自 `app/modules.ts` 注册表。
- 共用 AI 小窗口：`shared/components/AiChatWindow`，通过 `config` 注入系统提示词与上下文来源。

## 数据库

- SQLite 文件：`sqlite:typing_suite.db`（Tauri 应用配置目录 `app_config_dir`，封面与备份也在此目录下）。
- 版本化迁移：`shared/db/migrations/*`，由 `runMigrations` 按版本升序执行；桌面端启动时经 `runMigrationsWithBackup` 调用：有待执行的迁移且库里已有表时，先做一份 `-premigration` 备份（不看当天是否已有每日备份），备份失败抛 `MigrationBackupError`，不执行任何迁移，启动页显示「数据升级已暂停」并可重试；每个迁移逐条执行语句，`ALTER TABLE` 前先检查列是否存在，中途崩溃后可安全重跑。
  - 001：`schema_version`、`app_settings`、`recycle_bin`
  - 002：`novels`、`novel_characters`、`novel_settings`、`novel_volumes`（预留）、`novel_chapters`、`chapter_revisions`；`recycle_bin` 增加 `module` 列（各模块只读写自己的条目）
  - 003：小说区对话、核心记忆、交代清单；重建 `chapter_revisions`
  - 004：`typing_presets`（英文打字模板，`deleted_at` 软删除）、`typing_test_results`（每次测试结果，保存完整内容快照）
  - 005：`typing_test_results.error_log`（逐次打错的记录，JSON；旧记录为 NULL）
  - 006：`free_practice_pages`（横线本的页，`notebook_id` 预留多本，`deleted_at` 软删除；`(notebook_id, page_number)` 唯一）
  - 007：雅思区 `ielts_essays`（`task_type` 只能是 task1 / task2，`deleted_at` 软删除）、`ielts_chat_messages`（每篇作文的对话，`action` 记快捷按钮，`archived` 压缩后归档）、`ielts_chat_images`（图片文件名与所属消息）、`ielts_essay_memory`（单篇记忆版本）、`ielts_profile_versions`（全局水平档案版本，`version` 唯一）、`ielts_score_records`（`message_id` 唯一，保存作文名快照和「作文已删除」标记）
  - 008：`novel_author_notes.target_chapter_id`（计划回收伏笔的章节 id，可空）、`ielts_essay_versions`（每次请 AI 批改时的题目和正文，删除作文时由程序清理）
  - 009：`ielts_essay_rewrites`（每篇作文一份重写稿，不写回 `ielts_essays.content`）、`ielts_score_records.is_rewrite`（重写版分数，旧记录为 0）
  - 010：`ielts_phrase_book`（雅思个人短语本：分类、内容、备注；不属于某一篇作文。合并导入按行保留，小说区 AI 不读这张表）
- 非 Tauri 环境（Vitest / `vite` 预览）使用 sql.js（WASM 版真实 SQLite），与桌面端执行同一套 SQL；`$1` 占位符在适配层改写为 `?1`。
- tauri-plugin-sql 底层是连接池，跨多次调用的 `BEGIN/COMMIT` 不可靠，因此多步写入按「中断也不丢内容」的顺序排列（如：先写快照和回收站条目，再标记删除）。

## 小说区（阶段 2）

| 层              | 文件                                                                                                                       | 说明                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Data            | `modules/novel/data/*Repository.ts`                                                                                        | 每张表一个仓库，只做 SQL 与行映射                                   |
| Logic（纯函数） | `wordCount`、`titles`、`bookSearch`、`revisionPolicy`、`ordering`、`placeholderCover`、`autosaveScheduler`、`editorPrefs`  | 有单元测试                                                          |
| Logic（服务）   | `novelService`、`chapterService`、`infoService`、`revisionService`、`bookReplaceService`、`recycleService`、`coverService` | 组合仓库，落实数据安全规则；用 sql.js 做集成测试                    |
| Store           | `store/bookshelfStore.ts`、`store/workbenchStore.ts`                                                                       | Zustand；编辑器通过 `EditorHandle` 暴露 flush / 切换章节 / 外部同步 |
| UI              | `pages/BookshelfPage`、`pages/WorkbenchPage`、`components/*`                                                               | 书架、目录、编辑器、信息抽屉、全书查找、版本历史、回收站            |

编辑器要点：

- CodeMirror 6 纯文本；外观（护眼绿默认、米黄、浅灰、夜间；宋体 / 楷体 / 系统；14–28px；行距 1.8；最大宽度 800px；首行缩进）全部由 CSS 变量控制，首行缩进只用 `text-indent`。
- 每章缓存一份 `EditorState`（含撤销历史），切换章节后回来仍可撤销。
- 自动保存：停止输入 1 秒保存；拼音组合中推迟；未保存内容按章节记版本号，保存中继续输入不会被误判为已保存，失败自动重试。切换章节、删除章节、全书替换前强制保存。
- 离开保护（`pages/useSaveBeforeLeave.ts`）：关闭窗口（`onCloseRequested`）和离开工作台（路由 `useBlocker`，含返回书架）前，`workbenchStore.flushAll()` 同时写入正文和小说信息 / 人物 / 设定里未保存的输入，等写完才放行；任何一项失败则不关窗 / 不离开，并提示失败的字段。
- 信息输入框保存器（`logic/fieldSaver.ts`）：每个输入框一个保存器，串行写入；输入框卸载时若还有未保存内容，保存器留在注册表里，直到写入成功。
- 版本快照：每 5 分钟为改动过的章节存一次（内容未变跳过）；删除章节、全书替换、恢复版本前自动存；可手动保存；每章最多 50 个，手动快照不自动删除。
- 全书替换：重新读取最新正文、核对与确认时的数量一致、每章先快照再写入；当前章节以一次编辑事务同步，可 Ctrl+Z 撤回。

## 数据安全公共能力

- 回收站：小说、章节、人物、设定删除后进入 `recycle_bin`（`module = 'novel'`），可恢复或彻底删除；启动时清理超过 30 天的条目（在每日备份之后执行）。
- 每日自动备份（`shared/backup`）：每天首次启动时 `VACUUM INTO` 复制数据库到 `backups/<名>.partial/`，打开副本清除 API Key 并 `VACUUM`，Rust 复制封面（`covers/`）和雅思图片（`ielts-images/`）并写 `manifest.json`（`contents` 列出备份里的内容），最后改名为正式目录（改名即完成）。保留最近 7 天每日备份 + 最近 4 周每周备份；「立即备份」生成的 `-manual` 备份和升级前的 `-premigration` 备份不参与自动清理。
- Rust 文件命令（`src-tauri/src/app_files.rs`）：文件名白名单校验（禁止路径穿越）、先写临时文件再改名。

## AI 调用

- **所有 AI HTTP 由 Rust 后端发出**（`ai_http_request` / `ai_http_stream`），前端经 `shared/ai/backendHttp` 调用，不在 WebView 里 `fetch` 外网，避免跨域。
- DeepSeek / Grok：OpenAI Chat Completions 兼容。
- Gemini：Generative Language API（`generateContent` / SSE `streamGenerateContent`）。
- 代理（§16.3）：自定义代理优先；否则读系统代理（`sysproxy`）与 `HTTP(S)_PROXY`；仍失败时提示可开 TUN 或填自定义代理。
- 错误映射为中文友好提示。
- 空闲超时（`backendHttp`）：每收到一块内容（含 SSE 心跳）重新计时，连续 60 秒没有新内容才判超时，并调用 `ai_http_cancel` 中断后端请求；不按总时长计。AI 小窗口显示超时并可「重试」。
- 流式解码（Rust `Utf8StreamDecoder`）：网络分块末尾不完整的 UTF-8 字节先缓存，等下一块到达拼成完整字符再发给前端；流结束时仍残缺的字节才输出为替换字符。
- 对话运行状态在 `ChatSession`（`shared/components/AiChatWindow/chatSession.ts`），不在组件里。小说区（一段全局对话）和雅思区（`ChatSessionRegistry`，每篇作文一段）都把模块持有的 session 传给小窗口：切换页面、切换作文、离开模块、收起小窗口都不中止，只有关闭软件（`closeGuard` 钩子 `stopAndFlush`，先写入已生成的部分，最多等 3 秒）或点「停止」才结束。小窗口不传 `session` 时才自建一个，卸载或 `pagehide` 时中止。
- 图片：`AiMessage.images`（`{ mimeType, dataBase64 }`）。OpenAI 兼容接口转成 `content` 数组（`text` + `image_url` data URL），Gemini 转成 `inlineData`。token 估算每张图按 1000 计。能否看图由 `shared/ai/vision.ts` 判断：Gemini 是；Grok 名字含 `vision` 或 `grok-4` 是；DeepSeek 否；设置页可按服务商改为「支持 / 不支持」。

## 小说区 AI 小窗口（阶段 3、4）

| 层     | 文件                                                                                                                              | 说明                                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 公共   | `shared/components/AiChatWindow/`（`AiChatWindow`、`chatSession`、`layout`）                                                      | 通用小窗口：开关快捷键、拖动 / 改大小、流式、停止 / 重试、复制、发送前确认；`ChatSession` 持有消息、生成状态和持久化接口 |
| 公共   | `shared/ai/background.ts`、`shared/ai/requestBudget.ts`、`shared/utils/closeGuard.ts`                                             | 后台任务用的模型与上下文上限；确认文字；全软件唯一的关窗监听，按顺序执行各模块钩子                                       |
| Data   | `novel/data/chatMessageRepository`、`coreMemoryRepository`、`authorNoteRepository`、`chapterRepository`（摘要）                   | 迁移 003 的三张表；章节摘要读写（`setChapterSummary` 只在 `updated_at` 未变时写入）                                      |
| Logic  | `aiContext.ts`、`contextAssembly.ts`、`position.ts`、`retrieval.ts`、`coreMemory.ts`（纯函数）                                    | 各层资料格式、按预算组装与降级、当前位置快照、中文检索、手写行保留                                                       |
| Logic  | `aiContextService.ts`、`chatHistoryService.ts`、`memoryService.ts`、`summaryService.ts`、`aiPrompt.ts`                            | 读取资料并组装请求；对话持久化；核心记忆、交代清单、提取、压缩；摘要；各提示词                                           |
| UI     | `pages/NovelModuleLayout.tsx`、`components/NovelAiAssistant.tsx`、`components/NovelMemoryDialog.tsx`、`store/aiAssistantStore.ts` | 小说区外层路由挂小窗口；全局对话与后台任务队列；记忆面板                                                                 |
| 编辑器 | `components/editor/NovelEditor.tsx`、`editorSetup.ts`                                                                             | 光标 / 选区写入 `workbenchStore.cursor`；`insertText`、`flashRange`；「问 AI」提示框                                     |

- 请求顺序（§5.5.3）：`system` 提示词 → `system` 资料（核心记忆、交代清单、小说信息、摘要索引、正文、检索与回查）→ `system` 当前位置 → 近期对话 → 新消息。
- 预算 = 模型上下文上限 − 回复预留（上限的 15%，最多 8000）。放得下就发全文；放不下时保留固定层，再按「当前小说前后两章 → 检索命中 → 当前小说其余章节 → 其他小说」装入，近期对话最多占剩余空间的 30%（从最新往前）。
- 检索不用 SQLite FTS5：trigram 分词至少 3 个字，两字人名会漏。改为在内存里对已读入的章节打分（专名整词 + 中文两字组合 + IDF）。
- 后台任务在 `aiAssistantStore` 里排队依次执行：提取交代 → 判断是否压缩 → 补齐摘要。关闭「后台 AI 任务」时都不自动执行；失败只提示。
- 压缩只归档「最近 4 轮（手动时 2 轮）之前」的对话；AI 失败时什么都不改。

## 英文打字速度测试（阶段 5）

| 层              | 文件                                                                                              | 说明                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Data            | `modules/english/data/typingPresetRepository`、`typingResultRepository`、`typingPrefsRepository`  | 迁移 004 的两张表；`app_settings` 键 `english_typing_prefs_v1`、`english_typing_draft_v1` |
| Logic（纯函数） | `logic/typingMetrics.ts`、`logic/typingSession.ts`、`logic/presetCheck.ts`                        | WPM / 净速度 / 准确率；按键状态机；预设内容检查与规范化                                   |
| Logic（服务）   | `logic/typingService.ts`                                                                          | 模板增删改与「最近删除」（30 天清理）、保存结果、历史与趋势、首页统计                     |
| Store           | `store/typingTestStore.ts`                                                                        | 当前要测的内容（设置页 → 测试页）                                                         |
| UI              | `pages/EnglishHomePage`、`TypingSetupPage`、`TypingTestPage`、`TypingHistoryPage`、`components/*` | 入口、设置与模板、上下对照测试、结果弹窗、历史趋势图                                      |

- 输入区是可获得焦点但不可编辑的元素（不是 `textarea` / `contenteditable`），输入法无处挂接，粘贴也没有目标；`keydown` 里只接受可打印字符、Enter（计为 `\n`）和 Backspace，方向键、Home / End / Delete / Tab 等吞掉；`paste`、`drop` 和 Ctrl/Cmd+V 提示「测试中不能粘贴」。
- 计时从第一个字符开始；第一个字符前按 Backspace 计次但不开始计时。长按 Backspace（`repeat`）持续删除但只算一次；输入法组合中（`isComposing` / `Process`）的按键不计。
- 打错记录：每次追加的字符与预设内容同位置不同时，向 `session.errors` 追加 `{ position, expected, typed, offsetMs }`，Backspace 不删除已有记录；结束时与结果一起写入 `error_log`。只记录，统计和显示在阶段 8（§6.1.9）。
- 输入长度达到预设长度时自动结束。WPM =（字符数 / 5）/ 分钟；净速度 = max(0,（字符数 − 错误数）/ 5 / 分钟)；准确率 = 正确字符 / 总长度；均保留 1 位小数。用时为 0（只有 1 个字符）时 WPM 记为空，显示「—」。
- 开始前检查：空内容不能开始；Tab、全角空格、不换行空格等开始时换成普通空格（先提示）；弯引号、长破折号、省略号、全角标点和非英文字符只提示；首尾空白提示但保留；CRLF / CR 统一为 LF。
- 中途离开（Esc、「退出测试」、路由跳转）由 `useBlocker` + 确认框询问「是否放弃本次测试？」，放弃不保存。
- 模块启动时（`onEnglishModuleStartup`）清理「最近删除」里超过 30 天的模板。

## 英文自由练习 · 横线本（阶段 6）

| 层              | 文件                                                                   | 说明                                                                                      |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Data            | `modules/english/data/freePracticeRepository`、`typingPrefsRepository` | 迁移 006 的表；`app_settings` 键 `english_free_practice_prefs_v1`（字体、行距、上次的页） |
| Logic（纯函数） | `logic/ruledPaper.ts`、`shared/utils/pageSaver.ts`                     | 字体 / 行距 → 字号与内边距、横线偏移；自动保存器（雅思区写作区共用）                      |
| Logic（服务）   | `logic/freePracticeService.ts`                                         | 打开横线本（没有页时建第 1 页）、增删页与「最近删除」（30 天清理）、偏好                  |
| UI              | `pages/FreePracticePage`、`components/RuledPage`、`free-practice.css`  | 工具栏、纸面、清空撤销条、最近删除列表                                                    |

- 纸面是一个自动长高的 `textarea`（grid「grow-wrap」：隐藏的 `::after` 复制内容撑高），外层容器滚动；`spellCheck` 关闭；页面上没有计时、测速和按键记录。
- 对齐横线：行高 = 横线间距（小 32 / 中 40 / 大 48 px），字号 = 行高 × 字体系数（Patrick Hand 0.6、Caveat 0.72、等宽 0.5）。基线位置在浏览器里实测（行内放一个 `vertical-align: baseline` 的零高探针，等 `document.fonts.load` 后测量），横线用重复渐变画在同一个容器上，偏移量使每条线的上沿正好在基线上。
- 字体随应用打包（`@fontsource/patrick-hand`、`@fontsource/caveat`，SIL OFL），离线可用。
- 自动保存（`createPageSaver`）：停止输入 1 秒保存；输入法组合中推迟；失败 3 秒后重试；保存串行执行，按页记录未保存内容，保存期间又改过的留到下次。翻页后上一页没保存的内容照常保存；删除前、离开页面（`useBlocker`）和关闭软件（`closeGuard`）前 `flush()`，写入失败时不离开 / 不关闭并提示。组件卸载时只 `flush()`，不停用保存器（开发模式 StrictMode 会卸载后再挂载）。
- 建页（打开空横线本、「新的一页」）在服务层串行执行，避免同时打开两次各建一个第 1 页；数据库唯一索引兜底。页码只用于排序，删除后不重新编号，新页取包括已删除页在内的最大页码 + 1，恢复时回到原位置。
- 模块启动时同时清理「最近删除」里超过 30 天的页。

## 雅思作文辅导（阶段 7）

| 层              | 文件                                                                                                                        | 说明                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Data            | `modules/ielts/data/essayRepository`、`chatRepository`、`memoryRepository`、`profileRepository`、`scoreRepository`          | 迁移 007 的六张表；`app_settings` 键 `ielts_editor_prefs_v1`（字号）、`ielts_ai_window_v1`（小窗口开关和位置） |
| Logic（纯函数） | `wordCount`、`bandScores`、`userLines`、`essayLabel`、`aiPrompt`、`contextAssembly`（`assembleIeltsContext`）               | 英文字数；读取分数行；手写行保留；提示词与快捷按钮；按 §7.5 第 7 条组装请求                                    |
| Logic（服务）   | `essayService`、`chatPersistence`、`imageService`、`scoreService`、`profileService`、`memoryService`                        | 作文与「最近删除」；对话和图片的保存；分数记录；档案版本、撤销、「记住这条」、后台更新；单篇压缩               |
| Store           | `store/ieltsChatSessions.ts`、`store/ieltsAiStore.ts`                                                                       | 每篇作文一段对话（`ChatSessionRegistry`）；小窗口偏好、按作文区分的提示、后台任务队列                          |
| UI              | `pages/IeltsHomePage`、`IeltsEssayPage`、`IeltsLevelPage`、`components/IeltsAiAssistant`、`ProfileDialog`、`BandTrendChart` | 作文列表与最近删除；写作区和小窗口；水平页；档案面板；趋势图                                                   |

- 请求顺序：§7.4 系统提示词 → 全局水平档案（为空时告诉 AI 这是第一次评估）→ 最近 10 次分数 → 当前作文（类型、字数要求、题目、正文和字数）→ 单篇记忆 → 近期对话 → 本次消息。放不下时保留档案、作文全文和分数，从最早的对话开始省略。快捷按钮的具体要求附在本次消息后面。
- 图片：粘贴或「附加图片」后在前端缩放到最长边 1600 px、转 JPEG（质量 0.85），每条消息最多 4 张；发送时先写入 `ielts-images/`（Rust 命令 `ielts_image_write`，文件名白名单校验），再写 `ielts_chat_images`。这篇作文之前发过的图片（含已归档对话和放不下被省略的消息上的）每次都随本次消息发送。当前模型不能看图时：附了新图不发送并提示换模型；之前的图不发送，并告诉 AI 它看不到图。Linux 的 WebKitGTK 在剪贴板只有图片时，`paste` 事件里没有任何数据，此时改用 `navigator.clipboard.read()` 读取图片。
- 分数：系统要求 AI 在批改末尾写一行 `【评分】总分=6.5；TR=6；CC=6.5；LR=6；GRA=6.5`；只有「全面批改」「评估分数」的回复会记分（没有这一行时退回读「预估总分」），每条回复只记一次，按 0.5 取整，缺总分时按四项平均计算。作文删除后分数记录保留并标「作文已删除」。
- 水平档案：每次修改都是新版本（AI 更新、我编辑、「记住这条」、回退、撤销），最新一版为当前档案。我写的行记在 `user_lines`，AI 更新时漏掉会补回。撤销只在那一版仍是最新时可用。后台更新（每轮回复后）和单篇压缩（超过 12 轮，或请求超过上限 × 阈值且较早对话 ≥ 1500 token；保留最近 3 轮）在 `ieltsAiStore` 的队列里依次执行，关闭「后台 AI 任务」时改为小窗口里的「更新档案」「压缩对话」按钮。
- 关闭软件：先写完作文正文和题目（`CLOSE_ORDER_SAVE_ESSAY`），再停止各篇作文的 AI 回复并写入已生成的部分。
- 模块启动时（`onIeltsModuleStartup`）彻底删除「最近删除」里超过 30 天的作文（连同对话、图片文件和单篇记忆；分数记录保留）。

## 设置

- Zustand store + SQLite `app_settings` 表持久化。
- API Key 本机保存；自动备份中不包含 Key（备份副本里清空后再 `VACUUM`）。
- 小说编辑器外观偏好存于 `app_settings` 的独立键 `novel_editor_prefs_v1`，属于小说区，不混入全局设置。

## 阶段 8：数据安全收尾与体验改进

| 能力               | 位置                                                                                                                               | 说明                                                                                                                                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 只允许一个窗口     | `src-tauri/src/lib.rs`                                                                                                             | `tauri-plugin-single-instance` 最先注册，第二次启动时把已打开的主窗口显示、取消最小化并聚焦                                                                                                          |
| 异常退出恢复       | `shared/recovery/recoveryJournal.ts`、Rust `recovery_write` / `recovery_remove` / `recovery_list`、各模块 `logic/crashRecovery.ts` | 未保存内容 0.3 秒后写入 `recovery/<key>.json`，保存成功后删除；启动时（数据库和设置就绪后、进入界面前）由 `app/App.tsx` 按模块写回比数据库新的记录并提示                                             |
| 关窗保存失败       | `shared/utils/closeGuard.ts`、`shared/components/CloseProblemDialog.tsx`                                                           | 关窗钩子返回 `true` 或 `CloseProblem`；对话框提供重试、下次恢复（全部问题都可恢复时）、放弃（二次确认，执行各问题的 `discard`）、取消                                                                |
| 导出 / 导入备份    | `shared/backup/transferService.ts`、`importMerge.ts`、`settings/ImportBackupDialog.tsx`、Rust `data_transfer.rs`                   | 见下                                                                                                                                                                                                 |
| 导出作品           | `novel/logic/novelExport.ts`、`shared/files/appFiles.ts`（`saveTextFile`）                                                         | TXT / Markdown；Markdown 里行首的 `#`、`>`、`-` 等加反斜杠，不会被当成格式                                                                                                                           |
| 继续上次写作       | `shared/resume/lastWriting.ts`、`app/resume.ts`、各模块 `logic/resume.ts`                                                          | `app_settings` 键 `last_writing_v1` 只存一条（模块、章节 / 作文 id、光标、滚动位置）；编辑器在光标、滚动变化后 0.8 秒写入，离开时立即写入；入口链接带 `resume=1`，打开后恢复位置                     |
| 名字补全           | `novel/components/editor/nameCompletion.ts`                                                                                        | CodeMirror 扩展；只看光标前一两个字，在人物名、设定名里找；组合输入（`input.type.compose`）不弹出，`compositionend` 后再检查；用 `showTooltip` 显示，按键用最高优先级的 keymap，未弹出时不处理任何键 |
| 伏笔到期提醒       | `novel/logic/foreshadowing.ts`、`components/ChapterList.tsx`、`NovelMemoryDialog.tsx`                                              | 按章节 id 分组未回收的交代；目录只在当前章旁显示标记                                                                                                                                                 |
| 错键统计、成绩对比 | `english/logic/typingStats.ts`、`data/typingResultRepository.ts`（`comparisonBaseRow`）                                            | 按应打字符统计 `error_log`；对比基准在保存本次结果之前读取                                                                                                                                           |
| 修改前后对比       | `ielts/logic/essayVersions.ts`、`data/essayVersionRepository.ts`、`components/EssayVersionCompare.tsx`                             | 快捷按钮发请求时保存版本（与上一版相同则跳过）；按单词做最长公共子序列比较，规模超过 400 万格时改按段落比较                                                                                          |

## 阶段 10：大纲、短语本与外观

| 能力         | 位置                                                                    | 说明                                                                                                              |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 全书大纲     | `novel/components/BookOutlinePanel.tsx`、`novel/logic/outline.ts`       | 只读卡片：标题、字数、已有摘要、绑在该章的未回收伏笔；没落到现存章节的伏笔单独列出。点卡片调用 `selectChapter`    |
| 短语本       | `ielts/data/phraseBookRepository.ts`、`ielts/pages/IeltsPhrasePage.tsx` | 雅思回复可加入词汇替换、句式或易错点；可改可删。写作页侧栏和 `/ielts/phrases` 查看。表在 `ieltsImportSpec` 里登记 |
| 外观         | `shared/theme/colorMode.ts`、`src/styles/dark.css`                      | 设置存在 `app_settings_v1.colorMode`。根节点 `data-theme`。编辑器纸面仍用 `--editor-bg` / `--editor-fg`           |
| 参考面板清空 | `novel/logic/referenceClose.ts`、`workbenchStore.ts`                    | 对照章节被删、已不在目录，或主编辑器打开同一章时关闭参考面板，并恢复因参考而收起的目录和侧栏                      |

## 阶段 9：参考面板与重写

| 能力         | 位置                                                                    | 说明                                                                                          |
| ------------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 只读参考面板 | `novel/components/ReferencePanel.tsx`、`novel/logic/referenceLayout.ts` | 用 `<pre>` 显示其他章节或人物卡，不接入主编辑器；宽度 ≤ 1440 时收起目录和右侧面板，关闭后恢复 |
| 重写稿       | `ielts/data/rewriteRepository.ts`、`ielts/pages/IeltsEssayPage.tsx`     | 原稿只读；重写稿走同一套自动保存和恢复记录（kind `rewrite`）                                  |
| 对比进步     | `ielts/logic/contextAssembly.ts`、`rewriteSend.ts`                      | 请求包含原稿、上次快捷按钮批改的回复、重写稿；动作 id 为 `compare-rewrite`，不记分数          |
| 重写版分数   | `ielts/logic/scoreService.ts`、`IeltsLevelPage.tsx`                     | 快捷按钮在重写时带 `#rewrite`；新分数 `is_rewrite = 1`，主趋势排除这些记录                    |

备份副本仍由 `VACUUM INTO` 生成，因此包含 WAL 里已提交、尚未写回主库文件的数据。导入在关闭主库连接之后才替换文件；Windows 上连接未关时改名会失败。替换失败时 Rust 会把原文件放回，前端再重新打开数据库。Windows 安装包未在本环境生成；卸载是否保留数据目录见 README「Windows 安装与数据」，仍需在 Windows 上确认。

导入流程（任何一步出错，现有数据都不变）：

1. Rust 把 zip 解到 `staging/import/`（检查路径，防止解压到目录外；解压总量上限 4 GB；允许 zip 里多一层文件夹），或复制本机的某份备份。
2. 前端用 `openTauriDatabaseFile` 打开副本，执行 `runMigrations` 升级到当前版本，统计内容数量给用户看；来自更新版本的备份直接拒绝。
3. 用户选合并或覆盖后：先跑一遍关窗钩子写完所有未保存的输入，再做 `-preimport` 备份。
4. 在副本上完成覆盖（保留本机 API Key）或合并（`prepareMergedDatabase`，桌面端用 `ATTACH` 一次把本机数据复制进副本），然后关闭副本和主数据库连接池。
5. Rust `import_swap_database` 把数据库文件连同 `-wal` / `-shm` 一起换掉，失败时换回原文件；`import_apply_files` 放好封面和图片；清空 `staging/` 和恢复记录，界面提示「重新载入」。
