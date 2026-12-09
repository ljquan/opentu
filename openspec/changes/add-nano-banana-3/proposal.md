# 接入 Gemini Nano Banana 3

## Why

在 OpenTu 画布上选择兔子 API 的 `gemini-nano-banana-3`，可以用提示词生成图片，也可以用已有图片作参考进行编辑。现有 Gemini 图片模型的请求链最高支持 4K，无法完整传递这个模型的 8K 选项。

## What Changes

- 在图片模型选择器中加入 Nano Banana 3，保存和重新打开任务时保留精确模型 ID。
- 默认分辨率为 1K，支持 2K、4K 和 8K。比例可选自动或 Google 列出的 14 种固定比例。选自动时由模型决定比例，编辑时也可按参考图构图。
- 兔子通道使用同一个 Gemini `generateContent` 接口完成生成和单轮编辑。按用户顺序发送最多 14 张参考图，超出时在发送前提示。
- 本次覆盖单轮画布生图。多轮编辑、视频输入、蒙版、分层 SVG 和自定义像素尺寸可分别立项。8K 仅为该模型开放，原有模型默认值和参数选项保持兼容。

## Impact

涉及图片模型目录、运行时发现、通道路由和 Gemini 图片请求的分辨率传递。沿用已配置的兔子凭据与现有输出解析，不增加依赖或迁移数据。

## 验收和证据

用模拟 HTTP 响应跑通文生图与参考图编辑，检查最终路径、请求体和返回图片。重点验证自动比例省略、显式比例、8K 传递、参考图顺序、超过 14 张时零提交，以及已有模型的回归。真实供应商出图属于单独的计费验证。

兔子公开模型目录确认了模型 ID、Gemini 接口、四档分辨率及 14 张参考图。Google 模型页列出了固定比例和采样参数限制。[兔子模型目录](https://api.tu-zi.com/api/pricing/models?search=gemini-nano-banana-3&page_size=1) · [Google 模型文档](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3)
