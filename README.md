# EverMeet

[简体中文](README.zh-CN.md)

EverMeet is an unofficial Jitsi Meet desktop client. Share a presentation with sound and let each listener adjust the presenter’s voice and shared audio separately.

<img src="docs/images/share.png" alt="Chat alongside a shared color palette" width="49%"> <img src="docs/images/members.png" alt="Floating member grid with microphone and camera controls" width="49%">

<img src="docs/images/create.png" alt="System picker and audio choices on Linux" width="49%"> <img src="docs/images/volume.png" alt="Voice and shared audio for a linked participant" width="49%">

<img src="docs/images/join.png" alt="Join as a guest or sign in as a host" width="49%"> <img src="docs/images/settings.png" alt="Audio and video settings with search" width="49%">

*Offline demo with fictional participants. Some controls and messages are still in Chinese.*

[Get started](#get-started) | [Downloads](https://github.com/Loong-OvO/EverMeet/releases)

## Features and roadmap

This list tracks development. Check the [release notes](https://github.com/Loong-OvO/EverMeet/releases) for what’s in your build.

✅ Implemented　🟡 Partial　🔵 In progress　⬜ Planned

### Joining a meeting

| Status | Description |
| :---: | --- |
| ✅ | Join a Jitsi Meet room with an HTTPS link and a display name |
| ✅ | Join as a guest without signing in on sites that allow it |
| ✅ | Save recent rooms locally or turn off room history |
| ✅ | Clear saved rooms from the home screen |
| ✅ | Wait for the host and join automatically when the meeting starts |
| ✅ | Cancel the wait and return to the join screen |
| ✅ | Use the classic web interface to wait in a lobby or enter a room password |

### Sign-in and permissions

| Status | Description |
| :---: | --- |
| ✅ | Confirm the exact HTTPS site and port before joining for the first time |
| ✅ | Reuse site permissions across rooms without repeating in-app device prompts |
| ✅ | Revoke trust for one site without affecting other sites |
| ✅ | Sign in as a host on sites using a compatible `jitsi-go-openid` setup |
| ✅ | Complete single sign-on in an isolated window without access to meeting devices |
| ✅ | Try host sign-in while waiting or when no moderator is present |
| ✅ | Stay in the meeting if sign-in fails or you cancel |
| ✅ | Keep sign-in cookies separate for each site, subject to the provider’s expiry rules |
| ✅ | Clear a site’s sign-in data without clearing all preferences |
| ⬜ | Open external links in the default browser with a confirmation and a copy option for safe URLs |

### Devices and settings

| Status | Description |
| :---: | --- |
| ✅ | Check your microphone level before joining |
| ✅ | Preview your camera before joining |
| ✅ | Join with the microphone and camera off by default |
| ✅ | Use WebRTC echo cancellation and noise suppression for speech |
| ✅ | Switch microphones and cameras during a call |
| ✅ | Choose a playback device on supported systems |
| ✅ | Mirror your own camera preview without flipping incoming video or shared screens |
| ✅ | Search settings by keyword from home or during a meeting |
| ✅ | Open settings on the Audio and video page |
| ✅ | Switch common controls and settings between English and Simplified Chinese |
| 🟡 | English translations for all dialogs, prompts and errors |
| ✅ | Reset layout, mirroring and video quality without changing site permissions |
| 🟡 | Manage default preferences from the home screen |
| ⬜ | Clear preferences for one room or reset all meeting preferences |

### Meeting controls and layouts

| Status | Description |
| :---: | --- |
| ✅ | Use EverMeet’s own meeting interface powered by the Jitsi SDK |
| ✅ | Open the layout menu from the top bar |
| ✅ | See everyone in a grid with names and avatar placeholders when cameras are off |
| ✅ | Follow the active speaker in speaker view |
| ✅ | Focus on one participant in single-person view |
| ⬜ | Switch to audio-only mode with confirmation and a persistent reminder in the top bar |
| ✅ | Open chat on the left and the participant list on the right |
| ✅ | Keep both panels open in wide windows or switch between them in narrow windows |
| ✅ | Keep the bottom toolbar visible or let it hide automatically |
| ✅ | Hover over the toolbar or focus it with the keyboard to reveal the corner pin |
| ✅ | Reveal the hidden header at the top edge in full screen |
| ✅ | Focus meeting controls with `F6` and toggle full screen with `F11` |
| ✅ | Toggle your microphone with `M` and your camera with `V` |
| ✅ | Open chat with `C`, participants with `P` and layouts with `W` |
| ✅ | Open sharing with `D` and stop sharing with `Shift+D` |
| ✅ | Show shortcuts with `?` or disable single-key shortcuts in settings |
| ✅ | Select text in chat and input fields without accidentally selecting meeting controls |

### Pinning a participant

| Status | Description |
| :---: | --- |
| ✅ | Double-click a video tile to pin or unpin it |
| ✅ | Double-click a name in the participant list to pin or unpin that person |
| ✅ | Switch the pin directly to another participant |
| ✅ | Keep the pinned participant in view when someone else speaks |
| ✅ | Clear the pin when a participant leaves, even if someone with the same name remains |
| ✅ | Click the pinned indicator next to the layout menu to unpin |
| ✅ | Return to the grid after unpinning a participant selected there |
| ✅ | See a notification when a pin changes, with instructions for unpinning |

### People and volume

| Status | Description |
| :---: | --- |
| ✅ | See who is speaking, moderating or sharing a screen |
| ✅ | Identify speakers by a green underline that does not move the list |
| 🔵 | See camera and microphone icons at the right edge of each participant’s row |
| ✅ | Expand a participant’s row to adjust playback on your device |
| ✅ | Balance a participant’s voice and linked screen-share audio separately |
| ✅ | Mute or reset an individual audio channel without affecting other listeners |
| ✅ | Open quick volume controls from a participant’s tile |
| 🔵 | Use one row per audio channel with a slider and mute and reset icons |
| 🔵 | See the volume percentage above the pointer while hovering or dragging |
| 🟡 | Show consistent participant avatars in tiles, the participant list and chat |

### Floating window

| Status | Description |
| :---: | --- |
| ✅ | Enter the always-on-top mini window from the top bar |
| ✅ | Show just the names of current speakers in a compact strip |
| ✅ | Follow a speaker’s video or shared screen in single-video mode |
| ✅ | Fit multiple video tiles to the available window space |
| ✅ | Reveal microphone, camera and return controls on hover or keyboard focus |
| ✅ | Keep speaker names visible when the controls collapse |
| ✅ | Double-click a pinned video in the mini window to unpin it |
| ✅ | Restore the main window to its previous size or full-screen state when closing the mini window |
| ✅ | Reuse the meeting’s video streams without playing a second copy of the audio |

### Chat and Markdown

| Status | Description |
| :---: | --- |
| ✅ | Send a message to everyone or privately to one participant |
| ✅ | Distinguish participants who share a display name with local numbers |
| ✅ | Require a new recipient selection after a participant leaves and rejoins |
| ✅ | Keep a separate draft for each conversation |
| ✅ | Track unread counts and jump to unread messages |
| ✅ | Format bold, italic and inline code as you type |
| ✅ | Switch between formatted text and Markdown source |
| ✅ | Copy the original message with its Markdown intact, subject to sensitive-link checks |
| 🔵 | Show brief copy confirmation above the button without shifting messages |
| ✅ | Select text across messages without copying names, timestamps or buttons |
| ✅ | Read join and leave events alongside the conversation |
| ✅ | Avoid duplicate messages when the server echoes your own text |
| 🔵 | Keep send errors visible without showing technical echo receipts |
| ✅ | Keep private conversations and drafts separate across meetings |
| ✅ | Clear chat history on this device |

### Moderator controls

| Status | Description |
| :---: | --- |
| ✅ | Access moderator actions from the participant list when the server grants permission |
| ✅ | Ask the server to mute a participant without remotely turning their microphone back on |
| ✅ | Remove a participant after confirmation |
| ✅ | Grant moderator privileges after confirmation |
| ✅ | Enable or disable the lobby on supported servers |
| ✅ | Admit or decline individual requests to join |
| ✅ | Recheck permissions and identity before applying an action |
| ✅ | Distinguish server rejection from an unconfirmed action |
| 🟡 | Full parity with the Jitsi web client’s moderator tools |
| ⬜ | Manage breakout rooms and control who can enter or leave |
| ⬜ | Run polls during a meeting |
| ⬜ | Collaborate on the Jitsi whiteboard |

### Screen sharing

| Status | Description |
| :---: | --- |
| ✅ | Start sharing from the meeting window without opening another meeting window |
| ✅ | Share video only under your current identity |
| ✅ | Use a separate guest connection for screen video, system audio or both |
| ✅ | Choose video and audio separately and approve each capture |
| ✅ | Choose a display on Windows or Linux X11 |
| 🟡 | Choose a source through the Wayland desktop portal, subject to desktop support |
| ✅ | Cancel source selection without falling back to the entire screen |
| ✅ | Choose a screen-sharing quality preset |
| ✅ | Set target resolution, frame rate and sharpness preferences |
| ✅ | Verify the link between a presenter and a sharing guest before publishing |
| ✅ | Ask the bridge not to send audio or video to the sharing guest |
| ✅ | Stop independent sharing if incoming media continues despite that request |
| ✅ | Retry a recoverable signaling request once without selecting the screen again |
| ✅ | Stop on permission denial or uncertain delivery of the initial request |
| 🟡 | Independent sharing across different Jitsi deployments and web clients |

### System audio

| Status | Description |
| :---: | --- |
| ✅ | Adjust outgoing microphone and shared audio levels independently |
| ✅ | Save an audio quality preset for the next share |
| ✅ | Set the channel count and target bitrate for shared audio |
| ✅ | Exclude EverMeet playback with process loopback capture on supported Windows x64 systems |
| ✅ | Capture identifiable native PipeWire stereo streams on Linux |
| ✅ | Opt in to compatible PulseAudio streams after a warning and a source check |
| ✅ | Select a specific Linux output and explicitly confirm mixed audio that may include meeting playback |
| ✅ | Stop mixed audio if the approved device or route changes |
| ✅ | Continue sharing video if audio capture is declined or isolation fails |
| ✅ | Never substitute the microphone for unavailable system audio |
| ⬜ | Choose a single application’s audio independently of the video source |

### Viewing and bandwidth

| Status | Description |
| :---: | --- |
| ✅ | Open a local preview of your own share in a separate window |
| ✅ | Preview the existing capture without requesting permission again or downloading it from the meeting |
| ✅ | Close the preview without stopping the share |
| ✅ | Watch another participant’s share in a separate window or floating viewer |
| ✅ | Zoom from 25% to 400% around the pointer with `Ctrl` and the mouse wheel |
| ✅ | Drag a zoomed-in view to pan across the screen |
| ✅ | Click the zoom percentage to fit the image to the window |
| ✅ | Play meeting audio only in the main window while watching elsewhere |
| ✅ | Request video only for sources visible in at least one meeting or viewer window |
| ✅ | Request a stream again when its window becomes visible |
| 🟡 | Stop receiving hidden video and screen shares across different bridges and peer-to-peer calls |

### Meeting and network statistics

| Status | Description |
| :---: | --- |
| ✅ | Open meeting details and network statistics from the top bar |
| ✅ | See how long you have been in the meeting |
| ✅ | See total meeting duration when the server supplies a start time |
| ✅ | Compare upload and download rates for the main and sharing connections |
| ✅ | See cumulative data sent and received across both connections |
| ✅ | Distinguish measured send rates from estimated available upload bandwidth |
| ✅ | Check each participant’s incoming bitrate and codec when available |
| ✅ | Inspect received video resolution and frame rate |
| ⬜ | View cumulative data received from each participant |
| ✅ | Check capture status, sender readiness and measured send rates in the sharing panel |

### Notifications and recovery

| Status | Description |
| :---: | --- |
| ✅ | See who joined or left in the lower-right corner |
| ✅ | Get notified when a moderator arrives |
| ✅ | Receive desktop notifications without participant names while the window is unfocused |
| ✅ | Return to the meeting by clicking a desktop notification |
| ✅ | Keep the meeting interface open while the connection recovers |
| ✅ | Retry manually or leave without closing the app |
| ✅ | Release devices on disconnect and let you restart them after reconnecting |

### Local diagnostics

| Status | Description |
| :---: | --- |
| ✅ | Follow application, SDK and capture logs in a single timeline |
| ✅ | Use the same redacted records in the terminal, diagnostics panel and export |
| ✅ | Filter by component, severity or error code |
| ✅ | Pause automatic scrolling and jump back to the latest event |
| ✅ | Trace a share attempt from source selection to the first reported failure |
| ✅ | Inspect Windows audio capture stages and HRESULT codes |
| ✅ | Export up to 300 recent events and build information as JSONL |
| ✅ | Turn off debug logging or clear local records |

### Builds and releases

| Status | Description |
| :---: | --- |
| ✅ | Windows x64 installer |
| ✅ | Linux x64 AppImage |
| ✅ | Preserve the previous installation identity and local settings on upgrade |
| ✅ | Identify development builds by their short Git commit ID |
| ✅ | Verify package downloads against SHA-256 checksums |
| ✅ | [EverMeet 1.0 Preview 1](https://github.com/Loong-OvO/EverMeet/releases/tag/v1.0.0-preview.1) |
| 🔵 | Publish stable and preview releases from GitHub Actions |
| 🔵 | Experimental macOS build for Intel Macs (x64) |
| 🔵 | Experimental macOS build for Apple silicon (ARM64) |
| 🔵 | Experimental Linux ARM64 build |
| 🔵 | Experimental Windows ARM64 build |

## Get started

Windows x64 and Linux x64 are the primary platforms.

**Experimental builds:** macOS Intel (x64), macOS Apple silicon (ARM64), Linux ARM64 and Windows ARM64 are secondary targets. They get basic code and packaging checks only. Installation, startup or media features may fail. If no macOS runner is assigned within 15 minutes, both Mac packages are omitted from that run and release.

1. Download the package for your system from [Releases](https://github.com/Loong-OvO/EverMeet/releases) and verify its SHA-256 checksum. For development builds, sign in to GitHub and download an `EverMeet-DEV-` artifact from [Actions](https://github.com/Loong-OvO/EverMeet/actions/workflows/preview.yml).
2. Run the Windows installer or make the Linux AppImage executable and open it. Both packages are unsigned. Linux requires FUSE 2 and a working browser sandbox.
3. Enter an HTTPS room link and your display name. Join as a guest or sign in as a host, then check the site before trusting it.
4. Open **Share screen**, choose what to share and confirm. Independent sharing adds a guest, so the server must allow guests. Turn it off to share video only under your own name.
5. Use the top bar to open chat, change layouts or enter the mini window. Open the participant list to adjust playback or use moderator controls.

**Sharing one window does not limit system audio to that window.** Other apps and notifications may be audible. On Linux, install `pw-cat` and `pw-dump`. A mixed output can include meeting playback, so check the device before confirming. Windows x64 system audio requires build 20348 or later.

[Setup and compatibility guide in Chinese](docs/desktop.zh-CN.md)

## License

[Apache 2.0](LICENSE). See the [project notice](NOTICE) and [third-party licenses](THIRD_PARTY_NOTICES.txt).
