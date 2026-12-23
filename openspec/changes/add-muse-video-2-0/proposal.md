# Change: 接入 Muse Video 2.0 前端视频生成契约

## Why

`opentu1` 当前没有 `muse-video-2.0` 的静态模型契约。虽然已有 Tuzi 统一异步视频任务、轮询、下载和运行时模型发现能力，但只依赖运行时发现会让参数面板、参考素材转换和旧配置兼容退回通用默认值，无法覆盖 Muse 2.0 的完整请求协议。

## What Changes

- 增加 `muse-video-2.0` 的静态模型目录、视频参数和模型类型识别。
- 复用统一 `/v1/videos` 异步任务生命周期，提交 JSON 请求并保留任务恢复、轮询、下载和错误处理。
- 按已同步到 `tuzi-api dev` 的契约支持 4–30 秒、`16:9/9:16/4:3/3:4/1:1/21:9`、720p。
- 支持参考图片、参考视频、参考音频和已完成 Muse 2.0 任务续接；校验数量、字段、同渠道任务 ID 和互斥输入。
- 增加请求构造、参数校验、模型路由和结果恢复回归测试，并补充用户可见的模型说明。
- 不修改数据库结构、不写入供应商密钥、不改变其他视频模型的请求协议。

## Impact

- Affected specs: `tuzi-video-inputs`, `provider-routing`
- Affected code: `constants/model-config.ts`, `constants/video-model-config.ts`, `constants/tuzi-video-models.ts`, `types/video.types.ts`, `services/tuzi-video-request.ts`, `services/media-api/video-api.ts`, related tests and docs
- External dependency: Tuzi API `POST /v1/videos`, `GET /v1/videos/{task_id}`, `/content`
