## 1. 合同与确认
- [x] 1.1 检查工作区与现有 Tuzi 视频配置、请求、工作流、素材入口和规范。
- [x] 1.2 核对在线模型目录及 HappyWan 专属调用指南，记录源与计费差异。
- [x] 1.3 用户确认本接入提案。

## 2. 实施
- [x] 2.1 添加两个型号的专属配置、归类、短代码、参数、绑定及偏好隔离。
- [x] 2.2 实现 HappyWan 原生请求、素材格式/数量/时长与动作组合校验。
- [x] 2.3 接通输入栏自动参考、音频素材、MCP/任务校验及主线程/共享提交。
- [x] 2.4 验证 mov、返回尾帧元数据及已有查询/缓存/结果恢复。

## 3. 验收
- [x] 3.1 本地成功/失败/边界、实际请求正文与旧模型回归。
- [x] 3.2 类型、lint、构建及 OpenSpec 严格校验。
- [x] 3.3 更新既有 QA/DOC，区分本地验证与未执行页面/收费测试。

## 实施前验证

- OpenSpec 严格校验通过：`npx --yes @fission-ai/openspec validate add-happywan-video-models --strict`。
- 既有 Tuzi 请求、高级参数、工作流 3 文件 / 120 项基线测试通过；命令为 `NPM_TOKEN=dummy pnpm exec vitest run --config packages/drawnix/vite.config.ts packages/drawnix/src/services/tuzi-video-request.test.ts packages/drawnix/src/services/tuzi-video-advanced.test.ts packages/drawnix/src/components/ai-input-bar/__tests__/tuzi-video-workflow.test.ts`，日志 `/tmp/opentu-happywan-baseline.log`。
- 上述为实施前基线记录；后续实现及验收见下文。

## 最终本地验收（2026-12-09）

- 两型号专属合同、参数控件、输入栏音频及混合素材、已知时长传递、偏好隔离、MCP 和统一提交已完成。
- MOV、实际小数时长及尾帧地址贯穿生成、GET 恢复与任务结果存储；保存原始缓存图片，不走预览压缩。
- 最终 14 文件 415 项：414 通过，1 项 Seedance 旧偏好失败在 `3a13f069` 独立基线复现；没有跳过测试。新型号专项全部通过。
- drawnix/Web 类型、生产构建、OpenSpec 严格校验及差异检查通过。ESLint 5 个错误均由原文件基线复现，未扩大范围修复。
- 已更新 `docs/tuzi-video-model-parameters.md` 和 `docs/qa-tuzi-video-model-parameters.md`，完整命令、测试边界及基线证据见 QA。
- 未执行产品页面测试、收费生成、提交、推送或 PR；不声明真实渠道结果已验证。

## 用户追加页面与真实抽测

- 2026-12-09 用户要求启动并缩短秒数，已启动 localhost:7204，两个型号各 1 次 2 秒/480P，均 completed、缓存与结果持久化。
- happywan MP4 为 H.264，浏览器可播放；happywan-prime MOV 为 ProRes 4444，macOS 原生可解码但浏览器不支持预览。未为此重复收费生成。
- 具体请求、任务 ID、实际文件时长/尺寸、刷新验证、计费查询边界已补充到既有 QA/DOC；没有产品代码改动或 Git 提交。

## PR 前收尾

- 用户追加“提交 PR”授权；实现已提交为 `e1e5d32b`，目标为 `ljquan/opentu:develop`。
- 显式 fetch/merge 后上游为 `3a13f069`，无冲突。最终回归 414 通过、1 个已验证的原有失败；类型、构建、OpenSpec 和差异检查通过，lint 基线不变。
- QA 已补充实际供应商账单核验、真实截图及未修复价格展示问题；PR 按草稿发布，不合并或部署。
