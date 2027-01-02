# 旧素材正式 UI 迁移用例复核与修正

**此测试修正可以集成。** 已精确定位 WebKit 的初始化失败，未发现该项需要新的产品修改；指定用例在 Chrome、Firefox 和 Playwright WebKit 全部通过。

仅修改主集成树 `apps/web-e2e/src/smoke/asset-migration-browser.spec.ts`。没有修改产品、其他测试、配置或浏览器设置；文件尚未由本代理提交。

## 原因证据

1. 独立 HTTPS 7317 的分步诊断中，ephemeral WebKit 正常生成 12 个 canvas Blob，并可写入、回读 Cache Storage。
2. 随后的 `aitu-assets/assets.put` 原生请求抛出 `UnknownError: Error preparing Blob/File data to be stored in object store`，尚未进入产品迁移。
3. 第一个 request error 冒泡至 transaction 的 `onerror` 时 `tx.error` 仍是 null。原测试直接 `reject(tx.error)`，因此 Playwright 只显示 `page.evaluate: null`。
4. 一次性 persistent WebKit profile 的同样 12 行 seed 成功。但 Cache.put 虽 resolve，`keys()` 为 0、`match()` 为 undefined。因此仅更换 profile 还不够，原测试把期望数据和实际数据都限定在 Cache Storage 的假设也需要修正。
5. 该配置下正式 UI 确实完成迁移；12 条数据写入既有 `drawnix-unified-cache/media-blobs` 回退仓库。独立诊断中首次加载、刷新后的全部原始字节、名称、prompt、category、characterMeta、modelName、size 都相同，旧 blobData 已移除，实际 UI 图片正常显示，console/pageerror 为空。

诊断证据：`/tmp/editor-review-webkit-ui-seed.json`、`/tmp/editor-review-webkit-ui-bytes.json`。7317 服务已关闭。

## 测试修正

- 本文件局部覆盖 context：仅 WebKit 使用新建的临时 persistent profile，完成后关闭并清理；Chrome/Firefox 沿用基类 context。
- 基类自动请求隔离、console/pageerror 门禁继续生效，无新增豁免。
- seed 的原始字节和全部 metadata 返回 Node 保存，避免把另一个不可靠的 Cache 当作比较基准。
- seed 捕获原始 IDBRequest 错误，并处理 transaction abort，失败信息不再退化为 null。
- 检查迁移结果时按照产品的真实持久读取边界，先读 Cache Storage，缺失或不可读再读既有 IDB fallback；两者均无数据则失败。不导入或替换产品服务。
- 每次访问检查全部 12 个唯一 ID、原始 metadata、完整字节数组、大小、旧 blobData 清理及真实素材库图片加载。未降低原先断言。
- 指定回滚产物时继续执行 current/current/baseline/current 四次访问，使用同一存储上下文。
- 失败 trace 由 Playwright runner 自动收集，避免与其 trace 生命周期重复管理。

## 验证

| 浏览器 | 单项结果 | 四次版本访问 |
| --- | --- | --- |
| Chrome | 1/1，5.7s | 通过 |
| Firefox | 1/1，7.9s | 通过 |
| Playwright WebKit | 1/1，6.3s | 通过 |

三次运行均设置：

- `DIRECTOR_PRODUCTION=1`
- `DIRECTOR_HTTPS=1`
- `DIRECTOR_ROLLBACK_DIST=/Users/sdy09/Documents/ChatGPT/opentu1-rollback-baseline-20270102/dist/apps/web`
- TLS 来自 `/tmp/review-webkit-next-tls/`，不修改系统信任。

命令入口：`corepack pnpm exec playwright test --config apps/web-e2e/playwright.director.config.ts --grep '旧素材'`，分别设置 `DIRECTOR_BROWSER=chrome/firefox/webkit`。

定向 TypeScript 检查通过：临时配置只包含该 spec 及其导入的基类 fixture，显式指定仓库 Node types。`git diff --check` 通过。浏览器服务已结束，7203 已通知父代理可使用。

日志与文件 SHA-256 清单：`/tmp/editor-review-asset-ui-validation.json`。

本报告仅覆盖这一项测试与对应产品行为，不代表其他失败项、原生 Safari 或手机真机已验收。
