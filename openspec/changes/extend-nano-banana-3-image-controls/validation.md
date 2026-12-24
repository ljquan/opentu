# Nano Banana 3 验收记录

## 大响应接收修复

Nano Banana 3 的非流式原生 `generateContent` 请求使用 256 MiB 成功响应上限，避免 8K 图片或多图层内联数据超过通用 64 MiB 上限而被客户端丢弃。其他模型仍采用原默认上限，错误响应仍限制为 1 MiB；声明长度及实际流字节继续分别检查，超限取消读取，原有超时和取消逻辑保留。

新增的 `maxSuccessResponseBytes` 仅为可选的内存请求选项，不写入供应商请求体、数据库、任务记录或用户配置；未设置的旧调用继续使用 64 MiB，无需迁移或历史数据补齐。

本地验证：`provider-routing.test.ts` 和 `apiCalls.test.ts` 共 185 项测试通过，Drawnix 与 Web 类型检查通过，`git diff --check` 通过。新增回归覆盖实际 65 MiB 内联数据在有、无 `Content-Length` 时的完整读取、256 MiB 声明超限、流式实际超限取消、无效上限回退到默认保护、错误响应保留 1 MiB、Nano Banana 2.1 不获得新上限，以及 Tuzi / AI Gateway 同时传递 8K 与透明背景参数。

真实链路验收：2026-12-24 通过项目 `generateImageDirect()` 与正式 provider transport 向 Tuzi 原生 `generateContent` 提交一次 Nano Banana 3 请求，设置 `imageSize: 8K`、`background: TRANSPARENT`。HTTP 200；约 91.7 秒收到响应头，约 102.8 秒完成解码。响应体为 121,950,427 字节（116.30 MiB），超过修复前的 64 MiB 默认限制，应用读取器成功完整接收；仅发出 1 次 POST。返回 PNG 为 8192×8192 RGBA，文件 91,462,493 字节；alpha 范围 0–255，其中 45,903,611 个像素完全透明、2,406,268 个像素半透明、18,798,985 个像素不透明。四角采样区域均包含完全透明像素；棋盘格预览显示完整红狐主体和透明背景。此次真实结果验证了 8K 请求参数、超过 64 MiB 的响应读取、输出分辨率及 PNG alpha。仍有 256 MiB 成功响应硬上限，超过该值的响应仍会失败；较大响应也会增加浏览器内存占用。

## 原功能验收

2026-12-15 在 macOS 本地验证，提交 PR 时的基线为 `485876c1`。使用锁文件依赖、Vitest、jsdom 和隔离的真实浏览器会话。模拟请求检查原生 JSON；另向 Tuzi `default` 分组做了 1 次实际透明背景生成。

| 验收项 | 实际结果 |
| --- | --- |
| 路由与旧任务 | 两个 AI Gateway 域名和 Tuzi 的已配置分组均通过原生绑定测试。旧发现记录可以在原分组解析为原生请求。扩展任务的分组缺失时在 POST 前失败。普通请求仍为 1K，自动比例省略，2.1 保留原来的思考设置。 |
| 原生参数 | 验证背景、三种搜索范围、原生思考配置与放大。两渠道的空提示放大只传原图与目标档位。AI Gateway 的全景 2K 原图通过 8K 放大预检，对应 1K 原图被拦截。 |
| 文件与重试 | 视频与 PDF 以原始 MIME 和 Base64 字节提交，视频片段配置跟随对应 part。画布视频与已有附件混排时保留顺序。参数只保存缓存引用，重试再次读取文件。测试覆盖缺失缓存、缓存写入失败、超过 14 项、超过 50 MB、无效时间和不支持的渠道组合。 |
| 图层与蒙版 | 混合链接和内联结果保留顺序与 JPEG/PNG 类型。文字链接、音频和思考图片被排除。画布有替换目标时，多张结果作为独立图片插入。Tuzi 蒙版保留底图与蒙版角色；SVG 文本经过项目已有的 SVG 校验，带脚本或缺少成品的回包触发错误。 |
| 自动化 | 13 个文件中的 38 个 Nano Banana 3 专项用例通过。另一次运行完整执行了 15 个相关文件，597 个用例全部通过。两次统计有重叠。 |
| 静态检查与构建 | Drawnix、Web 生产类型检查通过，Web、Service Worker、用户手册构建通过。测试工程全量类型检查仍报告 439 条诊断，与基线逐项核对未见本次新增。OpenSpec 严格校验和 Git 差异空白检查通过。 |

