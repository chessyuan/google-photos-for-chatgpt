# YuanPick 1.4.0 · GitHub build

The 23 December 2026 local release check passed TypeScript, ESLint and 230 tests across 26 files. All 24 isolated Chrome scenarios passed, covering the 1.3.7 upgrade, privacy decisions, sign-in simulations, account changes, idle recovery, draft preservation, attachments, cleanup, and light and dark UI in both languages. The GitHub install archive contains 22 files with manifest.json at root. It was reproduced from a clean checkout without a private configuration file.

The browser tests used synthetic identities, media and simulated services. The separate Node data-path benchmark measures memory operations, not upload latency. No production OAuth, personal chat, real user library or downstream processing was tested. [Reproduction](../../docs/DEVELOPMENT.md).

本地通过 230 个测试及 24 项隔离浏览器检查。1.3.7 升级、授权、附件与清理使用模拟数据。没有操作真实账号或私人相册，未获得任何新的平台审核结论。
