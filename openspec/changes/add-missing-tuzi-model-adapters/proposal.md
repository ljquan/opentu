# Change: 补齐 Tuzi Seedance 2.6 与 Muse Image 2.0 适配

## Why

Tuzi 模型目录已发布 `doubao-seedance-2-6-261215`、`doubao-seedance-2-6-flash-261215` 和 `muse-image-2.0`。当前 OpenTu 对前两个型号只能发现为通用视频且不能识别 Seedance 2 JSON 能力；Muse Image 2.0 没有静态模型条目，且发现的 `edit` 端点不会生成可选编辑 binding。用户从视频生成面板或画布选择这些型号时，缺少明确的型号参数及端点能力。

## What Changes

- 将两个 Seedance 2.6 型号加入明确的 Seedance 2 JSON 型号识别、静态目录与视频选项，保留精确上游型号 ID。
- 复用既有 Seedance 2 内容请求、任务轮询和内容恢复适配；参数默认及边界以 2.6 专属快速上手元数据核实后再冻结。
- 将 Muse Image 2.0 加入静态图片目录和运行时模型恢复逻辑，避免错误分类为文本。
- 为 Muse Image 2.0 提供 `/images/generations` 与 `/images/edits` 路由；仅在现有普通图片编辑调用能够使用 multipart `image` / `mask` 并正确消费 `openai.image.data` 时复用，验证失败则不启用编辑 binding。
- 增加请求 schema、参数、发现与端点 binding 测试；无数据库字段变更。
- 暂不覆盖 Seedance draft、draft 转正式及 2.5 专有参考视频编辑；也不更改计费目录。

## Impact

- Affected specs: `provider-routing`, `image-generation`, `tuzi-video-inputs`
- Affected code: Seedance 型号及能力识别、模型排序和视频参数配置、视频请求适配、Muse Image 目录与运行时发现、图片 generation/edit binding、相关自动化测试。
- External dependencies: Tuzi `POST /v1/videos`, `GET /v1/videos/{task_id}`, `/content`, `POST /v1/images/generations`, `POST /v1/images/edits`。

## 验收状态

Tuzi 的 quickstart 展示 1–30 秒，但真实请求确认最小时长为 4 秒；标准版按保守范围开放 720p/1080p，Flash 开放 480p/720p/1080p。两型号默认仍为 8 秒。真实错误显示 2.6 不支持静音，必须发送 `generate_audio: true`；隐藏音频开关，拒绝静音及尾帧请求。

标准版和 Flash 均已完成直连接口生成、下载与完整音视频解码。Flash 另在画布提交一次，已验证自动回填、预览、刷新后任务恢复和播放至末帧。

Muse Image 2.0 在 OpenTu 画布实测文生图一次，12 秒生成 1 张 1152×2048 图片。已验证自动回填、预览及刷新后图片与任务恢复。图片编辑和蒙版仅做了模拟测试。
