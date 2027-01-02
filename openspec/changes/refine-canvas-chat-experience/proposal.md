# Change: 统一画布节点与创作侧栏体验

## Why

当前侧栏存在多套水平边距：消息列表、最大化输入区与独立草稿区不共用内容列。创作结果和当前画板草稿混在常驻面板中；长会话标题、引擎栏和两行模式标题挤占内容。用户提供即梦侧栏截图并指定同时设计节点外观、连线及快捷操作。

## What Changes

- 将侧栏整理为标题、单一消息滚动区、任务摘要、输入区；模式与引擎在输入区统一入口呈现。
- 统一普通侧栏、拖宽和最大化的内容边界，按用户最新要求统一为创作会话入口，保留历史会话、模型路由、本地 Codex 和生成确认能力。
- 为图片/视频生成草稿和媒体结果定义统一标题、状态、选中态和上下文操作；沿用现有 Plait 元素与生成生命周期。
- 区分生成输入线、历史来源线与普通连线；选中目标时强调直接关联。
- 节点拖动、缩放、连线及选中反馈的流畅度与界面改版同步验收，采集前后性能证据。
- 首期不新增相机、配色、时间线或自动执行工作流。它们为后续独立能力，不以装饰节点代替真实效果。

## Status

用户已批准方案并明确“可以，开始实现吧”。在独立工作目录实施，保留原工作目录。

## Impact

- Affected specs: chat-drawer, canvas-generation-inputs。
- Affected code: ChatDrawer、ChatMessagesArea、EnhancedChatInput、DirectorDrafts、WorkflowMessageBubble；with-generation-node、generation-node-actions、canvas-association。
- 首期目标为零新增持久字段。若实现需要新字段，先补设计、历史补齐、导入导出与新旧版本兼容，再进入 PR。
- 不改变模型请求与计费授权，不替换画布引擎，不迁移已有节点类型。
