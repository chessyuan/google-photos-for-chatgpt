# YuanPick

[English](README.md) · [隐私政策](PRIVACY.zh-CN.md) · [使用条款](TERMS.zh-CN.md) · [下载 v1.4.2 安装包](https://github.com/chessyuan/google-photos-for-chatgpt/releases/download/v1.4.2/YuanPick-1.4.2-github.zip)

在 ChatGPT 输入框旁点一下 YuanPick，从 Google 相册选择照片或已就绪的视频。点**“完成”**，文件就会直接添加到原对话草稿。你可以检查附件，自行决定是否发送。

原名 **Google Photos for ChatGPT**。[仓库地址](https://github.com/chessyuan/google-photos-for-chatgpt)、[历史版本](https://github.com/chessyuan/google-photos-for-chatgpt/releases)和解压版扩展 ID 均保留。项目按 [MIT 许可](LICENSE)独立开源。Google Photos 是 Google LLC 的商标，OpenAI 和 ChatGPT 是 OpenAI 的商标。本项目与上述厂商没有隶属或背书关系。

**1.4.2 通过 GitHub 发布。** 这是 Chrome 解压安装版，未上架 Chrome 网上应用店，未新增 Google OAuth 正式验证。Google 登录仍可能限于已获准账号。连接前请阅读[分享限制](release/compliance/POLICY.md)。

## 安装与使用

1. 使用桌面版 Chrome 120 或以上版本。解压 GitHub 安装包，在 `chrome://extensions` 开启开发者模式，选择“加载已解压的扩展程序”，指向含 manifest.json 的目录。仓库内 dist 也是同一渠道。仅在符合隐私要求的环境中使用获准分享的文件。
2. 打开 chatgpt.com 中的草稿，点击 YuanPick。先阅读告知，再决定是否连接 Google。首次同意前不会读取 Google 账号或预热选择器。在“连接与隐私”中选择 Chrome 账号或另一个 Google 账号，确认应用身份和权限范围后再授权。
3. 核对目标对话，选好文件后点“完成”即可添加。想放弃时请在选择器里取消。需要切换账号或断开时，打开工具栏弹窗或设置。

单张图片上限 20 MiB，单个视频 100 MiB，每批传输预算 200 MiB。ChatGPT 可能另有格式或额度限制。上传成功也不保证模型支持分析对应视频。

## 分享之前

扩展只读取你主动选中的文件，通过浏览器内存处理，没有自建收集服务器、广告或遥测。**发送消息前 ChatGPT 可能已经开始上传。** 个人版内容和反馈可能被用于训练。只可在获准且排除训练和后续转移的私密环境使用，不能确认时取消。扩展不能强制接收方遵守这些条件。

Chrome 账号使用 Picker 单一授权范围。网页选择其他账号时另请求 openid，确保续期仍是同一账号。原生令牌由 Chrome 托管，网页令牌仅存于扩展会话内存。断开授权无法删除对方已收到的文件。

## 升级与支持

保留原解压目录的路径，用新包完整替换目录内容，再在扩展管理页重新加载。从 1.4.1 或更早版本升级后，首次使用会显示一次更新的隐私说明。选图完成后不会再弹出附件确认框。[发布说明](https://github.com/chessyuan/google-photos-for-chatgpt/releases/tag/v1.4.2) · [开发与测试](docs/DEVELOPMENT.md) · [授权架构](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.zh-CN.md) · [常见问题](troubleshooting.md) · [安全报告](SECURITY.zh-CN.md) · [提交脱敏问题](https://github.com/chessyuan/google-photos-for-chatgpt/issues)
