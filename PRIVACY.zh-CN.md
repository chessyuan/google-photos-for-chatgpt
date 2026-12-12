# 隐私政策 — Google Photos for ChatGPT

最后更新于 2026 年 12 月 12 日。

扩展使用 `scripting` 权限，在更新后向已授权的 ChatGPT 页面重新挂载按钮，也在自己打开的 Google 选图窗口内检查连接错误。下载所选视频时，扩展使用 `https://*.googlevideo.com/*` 网络权限跟随 Google 视频 CDN 跳转。

Google Photos for ChatGPT 是独立开源浏览器扩展，与 Google 或 OpenAI 不存在隶属、背书、赞助或官方合作关系。

## 摘要

本扩展没有自建后端、分析、广告或遥测。它通过 Chrome Identity 和 Google OAuth，让用户在 Google Photos 官方选择器中主动选择照片。只有用户明确选择的照片会在浏览器中处理，并随后交给 ChatGPT。

## Google 授权

首次连接优先使用当前 Chrome 账号。点击相册图标时，扩展通过对话页内的隔离脚本打开 Google 提供的选图链接。Chrome 可以把链接交给已安装的 Google 相册应用。如果 Chrome 打开了普通标签页，扩展会将它移入独立小窗。扩展会核对本次选图的链接、标签页和窗口。Google 确认选片后，扩展可将已完成的选图页短暂移到后台标签页并关闭，避免二次确认。

自动挂载的内容脚本在 ChatGPT 运行。扩展打开自己的选图窗口时，临时脚本会在本地检查两句固定的重新连接提示是否都已显示，只返回是或否。如果 Google 尚未确认选片，扩展可在原窗口换一次新链接。该检查不会保存或传输网页文字或照片。

- 用户可以选择 Chrome 托管当前账号授权，或通过 Google 官方账号选择器连接其他相册。Chrome 模式把选定的账号标识写入可信扩展存储。令牌由 Chrome 缓存，界面通过 Chrome 读取当前邮箱并显示。
- 扩展绝不会要求用户在扩展中输入 Google 密码。
- Google Photos 权限只有 `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`。
- 网页授权缺少已验证的账号标识时，扩展还会请求 `openid`，向 Google 的 UserInfo 接口读取账号标识，以便为所选账号续期。Chrome 托管授权使用已有的 Chrome 配置文件账号标识。“检查授权复用”会创建、读取并删除一个空选片会话。
- 此 scope 允许扩展创建、查询和删除 Picker session，并读取用户在该 Picker session 中明确选择的媒体项目。
- 扩展不会向普通用户显示 OAuth token，不会把 token 发送到项目自建服务器、写入仓库文件、网页 `localStorage` 或 Downloads。账号选择器的短期 token 保存在限制为 `TRUSTED_CONTEXTS` 的 `chrome.storage.local`，并有会话副本，使尚未过期的登录能跨浏览器重启或扩展重载恢复；ChatGPT content script 无法读取它。
- “断开 Google 相册”会清理本地授权状态和会话 token；账号选择器模式还会请求 Google 官方 revoke endpoint 撤销 token。扩展只在 `chrome.storage.local` 保存一个非敏感的断开连接布尔偏好，防止重新连接前继续后台预热。

## 照片数据

- 扩展只访问用户在 Google Photos 官方选择器中主动选中并返回的媒体项目。
- 所选媒体 bytes 从 Google 提供的媒体地址直接进入浏览器内存。
- 媒体会短暂表示为 `Blob` 和 `File`，然后交给当前 ChatGPT 附件界面。
- 扩展不会主动把所选照片保存到 Downloads 或项目自建服务器。
- 扩展不会把照片用于广告、分析、画像、模型训练或与用户操作无关的用途。

## 临时扩展数据

`chrome.storage.session` 可能短暂保存 Picker session ID、过期时间、轮询配置、窗口/标签 ID、传输元数据、文件名、MIME type、任务状态、警告和性能时间点，用于 Manifest V3 Service Worker 休眠恢复。浏览器会话结束后这些数据会清空。

`chrome.storage.local` 保存断开连接偏好，以及账号选择器的短期 token、Google 返回的过期时间、所选账号标识和选择时间。扩展不延长 token 的有效期。过期 token 不能访问 API；只对已验证的同一账号尝试 Google 静默续期。如 Google 要求重新登录或同意授权，会在下次用户操作时发起授权。任何存储区域都不会保存 refresh token、Client Secret、图片 bytes、Google 密码或私钥。断开连接会删除两份授权及账号标识。

网页选择器模式可在 Chrome 运行时通过一次性闹钟续期。下次重试时间、错误类别和次数随账号记录保存。Chrome 托管模式在需要时向 Chrome 取令牌。断开连接会清除账号记录并取消续期。选图任务结束时会释放媒体清单，历史状态保留选择数量。

## 数据流向

扩展会与以下服务通信：

- Google OAuth / Chrome Identity：完成授权。
- `photospicker.googleapis.com`：管理 Picker session 并列出用户明确选择的项目。
- Google 提供的媒体 host：获取所选照片 bytes。
- `chatgpt.com`：把所选文件交给用户当前打开的 ChatGPT 对话。

项目维护者不会收到这些数据，因为项目没有自建后端。Google 和 OpenAI 会依据各自条款和隐私政策处理其服务中的数据。

## 保留与删除

- Chrome 托管的令牌由 Chrome Identity 缓存，网页选择器的令牌保存在可信扩展存储中。“断开 Google 相册”会清理两种方式的本地状态。
- 扩展会在完成、取消、过期或失败后尽力删除 Picker session；Google 也会在服务器端使 session 过期。
- 图片 bytes 只在当前内存传输期间存在，操作结束或浏览器上下文结束后不会由扩展保留。
- `chrome.storage.session` 临时数据随浏览器会话结束而清空。
- 用户重新连接或卸载扩展会移除断开连接偏好的影响。

## 安全

生产扩展使用 Manifest V3 和仅允许本地脚本的扩展页面 Content Security Policy，不加载远程可执行代码。源码和生产构建均可在本仓库公开审查。

请勿在公开 Issue 中粘贴 access token、私人照片链接、账号信息或个人文件名。安全问题请按 [SECURITY.md](SECURITY.md) 报告。

## 政策更新

实质性变化会记录在仓库中，并更新“最后更新”日期。影响 Google 用户数据用途的改动也可能需要在发布前重新完成 OAuth 审核。

## 联系方式

一般非敏感问题可在 <https://github.com/chessyuan/google-photos-for-chatgpt/issues> 提交 Issue。安全敏感问题请查看 <https://github.com/chessyuan/google-photos-for-chatgpt/blob/main/SECURITY.md>。