## 参考视频入口

画布和对话抽屉的参考文件入口位于提示词上方。组件回归覆盖参数菜单移除该控件、已存视频回显、文件选择、移除、片段设置和缓存写入失败。对话抽屉提交测试确认附件引用随提示词传递。提交前 60 项相关测试通过。同步至 `develop` 的 `485876c1` 后，16 个测试文件的 607 项回归、Drawnix 与 Web 类型检查、Web 生产构建及 OpenSpec 严格校验均通过。

截图来自功能分支的本地生产构建。在隔离浏览器中选择 Tuzi 的 Nano Banana 3 并添加本地 WebM 后，文件名、移除按钮和添加入口显示在提示词上方。此次截图未调用供应商生成接口。

![Nano Banana 3 画布输入框中已添加的参考视频](../../../docs/assets/nano-banana-3/reference-video-input.png)

## 调整参考视频入口前的画布参数菜单

截图来自功能分支的生产构建，画布选择了 AI Gateway 的 Nano Banana 3，并将背景设为透明。

![Nano Banana 3 的操作、背景、思考、搜索和文件参考参数](../../../docs/assets/nano-banana-3/native-controls.png)

## 真实透明背景请求

实际在本地画布向 `https://api.tu-zi.com/v1beta/models/gemini-nano-banana-3:generateContent` 提交一次，模型 `gemini-nano-banana-3`，分组 `default`，`imageSize: 1K`，`background: TRANSPARENT`。提示词要求单个橙子和绿叶，主体之外完全透明。接口 HTTP 200，OpenTu 任务状态 `completed` 且 `insertedToCanvas=true`。

返回 PNG 与画布缓存文件 SHA-256 均为 `f0a6e0399b2507056bc4e033e9046f8f1101c8d903817c90e4a77732695b03ee`。图像尺寸 1024×1024，RGBA alpha 范围 0–255，639645 个像素 alpha=0，7837 个像素为半透明，其余像素不透明。Tuzi 消费日志记录 1 张输出，费用 `$0.171428`，请求到回包耗时 16.1 秒。

同一 Tuzi 消费日志也将该请求标记为 `response_conversion_failed` 和 `res_img_format=no_image`，但客户端收到 PNG 并成功插入画布。画布缓存与响应文件的哈希和像素检查记录了实际交付结果。

## 复核命令

从仓库根目录执行。在已安装依赖的 macOS 环境下，测试运行使用 `NODE_OPTIONS=--no-experimental-webstorage`。

```sh
pnpm exec vitest run --config packages/drawnix/vite.config.ts \
  packages/drawnix/src/{utils/gemini-api/{apiCalls,services},services/__tests__/{provider-routing,default-image-adapter,ai-generation-preferences-service,task-queue-service-image-retry},utils/__tests__/{ai-input-parser,runtime-model-discovery},mcp/tools/{generation-context-queue,__tests__/image-generation},hooks/__tests__/useAutoInsertToCanvas,constants/__tests__/model-config}.test.ts \
  packages/drawnix/src/components/ai-input-bar/BananaMediaInput.test.tsx \
  -t 'Nano Banana 3|gemini-nano-banana-3'
pnpm exec tsc --noEmit -p packages/drawnix/tsconfig.lib.json
pnpm exec tsc --noEmit -p apps/web/tsconfig.app.json
pnpm exec vite build --config apps/web/vite.config.ts
pnpm exec vite build --config apps/web/vite.sw.config.ts
pnpm manual:build
npx --offline --yes @fission-ai/openspec validate extend-nano-banana-3-image-controls --strict
```

另一次 Tuzi 空提示放大实测提交了 1 张 1024×1024 PNG，消费日志记录上游生成了 1 张 2048×2048 JPEG。本地测试脚本当时遗漏了带查询参数的响应，未能核实该次画布回填。

在隔离的浏览器会话中，刷新后曾回到默认分组并显示 1K；重新选择原测试分组恢复了已保存的 2K 放大设置。多分组刷新后的自动选择仍有这一已知限制。AI Gateway 的扩展能力、Tuzi 蒙版和 SVG 分层只做了模拟验证。线上部署状态未验证。[图片生成使用说明](../../../docs/user-manual/content/ai-generation/image-generation.mdx)
