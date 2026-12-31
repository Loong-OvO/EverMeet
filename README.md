# Jitsi Plus

中文桌面会议客户端，当前为未签名的技术预览。主端和共享访客分别运行目标站点提供的 Jitsi Meet，使用不同的内存会话。客户端通过会议页的 APP、Redux 和 lib-jitsi-meet 操作当前会议。不同网页版本的内部接口可能改变，生产部署仍需验收。[需求](docs/requirements.md) · [架构草案](docs/architecture.md) · [路线图](docs/roadmap.md)

## 使用

1. Windows x64 运行 NSIS，Linux x86_64 给 AppImage 添加执行权限。先核对随包提供的 SHA256 摘要。Linux 需要兼容的图形环境、FUSE、沙箱和选屏门户。会前设备检查在进入会议时释放设备，会议网页重新申请权限。设备首选按标签匹配，权限不足或重名时在会内复核。
2. 输入可信 HTTPS 房间链接和昵称，去掉凭据、查询和片段。开启记忆后，本地最多保存六个简单路径和昵称，可清除。路径本身含秘密时请保持关闭。邀请会把房间链接写入剪贴板。
3. 主持人在会议页登录，逐个核查身份站点再放行跳转或弹窗。访客遵循大厅、密码和拒绝策略。部分身份服务会拒绝内嵌浏览器，令牌链接、跨应用深链尚未支持。
4. 会中移动鼠标或按 F6 唤出会控。麦克风和摄像头旁的箭头可切换设备。图钉固定底栏，为画面留出空间。窄窗下混音、成员、聊天和设置按可用空间移入「更多操作」。从这里也可复制邀请、查看接收统计、重连，或切换到「使用网页会控」。默认 Ctrl + Shift + M 切换麦克风，Ctrl + Shift + X 停止当前共享。「键盘快捷键」可改键、停用或恢复默认设置。全局注册失败时，焦点在客户端面板或独立观看窗口内才会尝试响应。网页内单独挂断后请点击离会关闭本地会话。
5. 点击标题栏中的会议名、时长或网络图标展开详情。未取得全会开始时间时，只显示已知的本机参会时间。网络速率是 WebRTC 传输读数，可用带宽是估计值，缺少数据时显示未知。按 F11 切换全屏。全屏顶栏闲置时隐藏，移至顶边或在会议网页按 F6 唤回。Esc 先关闭详情。

## 共享与接收

- 打开「共享屏幕」，每次新建默认勾选「使用独立共享」，可选整屏、系统声音或两者。点击「开启共享」，在共享窗口另行入会，确认身份后在访客网页点击共享屏幕。仅声音无需选屏。重选会销毁旧访客并再次入会。取消勾选则用当前身份调用网页注册的共享动作，仅共享画面。若网页不提供该动作，请使用网页内共享按钮。主会议和独立共享互斥，均可在会控停止。每次整屏、系统声音分别授权，默认取消。画面可包含通知和其他窗口。
- 「高级选项」显示预设目标。编辑任一值转为自定义，宽 640–3840，高 360–2160，帧率 1–60。清晰或流畅偏好设置屏幕轨 contentHint。视频上限留空为自动，100–50000 kbps 仅尝试下调可匹配的单层屏幕发送器，不提升服务器原有限制。多层编码、轨道被替换或参数不受支持时上限可能未生效，仍以接收统计为准。
- 共享访客使用单独存储分区，拒绝麦摄，静音播放。主端和访客以会议属性 plusShare 互发版本、对端 ID 和本次随机标识。观察者检查相互指向及标识一致性，同名不合并。该机制属于会议信令层关联，不授予权限，也不能对抗恶意会议服务。丢失确认、访客离开或主端重连后需重新共享。
- 在「混音」中为人声和已绑定的共享声设置本机默认音量，按人单独调整只在当次会议生效。同名标签可悬停查看编号。关联的共享访客重入时沿用同一在场主端的设置，主端离开即清除。普通网页的合并轨只能整体调节。共享画面可点击查看、缩放、全屏和尝试画中画，受桥转发和平台能力限制。「独立窗口」只接收所选视频的画面，声音仍由主会议播放。关闭窗口或按 Esc 结束观看，主会议继续。启用自动闪避后，人声活动会平滑压低已绑定共享。默认值、闪避开关和保留比例在本机保存，不存成员身份。「恢复默认并清除调整」会一并重置本场接收音量。
- 麦克风发送增益使用本地轨效果，需开麦，其他音频效果可能冲突。共享发送增益作用于独立访客音轨。已采集、已协商启用发送及接收端实际收到需分别确认。画质目标用于请求采集约束。接收统计在会议可报告时标明 P2P 或 JVB。接收数据来自活动连接的 WebRTC 统计，码率按两次采样的字节差计算，往返时间来自 ICE 连接，缺项显示横线。
- 系统声音默认关闭。Windows x64 内部版本 20348 起，使用随包的 PlusLoopback.exe 调用 WASAPI 排除本客户端进程树，其他程序和系统通知可能发送。Linux 需要本地 PipeWire、pw-dump 和 pw-cat。先播放待共享声音，仅接入可验证的原生立体声播放流，跳过 PulseAudio 代理、混音输出和无法识别的来源。新增流需重新授权。来源或隔离验证失败时停止，无普通回环或麦克风回退。两平台仍需实机复核。

