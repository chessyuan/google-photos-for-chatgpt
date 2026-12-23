import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises'

const base = 'release/website/yuanpick'
const repo = 'https://github.com/chessyuan/google-photos-for-chatgpt'
const css = `:root{color-scheme:light dark;--ink:#192035;--text:#43516b;--brand:#4739bd;--bg:#f8f9ff;--panel:white;--line:#d8def1}
@media(prefers-color-scheme:dark){:root{--ink:#f4f7ff;--text:#c8d2e8;--brand:#bab4ff;--bg:#131627;--panel:#1e2337;--line:#424964}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);font:17px/1.65 system-ui,"Microsoft YaHei",sans-serif;color:var(--text)}
main,nav,footer{max-width:920px;padding:22px clamp(18px,4vw,48px);margin:auto}
nav,footer,header{display:flex;align-items:center;gap:18px;flex-wrap:wrap}nav{font-size:15px;border-bottom:1px solid var(--line)}
b{color:var(--ink);font-size:22px;margin-right:auto;letter-spacing:-.6px}a{color:var(--brand);text-underline-offset:4px}
article{padding:24px 0 40px;scroll-margin-top:12px}article+article{border-top:1px solid var(--line)}h1,h2{color:var(--ink);line-height:1.2;letter-spacing:-.025em}
h1{font-size:clamp(32px,6vw,50px);margin:0 0 24px}h2{font-size:23px;margin-top:36px}
.hero{background:var(--panel);border:1px solid var(--line);padding:clamp(22px,5vw,48px);border-radius:24px;margin-top:16px}
.hero h1{font-size:clamp(36px,7vw,62px);margin-bottom:12px}.hero p{font-size:19px}footer{font-size:14px;border-top:1px solid var(--line)}
img{width:40px;height:40px}.cta{display:inline-block;font-weight:600;background:#5146cb;color:white;padding:10px 18px;border-radius:12px;text-decoration:none}
:focus-visible{outline:3px solid var(--brand);outline-offset:4px}`
const home = [`# YuanPick

Choose photos and videos in Google Photos and attach them to a ChatGPT draft. No intermediate download folder. Choose Done in Google Photos to add the selection directly to the draft.

## How it works

Install the open-source Chrome extension. Open a private chat and click the YuanPick icon by the message box. Read the disclosure, connect your Google account and pick the files you want. Check the destination before choosing Done. Check the draft yourself before sending.

## Before you share

Only selected items are read. YuanPick processes files in browser memory. A local account identifier enables reconnection. The developer receives no photos or chat history. ChatGPT may upload files before you send anything. Personal content and feedback can be used for model training. Use only a destination that excludes training. Cancel if unsure. Read the [privacy policy](privacy/) for details and deletion steps.

[Source and installation](${repo}) · [Get support](support/) · [Terms](terms/)`,
`# YuanPick

在 Google 相册中选取照片和视频，点“完成”即可直接添加到 ChatGPT 草稿，无需先下载到文件夹。

## 使用说明

安装开源 Chrome 扩展。在私密对话输入框旁点击 YuanPick 图标，阅读告知并连接 Google 账号。核对接收对话后，在选择器中勾选文件并点“完成”。自行检查草稿再发送。

## 分享之前

扩展只读取选中项目，在浏览器内存处理文件，使用本地账号标识重连。开发者不会收到照片或聊天记录。发送消息前 ChatGPT 可能已开始上传，个人版内容和反馈可能用于训练。请仅使用排除训练的目标，无法确认时取消。详情和删除方法见[隐私政策](privacy/#zh)。

[源码与安装](${repo}) · [获取帮助](support/#zh) · [使用条款](terms/#zh)`]
const help = [`# YuanPick support

## Connection and selection

Use a desktop Chrome profile and the same Google account in the Picker. After reading the disclosure, allow selected-item access. If a session expires, reopen YuanPick. To change accounts, choose another account in settings. Chrome can open a captured link in the Google Photos web app or use a separate browser window. Do not reuse an old Picker URL.

## No attachment appeared

Before choosing Done, check that the chat excludes training. Look at the draft before retrying to avoid duplicates. A handoff is not proof of upload. Try one small PNG or JPEG. Limits are 20 MiB per image, 100 MiB per video and 200 MiB per batch. ChatGPT may reject additional formats, including video. Save drafts before refreshing any page.

## Stop access or remove data

Use Disconnect in YuanPick, then review [Google connections](https://myaccount.google.com/connections). Remove the conversation and any separately saved files in ChatGPT. Read the [privacy policy](../privacy/) and [retention guidance](https://help.openai.com/en/articles/8983778). For other help, [open an issue](${repo}/issues) with the version, browser and a sanitized description only. Use [private reporting](${repo}/security/policy) for security issues.`,
`# YuanPick 支持

## 连接和选取

在桌面 Chrome 使用扩展，确保选择器中的 Google 账号一致。阅读告知后授权访问所选文件。会话过期时重新打开，需要换号可在设置中另选账号。Chrome 可能把链接交给已安装的 Google 相册网页应用，也可能打开独立窗口。不要复用旧选择器链接。

## 附件没有出现

点“完成”前请核实该对话排除训练。重试前请检查草稿，避免重复添加。交付不代表上传成功。可以尝试单张较小的 PNG 或 JPEG。图片每张最多 20 MiB，视频每个最多 100 MiB，每批最多 200 MiB。ChatGPT 可能拒绝部分格式，包括视频。刷新页面前请保存草稿。

## 停止访问或删除

在 YuanPick 中断开连接，再检查 [Google 连接](https://myaccount.google.com/connections)。在 ChatGPT 中删除对话及单独保存的文件。参阅[隐私政策](../privacy/#zh)和[保留说明](https://help.openai.com/en/articles/8983778)。一般问题可[提交反馈](${repo}/issues)，只提供版本、浏览器和脱敏后的问题描述。安全问题请[私下报告](${repo}/security/policy)。`]

