# YuanPick 隐私政策

2026 年 12 月 23 日生效 · 告知版本 2026-12-23.1 · YuanPick 1.4.0 · 由 chessyuan 独立维护的开源扩展。

## 你可以决定分享什么

YuanPick 用于向 ChatGPT 草稿添加附件。查询 Google 账号、授权或预热选择器之前，扩展先征求同意。取消或关闭告知窗口不会授权。同意记录只保存在本机。实质性变更或断开连接后会重新征求同意。Google 自己的授权流程另行进行。

扩展通过 Google 相册选择器读取你在该会话中主动选中的照片和视频。数据可能包括文件标识、文件名、日期、类型、尺寸、其他可用元数据、临时网址与文件内容。扩展无法浏览其余相册。开发者没有数据收集服务器，无法通过扩展查看你的相册，不接收照片、账号凭据或聊天记录。扩展没有广告、统计、跟踪或数据出售。

## 账号与 Google 请求

Chrome Identity 可提供当前账号标识及邮箱，用于识别连接并避免切错账号。扩展只显示邮箱，不保存邮箱。另选 Google 账号时，扩展可通过 OpenID 获取稳定标识，用于同一账号的静默续期。Google 会收到授权请求、账号提示、令牌核对或撤销请求、选择器会话操作和下载请求。扩展不索要 Google 密码。Chrome 和 Google 自行管理登录状态。

同意后，打开支持的页面、返回页面或检查连接时可能静默续期并准备空的选择会话。预热不会选取或下载照片。扩展核对目标标签页、定位上传控件、观察附件界面变化，并在自己打开的选择器窗口中检查特定连接错误。扩展不收集聊天历史、不提取草稿正文进行传输、不发送消息、不建立浏览画像。

## 交给 OpenAI 的内容

下载每批文件之前，扩展会单独询问。确认后，浏览器将文件及其文件名、类型、日期信息和内嵌元数据交给 chatgpt.com 的上传控件。即使最终放弃草稿，上传也可能已在发送消息前开始。扩展不把授权令牌、Google 账号标识或选择器链接交给 ChatGPT。OpenAI 以及有权访问该对话或工作区的人可能接触上传的内容。

个人版内容可能用于训练模型。仅在确认私密对话排除训练时继续。个人账号需先关闭“为所有人改进模型”，再新建对话并始终保持关闭。不要对该对话提交反馈、与他人分享或调用第三方操作。退出训练后提交反馈仍可能使整个对话被用于训练。扩展无法检查或约束 OpenAI 的设置、协议、保留期限、访问或后续行为。无法确认时请取消。参阅[数据控制](https://help.openai.com/en/articles/7730893)和[模型训练与反馈](https://help.openai.com/en/articles/5722486)。

## 保存和删除

Chrome 托管原生令牌，网页登录的短期令牌仅保存在受信任的扩展会话内存，到期或续期后替换。本机可保留告知版本和断开偏好。连接方式、账号绑定及续期上下文通过 AES-GCM 加密，不可导出的 Web Crypto 密钥保存在扩展的 IndexedDB 中，直至断开或卸载。加密无法防护已遭控制的浏览器环境。旧版磁盘令牌在升级时清理。扩展不保存刷新令牌或客户端密钥。文件在浏览器内存中处理，扩展不会建立媒体库或将下载文件保存到磁盘。浏览器、操作系统和接收方的存储由各自管理。

选择元数据、任务状态、可能带文件名的警告、连接状态暂存在会话内存，可跨后台休眠恢复。终止任务时释放媒体列表。已完成任务通常在一小时后的后续清理中移除，或在会话重置时清除。完成、取消、出错或断开时会尝试删除 Google 会话，网络中断时可能需等待服务端过期。

在弹窗或设置中选择“断开 Google 相册”可取消任务、移除账号绑定与同意记录、清除本地访问并尽可能请求撤销授权。保留断开偏好以阻止静默重连。请在 [Google 账号连接](https://myaccount.google.com/connections)中移除剩余授权，卸载可移除本机扩展设置。断开连接无法撤回已上传文件。请在 ChatGPT 中移除草稿附件、删除相关对话，另行删除资料库或 Space 单独保存的文件，并核对工作区保留规则和[文件保留说明](https://help.openai.com/en/articles/8983778)。

## 有限使用与联系方式

YuanPick 使用和传输来自 Google API 的信息时将遵守 Google API 服务用户数据政策、Google 相册 API 用户数据和开发者政策、Chrome 网上应用店用户数据政策及其有限使用要求。YuanPick 不授权将这些数据用于通用模型训练、广告、转售、信用决策或允许例外以外的人工查看。用户同意不能豁免这些限制。

Google 与 OpenAI 按各自政策处理数据。可查看 [Google 隐私政策](https://policies.google.com/privacy)、[OpenAI 隐私政策](https://openai.com/policies/privacy-policy/)、[Google API 用户数据政策](https://developers.google.com/terms/api-services-user-data-policy)、[Google 相册政策](https://developers.google.com/photos/support/api-policy)及 [Chrome 有限使用政策](https://developer.chrome.com/docs/webstore/program-policies/limited-use)。

一般问题请通过[支持页面](https://github.com/chessyuan/google-photos-for-chatgpt/issues)联系 chessyuan，不要公开文件、账号资料、私人链接、令牌或聊天内容。安全问题请遵循[安全报告流程](https://github.com/chessyuan/google-photos-for-chatgpt/security/policy)。访问外链时会连接到相应网站。公开网站的托管服务可能处理 IP 地址、浏览器请求头等常规访问信息。扩展不会将文件上传到该网站。
