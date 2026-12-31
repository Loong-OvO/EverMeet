# 采集专项验收（#6、#7、#8）

## 离线复现

在本项目安装锁定依赖后运行 `npm test`。Windows x64 上先运行 `npm run build:wasapi` 编译并自检，不打开音频设备。以下 Linux 专项需要已有的 PipeWire 工具、pipewire-pulse、WirePlumber 的 policy 配置和无头 Electron。不要连接正在使用的桌面服务。

```sh
node test/capture-pipewire.cjs
node test/capture-pipewire.cjs --client
(
  unset DISPLAY WAYLAND_DISPLAY
  mkdir -p out
  export HOME="$(mktemp -d "$PWD/out/headless-XXXXXX")"
  export XDG_RUNTIME_DIR="$HOME" PIPEWIRE_RUNTIME_DIR="$HOME" PULSE_SERVER="unix:$HOME/unavailable"
  export DBUS_SESSION_BUS_ADDRESS="unix:path=$HOME/none" DBUS_SYSTEM_BUS_ADDRESS="unix:path=$HOME/none"
  node_modules/.bin/electron --headless --ozone-platform=headless --disable-gpu --disable-background-networking \
    --alsa-output-device=null --use-fake-device-for-media-stream --user-data-dir="$HOME/profile" test/capture-electron.cjs
)
```

- 前两条命令在项目内建临时音频服务，仅使用虚拟输出。第一条核对立体声、两路回放排除和声源移除。第二条驱动应用和访客，在同一进程树内启动两路合成回放，在主面板实点纯声音和重选整屏，检查外部参考音、共享轨频谱、本地 WebRTC 接收能量、音量、拒绝授权、禁声及退出。状态截图默认保存在 `out/capture-offline.png`，可通过 `EVERMEET_UI_SHOTS` 更改。会议和授权弹窗为测试夹具。
- 第三项经过 Electron 权限回调，在打开系统屏幕前拒绝原生请求，改送画布帧，音频也使用合成数据。验证取消、帧率调整、组合、拔屏事件、仅声音、设备变化及释放。以上结果不证明真实显示器、Windows WASAPI、部署站点或远端立体声可用。

## 经单独授权后在隔离实机复核

1. 旧版网页模式使用两个无敏感信息的显示器、耳机、单独的测试会议和独立接收端。主会议确认麦摄各自授权。打开共享访客，核查访客拒绝麦摄、静音播放、独立入会及双方绑定。访客菜单可选仅整屏、仅系统声音或两者。重选会销毁旧访客，需要重新入会授权。
2. Windows 和 Linux X11 核对逐屏选择。Wayland 在系统窗口中逐次选择桌面实际提供的来源。分别验证取消、拒绝、虚拟输出变化、缺少显示器映射、窗口轨与多来源拒绝。每次只共享明确选择的画面，系统声音需另行授权且不限于所选窗口。切屏、拔屏、从门户撤回、关闭访客、主端断线或离开时确认原屏指示消失，接收端画面停止。另测主会议原有共享入口。
3. Windows x64 需要系统内部版本 20348 以上和随包的 PlusLoopback.exe。确认进程树排除启动失败时停止共享并提示。Linux 先启动原生 PipeWire 立体声参考播放，只有能验证所有者、播放节点序号及左右端口的活动流可用。代理流、硬件监视器和身份不明的流不得接入。无合格来源时应停止，新增来源需重新授权。记录实际支持的播放程序。
4. 独立进程持续播放左 440 Hz、右 880 Hz 的参考信号。主会议及另一客户端窗口分别回放 1370 Hz 标记，另请远端讲话。测试仅系统声音时不应选屏或出现画面。组合模式需分别确认画面和声音。拒绝系统声音后不能发送系统声音，不能退回系统混音、麦克风或诊断音。共享音量置零、恢复及主端开关麦摄互不影响。
5. 在独立接收端检查实际入站统计与两路听感。仅在授权测试环境将共享轨双声道 WAV 交给会前隔离检查。参考缺失、标记高于 −40 dB、串扰高于 −20 dB 或可听见回声均不通过。更换默认输出、会中切换扬声器、拔插耳机并复测。隔离无法确认须先停发再重新授权。检查任务管理器或 PipeWire 图中无残留采集进程和链路，原有设备路由保持不变。
