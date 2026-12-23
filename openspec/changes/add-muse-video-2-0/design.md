## Context

上游 `tuzi-api` 已将 Muse Video 2.0 统一到异步视频接口。请求使用 JSON，模型固定为 `muse-video-2.0`，支持文本、图片/视频/音频参考和已完成任务续接；输出通过统一任务查询和内容下载接口获取。

## Goals / Non-Goals

- Goals: 让画布、AI 输入栏、MCP 视频工具和恢复任务共用同一 Muse 2.0 请求契约；阻止超出上游限制的请求；保持供应商模型引用和现有异步流程。
- Non-Goals: 不在前端实现供应商渠道选择、计费或任务路由；不绕过 `tuzi-api` 的同渠道任务校验；不为真实付费上游调用硬编码密钥。

## Decisions

- Decision: 将 Muse 2.0 作为 `TUZI_VIDEO_MODEL_CONFIGS` 中的静态模型，复用 Tuzi `/videos` binding 和任务生命周期。
- Decision: 在 `buildTuziVideoRequest` 中增加独立 Muse 2.0 JSON 构造器，避免把字段错误地转换成旧 Wan/Kling 结构。
- Decision: `video_media` 作为统一素材入口，按 `image`、`video`、`audio` 角色分别转换为 `reference_images`、`reference_videos`、`reference_audios`；任务续接使用显式 `previous_video` 参数。
- Decision: 参考视频/音频优先要求公网 URL；任务 ID 只接受上游返回的本站任务格式，不能从其他模型或站点复用。
- Decision: 保留运行时发现模型的能力，但静态契约优先，确保参数面板和默认值稳定。

## Risks / Trade-offs

- 真实供应商可能返回不同的异步状态或媒体 URL 形态 → 使用现有统一状态归一化，并增加字段兼容测试；真实上线前需要隔离供应商做最小出片验收。
- 画布附件可能是本地 Blob URL，而 Muse 2.0 要求公网或 data URL → 在请求构造阶段明确拒绝不可访问媒体并给出可见错误。
- 当前工作区有其他未提交聊天画布改动 → 只修改与 Muse 2.0 相关的文件，提交前检查差异，避免混入无关改动。

## Migration Plan

1. 发布前端代码并刷新模型目录。
2. 使用已配置的 Tuzi/ePhone 供应商做 4 秒文生最小请求。
3. 依次验证单图参考、视频/音频参考、续接、任务恢复和下载。
4. 核对失败请求不会重复创建任务，成功任务能回填画布。

## Open Questions

- 真实部署环境是否已经把 `tuzi-api` 的 Muse 2.0 端点和渠道配置发布到目标环境？
- 是否需要把 `reference_videos` / `reference_audios` 暴露为画布附件选择器，还是只允许 MCP/高级参数输入？
