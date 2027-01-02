# WebKit 调试页只读 IndexedDB 独立定位

**可以合并，修正跨浏览器验收断言**。本轮没有证实产品只读 helper 提交了空 v1 数据库。失败来自本机 WebKit 将已取消首次创建的 `version:0` 条目仍返回给 `indexedDB.databases()`；现有用例只检查名称，因而误判。未修改产品源码。

## 实测

使用主集成树当前生产产物，在独立 HTTPS `127.0.0.1:7318`，沿用现有临时证书。没有更改系统信任、原生 Safari 设置或真实用户浏览器配置。每个场景使用全新非持久化 context，Service Worker 阻断，未注册请求路由拦截。产物中的 crypto-helper.js、indexeddb.js 与源码逐字节一致。

| 场景 | WebKit | Chrome 对照 |
|---|---|---|
| 空白页面加载实际 helper，再执行 getSyncConfig/getLocalBoards/openIDB/diagnoseDatabase | 两个目标库枚举为 version 0；返回配置 null、boards []、诊断 version 0 | 两个目标库均不出现在枚举中 |
| 完整 sw-debug.html 执行同样检查 | 两个目标库仍仅 version 0 | 两个目标库均不出现在枚举中 |
| 空白页仅原生 indexedDB.open，不加载任何产品模块，在 onupgradeneeded abort，并等到 onerror | 枚举原生测试库 version 0 | 枚举为空 |
| 等待约 2 秒并导航至另一空白页面 | version 0 条目仍存在 | 仍为空 |
| 检查后真实 open(name,1)，创建 data/boards，写入并读回 | 全部首次升级 oldVersion 0，写入成功；getSyncConfig 正确读回 marker | 同样通过 |

原生最小操作在全新 context 中同样复现，排除了既有浏览器残留、调试页背景模块和产品 helper 写入的解释。延迟与导航后仍可见，不能简单归因于一个尚未完成的 abort 事件。后续升级 oldVersion 0 和 schema 正常建立表明没有先行提交空 v1 schema。

完整调试页另会建立独立的 aitu-unified-logs v1，这是既有日志路径；两个目标业务库和原生最小场景的结论不依赖这个后台行为。

## 规范核对与最小建议

W3C IndexedDB 3.0，2026-10-30 工作草案：§4.3 `IDBFactory.databases()` 的枚举步骤明确跳过 version 等于 0 的条目；§5.8 描述初次创建升级被 abort 后，数据库版本恢复到 0。本机 WebKit 实测暴露 version 0，属于枚举实现偏差。

建议将用例的“已提交数据库名称”定义为 `databases.filter(db => (db.version ?? 0) > 0)` 后再检查，并增加/保留真正首次打开时 oldVersion 为 0、创建 object store 后写入读回正常的行为断言。这保留了检查真正空 v1 库的能力。不要通过自动 deleteDatabase 消除占位名称；那可能删除其他页面同时创建的真实数据。

本轮只定位根因并提出最小测试修正，没有修改产品文件或测试文件。

## 后续测试修正静态复核

已只读检查主任务随后修改的 `release-assets.spec.ts` 与 `serve-production.mjs`；没有重新启动服务或重复浏览器运行。

- 数据库断言仅排除明确 version 0 的未提交条目，真实空 v1 数据库仍会失败；新增 `previousVersion === 0` 并保留配置写入/读回、主画布可用及事务错误检查，没有削弱业务断言。
- 本地静态验收服务器只对精确同源公开 pricing 路径的 GET 返回 `{success:true,data:[]}`，与原测试 fixture 相同；其他方法返回 405，没有放行生成或报价 POST，也未模拟真实报价成功。
- SW 用例仅在真实 `drawnix-images` 缓存中写入一条外部社区 QR 图片的合成 PNG，并校验读回字节数；没有伪造 SW 注册、状态、升级回执或画布草稿。首次接管、等待中 worker installed/ready、旧新脚本 URL、确认前无升级命令、确认后 COMMIT_UPGRADE、刷新后相同草稿 ID 与最终 controller URL 断言全部保留。
- 两文件 `git diff --check` 通过。三浏览器执行结果由主任务的独立运行提供，本复核不冒称重新执行。

结论：这些修正没有削弱本用例原有的生命周期或草稿持久化检查；没有发现阻塞项。

证据：`/tmp/review-webkit-debug-idb.json`；复现：`/tmp/opentu-release-boundary-review-20270102/review-webkit-debug-idb.cjs`。7318 服务和全部测试浏览器已退出；没有 MySQL/PG/SQLite 容器。
