# YuanPick · artwork

| Asset | Use |
|---|---|
| yuanpick-128.png | Listing icon. Centered artwork at 96 × 96 with transparent margins. |
| yuanpick-16.png, 32, 48 and 512 | Matching small extension icons and a large source for web or consent branding. Use the size and file limits currently offered by each form. |
| en/ and zh-CN/ | Native extension UI at 1280 × 800. 01 and 02 show settings before connecting in light and dark mode. 03 shows a connected test account. |
| promo-440x280.png | Small promotional tile with original illustration. |
| promo-1400x560.png | Optional marquee tile. |

The icon is drawn from [a shared vector](../../src/shared/mark.ts) and the [SVG master](../../docs/yuanpick.svg). The promotional tiles illustrate attachment selection. They contain no third-party logos, ratings, download counts, mock endorsements or simulated app UI. Both locales share the illustrations.

Screenshots come from the packaged extension surfaces in an isolated Chrome test profile. The account demo@example.test and files are synthetic. The dark screenshot shows the settings page, with no Google or ChatGPT screen reproduced. Rebuild artwork with `npm run artwork` and regenerate localized captures with `node scripts/browser-suite.mjs privacy privacy:zh` after a GitHub build. The [image specifications](https://developer.chrome.com/docs/webstore/images) apply at submission.

中文截图依次为未连接时的浅色与深色设置页、连接后的账号管理。截图仅含扩展自身真实界面和模拟数据，不能用于证明已获得 Google 授权或任何合作关系。宣传插画不作为功能截图。若正式界面变化，请重新截取。
