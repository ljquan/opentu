## ADDED Requirements

### Requirement: Kling 4.5 Preview 视频输入
系统 SHALL 在视频模型选择、工作流、批量、MCP 与执行器中使用 kling-4.5-preview 的统一视频 JSON 协议，保留其他模型行为。

#### Scenario: 生成样片或正片
- **WHEN** 用户提供提示词，可选公网首帧或首尾帧
- **THEN** 系统向 /v1/videos 提交 4–45 整秒（默认 5）、六种支持比例之一（默认 16:9），样片为 480p，正片为 1080p
- **AND** 结构化 content 与顶层提示词及帧互斥，缺少首帧的尾帧、非法图片地址、时长或分辨率组合在提交前报错

### Requirement: 样片升级与任务恢复
系统 SHALL 按服务端任务标识查询进度，保留可用的实际秒数、结果 URL 与转正期限。

#### Scenario: 用户主动转正
- **WHEN** 用户指定可升级的已完成样片并确认另计费的转正操作
- **THEN** 只提交 model、draft_task_id 和 resolution=1080p，独立跟踪新任务，保留原样片

#### Scenario: 恢复中断的查询
- **WHEN** 已获任务 ID 后查询中断
- **THEN** 使用原凭证和 ID 续查，不自动重新创建任务，失败时保留服务端错误
- **AND** 旧任务缺少新字段时仍可读取
