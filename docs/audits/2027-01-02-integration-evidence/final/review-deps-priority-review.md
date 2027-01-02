# 优先依赖提交独立审查

可以合并：针对 b62f39fe8eea9444957bd2891331a0c7ebea87c8 的清单、锁文件与现有接口兼容性只读审查，没有发现阻塞项。这不是完整发布认证；升级后的集成测试、类型与生产构建由主会话另行执行。本轮没有安装依赖、运行构建、修改源码或启动服务。

## 完整性

- 逐项比对锁文件5个importer与该提交对应package.json的dependencies/devDependencies/optionalDependencies：无缺项、无specifier不一致。
- pnpm-workspace.yaml与pnpm-lock.yaml的overrides完全一致。
- 遍历全部snapshot的普通和可选依赖引用：没有悬空引用。
- 锁文件中本次目标包各只有一个版本：xlsx0.20.3、fast-xml-parser5.12.1、prosemirror-view1.42.3、prosemirror-model1.25.8、lodash/lodash-es4.18.1。没有残留相应旧版本。
- 5个npm包版本的锁定SRI与npm registry该版本元数据一致。
- SheetJS官方CDN归档HTTP200，下载2,409,319 bytes，仅在内存中计算完整性值，SHA-512 SRI与锁文件相同；没有安装或执行下载归档。

## 兼容性检查

1. SheetJS从npm0.18.5改到官方CDN0.20.3。main/module/types入口保持一致，新exports包含应用实际使用的根包import。项目使用read/write、book_append_sheet、aoa_to_sheet、json_to_sheet、sheet_to_json等公开接口，均保留。新包不再声明旧的辅助npm依赖，因此锁文件删除adler-32/cfb/codepage/crc-32/ssf等条目本身不是依赖遗漏。没有发现项目对这些包的直接导入。原有ESM codepage支持方式前后相同，未将既有限制归因于本次升级。
2. fast-xml-parser的ESM/CJS/类型入口没有变化；项目使用XMLParser/XMLValidator以及ignoreAttributes、attributeNamePrefix、removeNSPrefix、processEntities配置。源码继续先解码UTF-8为string、验证XML，再解析；本次版本的Uint8Array解码修复不改变该调用路径。子依赖变化已在锁文件中完整更新。
3. prosemirror-view1.42.3声明依赖prosemirror-model^1.25.8，模型同步固定1.25.8满足该要求，避免模型/视图不匹配。公共声明把node/mark view dom与DOMOutputSpec从一般Node收窄为HTMLElement；项目两个自定义视图返回createElement('div')，schema使用div数组描述，未发现不兼容的Text/Fragment根节点。
4. ProseMirror升级触及粘贴HTML处理、输入法/退格和视图更新；这是后续编辑器交互验证应覆盖的具体范围，静态检查没有将其标为已完成浏览器测试。xlsx往返与嵌图/命名空间读取也应保留现有回归。
5. lodash与lodash-es仍为4.x、入口不变、无新增运行时依赖；属于全图override，消费者均已在snapshot中解析到同一目标版本。应用源码没有直接lodash导入，主要通过上游UI/编辑器库使用，因此最终兼容结果仍依赖集成回归。

## 运维与验证边界

SheetJS下载来源新增官方CDN域名；这次本机访问正常且内容与锁定SRI匹配。CI/离线缓存需要能取得该固定归档，不能把本机200响应解释为所有环境可达。未改Node engine要求，未新增业务字段或数据库迁移。

没有发现需要新写复现测试的具体代码缺陷，因此按要求只读审查，没有重复安装或build。没有执行攻击性输入或访问生产/付费上游。

## 证据

- /tmp/review-deps-priority-integrity.json：目标提交的manifest/importer/override核对。
- /tmp/review-deps-priority-registry.json：所有snapshot引用检查、registry SRI及SheetJS归档完整性。
- ProseMirror目标版本的随包CHANGELOG.md与dist/index.d.ts：来自主集成node_modules/.pnpm对应固定版本；GitHub旧镜像缺少当前版本，未据其旧内容推断兼容性。
- /tmp/review-deps-fast-xml-parser-changelog.md：上游当前changelog，作为版本变更补充。

本轮使用现有工作树只读，没有创建复现worktree或数据库容器；没有新增服务。
