# WebKit IndexedDB Blob 迁移专项证据

结论：修复应在跨数据库迁移旧 Blob 时物化其字节并创建独立 Blob；直接复用原 Blob 或仅包装 Blob 均会造成当前 WebKit 会话中的读取失败。未修改主树产品代码。实验使用主树 837fb948 的现有编译验收服务、Playwright 1.57.0 WebKit、持久化合成 profile、随机 loopback HTTPS。所有请求只访问本地合成数据。

## 已确认事实

1. 实际服务迁移 200 张独立合成 PNG 后，首次导航读取 old-99 报 NotFoundError，Blob.size 335。直接原生 IDB 重新获取也失败，同一 browser context 的新页面仍是同一条失败。
2. 失败数据库有 200 条 BlobFiles 和 200 个真实 Blob 文件；失败资产的 200.blob 是完整 335-byte PNG，文件 SHA-256 与资产 contentHash 相同。重新启动同一 profile 后 200/200 可读。因此该现场不是持久化字节丢失，而是当前 WebKit 会话的 Blob 文件引用/句柄状态异常。
3. 不加载业务代码的原生 IndexedDB 最小用例也能复现：读取 source 数据库 Blob、写到 dest、读取并校验 dest 字节、移除 source Blob、导航，再读取 dest。开启和关闭 Playwright 请求拦截均可复现。
4. 仅 new Blob([sourceBlob], {type}) 仍有失败；new Blob([await sourceBlob.arrayBuffer()], {type}) 连续 5 次导航正常。表明必须物化独立字节，简单包装不足。

## 同条件结果

| 场景 | 原样复用 Blob | 字节复制后 Blob |
| --- | --- | --- |
| 原生 200 PNG，拦截开启 | 首次导航 198/200；新页同两条失败；重启200/200 | 5 次导航均200/200 |
| 原生 200 PNG，拦截关闭 | 首次导航198/200；新页同两条失败；重启200/200 | 5次导航均200/200 |
| 原生同轮增加包装对照 | 原样198/200；仅包装199/200；重启均200/200 | 5次导航均200/200 |
| 实际编译服务200 PNG | current导航 old-99 读取失败；新页同条失败；重启200/200 | current/current/previous/current/current，逐项元数据、大小、字节一致 |
| 原生4×16MiB | 5次导航均4/4 | 5次导航均4/4 |

实际服务的200图扩展脚本最初保留了2图样本的名称 slice(-1) 断言，detached组第一次读取200/200后在old-10名称上错误终止。已改为slice(4)，重新完整验证5次导航通过。原样组在执行名称断言前已发生真实Blob读取异常，因此其失败证据不受此断言错误影响。

## 修复范围与代价

推荐只在旧格式素材迁移路径创建独立字节Blob，保留MIME和Blob存储类型，无schema/新字段。继续串行迁移、提交后读回校验、失败保留源数据。读时重新IDB get不能恢复当前失败句柄；读时detach首先调用arrayBuffer也会失败，不能作为恢复方法。

每项复制额外O(N)读取/内存复制；ArrayBuffer占N，独立Blob可能再占N，GC和底层缓冲使进程RSS没有由此推得的硬上限。串行迁移不会主动同时复制整个库，但巨型视频仍有内存成本。一个本机原生4×16MiB样本：原样迁移83ms，字节复制94ms，其中构造Blob约8ms。这个性能样本复用了基线已经读取的ArrayBuffer，不能代表产品另加一次arrayBuffer读取的总成本；没有将该结果解释为生产性能保证或内存峰值实测。

## 证据文件

- 实际服务失败完整诊断：/tmp/review-webkit-next-200.json
- 失败profile文件清单：/tmp/review-webkit-next-200-inventory.json
- 失败body与内容hash一致：/tmp/review-webkit-next-failed-body-proof.json
- 实际服务detached完整通过：/tmp/review-webkit-next-200-detached-fixed-assertion.json
- 实际服务临时诊断脚本：/tmp/review-webkit-next-capture.cjs
- 原生最小脚本：/tmp/review-webkit-native-crossdb.cjs
- 原生拦截开启：/tmp/review-webkit-native-crossdb.json
- 原生拦截关闭：/tmp/review-webkit-native-no-route.json
- 原生包装负例：/tmp/review-webkit-native-wrap.json
- 原生大Blob样本：/tmp/review-webkit-native-large.json
- 临时TLS目录：/tmp/review-webkit-next-tls，只有本地诊断自签证书；私钥未输出。

实际服务冻结失败profile：
/var/folders/z5/q3nn77s577d3mzdfxf_2jpdw0000gn/T/opentu-storage-webkit-yMGSg2-evidence

该目录只有合成PNG和诊断浏览器数据。文件保留不修改；原始profile曾重启读取，冻结副本在重启前复制。

## 重现

从 /Users/sdy09/Documents/ChatGPT/opentu1-integration-20270102 运行，现有 dist/storage-acceptance 必须存在。

```sh
REVIEW_ROUTE=off REVIEW_MODES=shared,wrapped,detached REVIEW_OUTPUT=/tmp/review-webkit-native-repeat.json node /tmp/review-webkit-native-crossdb.cjs

ACCEPTANCE_BROWSER=webkit ACCEPTANCE_MODE=idb-only ACCEPTANCE_TLS_KEY=/tmp/review-webkit-next-tls/key.pem ACCEPTANCE_TLS_CERT=/tmp/review-webkit-next-tls/cert.pem ACCEPTANCE_OUTPUT=/tmp/review-webkit-service-repeat.json REVIEW_ROWS=200 REVIEW_RELOADS=5 REVIEW_DETACH=1 node /tmp/review-webkit-next-capture.cjs
```

第二条的REVIEW_DETACH=1仅在验收runner中包装cacheMediaFromBlob参数，是候选行为验证。合入产品修复后应移除此变量，重新构建服务并验证真正产品代码路径。全部浏览器/HTTPS服务均在各runner结束时关闭，不使用7203。
