# 旧业务版本的素材迁移 hotfix

这个 rollback 目标基于旧业务版本 `8d8b094e`，包含后续缓存持久化和图片加载修复，并补入本次迁移 hotfix。它不是未经修改的旧发布版本；本次结果不能用于声称原始旧版能正确读取部分迁移后的数据。

已复现的问题：迁移过程中一条旧记录写入失败，另一条成功，旧 v4 完成标记仍存在。回退至旧迁移实现时，素材列表只显示 `old-1`，遗漏仍保存旧 Blob 格式的 `old-0`。

本次仅回移 `asset-storage-service.ts` 的初始化状态、`initialize`、`migrateOldData` 和 `getAllAssets` 的初始化等待逻辑，保留旧业务版本的其他实现和原有静态校验和导入：

- v5 重新扫描旧 v4 完成标记覆盖的历史记录；只在全部记录成功后标记完成，失败记录下次初始化继续重试。
- 缓存写入后禁用网络回读，核对大小与实际内容校验和，再删除记录中的旧 Blob；保留分类及角色等扩展元数据。
- 并发初始化共享迁移任务；列举素材等待当前迁移完成，避免把旧格式记录当作新格式读取。
- localStorage 无法访问时仍可完成 IndexedDB 迁移，不把标记写入失败当成数据损坏。

验证：

- 回移前新增迁移回归测试为 9 失败、1 通过。
- 回移后迁移测试 10/10、现有统一缓存测试 19/19 通过。
- `tsc -p packages/drawnix/tsconfig.lib.json --noEmit` 通过。

后续已用此 hotfix 的真实构建验证“部分迁移后回滚”：Chrome、Firefox、WebKit 均恢复两条素材，内容及历史字段一致。Web 和 Service Worker 构建通过。

这不代表整体存储验收全绿：WebKit 的独立 idb-only 场景在导航后再次出现 Blob.size 正常但内容读取 NotFoundError，根因未关闭，仍阻塞发布确认。完整证据位于集成工作树的 `docs/audits/2027-01-02-integration-evidence/`，最终结论见 `2027-01-02-integration-acceptance.md`。不能将本次结果解释为未经修改的旧版兼容。
