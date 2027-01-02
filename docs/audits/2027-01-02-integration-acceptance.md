# 2027-01-02 集成修复与最终验收

**发布结论：当前不能批准覆盖全部目标浏览器的正式上线。** 存储、编辑器、Excel、网关报价及回滚补齐了实际验证；所测 WebKit 的 HTTPS 本地助手仍不可用。原生 Safari、手机真机和当前版本付费生成/扣费对账尚未验收。用户已明确暂不启用 Safari 自动化、暂不做手机真机，本轮没有修改这些设置。

本报告替代同日早期 release5 结论。早期失败证据保留；不能把旧报告的“Blob 未定位”或旧依赖计数作为当前结论，也不能只挑后续通过日志隐藏失败。

## 版本、范围与 PR

| 项目 | 当前结果 |
| --- | --- |
| 共同基线 | `8d8b094e2da7761cdf32352afdc8194d7974e8a0` |
| 集成分支 | `codex/hardening-integration-20270102` |
| 最终产品提交 | `c86e537095efbfacda1578b9a963bc17a1711238`；后续提交只改验收脚本、测试和文档 |
| 回滚提交 | `0de93caa`，分支 `codex/rollback-safe-baseline-20270102` |
| 实际产物 | 682 文件，38,194,710 bytes；逐文件 SHA-256 与隔离测试站一致 |
| 测试站 | `http://192.168.1.150:3224`，隔离容器 `opentu-release-candidate-20270102` |
| 原工作区 | `/Users/sdy09/Documents/ChatGPT/opentu1`，174 条已有改动未由本轮修改 |

2027-01-02 14:57（UTC+8）重新查询 GitHub，四个 PR 均为 `OPEN`、`mergedAt=null`：

| PR | 内容 | 本地安全集成版 |
| --- | --- | --- |
| #368 | 嵌入画布案例会话刷新 | 未纳入当前方案 |
| #369 | 图片/视频网关费用预估 | 包含修复后的实现 |
| #370 | 画布创作对话体验 | 未纳入当前方案 |
| #371 | 国内模型经兔子加速路由 | 包含修复后的实现 |

本地集成不等于远端合并。本轮未推送、合并远端 PR 或部署生产；只更新了授权测试机上的独立候选目录和容器。原测试画布 3222、网关 3220 及其他项目未被候选替换。

## 已复现并修复的缺陷

| 问题 | 修复和验证 |
| --- | --- |
| Cache Storage 与 IDB 混合时素材列表漏项 | 列表未命中时读取现有 IDB 回退，不做网络补读；真实混合存储用例通过 |
| WebKit Cache.put 返回成功但回读为空 | 按 write-id 回读确认；不可读时持久化到 IDB；三浏览器实际存储通过 |
| 元数据提交失败后无法恢复旧 Cache 值 | 区分写入完成与回读成功，保留旧值，按 write-id 防止覆盖并发写入；回滚单测通过 |
| 只比较 Blob.size 就删除旧副本 | 逐字节比较实际内容；读取失败或内容不同保留源 Blob，不标迁移完成；原反例先失败后通过 |
| 无 SW 时首帧请求虚拟图片路径 404 | 等待本地 Blob，保留有界重试和失败恢复；图片单测与真实 UI 通过 |
| 列表早于迁移完成读取旧格式 | 等待共享初始化 Promise；Firefox 延迟迁移探针通过，未发现循环等待 |
| 部分迁移后回滚旧 v4 版本漏显示素材 | 回滚包带 v5 迁移、历史字段保留和回读校验；不能用未经热修复的原始旧版替代 |
| WebKit 跨库复用 Blob 后导航无法读取 | 迁移前通过 arrayBuffer 物化独立字节，再构造新 Blob；原生 IDB、无请求拦截也能复现原问题，包一层 new Blob([blob]) 无效；修复后 200 图 × 5 次版本导航通过 |
| Milkdown 表格快速点击后输入触发 mismatched transaction | 延迟回调检查销毁状态、document 与 selection，使用当前 state 创建事务；源码和发布 lib 同步补丁；三浏览器 21 次独立回归通过 |
| 验收脚本异常可能打印测试凭据 | 网络回调异常、凭据 JSON 解析异常均转换为固定错误；仅虚构令牌的独立反例证实修复，失败仍退出 1 并保存脱敏报告 |

