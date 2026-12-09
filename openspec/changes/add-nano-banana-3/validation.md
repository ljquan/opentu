# Nano Banana 3 本地验收

2026-12-09，在 macOS 上基于 `develop@1a9e958b` 验证。使用锁文件安装依赖。测试中的供应商返回值为模拟数据。

| 验收项 | 结果 |
| --- | --- |
| 模型与路由 | 画布目录包含精确图片模型 ID，兔子配置解析为原生 Gemini 图片绑定。旧目录里的文本分类可修正，2.1 的分辨率及 Thinking 选项通过回归。 |
| 文生图与编辑 | 从请求构造到传输层核对实际序列化的 POST 路径、Bearer 鉴权方式及请求体。自动比例省略，1K、2K、4K、8K 正确传递。编辑保留两张参考图的顺序。提取返回的成品图片，跳过 thought 图片。 |
| 边界与恢复 | 超过 14 张或无效分辨率在提交前报错。异步和队列入口保留自动及极端比例；供应商偏好和任务重试保留 8K、模型和参考图。 |
| 测试 | Nano Banana 3 专项 14 项通过。11 个相关测试文件共 591 项，其中 568 项通过，23 项失败。相同失败逐项在基线重现，22 项涉及旧输入语法，1 项涉及 Seedance 2.5 偏好。 |
| 静态检查和构建 | Drawnix 生产类型检查、Web 与 Service Worker 构建、首屏资源预算、用户手册构建、OpenSpec 严格校验和 Git 空白检查均通过。Drawnix 测试工程类型检查存在 438 条既有诊断，与基线一致。 |

复查专项时，在 `packages/drawnix` 下执行：

```sh
NODE_OPTIONS=--no-experimental-webstorage pnpm exec vitest run --config vitest.config.ts \
  src/constants/__tests__/model-config.test.ts src/services/__tests__/provider-routing.test.ts \
  src/utils/__tests__/runtime-model-discovery.test.ts src/services/__tests__/default-image-adapter.test.ts \
  src/utils/gemini-api/{apiCalls,services}.test.ts src/mcp/tools/__tests__/image-generation.test.ts \
  src/utils/__tests__/ai-input-parser.test.ts src/services/__tests__/ai-generation-preferences-service.test.ts \
  src/services/__tests__/task-queue-service-image-retry.test.ts -t 'Nano Banana 3|gemini-nano-banana-3'
```

本次没有使用真实供应商密钥或提交计费生成。用户实际收到的图片尺寸、内容及费用需要真实出图验证。使用方式见[图片生成手册](../../../docs/user-manual/content/ai-generation/image-generation.mdx)。
