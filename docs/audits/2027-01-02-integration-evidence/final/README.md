# 当前验收证据

本目录对应产品 c86e5370 和后续测试修正。validation-summary.json 是范围摘要，manifest.json 记录来源、大小与 SHA-256。上一级是保留的早期 release5 证据。

- opentu-final-ui-* 是首次完整 HTTPS 运行，包含失败；不要单独当作修正后的总结果。
- editor-review-asset-ui-* 是修正浏览器测试前置后的三浏览器真实素材 UI 回归。
- opentu-final-sw-confirmed-* 是最后三浏览器只读查库/首次 SW 安装/确认升级回归；早期 SW 失败、去 seed 对照、等待旧 SW 完全激活的对照均保留。
- opentu-final-storage-* 是最终两版真实存储验收，包含200图和5次版本导航。
- opentu-site-pricing-final-* 是最终测试机真实报价 UI，release-ui-ledger-comparison-* 为前后只读账本比较。
- review-release-* 使用的断连/格式错误反例仅含虚构令牌；没有真实凭据。
- 依赖早期分析关于 uuid 修复“必跨父范围”的表述已由 review-release-final-independent.md 更正。审计仍有告警，不代表全部依赖零风险。

原生 Safari/手机真机没有执行，WebKit 本地助手失败没有豁免。完整结论见 ../../2027-01-02-integration-acceptance.md。
