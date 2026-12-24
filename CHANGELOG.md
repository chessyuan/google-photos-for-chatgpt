# Changelog / 更新日志

## 1.4.3 · 2026-12-24

- Removed the YuanPick confirmation window, its approval messages and the versioned notice flag. Select files directly on the first click. Google handles any required sign-in and permission requests.
- A fresh installation stays idle until the first deliberate connection or selection. Existing connections can still renew silently. Choosing Done adds files to the original draft and never sends a message.
- 移除首次连接、升级和重连时的扩展确认窗口，清除旧提示记录。点击小风车直接进入选图流程。Google 登录和授权由 Google 处理。
- 未连接时不会因悬停或打开网页而访问 Google。已连接的账号仍可静默续期。选图完成后直接添加到原草稿，不自动发送消息。

## 1.4.2 · 2026-12-23

- Choosing Done in Google Photos attaches the selected files directly to the original draft. Cancel in the Picker to stop. YuanPick does not send messages. The updated privacy notice appears once on upgrade.
- The extension checks the conversation path, tab and receiving document before handing off files. It stops if the chat changes. The small 18 px pinwheel is unchanged.
- 在 Google 相册点“完成”后，文件直接添加到原对话草稿，不再弹出“确认添加附件”。要放弃请在选择器中取消。扩展不会发送消息。升级后首次使用会显示一次新的隐私说明。
- 添加前核对对话路径、标签页及接收文档，切换对话时停止添加。保留 18 像素小风车。

## 1.4.1 · 2026-12-23

- Restored the small 18 px pinwheel above the ChatGPT composer. It fades when idle and retains the same 32 px click target. The toolbar icon and account settings are unchanged.
- 聊天输入框上方恢复为 18 像素的小风车。平时半透明，移入鼠标或键盘聚焦时恢复原色。点击范围、工具栏图标和账号设置不变。

## 1.4.0 · YuanPick · 2026-12-23 · GitHub release / GitHub 发布版

- Renamed the extension and supplied independent artwork, English and Chinese UI, light and dark layouts. The repository and unpacked ID remain unchanged.
- Added versioned permission disclosure before Google access and a separate batch decision before transfer to ChatGPT. Removed activeTab and all shipped developer pages.
- Migrated persistent Web bearer tokens to session-only handling. Encrypt the minimal same-account binding. Clean up picker jobs and attempt revocation at disconnect.
- Separated the GitHub build, ID-only Store upload and production configuration. See [sharing restrictions](release/compliance/POLICY.md).

中文说明。更名为 YuanPick，保留原仓库和固定 ID，更新图标及中英文深浅色界面。首次同意后才访问 Google，逐批确认后才下载并交给目标页面。移除 activeTab，令牌不再落盘，账号绑定加密。分离商店草稿、正式配置和 GitHub 包。本次仅通过 GitHub 发布。

## [1.3.7] - 2026-12-12

- The Picker now opens in the Google Photos web app when Chrome lets the installed app handle its links. Otherwise the extension uses a compact window. Click again to return to the same selection.
- 选图时优先打开当前 Chrome 配置中安装的 Google 相册应用。应用未接管链接时，扩展会使用独立小窗。再次点击图标可回到同一次选图。

## [1.3.6] - 2026-12-11

- When the Google Photos Picker displays its reconnect message after a long read, the extension checks for a completed selection and can retry once in the same Picker window. The chat stays at its reading position with the draft intact.
- 阅读长对话后，如果相册提示重新连接，扩展会先核对是否已经选好照片。尚未选好时，它会在同一个选图窗口换一次新链接。原对话保留阅读位置和草稿。

## [1.3.5] - 2026-12-10

- After an idle period, the first click requests a fresh Picker link. For recent standby sessions the extension checks Google's status before opening the window. Background prewarming can no longer delete a session claimed by a click.
- 闲置后首次点击会获取新的选图链接。近期预备的会话在打开窗口前向 Google 核验，后台预热与点击同时发生时也能保留正在打开的会话。

## [1.3.4] - 2026-12-10

- The Picker opens in its own standard Chrome window. Once Google confirms the selection, the extension can retire the active Picker tab without a Leave dialog and verify that the window closed. Any other tabs you opened are preserved.
- 选片在独立的 Chrome 普通窗口中打开。Google 确认选择后，扩展会关闭选片页，核实窗口消失，照片回到原聊天草稿。若你在选片窗口里另开了其他标签，这些标签会保留。

## [1.3.3] - 2026-12-10

- The extension opens Google's official auto-closing Picker link. If Google shows the Done page, the extension identifies its own redirected session tab, retires it and verifies that its popup closed. Selected files return to the original chat.
- 选片使用 Google 官方自动关闭链接。若相册仍停在“完成”页，扩展会识别本次选片跳转后的会话，关闭对应弹窗并核实关闭结果。所选文件回到原聊天。

## [1.3.2] - 2026-12-10

- Ordinary reconnection uses the previously verified Google account. Only **Choose another Google account** explicitly requests the chooser. Web accounts can use the `openid` identifier for silent renewal. Chrome-managed accounts can proceed when Chrome omits its optional scope list.
- **Check authorization reuse** in settings tests silent token renewal directly against Google Photos using an empty session.

- 普通重连沿用已核实的账号，主动切换账号时才明确要求 Google 弹出选择器。网页账号可通过 `openid` 标识静默续期。Chrome 省略权限列表时，扩展会用相册 API 核实访问权限。
- 设置页新增**检查授权复用**，用一个空会话验证 Google 相册是否接受静默续期取得的令牌。

