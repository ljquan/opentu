# 2027-01-02 集成修复与验收

**合并结论：关闭下述 WebKit 验收阻塞并完成真实测试站、手机验收后再合入发布分支。** 本地已补齐七类缺陷修复，但仍有 Blob 读取及 HTTPS 本地助手兼容问题，不能宣称所有功能零缺陷或可以无条件上线。

## 范围与版本

- 基线：`8d8b094e2da7761cdf32352afdc8194d7974e8a0`。
- 集成分支：`codex/hardening-integration-20270102`；本轮源码提交 `50cbbfaf`，包含基础加固、修复后的 #369 费用预估和 #371 国内模型路由。#368、#370 未纳入此次集成。
- 后续提交 `c0564edc` 只增加验收脚本的失败 profile 保留开关，没有改变已构建、已测的产品代码。
- 回滚分支：`codex/rollback-safe-baseline-20270102`；迁移热修复提交 `c00ebeaf`，基于旧业务版本补上存储、图片预览及 v5 迁移修复。
- 这是“旧业务版本 + 热修复”的回滚包，不能用未经修改的旧版本替代。旧 v4 迁移器在部分迁移后回滚的实际验收中漏显示一条素材；原 Blob 仍在，未证实数据丢失。
- 原工作区 `/Users/sdy09/Documents/ChatGPT/opentu1` 的 174 条已有改动未修改。没有推送、远端合并、部署、生产库访问或真实收费模型调用。

## 发现与修复

| 已复现问题 | 修复与影响 | 证据 |
| --- | --- | --- |
| Cache Storage 与 IDB 混合存储时素材列表漏项 | 本地缓存列表未命中时读取 IDB 回退，禁止网络补读 | 混合存储真实浏览器验收；缓存单测 |
| WebKit 的 Cache.put 成功返回但回读为空 | 写入后核对 write-id，不可回读使用现有 IDB 回退 | 三浏览器存储验收、缓存单测 |
| 回读异常后元数据提交失败，旧 Cache 值无法恢复 | 区分“写入完成”和“回读成功”，保留旧值并按 write-id 回退，避免覆盖其他并发写入 | 缓存回滚单测、独立复现 |
| 仅核对 Blob.size 就移除旧副本 | 回读并核对实际内容；不可读或内容不同保留旧 Blob，不标迁移完成 | 内容不可读、等长不同内容两项测试先失败后通过 |
| 无 Service Worker 时首帧请求虚拟图片路径产生 404 | 等待本地 Blob，保留有界重试、可视区延迟及失败回调；最终失败释放旧 Blob 以允许换源恢复 | RetryImage 30 项及消费组件 24 项；正式 UI 验收 |
| 列表在迁移完成前读取旧格式，触发 url.startsWith 异常 | 列表等待共享初始化 Promise；独立复核未发现循环等待 | 单测先失败后通过；Firefox Cache.put 延迟 50ms 的生产构建探针前失败、后通过 |
| 部分迁移后直接回滚旧 v4 版本漏显示素材 | 回滚包同步补上 v5 迁移、历史字段保留及内容回读校验 | 旧回滚包失败证据；新回滚包三浏览器 partial-migration 场景 |

没有新增服务端业务字段、表或数据库 DDL。v5 完成标记可以重建；旧素材成功迁移后的元数据仍使用现有格式，保留名称、角色、提示词等扩展字段。#369 的按次价格档位不写入旧版无法理解的共享持久缓存；历史不兼容项会被移除并标过期，用户设置、选中模型及其他价格保留。离线时缺失报价不虚构价格，联网后刷新。

## 验证结果

