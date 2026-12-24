# YuanPick · Troubleshooting / 常见问题

| Symptom / 现象 | What to check / 处理 |
|---|---|
| Not configured / 未配置 | The ID reservation ZIP cannot sign in. Check the installed channel and actual extension ID. 商店首包仅用于取得 ID，需另行配置两个客户端。 |
| No button / 找不到按钮 | Check desktop Chrome, chatgpt.com access and a visible composer. Avoid loading two builds. Save the draft before a manual page reload. 检查站点权限、输入框和重复安装。手动刷新前先保留草稿。 |
| Old YuanPick window / 旧版弹窗 | Close the old window and reload the 1.4.3 extension from Chrome’s extensions page. Google still handles sign-in and grants. 关掉旧窗口，更新后在扩展管理页重新加载。Google 仍会按需要求登录或授权。 |
| Account mismatch / 账号不一致 | Check the active Chrome profile and the Google account shown in the Picker. Choose another account in Settings. 授权受测试用户或组织策略限制时请联系管理员。 |
| Picker reopened / 选图窗口 | Click the same button to return to an open session. For an expired session start again. Do not reuse a previous link. 应用窗口和普通窗口都由浏览器决定，过期后重新选择。 |
| Cancel a selection / 取消选图 | Cancel in Google Photos before choosing Done. Done adds files to the draft and uploads may begin immediately. 要取消，请在 Google 相册中操作。点“完成”后会直接添加到草稿，上传可能随即开始。 |
| Missing attachment / 附件未出现 | Inspect the draft first to avoid duplicates. Check supported formats, site quotas and 20 MiB per image, 100 MiB per video, 200 MiB per batch. A video may still be processing or unsupported. 检查附件、格式、大小与站点额度，避免重复提交。 |
| Disconnect / 取消授权 | Use Disconnect and check [Google connections](https://myaccount.google.com/connections). Remove ChatGPT files and conversations separately. 断开不会撤回既有上传，资料库文件需另行处理。 |

[Support](https://github.com/chessyuan/google-photos-for-chatgpt/issues) · [Privacy](PRIVACY.md) · [隐私说明](PRIVACY.zh-CN.md)。Only share sanitized steps, product versions and error categories. 请勿公开聊天、照片、账号、文件名、令牌或私人链接。
