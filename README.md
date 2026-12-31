# EverMeet

[简体中文](README.zh-CN.md)

EverMeet is an unofficial Jitsi Meet desktop client for Windows and Linux. Share a presentation with sound and let each listener adjust the presenter’s voice and shared audio separately.

<img src="docs/images/share.png" alt="Chat alongside a shared color palette" width="49%"> <img src="docs/images/members.png" alt="Floating member grid with microphone and camera controls" width="49%">

<img src="docs/images/create.png" alt="System picker and audio choices on Linux" width="49%"> <img src="docs/images/volume.png" alt="Voice and shared audio for a linked participant" width="49%">

<img src="docs/images/join.png" alt="Join as a guest or sign in as a host" width="49%"> <img src="docs/images/settings.png" alt="Audio and video settings with search" width="49%">

*Offline demo with fictional participants. Some controls and messages are still in Chinese.*

## Features and roadmap

| Feature | Status |
| --- | --- |
| **Joining and hosting** | |
| Join a room with its HTTPS link and a display name | Implemented |
| Save recent rooms locally and clear them at any time | Implemented |
| Review and revoke trust for each meeting site | Implemented |
| Wait for the host and join automatically when the meeting starts | Implemented |
| Sign in as host on sites using a compatible jitsi-go-openid setup | Implemented |
| Try host sign-in while waiting or when no moderator is present | Implemented |
| Clear the saved sign-in for one site | Implemented |
| **Devices** | |
| Check microphone input and preview the camera before joining | Implemented |
| Start with the microphone and camera off | Implemented |
| Switch microphones or cameras during a call | Implemented |
| Choose a speaker on supported systems | Implemented |
| **In a call and reconnecting** | |
| See participants by name in a video grid with avatar placeholders | Implemented |
| Pin the controls below the video or let them float | Implemented |
| Focus the controls with F6 and toggle full screen with F11 | Implemented |
| See join, leave and host arrival notices | Implemented |
| Receive a summary without names when the window loses focus | Implemented |
| Stay in the call view during a connection loss and retry manually | Implemented |
| Use Classic web to join via a lobby or enter a room password | Implemented |
| **Meeting chat** | |
| Send messages to everyone or choose a private recipient | Implemented |
| Distinguish namesakes with local numbers and stop sending when the recipient leaves | Implemented |
| Keep separate drafts and unread counts for each conversation | Implemented |
| Edit bold, italic and inline code or switch to Markdown source | Implemented |
| Copy message source with sensitive link safeguards | Implemented |
| Follow joins and departures in the timeline and clear local chat history | Implemented |
| **Host controls on compatible servers** | |
| Ask the server to mute a participant without turning their mic on | Implemented |
| Grant a moderator role or remove a participant after confirmation | Implemented |
| Open or close the lobby where supported | Implemented |
| Admit or decline individual lobby requests | Implemented |
| **Settings and controls** | |
| Search settings before or during a meeting | Implemented |
| Mirror your local camera preview | Implemented |
| Cycle grid, speaker and single views or double-click to focus and return | Implemented |
| Use or disable M, V, P, D and W for mic, camera, people, sharing and layout | Implemented |
| See speaker, moderator and device indicators | Implemented |
| Inspect available participant bitrate, codec, resolution and frame rate | Implemented |
| Open the meeting title to compare main RTP rates with estimated upload capacity | Implemented |
| Open per-channel volume from a tile to mute or reset | Implemented |
| Switch core settings and call controls between English and Chinese | Implemented |
| Reset mirroring, layout and video quality without changing site permissions | Implemented |
| Open chat with C and stop sharing with Shift+D | Implemented |
| **Floating members** | |
| Keep current speaker names on top without showing video | Implemented |
| Follow the active speaker or display a resizable grid | Implemented |
| Double-click to pin a tile and double-click again to hide it temporarily | Implemented |
| Restore hidden tiles or unpin without changing the main view | Implemented |
| Toggle mic and camera or return to the meeting from the floating window | Implemented |
| **Screen and system audio** | |
| Share video with your current identity | Implemented |
| Share video, system audio or both through an additional guest | Implemented |
| Choose a display on Windows and Linux X11 | Implemented |
| Choose in system picker on Linux Wayland with desktop-provided sources | In progress |
| Improve independent sharing across Jitsi deployments and web clients | In progress |
| Set a video preset or customize resolution, frame rate and clarity preference | Implemented |
| Save a shared audio preset or customize channel and bitrate targets | Implemented |
| Stop shared audio when meeting playback cannot be excluded | Implemented |
| Check capture, outgoing tracks and measured send rates separately | Implemented |
| **Volume** | |
| Adjust outgoing voice and shared sound independently | Implemented |
| Set local voice and shared sound levels per linked participant | Implemented |
| **Watching a share** | |
| Open a share in a separate window or a floating view | Implemented |
| Zoom at the pointer with Ctrl + wheel and drag the picture, then fit it back to the window | Implemented |
| Keep audio in the main window when watching separately | Implemented |
| **Local diagnostics** | |
| Follow and filter local logs and export redacted JSONL | Implemented |
| Turn off detailed logging or clear stored events | Implemented |
| **Platforms and roadmap** | |
| Windows x64 installer with process exclusion on supported builds | Implemented |
| Linux x86_64 AppImage with verifiable native PipeWire stereo sources | Implemented |
| Share audio from a single application | Planned |
| Localize all controls and messages in English and Chinese | In progress |
| EverMeet 1.0 Preview 1 | In progress |
| macOS support in the longer term | Planned |

## Get started

1. Open [Actions](https://github.com/Loong-OvO/EverMeet/actions/workflows/preview.yml) and choose a successful run with an unexpired `EverMeet-DEV-` artifact for your platform. GitHub requires sign-in to download artifacts. [Releases](https://github.com/Loong-OvO/EverMeet/releases) contains older builds under the previous name.
2. Unzip the artifact and check the included SHA-256 digest. Both builds are unsigned. Run the Windows installer or make the Linux AppImage executable and open it. Linux requires FUSE 2 and a working browser sandbox.
3. Enter a trusted HTTPS room link and nickname. Choose guest (访客加入) or host (主持人登录), click Join (加入会议) and confirm the site.
4. Open Share screen (共享屏幕), choose video and audio separately, then start (开启共享). Independent sharing adds a guest and needs a server that allows guests. Clear the checkbox for video only under your current identity.
5. Open Chat in the header. Under People and volume, adjust playback, open Float members or use available host controls.

**System audio can include other apps and notifications**, even when sharing a window. Linux needs eligible native stereo playback and the PipeWire tools `pw-cat` and `pw-dump`. Windows needs build 20348 or later for shared audio.

[Setup and compatibility guide in Chinese](docs/desktop.zh-CN.md)

## License

[Apache 2.0](LICENSE). See the [project notice](NOTICE) and [third-party licenses](THIRD_PARTY_NOTICES.txt).
