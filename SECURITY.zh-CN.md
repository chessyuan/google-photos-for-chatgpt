# YuanPick 安全说明

[English](SECURITY.md)

优先通过 [GitHub 私密漏洞报告](https://github.com/chessyuan/google-photos-for-chatgpt/security/advisories/new)联系。如入口不可用，只在项目公开区询问私密联系方法。报告版本、脱敏复现步骤、预期行为和影响，不发送凭据、私人网址、媒体、聊天、账号标识或原始日志。维护重点为当前版本。旧版可能在磁盘保存授权凭据。

1.4.0 版的网页令牌只在受信任的会话内存，原生令牌由 Chrome 管理。最小持久绑定用不可导出的 Web Crypto 密钥加密。扩展无媒体存档、刷新令牌、客户端密钥、分析统计或远程执行代码。见[安全边界](release/compliance/DATA-FLOW.md)。

怀疑授权泄露时请断开连接，在 [Google](https://myaccount.google.com/connections) 移除授权，并检查浏览器环境，在接收方另行删除已上传副本。加密无法防护已遭控制的浏览器。扩展不能决定接收方的训练和保留行为。[隐私政策](PRIVACY.zh-CN.md)