以下计数属于本次集成，不把此前独立分支的通过结果当作本次全量通过。生产 Web 和 SW 使用相同源码顺序构建；浏览器运行的是实际构建产物。

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| Drawnix 全量单测 | 439 文件通过、4 跳过；5,987 项通过、12 跳过 | 包括迁移、价格缓存、供应商路由及图片恢复 |
| Web / react-text | 68 / 2 项通过 | 实际 Nx target 执行，无相关源码后续变动 |
| 类型检查 | Drawnix / Web / E2E 通过 | 回滚包 Drawnix 也通过 |
| Web / Service Worker 构建 | 集成与回滚包均通过 | 同树 Web 后 SW，无并行清空 dist |
| 变更文件 lint | 0 errors、76 warnings | 在最终源码提交上执行；先生成 Nx 依赖图，不能静默跳过边界规则 |
| Chrome 正式 UI | 31/31 通过 | 包含当前→刷新→回滚→升级、草稿及 SW 生命周期 |
| Firefox 正式 UI | 31/31 通过 | 迁移 50ms 延迟专项已通过 |
| WebKit 正式 UI | 10 通过、1 失败 | HTTPS 下本地助手连接被 mixed-content 检查阻止；其余含 Mermaid、4 个手机视口、3 项冒烟及2项 console gate |
| Chrome 真实存储 | 8 场景通过 | 6 种迁移、价格缓存、公开价格只读 GET |
| Firefox 真实存储 | 7 场景通过 | 6 种迁移及价格缓存重载/回滚 |
| WebKit 真实存储 | 6 场景通过、1 失败，阻塞发布结论 | idb-only 导航后 Blob 仍偶发不可读；不能只引用此前通过结果 |
| 体积门禁 | startup 与 size-limit 通过 | 画布启动依赖 3,046,648 bytes / gzip 888,648 bytes；预算 3,145,728 / 921,600，未抬高预算 |
| 独立复核 | 已完成 | 两名独立审查者按 pr-break-review 复核；Nx 边界反例被拒绝，三浏览器 console 门禁 6/6，迁移竞态探针 1/1 |

控制台门禁包含一个声明“预期失败”的反例，证明未豁免错误会使测试失败；不能把它解释为产品仍有一个失败用例。Firefox 的 Error 参数文本与 Chromium 不同，测试现在读取实际 message/stack；读取异常保留原文本，结束前等待所有日志处理完成。

## 真实程度与仍未关闭的项目

| 项目 | 已完成 | 还不能确认 |
| --- | --- | --- |
| 历史素材 | 真实浏览器的 IndexedDB/Cache Storage，合成旧格式记录及真实 PNG，逐字节校验，迁移中断/写入暂停/IDB 回退/回滚 | 用户实际历史库、长期使用后的复杂损坏、混合大媒体压力 |
| 费用预估 | 前端、缓存兼容、解析、公开价格接口只读 GET；模拟报价请求及界面逻辑 | 本次集成部署后的鉴权报价、真实生成与扣费对账 |
| 国内模型路由 | 路由及适配器单测、开发代理/生产直连 URL 预期 | 真实渠道调用、上游拒绝/超时/回执下的完整端到端结果 |
| 手机操作 | Chrome/Firefox/WebKit 的桌面自动化、多个手机视口、入口和输入框 | iPhone/Android 真机、软键盘、输入法、触控、后台恢复 |
| 部署 | 本机正式构建、HTTP 与临时 HTTPS 服务、SW 安装/升级 | 线上响应头/CSP、反代、鉴权 cookie、测试站实际部署 |

### WebKit 偶发 Blob 不可读：未关闭

早期完整存储验收有 2/6 场景在导航后出现 `Blob.size` 正常但 `arrayBuffer()` 抛出 `NotFoundError` / `WebKitBlobResource error1`。后续原生存储矩阵、真实服务多轮、关闭浏览器再重开同 profile，以及一次完整验收通过，但没有定位偶发根因。最终 release5 的 7 场景验收再次出现 idb-only 失败（6 通过、1 失败），因此仍是未关闭问题。新增内容回读校验解决的是“迁移时未验证内容就删除旧副本”的确定缺口，不能证明导航后的底层存储仍然可靠。

独立追加对照中，开启请求拦截 2/3 通过、关闭拦截 3/3 通过；失败路径没有 createObjectURL/revokeObjectURL 调用。另一个同 origin 30 轮、新进程与新 origin 12 轮均通过。没有足够依据将失败归因于请求拦截，也没有取得最终失败 profile 来区分磁盘文件缺失与浏览器句柄问题。因此不能以重复通过宣称根因关闭。

触发条件目前可确认是所测 WebKit、仅 IDB 回退存储、导航后读 Blob；生产频率未知，也未证实用户数据已丢失。此项阻塞发布结论，需在目标 iOS/Safari 与测试站确认。失败与后续通过证据一起保留。

### WebKit HTTPS 连接本地 HTTP 助手：已定位、未修复

