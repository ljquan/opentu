# Change: 增加首次打开站内公告弹窗

## Why

新模型接入后，版本更新日志不一定能让已更新用户注意到模型入口和新能力。OpenTu 需要一种轻量、可视化的站内公告方式，让用户在公告发布后首次打开应用时看到重点信息，并能在关闭后不再被重复打扰。

## What Changes

- 增加静态公告配置，支持公告 ID、标题、正文、图片、行动按钮和发布时间范围
- 应用启动后按公告 ID 检查本机关闭记录，仅在有效期内且图片预加载成功后展示未关闭的公告
- 关闭按钮和行动按钮均记录该公告已处理，之后不再自动展示
- 模型公告必须使用真实生成的样例图，Muse Video 2.0 在提供样例前暂不加入静态配置
- 提供响应式图文弹窗，图片缺失、加载中或加载失败时不展示、不记已读
- 不增加服务端接口、数据库字段或账号级已读记录

## Impact

- Affected specs:
  - `product-announcements`
- Affected code:
  - `packages/drawnix/src/components/startup/`
  - `packages/drawnix/src/components/version-update/`
  - `packages/drawnix/src/i18n.tsx`
  - `packages/drawnix/src/components/product-announcement/`
  - `packages/drawnix/src/services/product-announcement-service.ts`
- Storage:
  - Browser local storage, keyed by stable announcement ID
- Compatibility:
  - Existing user data and account settings remain unchanged
  - No database migration is required