Blob 修复只用于旧格式迁移，保持串行与内容回读校验；每项增加 O(N) 读取/复制成本。200 张合成 PNG 不能代表巨型视频或用户所有历史损坏数据。

没有新增服务端业务字段、表或 DDL。本地 v5 完成标记可重建；成功迁移保留名称、角色、提示词等历史元数据。报价的按次价格档位不写入旧版不能理解的共享缓存，历史不兼容条目会移除并标过期，其他配置保留；离线缺报价时不编造价格。Milkdown 的 destroyed 标记仅为内存状态。

## 最终产物验证

自动化引擎为 Chrome 159、Firefox 144、Playwright WebKit 26；WebKit 结果不是原生 Safari 27.2 的替代认证。

| 检查 | 结果与边界 |
| --- | --- |
| Drawnix 全量单测 | **5,988 passed / 12 skipped**，439 文件通过、4 跳过；在最终产品及 Milkdown 补丁安装后执行 |
| Web / react-text | **68 / 2 passed**；两批依赖更新后实际 Nx target 执行，之后仅增加 Milkdown vendor 补丁与测试 |
| 类型 | Drawnix、Web、E2E 通过；最终新增测试后 E2E 再检查通过 |
| lint | 变更 Drawnix 文件 **0 errors / 76 warnings**，真实生成 Nx 项目图，没有静默跳过边界规则 |
| 构建 | 同树按 Web→SW 顺序通过；回滚包独立类型、迁移 11/11 和 Web→SW 均通过 |
| 浏览器真实存储 | Chrome / Firefox / WebKit **各 8/8**；含 200 图、5 次 current/current/previous/current/current 导航，逐字节验证；此轮未再访问外部公开价格站 |
| 素材 UI | 三浏览器 **各 1/1**；每轮 12 图，当前→刷新→回滚→升级四次访问，完整字节、历史元数据及实际显示均验证 |
| 编辑器 / Excel UI | 最终集成产物三浏览器 **各 4/4**；粘贴、撤销、保存重开、表格公式、嵌图导入、模板下载重导入 |
| Milkdown 独立复核 | 三浏览器各完整 4 项及表格重复 3 次，共 **21 次通过**；没有豁免 console/pageerror |
| 正式 UI 总体 | **Chrome / Firefox 31 项均已通过分批复验，WebKit 30/31**；唯一未通过项为 HTTPS 本地助手。不是声称一次完整运行全部通过 |
| 启动预算 | 画布 JS/CSS 依赖 3,037,029 bytes / gzip 886,954 bytes；预算 3,145,728 / 921,600，均通过，未提高阈值 |
| size-limit | 全部通过；Office Data 289.22 kB / 300 kB，编辑器入口 353.21 kB / 870 kB |

完整首次 HTTPS UI 记录：Chrome 29 通过、2 项因临时自签证书无法注册 SW 失败；Firefox 31/31；WebKit 26 通过、5 失败。失败分类与补验记录如下：

- Chrome 的 SW 两项在标准受信任的本机 loopback HTTP 来源补验通过。未安装系统证书或关闭全局证书校验；没有宣称真实生产 TLS 已验收。
- WebKit 旧素材用例在产品运行前，临时/private context 的原生 IDB Blob 写入即失败。改成可销毁的独立 persistent profile，原始期望字节保存在 Node，真实 Cache 或 IDB 回退逐字节比较，三浏览器四次访问通过；不是跳过迁移。
- WebKit 的 `indexedDB.databases()` 返回已 abort 的 version 0 占位。原生最小操作在空白页同样复现；真正首次创建仍 oldVersion 0。断言检查已提交库，并保留首次建库、写入和读回；三浏览器通过。没有为消除名称删除数据库。
- WebKit 的 SW 请求会绕过 page.route，原公共报价 GET 返回 404，外部反馈二维码返回 504。验收 HTTP 服务提供同样的只读价格 fixture，生命周期测试用真实 Cache 中的一张合成 PNG 替代外部二维码依赖；产品生命周期、等待用户确认和草稿 ID 断言均保留。
- WebKit 缓存升级用例原本只等 serviceWorker.ready，旧服务仍 activating 时就导航。移除二维码 seed 仍失败；保留 seed、明确等待旧版本 fully activated 后完整更新用例 4.4 秒通过。补齐前置条件后三浏览器“只读查库/首次安装/确认升级”各 3/3；未发送额外 skip/commit/claim，不修改产品逻辑。最初失败和阶段耗时保留。
- 本地助手的 mixed-content 失败仍未关闭，见后文。

