import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import packageMetadata from './package.json' with { type: 'json' }

const EXTENSION_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArU3i7COCluP1d1w24jyNo/YAES8ZOJCMQY6cfgVkzIv/b06aejPfVk3UgbVqoS31+YVJhf8WssYEzFiZKs8/k/UXnGamhfyC9kE4l1GHp9qSgYGaa0mbDLzgLndkrSPujazWeWFHVF22pdDzgSQ2gMG9yzKUvGDNvO3siNAnbXcd0z1cGtSyn+8XQhLVgM86n3ZSez/xHnnp0etAMUxLVy6dTxU5vVOflT2Npsc9eSVsteEUIgoXjw4wNJYpASHLHjMFLRXQZHzd/A94szX+kW8Oo2qmiK1L5gZN5gZjoES1mZJxbqyTYUkpA5DKOgRKIe+XUJntZw9pgJVxkQsQZQIDAQAB'

const OAUTH_SCOPE =
  'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'

function manifestPlugin(clientId: string, channel: string): Plugin {
  const icons = { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' }
  return {
    name: 'gpfc-manifest',
    generateBundle() {
      const manifest = {
        manifest_version: 3,
        name: '__MSG_extensionName__',
        version: channel === 'store' ? packageMetadata.version + '.1' : packageMetadata.version,
        ...(channel === 'store' ? { version_name: packageMetadata.version } : {}),
        icons,
        homepage_url: 'https://github.com/chessyuan/google-photos-for-chatgpt',
        description: '__MSG_extensionDescription__',
        default_locale: 'en',
        minimum_chrome_version: '120',
        ...(channel === 'github' ? { key: EXTENSION_PUBLIC_KEY } : {}),
        permissions: [
          'identity',
          'identity.email',
          'storage',
          'scripting',
          'alarms',
        ],
        host_permissions: [
          'https://chatgpt.com/*',
          'https://photos.google.com/*',
          'https://photospicker.googleapis.com/*',
          'https://oauth2.googleapis.com/*',
          'https://lh3.googleusercontent.com/*',
          'https://*.googlevideo.com/*',
        ],
        ...(channel === 'first' ? {} : { oauth2: { client_id: clientId, scopes: [OAUTH_SCOPE] } }),
        background: {
          service_worker: 'background.js',
          type: 'module',
        },
        action: {
          default_icon: icons,
          default_title: '__MSG_extensionName__',
          default_popup: 'popup.html',
        },
        options_page: 'options.html',
        content_scripts: [
          {
            matches: ['https://chatgpt.com/*'],
            js: ['content.js'],
            run_at: 'document_end',
          },
        ],
        content_security_policy: {
          extension_pages: "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; connect-src https://photospicker.googleapis.com https://oauth2.googleapis.com https://openidconnect.googleapis.com https://lh3.googleusercontent.com https://*.googlevideo.com",
        },
      }

      this.emitFile({
        type: 'asset',
        fileName: 'manifest.json',
        source: JSON.stringify(manifest, null, 2) + '\n',
      })
      for (const locale of ['en', 'zh_CN']) {
        this.emitFile({
          type: 'asset',
          fileName: `_locales/${locale}/messages.json`,
          source: readFileSync(
            resolve(import.meta.dirname, '_locales', locale, 'messages.json'),
            'utf8',
          ),
        })
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'GPFC_')
  const channel = process.env.YUANPICK_CHANNEL || 'github'
  if (!['github', 'first', 'store'].includes(channel)) throw Error('Unknown release channel')
  const clientId = channel === 'first' ? '' : channel === 'store' ? (process.env.YUANPICK_CHROME_ID ?? '') :
    env.GPFC_GOOGLE_CLIENT_ID?.trim() ||
    'REPLACE_WITH_CHROME_EXTENSION_OAUTH_CLIENT_ID.apps.googleusercontent.com'
  const webClientId = channel === 'first' ? '' : channel === 'store' ? (process.env.YUANPICK_WEB_ID ?? '') : env.GPFC_GOOGLE_WEB_CLIENT_ID?.trim() ?? ''
  const item = channel === 'store' ? (process.env.YUANPICK_ITEM_ID ?? '') : ''
  if (channel === 'store' && (!/^[a-p]{32}$/.test(item) || item === 'igacbcmbkglkglkindhcpmagafnboolj' ||
    ![clientId, webClientId].every(id => /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) ||
    clientId === webClientId || clientId.split('-')[0] !== webClientId.split('-')[0] ||
    [clientId, webClientId].some(id => [env.GPFC_GOOGLE_CLIENT_ID, env.GPFC_GOOGLE_WEB_CLIENT_ID].includes(id)))) {
    throw Error('Store requires a distinct item ID and matching Chrome and Web client IDs from a production project')
  }

  return {
    base: './',
    plugins: [manifestPlugin(clientId, channel)],
    define: {
      'globalThis.__YUANPICK_ITEM_ID__': JSON.stringify(item),
      'globalThis.__GPFC_GOOGLE_WEB_CLIENT_ID__': JSON.stringify(webClientId),
    },
    build: {
      outDir: mode !== 'production' ? '.cache/dev' : channel === 'github' ? 'dist' : '.cache/' + channel,
      emptyOutDir: true,
      sourcemap: mode !== 'production',
      modulePreload: false,
      rollupOptions: {
        input: {
          popup: resolve(import.meta.dirname, 'popup.html'),
          options: resolve(import.meta.dirname, 'options.html'),
          review: resolve(import.meta.dirname, 'review.html'),
          ...(mode === 'production' ? {} : { test: resolve(import.meta.dirname, 'test.html') }),
          background: resolve(import.meta.dirname, 'src/background.ts'),
        },
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
  }
})
