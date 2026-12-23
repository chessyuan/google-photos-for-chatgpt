# YuanPick 1.4.2 · GitHub build

On 23 December 2026, TypeScript, ESLint, 232 tests in 26 files and 24 isolated Chrome scenarios passed. The GitHub ZIP contains 22 files. Its manifest, fixed ID, OAuth configuration and permissions match the previous release except for the version number.

- Both languages were exercised with simulated services. Two consecutive multi-photo selections and a video attached directly after Picker completion. No extra notice appeared. The two test drafts stayed intact.
- Cancelling a job before selection or switching conversations while the Picker was open produced zero media downloads. Tests also covered a disconnected account, rejected or closed consent, worker restarts and two real 310-second waits.
- A separate local upgrade from the 1.4.1 GitHub ZIP to 1.4.2 preserved the draft, clickable button and extension ID. The new disclosure appeared once before account access. The 1.3.7 migration test also passed.
- Test accounts, media and the ChatGPT page were simulated. No personal data, live provider sign-in, real upload, model processing or public store approval was tested. See [test instructions](../../docs/DEVELOPMENT.md).

本次通过 232 项自动化测试和 24 项隔离 Chrome 检查。连续两批照片和一个视频均在选图完成后直接添加，无需再次确认。取消任务和切换对话的测试均未下载文件。另用 1.4.1 安装包验证升级，草稿、按钮和扩展 ID 均保留。使用模拟账号、文件和网页，未接触个人相册或聊天记录。

# YuanPick 1.4.0 · GitHub build

The 23 December 2026 local release check passed TypeScript, ESLint and 230 tests across 26 files. All 24 isolated Chrome scenarios passed, covering the 1.3.7 upgrade, privacy decisions, sign-in simulations, account changes, idle recovery, draft preservation, attachments, cleanup, and light and dark UI in both languages. The GitHub install archive contains 22 files with manifest.json at root. It was reproduced from a clean checkout without a private configuration file.

The browser tests used synthetic identities, media and simulated services. The separate Node data-path benchmark measures memory operations, not upload latency. No production OAuth, personal chat, real user library or downstream processing was tested. [Reproduction](../../docs/DEVELOPMENT.md).

本地通过 230 个测试及 24 项隔离浏览器检查。1.3.7 升级、授权、附件与清理使用模拟数据。没有操作真实账号或私人相册，未获得任何新的平台审核结论。