console gate 有一个声明“预期失败”的反例，用于证明未豁免错误会阻止测试通过。不能把该图标当成产品仍失败，也不能把其他错误加入豁免冒充通过。

历史 WebKit 的 `editorView context missing` / `DeferredFeatures undefined` 在独立表格重复和最终依赖 UI 中未再复现，未证明它们已由表格补丁修复。失败记录保留，后续观察不能当作当前已定位修复。

## 授权测试机联调

候选容器只读挂载 `candidate-20270102-release6`，web 链接原子切换到 `web-c86e5370`。容器内存 256 MiB、CPU 1；只允许公开价格、鉴权模型目录和报价 POST，其他 API/生成入口返回 405。该地址用于界面/报价验收，不提供完整生成服务。

| 验证 | 实际结果 |
| --- | --- |
| 最终浏览器报价 UI | Chrome / Firefox / WebKit 各通过：一次→两次→刷新仍两次→展开网关报价；实际 Bearer、模型、数量和金额均核对 |
| 金额 | GPT 1K 一次 14,286 quota、约 ¥0.02；两次 28,572、约 ¥0.04；界面与真实响应一致 |
| 网关图片/视频参数 | 默认分组图片及 Wan 视频时长/分辨率报价通过；无凭据 401；不做生成调用 |
| 分组与选路 | 三分组 12 组合：9 可用、3 model_unavailable，与相应鉴权 `/v1/models` 完全一致；Cache-Control 为 no-store |
| 账本 | 最终 UI 前后逐行逐列相同：用户余额/请求数、QA token 额度、日志数量/额度、任务数量/额度、全部渠道用量；42 行规范化摘要一致 |
| 临时 token | 分组验证临时 token 422–425 已删除；原有 token 未修改 |
| HTTP 产物 | 首页、index、sw、version 实际内容 hash 与本地一致；首页 no-store、SW no-cache、nosniff 均验证 |
| 凭据边界 | 报价脚本禁止外域、生成 POST 和全部重定向；GET/POST 断连与格式错误用假令牌复验，日志无凭据；最终 UI 无网络转发异常或 pageerror |

LAN 443 没有服务，所以候选是 HTTP 3224。这证明测试机反代/报价和界面行为，不证明最终域名的受信任 TLS、CSP、cookie、生产流量或线上 SW 行为。未创建付费模型任务；不能把本轮报价对账当作真实生成扣费对账。

## 依赖与剩余风险

已更新 ProseMirror、官方固定 SheetJS 0.20.3 归档、XML、lodash，以及 Axios、PostCSS、Browserslist、Vue 等兼容维护；官方归档完整性和锁引用独立复核通过，SheetJS integrity 保留。5 importers、143 有效 specifier、1613 snapshots、21 条父范围已核对。

生产依赖审计从 **4 low / 9 moderate / 21 high** 降到 **3 low / 2 moderate / 2 high**，没有清零：

| 剩余项 | 当前证据与限制 |
| --- | --- |
| image-size 两条 high | pptxgenjs 的 Node 图片路径；browser map 为 false，最终实际 bundle 没有该模块。修复 2.x 超出父包 ^1.2.1；没有强行覆盖。不代表 Node 使用方式安全 |
| uuid moderate | 当前 Mermaid v5 仅传字符串与 namespace，没有传公告涉及的输出 buffer。父范围实际允许 11.1.1；早期报告“必超父范围”不准确，以本报告和最终独立复核为准。后续兼容更新仍需回归 |
| semver moderate；Babel/diff low | 当前浏览器产物未打入，工具链风险仍保留，不称已修复 |
| KaTeX low | 已有原型污染/可控 options prototype 等触发前提；本轮没有据未复现宣称绝无风险 |

