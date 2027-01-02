# Opentu 发布依赖只读审查

审查仓库：`/Users/sdy09/Documents/ChatGPT/opentu1-integration-20270102`。审查快照 HEAD：`837fb948`。
证据：`/tmp/opentu-release-readiness-audit.json`（2027-01-02 14:04:48 +0800）、`dist/apps/web/stats.html`（2027-01-02 13:08:43 +0800）、提取后的 `/tmp/opentu-bundle-module-data.json`。

本次没有修改仓库、安装依赖、运行恶意载荷或读取凭据。父任务并行产生的改动不属于本审查。审计统计为 4 low / 9 moderate / 21 high / 0 critical；这不是 21 个已在本应用复现的浏览器漏洞。以下明确区分受影响版本、产物包含、输入可达和实际利用，最后一项均未执行验证。

## 发布前优先修复

| 包 | 证据与实际范围 | 建议最小目标 | 兼容性判断 |
|---|---|---|---|
| prosemirror-view 1.41.6 | Milkdown 知识库编辑器实际打包，244,773 rendered bytes；`MarkdownEditor/index.tsx` 使用 Crepe，未找到自定义粘贴净化。公告涉及富文本粘贴输入。 | 1.42.3 | `@milkdown/prose@7.18.0` 的 `^1.41.3` 允许；virtual-cursor peer 为 `^1.0.0`。新版本需要 prosemirror-model `^1.25.8`，安装后检查去重与一致性。 |
| xlsx 0.18.5 | 实际动态 chunk 889,425 rendered bytes；`batch-image-generation.tsx:1821-1834` 读取用户选择的 Excel 并直接调用 `XLSX.read`。两个 high 分别涉及原型污染与解析拒绝服务。 | 官方 0.20.3 固定 tarball | 公共 npm 的 xlsx 仍为 0.18.5，普通 update 无法解决。官方 CDN 固定 tarball 或 vendor 后锁定 integrity；跨 0.x minor，不能仅凭版本号认定无破坏。 |
| fast-xml-parser 5.10.1 | 实际浏览器模块 74,768 rendered bytes；`xlsx-embedded-images.ts:123` 和 `pptx-package-inspector.ts:626` 均调用 XMLValidator。Excel XML 的 5 MiB 限额、DTD 拒绝和 PPTX 包结构限制存在，但不能据此证明 CPU 风险消除。 | 5.12.1 | 当前是 drawnix 直接固定版本，需修改该 manifest 与 lock。官方公告列出 <=5.12.0 受影响、5.12.1 修复；5.10.1 的本地 validator 是旧 regex 实现，与公告描述的新 scanner 不同，未据此声称已复现该公告利用。 |
| lodash 4.17.21 / lodash-es 4.17.22 | CJS 实际仅打入 debounce/throttle 及工具；ES 的 template/pullAt 被 tree-shake。omit/unset 进入产物，但所查调用未发现外部可控 path，见下节。作为依赖卫生与原型防御一并更新。 | 两者 4.18.1 | **官方 maintainer 公告已更正：4.18.0 仍受 template 问题影响，audit 所列 >=4.18.0 不够。** 4.18.1 在原 ^4.17.21 范围内。 |

上述 npm 目标版本（SheetJS 除外）已经只读核对官方 registry 元数据，版本存在，dist.integrity 存在，未发现新增不兼容 Node engines 要求；这不替代安装、测试和浏览器验证。

最小实施范围建议：