### 共享音频

在会中打开「设置 → 音频 → 共享音频」，也可在选择系统声音后点击「共享音质」。返回时保留选屏前的编辑。仅在本机保存音质预设和自定义声道、码率。「恢复默认」只清除这组偏好。更改在下次开启或重选独立共享时生效，不改变正在发送的音轨、普通共享或麦克风。每次新建仍默认勾选独立共享，每次采集都需要授权。

- 自动优先立体声，码率交给会议和网络调整。均衡在发送前合成单声道，目标上限 48 kbps。高保真优先立体声，目标上限 160 kbps。自定义可选单声道或立体声，目标上限为 24 至 256 kbps 的整数。
- 共享成员通过 Jitsi 的 audioQuality 请求声道。仅在匹配到系统声音的单层发送器时尝试设置 [WebRTC 发送上限](https://www.w3.org/TR/webrtc/#dom-rtcrtpencodingparameters-maxbitrate)，保留更低的限制。按当前连接的 [Opus 参数](https://www.rfc-editor.org/rfc/rfc7587.html#section-7.1) 判断立体声是否获准。网页可能改写协商参数。发送码率取自本机 RTP 字节差，短时可波动。会议转发、网络、源内容和解码都会影响实收。即使允许立体声，左右也可能完全相同，请在接收端核对。
- 「共享音频 → 声音诊断」可为新建独立共享选择「整屏和测试音」。先征得参会者同意，再开启共享并选屏。测试音左右交替，不采集系统声音。回送样本检查只分析本地 WAV，不授予采集权限。

## 复现

使用 Node.js 24，在仓库执行 `npm ci`、`npm test` 和 `npm start`。Windows 开发启动前会调用系统 .NET Framework x64 编译器，手动打包前先运行 `npm run build:wasapi`。首次安装需下载 Electron。运行 `npm run smoke` 进行离线客户端冒烟，Linux 无图形环境可用以下命令。

```sh
node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null . --smoke
node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null . --offline-ui
```

- 第一条在拦截到本地的同源 HTTPS 页面核对分区、Cookie、存储和权限。以画布替代桌面，先检查默认无声，再建立两对本地 WebRTC 连接发送合成人声替代信号及画面加诊断音，检查两路接收能量、解码、停共享后主音频连续性。
- 第二条仅开发态可用。固定使用虚拟麦摄和本地会议接口夹具，在隔离用户目录驱动 Electron 鼠标和键盘，覆盖权限拒绝、重试、会控、共享身份互认与撤销、窄窗口、断线、重连、退出和清除。应用截图默认写入 out/ui，可用 JITSI_PLUS_UI_SHOTS 改目录。夹具只验证交互与协议逻辑。
- 第二条追加 `--bars` 可单测标题栏、会控、详情和动态宽度。该测试使用标记为「离线样例」的时长与网络读数。无头截图按实际视图边界合成，不包含系统按钮。
- Linux 可选 `sh test/virtual-bars.sh` 实点验证。它使用已有的 KWin 6、Xwayland、KWayland 和 Qt 6 开发文件、C++ 编译器、pkg-config、Python 3、xdotool、ImageMagick 及非特权用户和网络命名空间。脚本在 out 下新建私有用户目录，在虚拟显示器内按坐标点击，只抓取应用窗口。系统按钮位置按右侧排列的 Linux 测试环境断言。每次在 JITSI_PLUS_UI_SHOTS 指定目录或 out 下另建截图目录。测试工具不随产品打包。
- `sh test/virtual-bars.sh --rtc` 在同一隔离环境用两路本地 WebRTC 逐项核对 Chromium 读数和网络浮窗。参见[统计口径和复测步骤](docs/meeting-stats.md)。
- 双端 Actions 在同一提交构建。Windows 编译 x64 采集组件，安装 NSIS 后比对组件 SHA256 并执行无采集自检。Linux 解包 AppImage。两端均比对 app.asar，启动打包应用核验冒烟标记。Linux CI 在临时 runner 使用 --no-sandbox 做纯本地冒烟，桌面默认保留沙箱。

在 Linux 运行以下离线测试，使用合成的左右独立参考、双单声道对照和独立模拟麦克风。测试通过本机真实 WebRTC 连接读取解码后的声道、收发码率及限制，协商偏好由夹具提供。PipeWire 客户端测试另建私有空设备图，覆盖实际采集链路、共享期间改预设、停止及再次授权。

```sh
env -u DISPLAY -u WAYLAND_DISPLAY node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --alsa-output-device=null --use-fake-device-for-media-stream --user-data-dir="$PWD/out/rtc-profile" test/share-audio-rtc.cjs
node test/capture-pipewire.cjs --client
```

另见[隔离采集验收](test/capture-acceptance.md)。在同一无头环境用 Electron 运行 `test/media-rtc.cjs` 可复核合成源的独立增益、双接收端、真实 RTP 统计和多画面切换。所有离线会议使用夹具代替 Jitsi 信令，未验证生产 stable-11509-2 与上游源码差异。

## 获授权后的互通验收

1. 主持人以 SSO 开会，另一台设备使用原版网页昵称入会。检查允许、拒绝、等候三种策略和双方角色。确认麦摄、设备切换、回声消除、降噪、成员和聊天正常。
2. 戴耳机做双端基线记录，开启独立共享并按大厅规则放行。记录 P2P 切 JVB 的时间、音画间隙和恢复。显式开启诊断音后网页应看到动态画面，同时听到主端语音和左右测试音。逐一静音检查无重复，在第三端核对本地调节的独立性。
3. Windows 核对进程树排除，Linux 核对 PipeWire 专用路由及 Wayland 门户。仅在隔离实验环境使用合成标定源，桌面源左右同时播放 440 / 880 Hz，会议回放独立播放 1370 Hz。把外部采集端合成的双声道 WAV 导入会前检查。标记幅度高于参考的 −40 dB、串扰高于 −20 dB 或参考音缺失均不能通过。换耳机、改变默认设备及拔插后重测。单次频谱通过不能证明系统声安全，仍须用实际远端复核。
4. 两个共享者并发，分别切换观看及音量。停止、踢出、掉线、拔屏后确认其他端继续，检查窗口、媒体与绑定释放。五人混合入会按各预设记录接收分辨率、帧率、码率、丢包和弱网恢复。分享记录前移除域名、设备、人员、凭据和原始网络日志。

## macOS 和更新验证边界

本轮仅在 Linux 离线评估，不构建或分发 macOS 包。按 [Electron 屏幕权限接口](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesgetmediaaccessstatusmediatype-windows-macos) 检查录屏状态，首次请求可触发系统授权，进入选屏前须确认已允许。拒绝、受限或未知均阻止采集，采集中复查，撤回即释放。用权限夹具验证了拒绝及撤回后画布轨结束，尚需在 macOS 验证系统弹窗、撤回通知时机及重启行为。评估 [ScreenCaptureKit 进程排除](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration/excludescurrentprocessaudio) 时还需验证 Electron 多进程播放，当前禁用 macOS 系统声。

后续需在授权环境核对 Developer ID、应用及辅助组件签名、[公证](https://www.electronjs.org/docs/latest/tutorial/code-signing)和 [Squirrel.Mac 签名要求](https://www.electronjs.org/docs/latest/api/auto-updater#macos)。本版本无自动更新。运行 npm test 时，test/preview-policy.test.cjs 仅用临时密钥和不可执行样本验证拒绝内容损坏及错误签名者、模拟启动失败后恢复已验证备份、拒绝损坏的备份。未配置证书，未测试系统签名、实际安装升级或回滚。
