# Google Photos for ChatGPT

Attach photos and ready-to-download videos from Google Photos to a ChatGPT conversation in Chrome. Pick the files you want in Google's official Picker. The extension passes them to ChatGPT from browser memory.

[Download the extension](https://github.com/chessyuan/google-photos-for-chatgpt/releases/latest) · [简体中文](README.zh-CN.md)

## Install

1. Download the extension ZIP from the release assets and extract it to a permanent folder.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the folder containing `manifest.json`.
3. Reload ChatGPT and click the Google Photos icon. Confirm access if prompted, select your files, and click **Done** to add them to the current draft.

To upgrade, extract the new ZIP into the same folder and click **Reload** on the extension card.

## Access and privacy

Google may restrict sign-in to registered test users. On the consent screen, check the app name **Google Photos for ChatGPT** and the scope `https://www.googleapis.com/auth/photospicker.mediaitems.readonly`. The web account chooser may also request `openid` to renew access for the same account. To pick from another account, use **Connection and privacy → Choose another Google account**. [OAuth and account setup](docs/OAUTH_PRIVACY_AND_ARCHITECTURE.md) · [Privacy](PRIVACY.md)

Each selection can contain up to 200 MB. Individual limits are 20 MB per image and 100 MB per video. ChatGPT may apply lower limits. [Troubleshooting](troubleshooting.md)

Independent project. [Development](docs/DEVELOPMENT.md) · [Security](SECURITY.md) · [MIT license](LICENSE)
