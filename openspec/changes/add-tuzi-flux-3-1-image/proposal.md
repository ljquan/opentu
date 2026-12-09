# 在兔子通道接入 FLUX 3.1 Image

## Why

用户希望直接在 OpenTu 画布使用兔子模型广场里的 `flux-3.1-image`。现有 Flux 3 专用适配器将模型名写为 `flux-3-image`，旧 Flux 任务适配器则将参考图拆成 `input_image`、`input_image_2` 等字段。只添加下拉选项不足以保证正确的模型和编辑请求。

## What Changes

- 在图片选择器增加精确 ID `flux-3.1-image`。使用已选兔子通道的地址与凭据，保存画板、恢复旧的模型目录或重试任务时保留图片类型和模型 ID。
- 在截图所示的 `default` 分组优先使用模型页列出的标准图片路由。文生图以 JSON 提交到 `POST /v1/images/generations`。有参考图的编辑以 multipart 提交到 `POST /v1/images/edits`，按输入顺序附加名为 `image` 的文件。多图上限以 BFL 的 10 张为界，并在 QA 中单独标明兔子实际已验证的张数。
- 画布可分别选择分辨率（自动、1K、2K、4K）和图片比例（自动及 15 个固定比例）。生成与编辑共用 `resolution` 和 `aspect_ratio`，自动项省略。此前以固定像素提交的任务重试时保留原 `size`。
- 复用已有的图片结果交付与画布数量机制。请求已提交后不会因响应格式异常而换端点重发。原有 Flux 3、Flux 2 和其他通道沿用原配置。

## 依据与范围

兔子的模型目录将此 ID 标为生图，列出一个可用分组 `default` 和五类端点。`openai-video` 在这里被标为异步图片。其原生接口文档用 Flux 2 举例，并提示使用“flux 原生”分组的密钥。对生成、编辑和原生提交路径发送不带凭据和提示词的空请求，三者均返回 HTTP 401 JSON；仅验证了鉴权响应。

兔子的 FLUX 生成示例包含 `aspect_ratio`、`output_format`、`safety_tolerance`，示例模型为 Kontext。请求选项取自与 BFL 3.1 的交集，图片格式为 JPEG/PNG，审核容忍度为 0–4。兔子的图片协议可请求 URL/Base64 返回，3.1 型号的目录明确声明编辑可上传 PNG 蒙版，透明区域用于编辑。编辑按兔子 multipart 约定传原文件。默认不额外指定格式、审核和返回方式。

尚无当前 default 渠道的逐值成片记录。BFL 的模式、额外分辨率预设、匹配首图、自定义宽高、联网和布局框在兔子 3.1 文档中缺少映射。所查本地中继的原生路由仅接受 `flux-3-image`。本次维持标准图片端点。

[兔子 FLUX 生成示例](https://tuzi-api.apifox.cn/343646935e0) · [兔子 FLUX 编辑示例](https://tuzi-api.apifox.cn/343646936e0)

[兔子模型广场](https://api.tu-zi.com/pricing?model=flux-3.1-image) · [生成接口](https://api.tu-zi.com/docs/api/reference-relay-image-generation) · [编辑接口](https://api.tu-zi.com/docs/api/reference-relay-image-edit) · [兔子原生接口文档](https://tuzi-api.apifox.cn/343646931e0) · [BFL 3.1 模型文档](https://docs.bfl.ml/flux_3_1/flux31_image_overview)

## Impact

涉及模型目录、运行时分类、图片绑定选择、生成与编辑请求及其测试。复用现有凭据、文件读取和图片响应解析；无存储结构或部署配置迁移。实现与既有 Nano Banana PR 独立。

## 验收

覆盖画布到任务队列的尺寸和参考图顺序、文生图与编辑的最终请求、URL/Base64 成片解析、缺图和超限等失败路径，以及旧 Flux 模型回归。本地模拟响应和真实供应商出图区分记录。若另行授权付费验证，先以自动尺寸各提交一次文生图和单参考图编辑，记录返回文件的格式、尺寸和编辑是否生效。
