# 扩展 Nano Banana 3 画布参数

## Why

OpenTu 已支持 `gemini-nano-banana-3` 的单轮生成、参考图编辑、14 种固定比例与 1K 至 8K 分辨率。现有画布把用户选择的分辨率传给原生 Gemini 接口，但没有传背景、放大、思考级别或联网搜索。图层响应还经过文本拼接和正则提取，混合图片链接与内联图片时可能改变图层顺序。

## What Changes

| 画布操作 | 接口行为与验收 |
| --- | --- |
| 选择自动、透明或不透明背景 | 将显式选择写入 `generationConfig.imageConfig.background`。普通旧任务仍使用原来的请求和默认 1K。 |
| 放大一张图 | 发送 `task: "UPSCALE"` 和目标 2K、4K 或 8K，沿用原图比例，允许空提示词。对 AI Gateway 的 8K 放大校验原图至少达到 2K 档。 |
| 调整思考、选择搜索范围 | AI Gateway 按其文档支持 `MINIMAL/MEDIUM/HIGH` 和网页、图片、网页加图片搜索。思考级别写在 `generationConfig.thinkingConfig`，搜索写在请求顶层的 `tools`。Tuzi 的公开模型文档未明确列出这两项，为其开放需要对应渠道的支持证据。 |
| 将图片拆成可组合的图层 | AI Gateway 用原图和提示词拆层。按响应中图片部分的顺序回填背景和前景，保留各自的格式和透明度。一次响应里的多层属于同一任务。 |
| 用视频或 PDF 作参考 | AI Gateway 原生接口接收内联文件，允许按视频指定起止时间和帧率。图片、视频、PDF 合计最多 14 项；视频和 PDF 解码后合计最多 50 MB。Tuzi 模型目录列出视频输入，PDF 和视频片段参数按各渠道证据开放。 |
| 使用 Tuzi 专属编辑能力 | Tuzi 原生接口可提交 `task: "SVG_LAYERING"` 并交付 SVG；蒙版编辑通过已有画布蒙版输入分别标记 `BASE_IMAGE` 和 `MASK`。AI Gateway 文档对这两种请求明确返回 400。 |

适配沿用所选模型和分组的原生 `generateContent` 单轮出图入口，覆盖画布、队列和重试。媒体草稿复用现有本地缓存，凭据沿用供应商配置。供应商异步接口和另一个型号 `gemini-nano-banana-3-chat` 属于独立协议。

## Impact

涉及模型参数目录、画布输入和参数菜单、图片工作流及任务参数、Gemini 原生请求与结果解析、现有图片和 SVG 结果处理。仅对精确模型启用新行为。现有 `add-nano-banana-3` 的 1K 默认、比例自动、已有分组与 Nano Banana 2.1 的独立设置继续作为回归基线。

首先验证参数序列化和失败零提交，再验证素材输入、多结果及刷新重试。使用本地模拟 HTTP 回执检查现有入口；真实出图、分组容量和账单需要独立的线上验证。

依据：[AI Gateway 产品协议](https://api-docs.djkm51oeei.workers.dev/nano-banana#nano-banana-3gemini-nano-banana-3) · [Tuzi 原生 Gemini 接口](https://api.tu-zi.com/docs/api/gemini.md) · [Tuzi 模型目录](https://api.tu-zi.com/api/pricing/models?search=gemini-nano-banana-3)
