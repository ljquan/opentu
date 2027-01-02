# Milkdown 表格补丁独立复核

**可以合并此补丁。** 未发现新的阻塞；此次结论只覆盖 Milkdown 表格延迟事务修复及下述交互回归，不替代最终整合发布验收。

工作树 `/Users/sdy09/Documents/ChatGPT/opentu1-dependency-browser-20270102`，源码 HEAD `135ed8a4bab1b9aab264a3ce78cb18544efeeaef`，补丁当时尚未提交。审查者未修改产品、锁文件、浏览器偏好或系统信任。

## 静态复核

- `src/table-block/view/view.ts` 与实际导出的 `lib/table-block/index.js` 同步修改，避免仅源码变更而发布入口继续使用旧行为。
- 延迟回调先检查表格 NodeView 与 EditorView 是否已销毁，再核对当前 document 身份和 selection；任何已被键入、选区变化或卸载取代的回调均直接结束。
- 只有同一 document 和预期 selection 仍有效时，才从当前 `view.state.tr` 创建事务并重新创建选区。因此保留了最新插件状态，且不会重放旧文档的事务。守卫与 dispatch 之间没有异步间隔。
- `destroyed` 是短期 NodeView 状态，不新增持久字段、格式、表或迁移。既有定时方式和正常表格点击入口保留。
- 两个 TypeScript peer 分支的 lock snapshot 均带同一 patch hash，kit 引用对应快照；没有无关依赖版本漂移。SheetJS 官方 tarball 的已固定 integrity 仍存在。
- 实际解析的 `@milkdown/components/table-block` 位于 patched package，已读取到销毁守卫。正式构建 `KnowledgeBaseContent-BJ4WHthe.js` 也包含同一 doc/selection/destroy 守卫，测试不是只跑源码或未打补丁的旧包。

## 浏览器结果

严格沿用已有 console/pageerror 门禁，没有新增豁免、没有改用户操作以跳过表格快速编辑。

| 浏览器 | 全部交互回归 | 表格追加重复 |
| --- | --- | --- |
| Chrome | 4/4，通过 | 3/3，通过 |
| Firefox | 4/4，通过 | 3/3，通过 |
| Playwright WebKit | 4/4，通过 | 3/3，通过 |

共 21 次用例通过。完整四项为：知识库纯文本/富文本粘贴、撤销、自动保存与重开；Markdown 表格与公式切换富文本后快速改写单元格、保存、重开；手写 OOXML 的空行/物理行映射和嵌图；Excel 模板下载后通过真实 UI 重导入。剪贴板用浏览器 ClipboardEvent 进入真实解析器，没有声称覆盖操作系统剪贴板授权或快捷键。

初轮 Chrome/Firefox/WebKit 分别使用 7315/7316/7317 本地端口，测试完成后 webServer 自动退出。没有启动 Safari、付费上游或 SQL 数据库。

此前日志中的 WebKit `editorView context missing` 与 `DrawnixDeferredFeatures undefined` 在本轮未复现。当前结果不能证明历史偶发错误已由表格补丁修复；其首轮失败日志 `/tmp/review-dependency-upgrade-webkit.log` 仍应保留。已经确定复现的表格事务问题，在原有触发用例下已通过。

## 证据

- `/tmp/editor-review-patched-validation.json`：补丁、workspace、lock 和所有测试日志的 SHA-256、次数与耗时。
- `/tmp/editor-review-patched-{chrome,firefox,webkit}.log`
- `/tmp/editor-review-patched-{chrome,firefox,webkit}-repeat.log`
- 复验命令：`DEPENDENCY_BROWSER=<chrome|firefox|webkit> DIRECTOR_PORT=<未占用端口> corepack pnpm exec playwright test --config apps/web-e2e/playwright.dependencies.config.ts`。
- 表格重复：在同命令追加 `--grep 'table and formula' --repeat-each=3`。

临时工作树如上；本次没有启动 MySQL/PG 容器，所有审查测试服务均随 runner 退出。
