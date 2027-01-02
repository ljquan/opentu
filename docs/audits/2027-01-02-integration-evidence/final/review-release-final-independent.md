# 发布补充独立审查

**可以合并**：依赖维护提交 `9a19391deab0e8f56e6b3f5ad39526790ea8f461` 与主集成树当前 `scripts/verify-test-site-pricing.cjs` 在本轮审查范围内没有剩余阻塞项。报价脚本必须包含已复验的两项异常脱敏修复（网络路由回调、顶部配置/凭据读取）。本报告不是手机真机、原生 Safari 或所有功能的发布认证。

本轮按 `pr-break-review` 检查超时/断连、请求走另一条路径、全新环境与已有依赖兼容。产品源码未由本审查修改；没有安装依赖、运行构建、访问真实收费端点或使用真实凭据。

## 报价脚本

已发现并由主任务修复两个凭据泄漏入口，均仅用虚构令牌复现：

1. **原 P1，已修复**：报价 POST 遇到 socket reset 时，路由回调内未捕获的 `route.fetch()` rejection 将带 Authorization 的 Playwright call log 输出到 stderr。异常发生在最终报告脱敏之前。现回调内捕获异常，只记录固定分类与方法/路径，并安全终止请求；GET 与 POST 断连复验均不再泄漏。
2. **原 P1，已修复**：凭据 JSON 多一个尾逗号时，文件顶部未捕获的 `JSON.parse()` 异常输出凭据原行。现配置读取使用独立 try/catch，仅输出固定配置错误。复验退出码 1、无假令牌、未启动网络。

实际提取主脚本路由回调进行本地 HTTP fixture 验证：目标站 GET 和报价 POST 放行；外部 GET、GET 302、报价 POST 307、生成 POST 均阻断；外部接收服务器零命中，目标服务器没有收到生成 POST。GET 与报价 POST socket reset 均产生固定 `networkErrors`，没有未捕获 rejection。

另直接运行完整主脚本：根页面 GET 断连、报价 POST 断连均保留 `passed:false` 结构化报告；日志及报告不含虚构凭据。POST 断连进程退出码 1，stderr 为 0 bytes。失败没有被记为通过。没有打开 trace。

证据：

- `/tmp/review-release-network-boundary.json`
- `/tmp/review-release-network-reset.json`
- `/tmp/review-release-network-post-reset.json`
- `/tmp/review-release-script-failure.json`
- `/tmp/review-release-script-get-reset.json`
- `/tmp/review-release-script-post-reset.json`
- `/tmp/review-release-malformed-credential-fixed.json`

## 依赖维护提交

5 个 importer、143 条有效 specifier、1613 个 snapshot 已核对。pnpm 的直接依赖全局 override 会取代 manifest 范围成为 importer specifier；按有效 override 比较后全部一致。普通/可选 snapshot 引用没有悬空目标。21 条外部父包范围与已安装父包的真实 package.json 一致，目标版本均满足范围。Vue 3 核心 10 包统一为 3.5.42，SheetJS 官方归档 integrity 保留。

证据：`/tmp/review-maintenance-independent-lock.json`。最初检查器错误地把 axios/postcss 的有效精确 override 与 manifest 的 caret 范围比较；该测试判断已纠正，并非锁文件缺陷。

本提交只修改 manifest/workspace/lock；无新增业务字段、数据库迁移或历史数据补齐要求。依赖安装、类型、集成测试与最终构建使用主任务及依赖任务的独立验证结果，本报告没有将它们冒称为本审查重新执行。

## 保留的审计告警与边界

审计快照仍为 2 high / 2 moderate / 3 low。当前生产产物 `dist/apps/web/stats.html` 中没有 image-size、semver、diff 或 @babel/core，包含 uuid 9.0.1 与 KaTeX 0.16.27；这只说明当前浏览器构建的路径，不能外推至整个项目所有运行形态。

- image-size 1.2.1 的两项 high 来自 pptxgenjs Node 图片解析路径。实际 pptxgenjs 4.0.1 manifest 的 browser map 对 image-size 为 false，修复 2.0.3 超出其 `^1.2.1` 依赖范围。
- Mermaid ER 图的 v5 调用仅传字符串和固定 namespace，未传公告涉及的输出 buffer。实际 mermaid 10.9.8 的 uuid 范围包含 `^11.1.0` 等分支，11.1.1 满足范围；不能声称修复版本必超父范围。后续兼容更新仍需回归。
- semver 6.3.1、@babel/core 与 diff 的告警保留在工具链依赖中；不能因为未打入浏览器就称它们已修复。
- KaTeX 的告警有已有原型污染/可控 options prototype 等触发前提；本轮未运行攻击载荷，也未据未复现断言绝无风险。

没有运行 MySQL、PostgreSQL 或 SQLite 测试，本次改动不涉及数据库服务端结构。所有本地 fixture 服务已退出。

临时 worktree：`/tmp/opentu-release-boundary-review-20270102`，复现脚本留存；未创建数据库容器。
