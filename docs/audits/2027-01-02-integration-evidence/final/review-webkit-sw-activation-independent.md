# WebKit SW 更新用例激活超时独立定位

**补齐测试前置条件后可合并**。新增 QR 图片 Cache seed 不是本次卡住的必要原因；去除 seed 的单因素对照仍失败。保留 seed，仅等待旧 worker 真正进入 activated 后再导航，完整更新/草稿用例通过。未修改产品代码，也没有通过发送 skip/claim/commit 命令改变准备阶段的状态。

## 原始状态证据

主任务 diagnostic trace 显示：注册 `/sw.js?previous=1` 并等待 `navigator.serviceWorker.ready` 于 1434.6 ms 返回，1449.8 ms 开始导航。随后旧 URL 已是 controller/registration.active，但状态始终 activating；新 `/sw.js` 已进入 waiting。这并不是 controller 为空或新 worker 没有安装。

已有测试在 ready 返回后立即触发新版本注册，尚未确立“旧版本已经激活并正常运行”的更新测试前提。Service Worker 规范的 ready 条件检查 active worker 非空，不等价于 activation event 已完成；需要额外检查 active.state。

静态代码也没有发现 QR seed 触发了迁移分支：它写的是固定 `drawnix-images`，既不匹配 `drawnix-images-v*` 旧缓存迁移，也不参与 `drawnix-static-v*` 的静态响应检查。测试使用标准每用例 context，trace 中没有持久化/共享 storageState 选项。调试页有异步 IDB/日志初始化，但仅凭静态代码不能认定它导致挂起。

## 同端口 HTTPS 单因素对照

两次均在独立 HTTPS 7343 执行同一更新用例，保留本地只读 price HTTP fixture、生命周期/草稿断言以及 console 门禁。用本地已安装 Playwright CLI 执行；未安装依赖或构建。

| 对照 | 结果 | 阶段证据 |
|---|---|---|
| 唯一移除 QR Cache seed | 失败 | ready 186 ms，app loaded 242 ms，controller 一直 activating，30 秒失败；外部 QR 504 也按正常 console 门禁计为失败 |
| 保留 QR Cache seed，ready 后额外等待旧 active.state 为 activated，再导航 | 完整通过，4.4 秒 | ready 208 ms，旧 activated 220 ms，app loaded 257 ms，controller activated 294 ms，草稿建立 939 ms，新版本 ready 957 ms，全部断言完成 4025 ms |

第二对照未发送任何准备阶段的 skipWaiting/COMMIT_UPGRADE/claim；确认前无升级命令、确认后 COMMIT_UPGRADE、旧新 worker URL、waiting ready、刷新后草稿 ID、最终 controller 等原有断言均保留，console 无豁免。

建议把旧 worker fully activated 的等待作为测试 setup 前提。该修正不需要产品逻辑变动。这里证明的是测试前提不完整与定向对照结果，尚未定位 WebKit 并发首次激活/下一次安装时究竟哪个内部 await 挂起，不能外推为所有实际并发升级路径都已验证。

## 证据与清理

- `/tmp/review-webkit-sw-causal-comparison.json`
- `/tmp/review-webkit-sw-no_seed.log` 及 `/tmp/review-webkit-sw-no_seed-results/` 的失败 trace
- `/tmp/review-webkit-sw-wait_activated.log`
- 原主任务 trace：`/tmp/opentu-final-sw-results-webkit-1/` 对应更新用例

主树两个临时诊断 spec 已移出并留存在 `/tmp/opentu-release-boundary-review-20270102/apps/web-e2e/src/smoke/`。测试服务和浏览器已关闭，7343 无监听；未创建数据库容器。
