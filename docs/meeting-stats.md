# 旧版网页会控的会议信息与网络统计契约 v1

`window.plusCall('state', …)` 在主端和独立共享端各返回自己的 `meetingStats`，包括 `joined:false` 时。沿用原 `media` 消息。旧版页面、读失败或字段不可用时允许缺项，未知用 `null`，零是有效测量。只用于展示，不参与鉴权、控制或共享绑定。

## 主进程接入

`app/main.cjs` 已在原有媒体轮询中接入 `app/meeting-totals.cjs`。桥安装参数不变。

```js
const totals = require('./meeting-totals.cjs')(); // 每场一个，跨轮询复用
// 每轮在 updateGuest 内取得 remote.meetingStats，仅取仍有效的当前共享窗口。
// 在原有 wc / guest 身份和生命周期检查之后、发送 media 之前调用一次。
data.meetingStats = totals.update(snapshot?.meetingStats, guestStats);
// 显式离会、换房、非重试的主页面重建时
totals.reset();
```

- 主端取原始 `snapshot`，包括 `joined:false`，不能只读被裁为 `{ joined:false }` 的 `data`。整轮读失败可传 `undefined`。共享端每轮从空开始，停止或未读取传 `null`，不要转发整份访客状态。无需新增轮询、IPC、权限或窗口。不要把这两个快照直接相加。
- 同房显式重试在销毁主页面前调用 `totals.reconnect()`，保留本场累计。换房或主文档重新加载会清零，旧页面未完成的轮询结果会丢弃。
- 返回值保留下面的主端字段，增加 `guest`（共享端同形快照或 null）和 `total`（`{ upBps, downBps, sentBytes, receivedBytes, sharingMs }`）。当前速率合计需在用端都有读数。累计为本场已观测值，含已停止的共享。普通共享走主端。延时和可用带宽按端展示，不相加。未接入聚合时主端字段可单独使用。
- 桥内原始快照还含临时数字 `series`，聚合器按计数周期保留累计最大值，切回旧周期不重复相加。它与会议、设备及用户身份无关，聚合后移除。全会起点后到时，也会排除已停止且起点冲突的共享。重试后发现已是另一场会议时清零。

## 单端字段

| 字段 | 含义 |
| --- | --- |
| `phase` | `idle` 未开始或已离会，`connecting` 加入中，`joined` 已入会，`reconnecting` 连接中断。原 `joined` 仍决定会控可用性 |
| `startedAtMs`, `meetingMs` | 全会开始 UTC 毫秒和全会时长毫秒。仅采信当前会议的服务端创建时间，缺失均为 null |
| `joinedMs`, `sharingMs` | 本端已观测参会时长、已启用屏幕或共享音频发送的时长，毫秒。未入会不计时，中断暂停。发送不保证对端收到 |
| `participantCount`, `isModerator` | 「在线连接（含共享）」取 Jitsi 可见连接数，含本机，独立共享可能另计。不可当作人数。主持人状态只反映本机 |
| `network.status` | `unknown` 无可用样本，`live` 当前，`offline` 连接中断或浏览器报告离线，`stale` 近期无新样本。后两者不显示旧速率和估计 |
| `network.type`, `network.path` | 浏览器明示的连接类型（如 `wifi`、`ethernet`、`cellular`）和活动连接 `P2P` / `JVB`，均可空 |
| `network.rttMs` | 当前选定 ICE 候选对的往返毫秒 |
| `network.upBps`, `network.downBps` | 实测速率，**比特/秒**，首样本及不可比时为空 |
| `network.availableUpBps`, `network.availableDownBps` | WebRTC 当前候选对给出的可用带宽估计，比特/秒。缺失不推算，不代表互联网测速 |
| `network.sentBytes`, `network.receivedBytes` | 本端本场活动 WebRTC 传输累计字节，按连接计，不叠加轨道或本地观看 |
| `network.lossPct`, `network.jitterMs` | 两次可比入站 RTP 采样的丢包百分比（按包数合计），有新收包的流中最大抖动毫秒 |

建议界面跟随约 900 毫秒一次的原状态刷新，计时用返回值。若超过 5 秒没有收到消息，将当前网络值视作过期，停止本地外推。不要从房间链接、昵称、首次看到会议的时刻或速率估算全会起点。统计不携带房间、成员、设备、认证信息、候选地址或原始报告。

## 计量边界

- 参会和发送按连续两个采样点均可确认的区间累加，使用单调时钟，超过 5 秒的观测空白不计入。短于采样周期的共享可能未计入。全会时长按入会时的本机 UTC 和单调时钟推算。本机初始钟差、系统睡眠期间单调时钟停走会影响精度。
- 按 `getActivePeerConnection()` 的原生连接和各 `transport` 统计项分别取差值。新连接计入首个可见字节数，旧连接切回只算增量。计数回退时保留累计并重建该方向基线。首样本、切换、间断、时间戳未前进时不报对应瞬时速率。与原接收面板共用单次 `getStats()`，等待上限 600 毫秒。
- 流量只覆盖可观察到的 WebRTC 传输。切走后未再采到的连接尾段、无报告的传输和网页信令等可能缺失。不能据此推断网卡总流量。仅采用明确选中的成功 ICE 候选对，多对并存时不报单一 RTT 或带宽估计。

## 本地复测

项目依赖就绪后在根目录执行。Linux 实测脚本依赖宿主已有的 `unshare`、`ip`、`setpriv`、`bwrap`、`timeout` 和可用的非特权用户命名空间。每次新建 `out/stats-rtc-*`。临时网络命名空间仅含回环与内部虚拟链路，两端均留在该空间，退出即释放。Electron 使用独立会话、禁用设备权限，以画布和合成音频核对两组本地 WebRTC 收发。会议和 P2P 标志由夹具提供。

```sh
node --test test/meeting-stats.test.cjs
npm test
sh test/meeting-stats-rtc.sh
sh test/virtual-bars.sh --rtc
```

最后一项还需 [README](../README.md) 所列的虚拟桌面工具。房间、信令和画面来源为夹具。主会议与独立共享分别建立本地 WebRTC 连接，测试用 Chromium 同次传输计数和时间差核对 `meetingStats`、主进程合计及两个网络浮窗，再检查停止共享、中断、显式重试和换房。未取得全会起点时顶栏标注「本机」，详情中全会时长为「未知」。

## 来源

基线 `b458490` 的 `app/bridge.cjs` → `app/main.cjs` 中 `updateGuest` 和 `media` → `app/preload.cjs` 的 `onMedia`。只读核对 lib-jitsi-meet `f6e7527` 的 `modules/xmpp/ChatRoom.ts`、`JitsiConferenceEventManager.ts`、`JitsiConferenceEvents.ts` 和 `JitsiConference.ts`，以及 jitsi-meet `4e71bbc` 的 `react/features/base/conference/actions.any.ts` 和 `react/features/conference/components/ConferenceTimer.tsx`。后端 `muc#roominfo_created_timestamp` 经 `conference.createdTimestamp` 进入 `features/base/conference.conferenceTimestamp`，上游按 UTC 毫秒处理。

同一上游的 `conference.js` 和 `react/features/base/conference/reducer.ts` 用 `joining` 标记加入中。`modules/RTC/TraceablePeerConnection.ts` 将采样委托给原生连接，`modules/statistics/RTPStatsCollector.js` 读取候选对的上下行可用码率。