Excel/PPTX 28 项单测通过、1 项缺外部九图工作簿而跳过；SheetJS 新旧 XLS/XLSX 双向 8 组合通过。浏览器粘贴采用 ClipboardEvent 进入真实编辑器解析器，未覆盖操作系统剪贴板权限或真实输入法。

## 未关闭的上线条件

| 项目 | 当前结论 |
| --- | --- |
| WebKit HTTPS→本地 HTTP 助手 | **功能验收阻塞**：到 127.0.0.1/localhost 的请求发出前被 mixed-content 阻止；Chrome/Firefox同条件通过。换 localhost 无效，未放宽 CORS 或伪造 HTTPS 兼容 |
| 原生 Safari | 本机存在 Safari 27.2，但用户明确暂不启用自动化；未验证、未更改偏好 |
| 手机真机 | 用户明确暂无设备；已有手机视口覆盖不能替代触控、软键盘、输入法和后台恢复 |
| 真实生成与扣费 | 当前版本未提交付费生成；需要独立授权的额度、供应商与账本验收，不能沿用历史其他版本的结果 |
| 生产环境 | 未执行生产部署；最终受信任 TLS/反代/CSP及生产回滚仍需目标环境确认 |
| 大型实际历史库 | 200 图和合成库测试已有证据，巨型视频、实际用户损坏历史和长期压力未覆盖 |

若必须支持受 mixed-content 限制的 Safari/WebKit 本地助手，需要另行比较受信任 HTTPS 桥与原生扩展的安装、证书轮换、分发和维护成本，按 OpenSpec 明确方案后实施。本轮没有擅自缩减支持范围、安装信任证书或改变安全协议。

## 复现、交付与回滚

1. 在干净基线上应用交付目录中的 integration.patch，或检出集成分支。不要覆盖原工作区的 174 条未提交改动。
2. 用锁文件安装依赖，保留 patchedDependencies 和 patches 目录。不要移除 SheetJS 固定 integrity。
3. 在 `apps/web` 运行 `../../node_modules/.bin/vite build`，完成后再运行同路径 `vite build -c vite.sw.config.ts`。这次使用 `pnpm exec` 从子目录调用曾被解析到根目录，错误调用日志另存，不计为构建成功。
4. `DIRECTOR_PRODUCTION=1 DIRECTOR_BROWSER=<chrome|firefox|webkit> DIRECTOR_ROLLBACK_DIST=<回滚树>/dist/apps/web pnpm exec playwright test --config apps/web-e2e/playwright.director.config.ts`；HTTPS 额外设置 DIRECTOR_HTTPS 及 ACCEPTANCE_TLS_KEY/CERT。Chrome 自签证书不适合验证 SW 注册。
5. 两版本分别用 `scripts/build-storage-acceptance.mjs` 构建 harness，再以 ACCEPTANCE_BROWSER 与临时 TLS 路径执行 `scripts/verify-storage-acceptance.cjs`。服务、persistent profile 和临时证书仅用于测试。
6. 真实站报价脚本要求显式 TEST_SITE_ORIGIN、TEST_SITE_CREDENTIAL_FILE、TEST_SITE_BROWSER。凭据只放权限 0600 的本地临时文件，不放 git、报告或命令行值，不启用 trace。
7. 回滚必须使用 `0de93caa` 对应的热修复包；保留 IndexedDB、Cache Storage 和用户设置，不以清空数据作为回滚步骤。

最新测试修正提交：`8b125e1a`。当前证据：[final/manifest.json](2027-01-02-integration-evidence/final/manifest.json)。同目录保留通过、失败、对照及独立复核。上一级是历史 release5 证据，不代表当前产品版本。

工作树：`/Users/sdy09/Documents/ChatGPT/opentu1-integration-20270102` 与 `/Users/sdy09/Documents/ChatGPT/opentu1-rollback-baseline-20270102`。服务端只读对账使用授权测试机既有隔离 MySQL/Redis；没有访问生产库。独立审查没有另起数据库容器。

清理已完成：本地测试凭据文件、临时 TLS 私钥已删除；测试服务与 SSH 会话关闭，隔离候选站保留供查看。服务器原有 QA 凭据和既有 MySQL/Redis 实例未删除。