const md = name => Promise.all(['', '.zh-CN'].map(suffix => readFile(name + suffix + '.md', 'utf8')))
function article(text, index) {
  const blocks = text.replaceAll('\r','').trim().split(/\n\n+/).map(part => {
    const tag = part.startsWith('## ') ? 'h2' : part.startsWith('# ') ? 'h1' : 'p'
    const escaped = part.replace(/^#+ /,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    const content = escaped.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" rel="noreferrer">$1</a>')
    return '<'+tag+'>'+content+'</'+tag+'>'
  })
  return '<article lang="'+(index ? 'zh-CN':'en')+'" id="'+(index ? 'zh':'en')+'">'+blocks.join('\n')+'</article>'
}
const privacy = await md('PRIVACY')
for (const [slug,title,sections] of [
  ['', 'Choose and attach photos', home], ['privacy/', 'Privacy policy', privacy],
  ['terms/', 'Terms of use', await md('TERMS')], ['support/', 'Support', help], ['offline', 'Privacy policy', privacy],
]) {
  const offline = slug === 'offline'
  const prefix = slug ? '../' : './'
  const out = offline ? 'public/privacy' : base + '/' + slug
  await mkdir(out, { recursive:true })
  const top = offline ? '' : '<a href="'+prefix+'">Home</a><a href="'+prefix+'privacy/">Privacy</a><a href="'+prefix+'terms/">Terms</a><a href="'+prefix+'support/">Support</a>'
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>YuanPick · ${title}</title>
<link rel="stylesheet" href="${offline ? './' : prefix}site.css">
<link rel="icon" href="${offline ? '../icons/48.png' : prefix+'icon.png'}"></head>
<body><nav><img src="${offline ? '../icons/48.png' : prefix+'icon.png'}" alt=""><b>YuanPick</b>${top}<a href="#en">EN</a><a href="#zh" lang="zh-CN">简体中文</a></nav>
<main>${slug ? '' : '<header class="hero"><h1>YuanPick</h1><a class="cta" href="'+repo+'" rel="noreferrer">View on GitHub</a></header>'}
${sections.map(article).join('\n').replaceAll('<h1>YuanPick</h1>', '')}</main>
<footer>Independent software by chessyuan. Google Photos is a trademark of Google LLC. ChatGPT and OpenAI are trademarks of OpenAI. No endorsement or affiliation.</footer>
</body></html>\n`
  await writeFile(out+'/index.html',html)
}
await writeFile(base+'/site.css',css+'\n')
await writeFile('public/privacy/site.css',css+'\n')
await copyFile('public/icons/512.png',base+'/icon.png')
