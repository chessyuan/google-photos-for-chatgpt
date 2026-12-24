# YuanPick 授权和隐私架构

[English](OAUTH_PRIVACY_AND_ARCHITECTURE.md) · [网络及保存期限清单](../release/compliance/DATA-FLOW.md) · [隐私政策](../PRIVACY.zh-CN.md)

## 连接与选图

后台限制存储访问，清理旧磁盘令牌及提示记录。已有账号绑定或有效会话时可恢复连接。新安装未连接或用户已断开时，打开页面、悬停和定时唤醒都不会访问 Google。点击选图或主动连接时，按需由 Google 处理授权，扩展不另开确认窗口。连接后允许预建空会话。已安装的 Google 相册应用可接管选图链接，普通 Chrome 则使用专用窗口。

在 Google 相册点“完成”后直接添加附件。后台按任务核对原标签页、对话路径和临时聊天设置的哈希值，只允许对应的顶层文档下载一次。交付前再次检查，切换对话时停止。文件交给现有上传控件后即可开始上传。扩展不点发送，也无法核实接收方训练、人工访问或留存条件。详情见[发布限制](../release/compliance/POLICY.md)。

## 两种账号路径

- 原生路径由 Chrome Identity 管理 Picker 授权。identity.email 用于读取账号 ID 和显示邮箱，账号改变时停止静默复用。
- 另选 Google 账号时通过 Chrome Identity 打开 Google 网页，后台校验回调和 state。新增的网页授权用 openid 取得稳定标识。旧 Picker 授权静默续期不增加范围。不申请刷新令牌，不嵌入客户端密钥。手工隐式流仍需向平台确认。
- 网页令牌只在受信任的会话内存里。最小账号绑定加密后留在本机，用于重启后的同账号续期。断开连接清理授权记录和本地密钥，并尽可能请求撤销。已上传文件和其余授权在第三方另行删除。

## 渠道分离

解压版沿用固定公钥。商店先取得独立 ID，另配正式 OAuth 客户端。[正式验证](GOOGLE_OAUTH_VERIFICATION.zh-CN.md) · [开发和构建](DEVELOPMENT.md)
