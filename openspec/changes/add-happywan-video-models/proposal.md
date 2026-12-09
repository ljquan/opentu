# Change: 接入 HappyWan / HappyWan Prime

状态：2026-12-09 已核对 Tuzi 在线目录与专属指南，用户已回复“可以”确认，本地实现及验证已完成，测试范围与原有失败见 tasks.md 和 QA。当前基线 develop=3a13f069，原工作区干净。

## Why

截图中的 `happywan`、`happywan-prime` 尚未在 OpenTu 定义专属视频合同。它们支持 2–45 秒、单独尾帧、混合参考、编辑/延长，且不接受旧 Wan 的部分参数，不能仅增加模型名或套用 HappyHorse/Wan 3.0 请求。

## What Changes

- 两个精确 ID 归类 Qwen，显示名称 HappyWan / HappyWan Prime，短代码 hwan / hwanp；动态发现与手工添加均能得到对应参数。未知后缀不继承合同。
- 沿用输入栏附件直接生成：无素材为文生；自动模式下单图为首帧、双图为首尾帧，更多图片或含视频/音频为混合参考。提供参考/编辑/延长动作选择；显式参考动作允许一/两张图也作为参考图，不另建素材表单。单独尾帧通过程序调用或现有首尾帧槽位支持。
- 时长 2–45 整数秒和智能时长；默认显式 5 秒、1080P、自适应比例，防止未传时长触发最高 45 秒预扣。分辨率独立提供 480P/720P/1080P；比例 adaptive/21:9/16:9/4:3/1:1/3:4/9:16。
- 参数包括 reference_task_type=auto/reference/edit/extend、音轨、水印、返回尾帧、mp4/mov；显式 false 保留。编辑要求有视频、adaptive、智能时长；延长要求有视频、adaptive，素材仅视频。界面明确显示这些约束，避免隐式更改用户选值。
- 图片支持 PNG/JPEG/WebP/BMP 公网 URL 或完整 data URI，每张内联图片解码后 ≤20 MiB；参考图最多 50 张。视频仅公网直链，最多 10 段；音频支持 WAV/MP3 URL 或完整 data URI，每段内联 ≤15 MiB、最多 10 段。输入栏针对这两个型号开放 WAV/MP3 上传与素材库音频选择。
- 视频/音频单段 2–45 秒、各自合计 ≤45 秒；本地可取得的信息及程序调用的已知时长进行预检，远程尺寸、帧率、大小、时长与可访问性仍由服务端最终检查。视频不自动转存到第三方。
- 统一请求构造和参数校验，复用 POST /v1/videos、GET /v1/videos/{id}、下载缓存及画布插入。返回尾帧地址保留在任务结果信息，主结果仍为视频。
- 普通输入栏隔离型号偏好，不夹带旧素材和旧 Wan 选项。程序调用显式提供 seed/prompt_extend/file/link 时本地报错，不静默丢弃。

## Impact

- Affected specs: tuzi-video-inputs。
- Affected code: 视频模型配置/短代码/归类、参数菜单与偏好、输入栏媒体接收、能力预检/工作流、MCP/任务校验、统一 JSON 构造、绑定与查询结果解析。
- 优先增加独立 HappyWan 合同模块，共用现有缓存读取与异步任务机制；不重构旧模型，不修改全局供应商地址，无新依赖或数据库迁移。
- 更新 docs/tuzi-video-model-parameters.md 和 docs/qa-tuzi-video-model-parameters.md。

## Validation

本地测试覆盖两个型号文生、单图、首尾帧、单尾帧、多图/视频/音频、编辑/延长及非法组合；验证最终 JSON、false、智能时长、50/51 图片、10/11 媒体、尺寸/时长边界、错误格式、本地视频拒绝、旧 Wan 参数拒绝、偏好隔离和旧模型回归。执行 drawnix/Web 类型检查、变更文件 lint、生产构建与 OpenSpec 严格校验。

本轮默认本地模拟验证，不做产品页面交互测试或收费生成。文档网页仅用于合同核对；未验证两个新型号真实服务可用性。提交、推送、PR、合并及部署不包含在本轮本地接入授权内。

## Sources And Limits

- https://api.tu-zi.com/api/pricing：2026-12-09 两精确 ID、endpoint、能力概述与计费表达式。
- https://api.tu-zi.com/docs/api/video-happywan：2026-12-08 更新的专属字段表、素材限制、完整示例；优先于通用 OpenAI 视频链接。
- 该指南链接官方 https://help.aliyun.com/zh/model-studio/happywan-video-generation-api-reference；本次尚未独立核对官方页面，不以官方能力扩展 Tuzi 已公开合同。
- 不传时长/-1 为智能时长，指南标注按 45 秒预扣；输入参考视频另有预扣。Prime 的公开计费表达式区分输入/输出费率，与指南概述“同价”有差别，不在客户端硬编码价格，价格以站点及实际账单为准。
