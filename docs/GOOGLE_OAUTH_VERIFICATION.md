# Google access in YuanPick

[简体中文](GOOGLE_OAUTH_VERIFICATION.zh-CN.md)

The GitHub build retains its unpacked ID and existing public client IDs. A successful local build does not establish production OAuth verification. Google may limit access to eligible accounts.

The Chrome path uses only the [Picker scope](https://developers.google.com/photos/overview/authorization). The alternate chooser adds openid to prevent silent account changes. Confirm the source account and the [destination restrictions](../release/compliance/POLICY.md). See [account handling](OAUTH_PRIVACY_AND_ARCHITECTURE.md) and [privacy](../PRIVACY.md).