## [1.3.1] - 2026-12-10

- A first connection uses the signed-in Chrome profile when available. Existing web connections can move silently to an already authorized, verified matching profile. A Picker click can open Google consent after a rejected token and continue the same selection.
- After Google confirms the selection, the extension returns to the chat and closes the completed Picker tab. It checks the session URL before retiring the page. Long polling intervals survive a sleeping extension worker.

- 首次连接优先使用当前 Chrome 账号。已有网页授权与 Chrome 账号匹配且已有所需权限时，点击选片会自动改用 Chrome 续期。令牌被拒绝时，同一次点击会打开 Google 授权，完成后继续选片。
- Google 确认选片后，扩展返回聊天，核对会话地址并关闭已完成的选片标签页。较长的轮询间隔可以跨后台休眠恢复。

升级已有安装时，将安装包解压到原目录，在 `chrome://extensions` 点击**重新加载**。Chrome 如要求确认新增的 `photos.google.com` 站点访问，请确认后继续。该权限用于核对待关闭的选片页。

## [1.3.0] - 2026-11-30 · Release / 正式版

- Choose **Use current Chrome account (automatic renewal)** in **Connection and privacy** to let Chrome manage tokens for the selected profile. Existing connections keep their account and sign-in method on upgrade.
- The web chooser tries to renew the last verified account silently, including after a worker restart. Concurrent clicks share one sign-in dialog when Google requests interaction. Temporary network failures retry with increasing delays.
- A click can reuse a matching Picker session request already in progress. A custom item limit starts its own request immediately. In an isolated Chrome test with a simulated 600 ms Google response, median click-to-window-request time fell from 876 ms in 1.2.1 to 482 ms in 1.3.0. [Test setup and results](PERFORMANCE.md#picker-startup-under-a-delayed-session-response)
- Interrupted selection checks retry up to twice within the session deadline. Ready files go directly to the composer. Finished jobs release their media lists and retain the selected count.

- 在**连接与隐私**中选择**使用当前 Chrome 账号（自动续期）**，可让 Chrome 为选定的账号管理令牌。升级会保留现有账号和连接方式。
- 使用网页选择器时，扩展优先为上次已核实的账号静默续期，后台重启后也能恢复调度。临时断网会逐步延长重试间隔，Google 要求重新登录时，多次点击共用一个授权窗口。
- 点击选图时可以复用正在创建的匹配会话。自定义数量会立即发起自己的请求。在隔离 Chrome 中固定模拟 Google 响应为 600 毫秒时，从点击到请求打开窗口的中位数从 1.2.1 的 876 毫秒降至 1.3.0 的 482 毫秒。[测试方法与结果](PERFORMANCE.md#picker-startup-under-a-delayed-session-response)
- 查询选图状态遇到网络中断时，会在会话期限内重试最多两次。附件就绪后立即交给输入框。已结束任务释放媒体清单并保留选择数量。

## [1.2.0] - 2026-11-23 · Release / 正式版

- Select ready videos alongside photos. The extension follows Google video CDN redirects, preserves the returned file type, and explains permission or network failures.
- Reopen the Picker while a previous window finishes closing. Pending selections are handed to the composer one at a time.
- Recover the Photos button on open chats after extension reload and align it with the visible upload control on wide composers.
- Reuse valid authorization across restarts and silently renew for the same verified account when Google permits it.

- 支持照片和已处理完成的视频混选。下载跟随 Google 视频 CDN 跳转，按实际返回格式命名，并区分权限和网络错误。
- 关闭选图窗口后可立即再打开。上一批和下一批的结果逐批交付给输入框。
- 扩展重载后会尝试恢复已打开聊天页的入口。加宽输入框时，图标跟随可见的上传控件。
- 浏览器重启后可复用仍有效的授权，并在 Google 允许时为同一已确认账号静默续期。

## [1.1.0] - release candidate

- Added Google's official account chooser with explicit account switching.
- Added honest connected/readiness states backed by a real Picker API request.
- Kept short-lived chooser tokens in browser-session storage only.
- Preserved standby Picker sessions without hidden or self-reopening Google Photos tabs.
- Added bilingual UI, privacy documentation, architecture documentation, and verification guidance.
- Strengthened build verification for the production OAuth and manifest configuration.

- 新增 Google 官方账号选择器与明确的账号切换。
- “已连接/就绪”状态必须由真实 Picker API 请求验证。
- 账号选择器的短期 token 只保存在当前浏览器会话。
- 保留 standby Picker session，但不创建隐藏或自动重开的 Google 相册标签页。
- 增加中英文界面、隐私说明、技术原理和 OAuth 验证指南。
- 加强生产 OAuth 与 manifest 构建校验。

## [1.0.0] - 2026-08-15

- Initial open-source release with Google Photos Picker, ChatGPT attachment handoff, session lifecycle management, and installable `dist/`.
- 首次开源发布，包含 Google Photos Picker、ChatGPT 附件导入、session 生命周期管理和可安装的 `dist/`。

[1.3.0]: https://github.com/chessyuan/google-photos-for-chatgpt/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/chessyuan/google-photos-for-chatgpt/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/chessyuan/google-photos-for-chatgpt/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/chessyuan/google-photos-for-chatgpt/releases/tag/v1.0.0
