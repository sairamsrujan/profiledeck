import { readFileSync } from 'node:fs';
import { defineConfig } from 'wxt';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// The extension only ever touches web.whatsapp.com. Keep this list in sync with
// docs/STORE-LISTING.md (permission justifications).
const WHATSAPP = 'https://web.whatsapp.com/*';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifestVersion: 3,
  hooks: {
    // WXT takes the popup's <title> as the toolbar tooltip; use the localised one.
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = '__MSG_actionTitle__';
    },
  },
  vite: () => ({
    define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  }),
  manifest: {
    name: '__MSG_extName__',
    short_name: '__MSG_extShortName__',
    description: '__MSG_extDescription__',
    default_locale: 'en',
    minimum_chrome_version: '111',
    permissions: ['storage', 'tabGroups'],
    host_permissions: [WHATSAPP],
    action: {
      default_title: '__MSG_actionTitle__',
    },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    // WhatsApp's own workers load these files; they must be reachable from that
    // origin only.
    web_accessible_resources: [
      {
        resources: ['worker-core.js', 'worker/prelude-module.js', 'worker/prelude-classic.js'],
        matches: [WHATSAPP],
      },
    ],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+W', mac: 'Alt+Shift+W' },
      },
      'open-profile-1': {
        suggested_key: { default: 'Alt+Shift+1', mac: 'Alt+Shift+1' },
        description: '__MSG_commandOpenProfile1__',
      },
      'open-profile-2': {
        suggested_key: { default: 'Alt+Shift+2', mac: 'Alt+Shift+2' },
        description: '__MSG_commandOpenProfile2__',
      },
      'open-profile-3': {
        suggested_key: { default: 'Alt+Shift+3', mac: 'Alt+Shift+3' },
        description: '__MSG_commandOpenProfile3__',
      },
      'open-profile-4': { description: '__MSG_commandOpenProfile4__' },
      'open-profile-5': { description: '__MSG_commandOpenProfile5__' },
      'next-profile': { description: '__MSG_commandNextProfile__' },
    },
  },
});