最终 HTTPS UI 验收在 `Codex 已连接` 前失败，控制台显示请求不允许；trace 明确记录 HTTPS 页面请求 `http://127.0.0.1:47291/v1/status` 被视为 insecure content。独立最小测试使用实际桥服务与精确允许来源：WebKit 的 HTTPS→HTTP 在原生请求及测试转发两种路径都失败，且转发处理器尚未执行（routeHits=0）；HTTP→HTTP 两种路径都成功。Chrome 相同条件成功。

影响：在所测 WebKit 中，安全页面无法完成本地助手配对。不是本轮 Host 转发修复造成的失败，也不是控制台格式问题；不能放宽 CORS、忽略错误或改测 HTTP 后称 HTTPS 兼容。该结论仅限此次 Playwright WebKit，正式 Safari 和 iPhone 仍需实机确认。此项按功能不可用的 P2 验收问题阻塞发布确认。

后续选择：先明确目标浏览器范围并实测正式 Safari；若必须支持受此限制的浏览器，需要评估本地桥的受信任安全连接方案及安装维护成本。没有在本次小修复中擅自添加证书安装、系统信任或安全检查绕过。

### 尚缺的验收条件

仍需测试站 URL、已授权的登录方式/测试账号，以及可用 iPhone/Android 或人工真机验证结果。不要在聊天中发送明文 API key。历史 #369/#371 文档确实记录过测试站与付费调用，但不能替代当前集成版本验收。

此外，上一批弱网测量为画布约 6.33s、输入区约 12.15s；200 合成节点/1,000 微小元数据测试不代表真实混合大媒体压力。生产依赖仍有 4 low、9 moderate、21 high 的既有/其他告警；此批没有解决全部依赖风险。

## 复现与交付使用

1. 在干净基线 `8d8b094e2da7761cdf32352afdc8194d7974e8a0` 上使用集成补丁，或直接检出集成分支。不要直接覆盖原有 174 条工作区改动。
2. 使用锁文件安装依赖，先构建 Web，再构建 SW。保留对应源码和构建记录。回滚也要构建 `codex/rollback-safe-baseline-20270102` 的热修复版本。
3. 执行 `node scripts/lint-changed-drawnix.cjs 8d8b094e`、三项 tsc、Drawnix 全量 Vitest、Web/react-text Nx 测试及体积检查。
4. `DIRECTOR_PRODUCTION=1 DIRECTOR_BROWSER=chrome DIRECTOR_ROLLBACK_DIST=<回滚树>/dist/apps/web pnpm exec playwright test --config apps/web-e2e/playwright.director.config.ts` 运行正式构建验收；Firefox 替换 browser。WebKit UI 选择已验收范围并使用临时 HTTPS。
5. 分别运行 `node scripts/build-storage-acceptance.mjs . dist/storage-acceptance/current` 与 `node scripts/build-storage-acceptance.mjs <回滚树> dist/storage-acceptance/previous`。设置临时测试证书路径 `ACCEPTANCE_TLS_KEY`、`ACCEPTANCE_TLS_CERT`，通过 `ACCEPTANCE_BROWSER=chrome|firefox|webkit node scripts/verify-storage-acceptance.cjs` 验证实际存储。
6. 存储脚本的 `ACCEPTANCE_LIVE_PRICING=1` 仅允许固定公开接口 GET，无鉴权、无跳转、15 秒超时，不允许生成调用。其他网络访问被阻断。WebKit 使用一次性独立 persistent profile；默认结束删除。诊断时设置 `ACCEPTANCE_KEEP_FAILED_PROFILE=1`，失败的合成测试 profile 会保留，路径写入 JSON，可用于检查 Blob 文件；完成诊断后删除该测试 profile。
7. 回滚时保留用户 IndexedDB、Cache Storage 和设置；不以清空用户数据作为修复或回退步骤。完成测试站和真机验收前，不把本地交付当作上线批准。

证据位于 [integration-evidence](2027-01-02-integration-evidence/)。工作树：`/Users/sdy09/Documents/ChatGPT/opentu1-integration-20270102` 与 `/Users/sdy09/Documents/ChatGPT/opentu1-rollback-baseline-20270102`。未启动 MySQL/PG 容器；此项目涉及的是浏览器存储。
