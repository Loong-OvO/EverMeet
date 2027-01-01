# EverMeet builds and releases / 构建与发布

Use **Development Build** (`.github/workflows/preview.yml`). The default branch must already register the workflow for manual dispatch. Keep the same workflow path through the migration. Before integration, select branch `dev`, channel `dev`, version empty, publish **false**. This builds the two primary platforms without a worker. The existing filtered main push also builds DEV only.

在 Actions 选择 **Development Build**。首次上线前，默认分支须已有此入口。在合入 main 前，选择 dev 分支、dev 通道，版本留空，关闭 publish，即可验证 Windows 和 Linux x64。原 main 推送按路径过滤，始终构建 DEV。

| Ref | channel | version | publish | Result / 结果 |
| --- | --- | --- | --- | --- |
| dev | dev | 空 / empty | false | Two DEV artifacts / 两个开发构建 |
| main | stable | v1.0.0 | false | Check two primary packages / 验证双包 |
| main | stable | v1.0.0 | true | Latest, two primary packages / 正式版双包 |
| main | preview | v1.1.0-preview.1 | false | Verify full set / 核验全套 |
| main | preview | v1.1.0-preview.1 | true | Pre-release, same SHA, keep Latest / 同提交预览，保留 Latest |

Land both workflows on main first. Keep main at the same commit through the first two publications. The preview checks the first tag. Each dispatch builds from scratch. For a new run use **Run workflow**, including after a failure. Versioned reruns are rejected. Leave historical tags and drafts intact.

两个工作流都进入 main 后，固定该提交完成前两次发布。每次手动触发都会重新构建，首个六包预览另校验 v1.0.0 指向同一提交。失败后重新点 Run workflow，版本构建拒绝复跑旧任务。若已经留下草稿或标签，须由维护者先人工核查，流程会拒绝重用。

Use stable `vMAJOR.MINOR.PATCH` or preview `vMAJOR.MINOR.PATCH-preview.N`. Use canonical decimal fields up to 65535 and a positive preview number. The packaged version omits the v prefix. Preserve the existing app ID, profile and diagnostics choices. Stable defaults to logging off. DEV and preview default to on.

正式和预览版本按上表格式递增。数字字段上限 65535，预览序号从 1 起，禁止前导零。包内、关于和诊断去掉 v 前缀。安装标识、用户目录和手动诊断选择沿用原设置。正式版默认关闭详细记录，DEV 和预览默认开启。

## Scope and queue / 范围与排队

Windows x64 NSIS and Linux x64 AppImage retain full checks. After v1.0.0 the set also includes Windows ARM64 NSIS, Linux ARM64 AppImage and two Mac ZIPs. These four are **non-primary, lightly checked, and may have various issues**. Their checks cover binary architecture, payload and metadata. They need real hardware validation. Windows ARM64 omits the x64 WASAPI helper. Windows ARM64 and Mac cannot share system audio. Linux requires FUSE 2 and native PipeWire tooling for audio. Mac builds have ad hoc signatures only, no Developer ID or notarization. Gatekeeper may block launch.

主平台 Windows x64 NSIS 和 Linux x64 AppImage 继续执行原有测试、安装或解包和启动检查。v1.0.0 后增加 Windows ARM64 NSIS、Linux ARM64 AppImage 和 Mac 双架构 ZIP。这四个属于**非主要版本，仅轻测，可能有各种问题**。只核对二进制架构、归档内容和元数据，仍需实机验收。Windows ARM64 去掉 x64 WASAPI 组件，与 Mac 一样暂不支持共享系统声。Linux 依赖 FUSE 2 和原生 PipeWire 工具。Mac 仅临时签名，缺少 Developer ID 和公证，系统可能阻止启动。

One Apple Silicon job packages Intel and ARM64 in sequence. Read the child run ID in the queue summary. The Linux coordinator measures more than 15 minutes of observed unassigned queue time. Only a confirmed queue cancellation can omit both ZIPs. An assigned job has a separate 35 minute execution limit. API errors, changed source, manual cancellations, job failures, missing artifacts and unverifiable checksums block publication.

Linux 调度任务记录独立 Mac 运行编号，单台 Apple Silicon 依次打两个架构。持续观察到排队且无机器超过 15 分钟，复核同一任务并确认取消后，清单才缩减为四包。已获分配后执行时限另计 35 分钟。API 异常、源码变化、人工取消、任务失败、附件缺失或摘要不符均阻止发布。

Verify SHA256SUMS against the downloaded files. The release job checks artifact origin, ZIP digest and each payload before creating a draft. It verifies uploaded digests before creating a new tag and publishing. A failed publication can leave a private draft or an unused tag. Review repository token policy and tag rules before dispatch.

用 SHA256SUMS 核对下载文件。发布任务校验运行来源、外层 ZIP 和逐包摘要，核对草稿全部附件后才创建新标签并公开。失败可能留下草稿或未公开的标签。首次触发前确认仓库允许内置令牌按作业权限调度、创建标签及发布。