1. 根 manifest 将 xlsx 固定至 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`；如果采用 vendor，记录官方来源与完整性校验。
2. `packages/drawnix/package.json` 的 fast-xml-parser 固定至 5.12.1。
3. pnpm workspace 对 prosemirror-view 1.42.3、lodash 4.18.1、lodash-es 4.18.1 做精确受控解析，保持现有 mermaid / dompurify 约束。不要顺便升级 Milkdown、Slate、TDesign major。
4. 重新生成 lock、检查 prosemirror-model 的新最小版本、重新审计并完成下面回归。

## Lodash 路径核查

- `lodash-es/omit.js` 实际进入 `assets/omit-CBUMjEAw.js`，1,261 rendered bytes。
- `lodash-es/unset.js` 实际进入 `assets/ToolboxDrawer-Bur0NeSY.js`，736 rendered bytes。
- `lodash-es/template.js` 存在模块元数据，但 `moduleParts: {}`，没有渲染到 chunk；不能把元数据出现等同运行时代码存在。
- TDesign Dropdown 调用 `omit(popupProps, "onVisibleChange")`；TabNav 调用 `omit(props, ["className", "style"])`，均是常量路径。
- unset 来自 TDesign FormItem / FormList / 初始值 hook，参数为表单 name / fullPath。本应用检索到的 FormItem 位于 CustomToolDialog，均未设置 name；FormItem 对 name 未定义会提前返回，未找到用户输入传播到危险 path 的证据。该结论限于当前检索与产物，不是全库不可能触达的证明。

## 其他浏览器依赖告警

| 包 | 当前产物与条件 | 建议 |
|---|---|---|
| KaTeX 0.16.27 | 609,757 rendered bytes。配置只设 strict: ignore，未主动开启 trust。公告为已有原型污染条件下绕过 trust；不能视为默认配置完全无风险，也未发现独立的原型污染入口链。 | 0.18.2 是公告修复目标，官方 registry 存在。但 Milkdown 范围 `^0.16.0` 不接受，属于超出父包范围的升级；单独验证公式渲染、CSS 和 Milkdown，避免强制覆盖后直接发布。 |
| uuid 9.0.1 | Mermaid ER 图打入 v5/v35 等约 6,345 bytes。所查 Mermaid `generateId` 仅传 value 与固定 namespace 两参，没有公告要求的输出 buf 参数。 | 不为消除 audit 直接 override 至 11.1.1。该变更跨 major，应随上游兼容更新处理。当前已检查调用不满足公告触发条件。 |
| fast-xml-parser stop-node low | 应用未配置 stopNodes；上文 validator moderate 则有真实入口。 | 更新 5.12.1 同时覆盖；不将这两条公告混为相同触发路径。 |

## 未进入当前静态浏览器产物的告警

以下包在本次 stats 的 module metadata 中未出现（不是仅 tree-shake）；不因此宣称 Node、开发服务器、构建机、SSR 或其他部署形态无风险。

| 包 / 当前版本 | 审计覆盖全部现有告警所需目标 | 路径与处理建议 |
|---|---|---|
| axios 1.20.0 / follow-redirects 1.16.0 | axios 1.22.0 / follow-redirects 1.16.2 | axios 是根直接依赖，但源码检索未发现实际 axios 调用，当前浏览器产物无两者。1.21.0 只覆盖其中 high，另一 moderate 要 1.22.0。官方 registry 的 axios 1.22.0 已依赖 follow-redirects ^1.16.2。 |
| postcss 8.5.6 | 8.5.23 | 生产审计链来自 Crepe → Vue → compiler-sfc；另有开发直接依赖。8.5.18 不能覆盖最新 incomplete-fix moderate。 |
| nanoid 3.3.11 | 3.3.18 | 旧版本来自 PostCSS；浏览器实际打入的是顶层 nanoid 5.1.16。只对旧 3.x 约束更新，不把 5.x 降级。 |
| source-map-js 1.2.1 | 1.2.2 | Vue compiler-core / PostCSS 的构建路径。 |
| browserslist 4.28.1 | 4.28.7 | jotai → Babel → helper-compilation-targets。 |
| baseline-browser-mapping 2.9.14 | 2.11.0 | 上述 Browserslist 链；4.28.7 仍声明 ^2.10.44，安装后检查实际锁定版本达到 2.11.0。 |
| Vue / @vue/server-renderer 3.5.27 | 统一 3.5.42 | SSR 包未进入浏览器。若更新，应保持 Vue 家族同补丁版本，避免只强覆 server-renderer。Milkdown 的 ^3.5.20 允许。 |
| image-size 1.2.1 | 2.0.3 | 来自 pptxgenjs 4.0.1；其 package.json 的 browser map 明确 image-size:false，实际产物无该包。直接强覆到 2.x 会跨父依赖 ^1.2.1 范围，当前不建议。 |
| @babel/core / semver / diff | 7.29.6 / 6.3.2 / 5.2.2 | 均未进入当前浏览器。作为构建依赖维护后续更新；不要把 semver 6.x 全局替换成 7.x。 |

这部分的版本目标来自已保存 audit，其中 axios、PostCSS、nanoid、source-map-js、Browserslist、baseline-browser-mapping、Vue 的目标发布元数据已在官方 registry 核对存在；未逐条重新复核所有公告全文。不要在最终汇报中声称所有依赖漏洞均已修复或实测。

## 方案差异

| 方案 | 优势 | 缺点与维护风险 | 适用范围 |
|---|---|---|---|
| 所有告警直接 override 到无告警版本 | 单次 audit 数量可能下降 | uuid、image-size、KaTeX 会越过父依赖兼容范围；可能造成文件导入、公式或导出回归；audit 通过不证明业务可上线 | 不建议作为本次默认方案 |
| 优先修复真实文件/粘贴入口，再按依赖族维护构建链 | 范围清楚，业务验证可聚焦，避免不必要的 major 变更 | 会暂留需注明使用条件的非浏览器或不满足触发条件告警，后续要持续跟踪 | 推荐本次发布整改范围 |

## 必须补充的验证（本代理未执行升级或这些测试）

- prosemirror-view：正常富文本粘贴、纯文本粘贴、Markdown 编辑保存和重开、表格/公式、选择区与撤销；至少 Chromium 与 WebKit。
- XLSX：导出模板后正常导入，中文、空单元格、公式值读取、多个参考图列、浮动图片往返，以及已有 `xlsx-embedded-images.test.ts` / `xlsx-image-export.test.ts`。
- XML：现有 `pptx-package-inspector.test.ts`、`pptx-import-service.test.ts`、Excel XML 图片 tests；正常 XML、命名空间、转义、空关系、常规格式错误等良性 fixture。无需运行公告恶意载荷。
- lodash：已有单测、编辑器、画布交互、TDesign 工具箱与自定义工具表单回归。
- 安装锁完整性、类型检查、正式构建、重新审计、重新验证 bundle moduleParts，而不是只 grep 依赖名称。
- 所有新增字段仍按项目规则检查迁移、历史补齐与新旧兼容；这份依赖建议自身未新增业务字段。

## 主要官方来源

- ProseMirror maintainer 公告：`https://github.com/ProseMirror/prosemirror-view/security/advisories/GHSA-c8x8-7fp4-3x9w`
- SheetJS 官方安装与分发说明：`https://docs.sheetjs.com/docs/getting-started/installation/nodejs/`
- SheetJS 两条公告：`https://github.com/advisories/GHSA-4r6h-8v6p-xvw6`、`https://github.com/advisories/GHSA-5pgg-2g8v-p4x9`
- Lodash maintainer 公告：`https://github.com/lodash/lodash/security/advisories/GHSA-r5fr-rjxr-66jc`
- fast-xml-parser reviewed 公告：`https://github.com/advisories/GHSA-7cfw-w2rf-f3jc`，来源项目公告指向 `https://github.com/NaturalIntelligence/fast-xml-parser/security/advisories/GHSA-7cfw-w2rf-f3jc`
- 官方 npm 元数据以 `https://registry.npmjs.org/<name>/<version>` 只读查询，只提取版本、依赖、engines 和 integrity 是否存在。
