# 会议信息与网络统计契约 v1

`window.plusCall('state', …)` 在主端和独立共享端各返回自己的 `meetingStats`，包括 `joined:false` 时。沿用原 `media` 消息。旧版页面、读失败或字段不可用时允许缺项，未知用 `null`，零是有效测量。只用于展示，不参与鉴权、控制或共享绑定。

## 主进程接入

由 bars / 整合方接入 `app/main.cjs`。统计分支提供 `app/meeting-totals.cjs`，桥安装参数不变。

```js
const totals = require('./meeting-totals.cjs')(); // 每场一个，跨轮询复用
// 每轮在 updateGuest 内取得 remote.meetingStats，仅取仍有效的当前共享窗口。
// 在原有 wc / guest 身份和生命周期检查之后、发送 media 之前调用一次。
data.meetingStats = totals.update(snapshot?.meetingStats, guestStats);
// 显式离会、换房、非重试的主页面重建时
totals.reset();
```

- 主端取原始 `snapshot`，包括 `joined:false`，不能只读被裁为 `{ joined:false }` 的 `data`。整轮读失败可传 `undefined`。共享端每轮从空开始，停止或未读取传 `null`，不要转发整份访客状态。无需新增轮询、IPC、权限或窗口。不要把这两个快照直接相加。
- 同一房间的显式 retry 若要保留本场累计，在销毁主页面前调用 `totals.reconnect()`，本次跳过 `reset()`，新房间始终 reset。桥内同房中断恢复、连接更换自动处理。
- 返回值保留下面的主端字段，增加 `guest`（共享端同形快照或 null）和 `total`（`{ upBps, downBps, sentBytes, receivedBytes, sharingMs }`）。当前速率合计需在用端都有读数。累计为本场已观测值，含已停止的共享。普通共享走主端。延时和可用带宽按端展示，不相加。未接入聚合时主端字段可单独使用。

## 单端字段

| 字段 | 含义 |
| --- | --- |
| `phase` | `idle` 未开始或已离会，`connecting` 加入中，`joined` 已入会，`reconnecting` 连接中断。原 `joined` 仍决定会控可用性 |
| `startedAtMs`, `meetingMs` | 全会开始 UTC 毫秒和全会时长毫秒。仅采信当前会议的服务端创建时间，缺失均为 null |
| `joinedMs`, `sharingMs` | 本端已观测参会时长、已启用屏幕或共享音频发送的时长，毫秒。未入会不计时，中断暂停。发送不保证对端收到 |
| `participantCount`, `isModerator` | Jitsi 可见端点数（含本机，可能含共享端）、本机是否主持人；不推断人数或身份 |
| `network.status` | `unknown` 无可用样本，`live` 当前，`offline` 连接中断或浏览器报告离线，`stale` 近期无新样本。后两者不显示旧速率和估计 |
| `network.type`, `network.path` | 浏览器明示的连接类型（如 `wifi`、`ethernet`、`cellular`）和活动连接 `P2P` / `JVB`，均可空 |
| `network.rttMs` | 当前选定 ICE 候选对的往返毫秒 |
| `network.upBps`, `network.downBps` | 实测速率，**比特/秒**，首样本及不可比时为空 |
| `network.availableUpBps`, `network.availableDownBps` | WebRTC 当前候选对给出的可用带宽估计，比特/秒。缺失不推算，不代表互联网测速 |
| `network.sentBytes`, `network.receivedBytes` | 本端本场活动 WebRTC 传输累计字节，按连接计，不叠加轨道或本地观看 |

建议界面跟随约 900 毫秒一次的原状态刷新，计时用返回值。若超过 5 秒没有收到消息，将当前网络值视作过期，停止本地外推。不要从房间链接、昵称、首次看到会议的时刻或速率估算全会起点。统计不携带房间、成员、设备、认证信息、候选地址或原始报告。

## 来源

基线 `b458490` 的 `app/bridge.cjs` → `app/main.cjs` 中 `updateGuest` 和 `media` → `app/preload.cjs` 的 `onMedia`。只读核对 lib-jitsi-meet `f6e7527` 的 `modules/xmpp/ChatRoom.ts`、`JitsiConferenceEventManager.ts`、`JitsiConferenceEvents.ts` 和 `JitsiConference.ts`，以及 jitsi-meet `4e71bbc` 的 `react/features/base/conference/actions.any.ts` 和 `react/features/conference/components/ConferenceTimer.tsx`。后端 `muc#roominfo_created_timestamp` 经 `conference.createdTimestamp` 进入 `features/base/conference.conferenceTimestamp`，上游按 UTC 毫秒处理。
