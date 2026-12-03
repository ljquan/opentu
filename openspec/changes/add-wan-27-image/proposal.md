# Change: 接入 Wan 2.7 图片模型

## Why
用户明确要求接入 wan2.7-image / wan2.7-image-pro 并授权真实测试。现有通用请求不能表达这两个模型的参考图和嵌套 parameters 协议。

## What Changes
- 新增两个精确模型的配置和专用适配器；复用图片任务、传输和结果展示链路。
- 文生图与参考图均使用 Tuzi /v1/images/generations；参考图使用 input.messages；参数集中到 parameters。
- 限制参考图数量、输出数量和 Pro 4K 适用范围；暴露尺寸、组图、思考、水印、seed 及高级 JSON 参数。
- 修正 Tuzi 已缓存的旧路由；补齐单测和使用用户授权令牌的真实生成/编辑验证。

## Impact
- Affected specs: image-generation, provider-routing
- No database migration or new persisted required fields. Existing download-button edits are retained.
- Authorization: user explicitly requested implementation and live testing on 2026-11-30.

## Alternatives
通用适配器改名接入代码少，但参考图格式错误且无法验证参数限制；专用适配器复用现有基础设施，维护成本为一份参数校验和测试，支持精确协议。采用专用适配器落实用户的接入要求。

## Approved guide completion
On 2026-11-30 the user additionally approved completing pixel-size UI, conditional controls, response-format selection and business-error validation, plus paid live verification of 2K, Pro 4K, landscape/portrait/custom sizes and sequential output. No new required persisted fields are introduced. Custom dimensions and response format use the existing parameter map.
