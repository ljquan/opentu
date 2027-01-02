# 依赖整改提交与验证记录

工作树：`/Users/sdy09/Documents/ChatGPT/opentu1-dependency-release-20270102`；分支：`codex/dependency-release-hardening-20270102`。仅在这个隔离树实施，原工作区未修改。基线为 `837fb948`。

## 可 cherry-pick 提交

1. `b62f39fe8eea9444957bd2891331a0c7ebea87c8` — `fix(deps): patch editor and office import dependencies`
   - ProseMirror view 1.42.3 / model 1.25.8；保持单一 model/view 版本。
   - SheetJS 0.20.3：根 manifest 使用官方固定 tarball；lock 固定 sha512。
   - fast-xml-parser 5.12.1，连同它要求的新最小子依赖；其所有当前解析路径，包括 pptx-glimpse，均使用新版本。
   - lodash / lodash-es 4.18.1。
   - 仅根 package.json、drawnix/package.json、pnpm-workspace.yaml、pnpm-lock.yaml 四个文件。
2. `9a19391deab0e8f56e6b3f5ad39526790ea8f461` — `fix(deps): update compatible build and request dependencies`
   - axios 1.22.0 / follow-redirects 1.16.2。
   - postcss 8.5.23 / nanoid 3.3.18；nanoid 5.1.5 与 5.1.16 保留。
   - source-map-js 1.2.2、browserslist 4.28.7、baseline-browser-mapping 2.11.0。
   - Vue 3 核心 10 包统一 3.5.42，包括 compiler-ssr；旧 Vue 2 编译器不改。
   - 检查了 21 条现有外部父包 semver 约束，都允许对应更新；Vue 内部精确版本随父包整体更新，未将旧精确约束强行指向其他版本。
   - 新增 Babel parser/types 及浏览器数据包由更新后的 Vue/Browserslist 所要求，未升级 Babel core 或无关工具链。
   - 仅根 package.json、pnpm-workspace.yaml、pnpm-lock.yaml 三个文件。

两个提交都撤回了 pnpm 刷新附带的无关 TypeScript peer 解析变化及无关 deprecation 元数据变化。第二提交包含第一提交，按上述顺序 cherry-pick 即可。

## 实际执行结果

| 检查 | 结果 | 证据 |
|---|---|---|
| 指定 pnpm 10.21.0 安装 | 两批均 frozen-lockfile + ignore-scripts 成功，随后 offline frozen 验证成功；全程官方 npm/CDN | `/tmp/opentu-dependency-install.log`、`/tmp/opentu-dependency-frozen-integrity-install.log`、`/tmp/opentu-dependency-frozen-recheck.log`、`/tmp/opentu-dependency-maintenance-install.log`、`/tmp/opentu-dependency-maintenance-frozen.log` |
| Excel/XML/PPTX 单测 | 4 文件通过，28 passed / 1 skipped | `/tmp/opentu-dependency-unit-tests.log` |
| Drawnix 类型 | 第一批、第二批均通过 | `/tmp/opentu-dependency-drawnix-typecheck.log`、`/tmp/opentu-dependency-maintenance-drawnix-typecheck.log` |
| Web 类型 | 第一批、第二批均通过 | `/tmp/opentu-dependency-web-typecheck.log`、`/tmp/opentu-dependency-maintenance-web-typecheck.log` |
| 旧新 SheetJS 兼容 | XLSX/XLS × 旧读旧、旧写新读、新写旧读、新读新，共 8 组通过 | `/tmp/opentu-xlsx-release-compatibility.cjs`、`/tmp/opentu-xlsx-release-compatibility.json` |
| 第一批生产页面与 SW | Vite 页面 40.44s，SW 335ms，通过；chunk 大小警告保留 | `/tmp/opentu-dependency-production-build.log`、`/tmp/opentu-dependency-sw-build.log` |
| 第一批实际 bundle 版本 | 全部六个目标库（含 model）均为指定新版本 | `/tmp/opentu-dependency-bundle-versions.json` |
| 第二批基础库兼容 | Axios URI 构造（无网络）、PostCSS 解析和输出、Nanoid 3、SourceMap、Vue SSR、Browserslist，共 6 项通过 | `/tmp/opentu-maintenance-compatibility.cjs`、`/tmp/opentu-maintenance-compatibility.json` |
| 第二批锁与父约束 | 单一 Vue 核心版本，目标版本正确、nanoid5保留、TS peer保留、SheetJS integrity保留 | `/tmp/opentu-dependency-maintenance-semver-verification.json`、`/tmp/opentu-dependency-maintenance-lock-validation.json` |
| diff 检查 | 两批 git diff --check 均通过，提交后工作树 clean | 两个提交 |

单测文件：`xlsx-image-export.test.ts`、`xlsx-embedded-images.test.ts`、`pptx-package-inspector.test.ts`、`pptx-import-service.test.ts`。跳过的是需要外部 `BATCH_XLSX_TEST_FILE` 的九张图片回归工作簿，本环境未提供；已有内嵌图片的生成/导出/重新导入用例正常执行。

SheetJS 兼容检查覆盖中文表名与单元格、转义文本、空行和真实行号、数字/布尔、公式缓存值；XLSX 公式本身也保持。临时检查初次曾假设 XLS 也会写入公式，经 0.18.5 旧读旧对照确认该格式原本仅写缓存值；修正测试预期后新旧双向一致。没有更改产品行为去迎合测试。

第二批未重建 dist：父任务明确统一执行最终全量/构建；现有 dist 对应第一批，浏览器代理已知晓。后续 Milkdown table 的最小补丁由其他代理独立处理；本记录不覆盖其变更，也不构成最终浏览器验收通过。

## Audit 变化

| 快照 | low | moderate | high | critical |
|---|---:|---:|---:|---:|
| 原始 | 4 | 9 | 21 | 0 |
| 优先集合后 | 3 | 6 | 16 | 0 |
| 兼容维护后 | 3 | 2 | 2 | 0 |

目标依赖均不再出现在当前 production audit 告警中。审计命令有剩余告警，因此退出码为 1；JSON 结果有效，不是网络失败。

最终审计证据：`/tmp/opentu-dependency-maintenance-audit.json`。

剩余七条：

- image-size：2 high，来自 pptxgenjs 的 Node 路径；其 browser map 为 false，第一批静态浏览器产物没有该包。修复 2.0.3 超出父包 ^1.2.1，未强覆。
- uuid：1 moderate，Mermaid 当前 v5 调用未传公告要求的输出 buffer；修复 11.1.1 跨 major，未强覆。
- semver：1 moderate，构建链 6.x，未包含在本次授权目标。
- KaTeX：1 low，要求先有原型污染；0.18.2 超出 Milkdown ^0.16.0，未强覆。
- Babel core / diff：各 1 low，构建/非浏览器链，未包含在本次授权目标。

这不代表剩余风险不存在，也未运行公告攻击载荷。完整初始调用路径审查见 `/tmp/opentu-dependency-release-review.md`。

## SheetJS 完整性维护注意

官方 tarball：`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`

固定 integrity：`sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`

官方重新下载的 2,409,319 字节 tarball 内 26 个文件与实际已安装文件逐字节一致，见 `/tmp/opentu-sheetjs-integrity-verification.json`。添加 integrity 后先在线 frozen 安装完成校验并填充相应缓存，再离线 frozen 安装通过。

**本机 pnpm 10.21.0 的 lockfile-only 重新解析会移除 URL tarball 的手工 integrity；后续生成 Milkdown patch 的锁时必须保留以上 resolution.integrity，再执行 frozen 安装。** 该情况已同步父代理和浏览器补丁代理。
