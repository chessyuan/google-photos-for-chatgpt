# Google Photos for ChatGPT

在 Chrome 的 ChatGPT 对话里打开 Google 相册，选中照片或已处理完成的视频，即可添加为附件。

[下载扩展](https://github.com/chessyuan/google-photos-for-chatgpt/releases/latest) · [English](README.md)

## 安装

1. 从发布页下载扩展 ZIP，解压到一个固定文件夹。
2. 打开 `chrome://extensions`，启用「开发者模式」，点「加载已解压的扩展程序」，选择包含 `manifest.json` 的文件夹。
3. 刷新 ChatGPT，点 Google 相册图标。如有提示，按提示授权。选好文件后点「完成」，附件会回到当前草稿。

升级时把新版解压到原文件夹，再点扩展卡片上的「重新加载」。

## 授权与隐私

Google 可能只允许已登记的测试用户登录。授权时核对应用名 **Google Photos for ChatGPT**，相册权限应为 `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`。网页账号选择器还可能请求 `openid`，用于同一账号续期。若要使用另一账号的相册，打开「连接与隐私」，点「选择其他 Google 账号」。[账号与授权](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.zh-CN.md) · [隐私政策](PRIVACY.zh-CN.md)

单张图片上限 20 MB，单个视频 100 MB，每次合计 200 MB。ChatGPT 也有自己的上传限制。[故障排查](troubleshooting.md)

独立开发。[开发文档](docs/DEVELOPMENT.md) · [安全说明](SECURITY.zh-CN.md) · [MIT 许可](LICENSE)
