import { clipboard, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron';

import type { AppSettings } from '../shared/contracts';

const TRUSTED_PERMISSION_ALLOWLIST = new Set([
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read',
  'fileSystem',
]);

type NativeIntegrationOptions = {
  baseUrl: string;
  browserUserAgent: string;
  currentSettings(): AppSettings;
  isTrustedUrl(candidate: string, baseUrl: string): boolean;
  openExternal(url: string): Promise<void> | void;
};

export function isTrustedPermissionAllowed(
  permission: string,
  candidate: string,
  options: Pick<NativeIntegrationOptions, 'baseUrl' | 'currentSettings' | 'isTrustedUrl'>,
) {
  if (!options.isTrustedUrl(candidate, options.baseUrl)) {
    return false;
  }
  if (permission === 'notifications') {
    return options.currentSettings().notificationsEnabled;
  }
  return TRUSTED_PERMISSION_ALLOWLIST.has(permission);
}

export function installContextMenu(window: BrowserWindow, openExternal: NativeIntegrationOptions['openExternal']) {
  window.webContents.on('context-menu', (_event, params) => {
    const template: MenuItemConstructorOptions[] = [];
    const hasLinkTarget = Boolean(params.linkURL);
    if (params.linkURL) {
      template.push({
        label: 'Open link in browser',
        click: () => void openExternal(params.linkURL),
      });
      template.push({
        label: 'Copy link',
        click: () => clipboard.writeText(params.linkURL),
      });
    }
    if (params.editFlags.canCut) {
      template.push({ role: 'cut' });
    }
    if (params.editFlags.canCopy) {
      template.push({ role: 'copy' });
    }
    if (params.editFlags.canPaste) {
      template.push({ role: 'paste' });
    }
    if (!hasLinkTarget && params.editFlags.canSelectAll) {
      template.push({ role: 'selectAll' });
    }
    if (template.length === 0) {
      template.push({ role: 'copy' });
    }
    Menu.buildFromTemplate(template).popup({ window });
  });
}

export function installEditShortcuts(window: BrowserWindow) {
  window.webContents.on('before-input-event', (event, input) => {
    const usesCommandModifier = process.platform === 'darwin' ? input.meta : input.control;
    if (input.type !== 'keyDown' || !usesCommandModifier || input.alt) {
      return;
    }

    const key = input.key.toLowerCase();
    switch (key) {
      case 'x':
        event.preventDefault();
        window.webContents.cut();
        break;
      case 'c':
        event.preventDefault();
        window.webContents.copy();
        break;
      case 'v':
        event.preventDefault();
        window.webContents.paste();
        break;
      case 'a':
        event.preventDefault();
        window.webContents.selectAll();
        break;
      case 'z':
        event.preventDefault();
        if (input.shift) {
          window.webContents.redo();
          break;
        }
        window.webContents.undo();
        break;
      case 'y':
        event.preventDefault();
        window.webContents.redo();
        break;
      default:
        break;
    }
  });
}

export function configureSession(window: BrowserWindow, options: NativeIntegrationOptions) {
  const ses = window.webContents.session;
  ses.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const requestDetails = details as { requestingUrl?: string; requestingOrigin?: string } | undefined;
    const candidate =
      requestDetails?.requestingUrl ||
      requestDetails?.requestingOrigin ||
      requestingOrigin ||
      webContents?.getURL() ||
      options.baseUrl;
    return isTrustedPermissionAllowed(permission, candidate, options);
  });

  ses.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const requestDetails = details as { requestingUrl?: string; requestingOrigin?: string };
    const candidate =
      requestDetails.requestingUrl || requestDetails.requestingOrigin || webContents.getURL() || options.baseUrl;
    callback(isTrustedPermissionAllowed(permission, candidate, options));
  });
}

export function applyManagedWindowChrome(window: BrowserWindow, options: NativeIntegrationOptions) {
  configureSession(window, options);
  installContextMenu(window, options.openExternal);
  installEditShortcuts(window);
  window.webContents.setUserAgent(options.browserUserAgent);
}
