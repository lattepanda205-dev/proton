import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type MessageBoxOptions,
  type MenuItemConstructorOptions,
  type NativeImage,
  type Rectangle,
} from 'electron';

import { createUnreadOverlay } from './badge';
import { buildExternalLinkClickShimScript } from './externalLinkClickShim';
import { GmailClient, GmailReconnectRequiredError } from './gmailClient';
import {
  clearUserGmailOAuthConfig,
  getGmailOAuthStatus,
  getUserGmailOAuthConfig,
  setUserGmailOAuthConfig,
} from './gmailOAuthConfig';
import { GmailTokenStore } from './gmailTokenStore';
import { applyManagedWindowChrome as applyManagedWindowChromeBase, isTrustedPermissionAllowed as isTrustedPermissionAllowedBase } from './nativeIntegration';
import { NotificationCenter, type UnifiedNotification } from './notificationCenter';
import { buildProtonMailboxObserverScript } from './protonMailboxObserver';
import { buildRuntimeStatus } from './runtimeStatus';
import { buildNotificationShimScript as buildNotificationShimScriptBase, buildShellUiScript as buildShellUiScriptBase } from './shellUi';
import { SettingsStore } from './settings';
import { LogoCache } from './logoCache';
import { mapWithConcurrency, readPositiveInteger } from './utils';
import { ensureWindowsMailClientRegistration } from './windowsDefaultApps';
import {
  ACCOUNT_PARTITION_PREFIX,
  APP_ID,
  APP_NAME,
  APP_PROTOCOL,
  GMAIL_PARTITION_PREFIX,
  IPC,
  PRIMARY_ACCOUNT_ID,
  WINDOW_DEFAULT_BOUNDS,
} from '../shared/constants';
import { buildGmailQueryForFolder } from '../shared/gmail';
import type {
  AccountConfig,
  AccountProvider,
  AccountSummary,
  AddGmailAccountInput,
  AppSettings,
  ExternalLinkPromptDecision,
  ExternalLinkPromptState,
  GmailAccountConfig,
  GmailComposeInput,
  GmailOAuthConfig,
  GmailOAuthConfigInput,
  GmailThread,
  GmailThreadAction,
  GmailThreadSummary,
  NotificationPopupState,
  NotificationRequest,
  ProtonMailboxSummary,
  ProtonWorkspaceDestination,
  RuntimeStatus,
  SettingKey,
  UnifiedMessageSummary,
  WindowBoundsState,
  WorkspaceExternalItemInput,
  WorkspaceFolderId,
  WorkspaceCustomDomainIconSetInput,
  WorkspaceCustomDomainIconSetResult,
  WorkspaceCustomDomainIconRemoveResult,
  WorkspaceMailboxUpdateEvent,
  WorkspaceMailboxState,
  WorkspaceOpenItemInput,
  WorkspaceScope,
  WorkspaceSelectMailboxInput,
  WorkspaceViewMode,
} from '../shared/contracts';
import { getBaseUrl, getTrustedProductKey, isTrustedUrl, parseUnreadCount, type ProtonProductKey } from '../shared/proton';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_MODE = process.env.PROTON_COMPANION_ENABLE_TEST_API === '1';
const SUPPRESS_EXTERNAL_OPEN = process.env.PROTON_COMPANION_SUPPRESS_EXTERNAL_OPEN === '1';
const USER_DATA_OVERRIDE = process.env.PROTON_COMPANION_USER_DATA_DIR;
const GMAIL_POLL_INTERVAL_MS = readPositiveInteger(process.env.PROTON_COMPANION_GMAIL_POLL_INTERVAL_MS, 10_000);
const GMAIL_HIDDEN_POLL_INTERVAL_MS = readPositiveInteger(process.env.PROTON_COMPANION_GMAIL_HIDDEN_POLL_INTERVAL_MS, 10_000);
const PROTON_MAILBOX_REFRESH_HEARTBEAT_MS = 10_000;
const UNIFIED_ACCOUNT_CONCURRENCY = readPositiveInteger(process.env.PROTON_COMPANION_UNIFIED_ACCOUNT_CONCURRENCY, 2);
const UNIFIED_CACHE_TTL_MS = readPositiveInteger(process.env.PROTON_COMPANION_UNIFIED_CACHE_TTL_MS, 15_000);
const UNIFIED_MAX_RESULTS = readPositiveInteger(process.env.PROTON_COMPANION_UNIFIED_MAX_RESULTS, 24);
const DEFAULT_LOGO_EXTERNAL_API_URL_TEMPLATE = 'https://www.google.com/s2/favicons?domain={domain}&sz={size}';
const LOGO_EXTERNAL_API_URL_TEMPLATE =
  process.env.PROTON_COMPANION_LOGO_API_URL_TEMPLATE?.trim() || DEFAULT_LOGO_EXTERNAL_API_URL_TEMPLATE;
const LOGO_HYDRATION_MAILBOX_UPDATE_DEBOUNCE_MS = 240;
const MAILBOX_RENDER_ACK_TIMEOUT_MS = readPositiveInteger(
  process.env.PROTON_COMPANION_MAILBOX_RENDER_ACK_TIMEOUT_MS,
  1200,
);
const TEST_BIMI_VMC_NOW = process.env.PROTON_COMPANION_BIMI_VMC_NOW?.trim() || '';

function createTestTxtResolver() {
  const mockBase = process.env.PROTON_COMPANION_GMAIL_MOCK_BASE_URL?.trim();
  if (!TEST_MODE || !mockBase) {
    return undefined;
  }
  return async (name: string) => {
    const endpoint = new URL('/dns-txt', `${mockBase.replace(/\/$/, '')}/`);
    endpoint.searchParams.set('name', name);
    return new Promise<string[][]>((resolve) => {
      const request = httpGet(endpoint, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on('end', () => {
          try {
            if ((response.statusCode ?? 500) >= 400) {
              resolve([]);
              return;
            }
            const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { records?: string[][] };
            resolve(Array.isArray(payload.records) ? payload.records : []);
          } catch {
            resolve([]);
          }
        });
      });
      request.on('error', () => resolve([]));
      request.setTimeout(2_500, () => {
        request.destroy();
        resolve([]);
      });
    });
  };
}

function getBimiVmcValidationDate() {
  if (!TEST_BIMI_VMC_NOW) {
    return new Date();
  }
  const parsed = new Date(TEST_BIMI_VMC_NOW);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

if (USER_DATA_OVERRIDE) {
  mkdirSync(USER_DATA_OVERRIDE, { recursive: true });
  app.setPath('userData', USER_DATA_OVERRIDE);
}

const runtimeAppId = process.platform === 'win32' ? APP_ID : app.isPackaged ? APP_ID : `${APP_ID}.dev`;
app.setName(APP_NAME);
app.setAppUserModelId(runtimeAppId);
const browserUserAgent = buildBrowserUserAgent(process.versions.chrome);
const appWindowTitle = `${APP_NAME} ${app.getVersion()}`;
const workspaceWindowTitle = `Mail Workspace ${app.getVersion()}`;
app.userAgentFallback = browserUserAgent;
app.commandLine.appendSwitch('user-agent', browserUserAgent);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const baseUrl = getBaseUrl();
const settings = new SettingsStore();
const gmailTokenStore = new GmailTokenStore();
const gmailClient = new GmailClient({
  tokenStore: gmailTokenStore,
  openExternal,
});

let mainWindow: BrowserWindow | null = null;
let workspaceWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let overlayDescription = '';
let trayTooltip = APP_NAME;
let pendingMailto: string | null = null;
let lastExternalUrl: string | null = null;
let pendingExternalUrl: string | null = null;
let activeExternalLinkPromptId: string | null = null;
let activeExternalLinkPromptResolver: ((confirmed: boolean) => void) | null = null;
let externalLinkPromptWindow: BrowserWindow | null = null;
let boundsSaveTimer: NodeJS.Timeout | null = null;
let lastNotification:
  | {
      title: string;
      body: string;
      accountId: string | null;
      provider: AccountProvider | 'app';
      threadId: string | null;
      iconPath: string | null;
      toastXml: string | null;
      popup: NotificationPopupState | null;
    }
  | null = null;
let gmailPollTimer: NodeJS.Timeout | null = null;
const accountWindows = new Map<string, BrowserWindow>();
const companionWindows = new Map<string, BrowserWindow>();
const notificationWindows = new Map<string, BrowserWindow>();
const notificationPayloads = new Map<string, NotificationPopupState>();
const notificationItems = new Map<string, UnifiedNotification[]>();
const notificationWindowIds = new Map<number, string>();
const notificationPopupWebContentsIds = new Map<string, number>();
const externalLinkPromptWindowIds = new Map<number, string>();
const notificationTimers = new Map<string, NodeJS.Timeout>();
const externalLinkPromptQueue: ExternalLinkPromptQueueItem[] = [];
const accountUnreadCounts = new Map<string, number>();
const accountSyncStates = new Map<string, AccountSummary['syncState']>();
const accountSyncErrors = new Map<string, string | null>();
const protonMailboxCache = new Map<string, ProtonMailboxSummary[]>();
const protonMailboxHeartbeatAt = new Map<string, number>();
const logoCache = new LogoCache(() => app.getPath('userData'), {
  getExternalLogoApiTemplate: () => LOGO_EXTERNAL_API_URL_TEMPLATE,
  isExternalLogoEnrichmentEnabled: () => currentSettings().externalLogoEnrichmentEnabled,
  resolveTxtRecords: createTestTxtResolver(),
  allowInsecureLocalhostHttp: TEST_MODE,
  getVmcValidationDate: () => getBimiVmcValidationDate(),
  onLogoPersisted: () => {
    if (!currentSettings().externalLogoEnrichmentEnabled) {
      return;
    }
    scheduleLogoHydrationMailboxUpdate();
  },
  onCustomLogoChanged: () => {
    scheduleLogoHydrationMailboxUpdate();
  },
});
const pendingGmailThreadOpen = new Map<string, string>();
const gmailSeenUnreadThreads = new Map<string, Set<string>>();
const gmailPollingAccounts = new Set<string>();
const unifiedGmailThreadCache = new Map<string, { expiresAt: number; items: UnifiedMessageSummary[] }>();
const stagedGmailPollNotifications = new Map<number, { items: UnifiedNotification[]; timeout: NodeJS.Timeout | null }>();
const webContentsAccountIds = new Map<number, string>();
let workspaceLastUpdatedAt: string | null = null;
let workspaceMailboxVersion = 0;
let highestMailboxRenderAckVersion = 0;
let restoreMainWindowInFlight: Promise<BrowserWindow | null> | null = null;
let logoHydrationMailboxUpdateTimer: NodeJS.Timeout | null = null;
const gmailPollBackoffUntil = new Map<string, number>();
const gmailPollBackoffMs = new Map<string, number>();
const notificationCenter = new NotificationCenter({
  onFlush: (items) => flushUnifiedNotifications(items),
});
const NOTIFICATION_POPUP_WIDTH = 426;
const NOTIFICATION_POPUP_BASE_HEIGHT = 264;
const NOTIFICATION_POPUP_EXPANDED_HEIGHT = 334;
const NOTIFICATION_POPUP_MARGIN = 18;
const NOTIFICATION_POPUP_STACK_GAP = 14;
const NOTIFICATION_POPUP_MAX_VISIBLE = 3;
const NOTIFICATION_POPUP_AUTO_CLOSE_MS = 16_000;

type ExternalLinkPromptQueueItem = {
  id: string;
  url: string;
  resolve(confirmed: boolean): void;
};

function enqueueUnifiedNotifications(items: UnifiedNotification[]) {
  items.forEach((item) => notificationCenter.enqueue(item));
}

function clearStagedGmailPollBatchTimeout(batch: { timeout: NodeJS.Timeout | null }) {
  if (!batch.timeout) {
    return;
  }
  clearTimeout(batch.timeout);
  batch.timeout = null;
}

function flushStagedGmailPollNotificationsThroughVersion(version: number) {
  if (!Number.isFinite(version) || version <= 0 || stagedGmailPollNotifications.size === 0) {
    return;
  }
  const stagedVersions = [...stagedGmailPollNotifications.keys()].sort((left, right) => left - right);
  for (const stagedVersion of stagedVersions) {
    if (stagedVersion > version) {
      break;
    }
    const staged = stagedGmailPollNotifications.get(stagedVersion);
    if (!staged) {
      continue;
    }
    clearStagedGmailPollBatchTimeout(staged);
    stagedGmailPollNotifications.delete(stagedVersion);
    enqueueUnifiedNotifications(staged.items);
  }
  setTestApi();
}

function stageGmailPollNotificationsForMailboxVersion(items: UnifiedNotification[], mailboxVersion: number) {
  if (!Array.isArray(items) || items.length === 0 || !Number.isFinite(mailboxVersion) || mailboxVersion <= 0) {
    return;
  }
  if (highestMailboxRenderAckVersion >= mailboxVersion) {
    enqueueUnifiedNotifications(items);
    return;
  }
  const existing = stagedGmailPollNotifications.get(mailboxVersion);
  if (existing) {
    existing.items.push(...items);
    clearStagedGmailPollBatchTimeout(existing);
    existing.timeout = setTimeout(() => {
      flushStagedGmailPollNotificationsThroughVersion(mailboxVersion);
    }, MAILBOX_RENDER_ACK_TIMEOUT_MS);
    setTestApi();
    return;
  }
  const batch = {
    items: [...items],
    timeout: null as NodeJS.Timeout | null,
  };
  batch.timeout = setTimeout(() => {
    flushStagedGmailPollNotificationsThroughVersion(mailboxVersion);
  }, MAILBOX_RENDER_ACK_TIMEOUT_MS);
  stagedGmailPollNotifications.set(mailboxVersion, batch);
  setTestApi();
}

function getRuntimeIconPath(format: 'ico' | 'png' = process.platform === 'win32' ? 'ico' : 'png') {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'assets', `icon.${format}`);
  }
  return join(app.getAppPath(), 'build', `icon.${format}`);
}

function getBundledAssetPath(fileName: string) {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'assets', fileName);
  }
  return join(app.getAppPath(), 'build', fileName);
}

function getNotificationIconPath(provider: AccountProvider | 'app') {
  return provider === 'gmail' ? getBundledAssetPath('gmail-notification.png') : getRuntimeIconPath('png');
}

function getNotificationSoundPath() {
  const generatedSoundPath = getBundledAssetPath('sound.mp3');
  if (existsSync(generatedSoundPath)) {
    return generatedSoundPath;
  }
  return join(app.getAppPath(), 'sound.mp3');
}

function getWindowBoundsState(bounds: Rectangle, maximized: boolean): WindowBoundsState {
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    maximized,
  };
}

function currentSettings() {
  return settings.getAll();
}

let lastSettingsPersistErrorMessage: string | null = null;
let lastSettingsPersistErrorAt = 0;
let lastSettingsWriteFailed = false;

function reportSettingsPersistFailureIfAny() {
  const message = settings.consumeLastWriteError();
  if (!message) {
    return;
  }
  const now = Date.now();
  if (message === lastSettingsPersistErrorMessage && now - lastSettingsPersistErrorAt < 12_000) {
    return;
  }
  lastSettingsPersistErrorMessage = message;
  lastSettingsPersistErrorAt = now;
  const diskFull = /ENOSPC|no space left on device/i.test(message);
  broadcastNotice(
    diskFull
      ? 'Settings could not be saved because the disk is full. Free disk space; changes still apply for this session.'
      : `Settings could not be saved: ${message}`,
    'warn',
  );
}

function safeSettingsSet<K extends SettingKey>(key: K, value: AppSettings[K]) {
  const next = settings.set(key, value);
  lastSettingsWriteFailed = settings.hasWriteError();
  reportSettingsPersistFailureIfAny();
  return next;
}

function getLastActivePrimarySurface() {
  const stored = currentSettings().lastActivePrimarySurface;
  if (stored.kind === 'proton' && stored.accountId) {
    const account = getAccountById(stored.accountId);
    if (account?.provider === 'proton') {
      return {
        kind: 'proton' as const,
        accountId: account.id,
      };
    }
  }
  return {
    kind: 'workspace' as const,
    accountId: null,
  };
}

function rememberLastActivePrimarySurface(next: AppSettings['lastActivePrimarySurface']) {
  const current = currentSettings().lastActivePrimarySurface;
  if (current.kind === next.kind && current.accountId === next.accountId) {
    return;
  }
  safeSettingsSet('lastActivePrimarySurface', next);
  sendSettingsSnapshot();
}

const nativeIntegrationOptions = {
  baseUrl,
  browserUserAgent,
  currentSettings,
  isTrustedUrl,
  openExternal,
};

function getAccounts() {
  return currentSettings().accounts;
}

function getAccountById(accountId: string | null | undefined) {
  if (!accountId) {
    return null;
  }
  return getAccounts().find((account) => account.id === accountId) ?? null;
}

function getGmailAccountById(accountId: string | null | undefined) {
  const account = getAccountById(accountId);
  return account?.provider === 'gmail' ? account : null;
}

function getGmailAccountByEmail(email: string, excludeAccountId?: string) {
  const normalizedEmail = email.trim().toLowerCase();
  return (
    getAccounts().find(
      (account): account is GmailAccountConfig =>
        account.provider === 'gmail' &&
        account.id !== excludeAccountId &&
        String(account.email ?? '').trim().toLowerCase() === normalizedEmail,
    ) ?? null
  );
}

function getAccountPartition(account: AccountConfig) {
  if (account.provider === 'proton') {
    return account.partition;
  }
  return `${GMAIL_PARTITION_PREFIX}${account.id}`;
}

function getActiveAccountId() {
  const configured = currentSettings().activeAccountId;
  const fallback = getAccounts()[0]?.id ?? null;
  return getAccountById(configured)?.id ?? fallback;
}

function getWorkspaceAccountId() {
  const configured = currentSettings().workspaceAccountId;
  return getAccountById(configured)?.id ?? null;
}

function sanitizeWorkspaceFolderId(candidate: string | null | undefined): WorkspaceFolderId {
  switch (candidate) {
    case 'UNREAD':
    case 'STARRED':
    case 'DRAFTS':
    case 'SENT':
    case 'TRASH':
    case 'SPAM':
    case 'ARCHIVE':
    case 'OUTBOX':
      return candidate;
    default:
      return 'INBOX';
  }
}

function getWorkspaceFolderId(): WorkspaceFolderId {
  return sanitizeWorkspaceFolderId(currentSettings().workspaceFolderId);
}

function getWorkspaceScope(): WorkspaceScope {
  const configured = currentSettings().workspaceScope;
  if (configured === 'gmail') {
    const account = getAccountById(currentSettings().workspaceAccountId);
    if (account?.provider === configured) {
      return configured;
    }
  }
  return 'unified';
}

function getWorkspaceViewMode(): WorkspaceViewMode {
  return getWorkspaceScope() === 'unified' ? 'unified' : 'account';
}

function getActiveWindow() {
  const accountId = getActiveAccountId();
  return accountId ? accountWindows.get(accountId) ?? null : null;
}

function getManagedWindows() {
  return Array.from(new Set([workspaceWindow, ...accountWindows.values(), ...companionWindows.values()])).filter(
    (window): window is BrowserWindow => window !== null && !window.isDestroyed(),
  );
}

function getVisibleManagedWindows() {
  return getManagedWindows().filter((window) => window.isVisible());
}

function hasVisibleManagedWindow() {
  return getVisibleManagedWindows().length > 0;
}

function getVisibleAccountWindowCount() {
  return Array.from(accountWindows.values()).filter((window) => !window.isDestroyed() && window.isVisible()).length;
}

function getVisibleCompanionWindowCount() {
  return Array.from(companionWindows.values()).filter((window) => !window.isDestroyed() && window.isVisible()).length;
}

function getManagedWindowLabel(window: BrowserWindow) {
  if (workspaceWindow === window) {
    return 'workspace';
  }
  for (const [accountId, candidate] of accountWindows.entries()) {
    if (candidate === window) {
      return `account:${accountId}`;
    }
  }
  for (const [accountId, candidate] of companionWindows.entries()) {
    if (candidate === window) {
      return `companion:${accountId}`;
    }
  }
  return 'unknown';
}

function setMainWindow(window: BrowserWindow | null) {
  mainWindow = window;
}

function getAccountSummaries(): AccountSummary[] {
  const activeAccountId = getActiveAccountId();
  return getAccounts().map((account) => ({
    id: account.id,
    provider: account.provider,
    label: account.label,
    email: account.email,
    status: account.status,
    unreadCount: accountUnreadCounts.get(account.id) ?? 0,
    active: account.id === activeAccountId,
    visible: accountWindows.get(account.id)?.isVisible() ?? false,
    syncState: accountSyncStates.get(account.id) ?? 'idle',
    lastSyncError: accountSyncErrors.get(account.id) ?? null,
  }));
}

function touchWorkspaceState() {
  workspaceLastUpdatedAt = new Date().toISOString();
}

function bumpWorkspaceMailboxVersion() {
  workspaceMailboxVersion += 1;
  touchWorkspaceState();
}

function getWorkspaceState(): WorkspaceMailboxState {
  const scope = getWorkspaceScope();
  const accountId = scope === 'unified' ? null : getWorkspaceAccountId();
  const account = getAccountById(accountId);
  return {
    scope: account ? scope : 'unified',
    viewMode: account ? 'account' : 'unified',
    accountId: account?.id ?? null,
    provider: account?.provider ?? null,
    folderId: getWorkspaceFolderId(),
    lastUpdatedAt: workspaceLastUpdatedAt,
    mailboxVersion: workspaceMailboxVersion,
  };
}

function getTotalUnreadCount() {
  return getAccounts().reduce((total, account) => total + (accountUnreadCounts.get(account.id) ?? 0), 0);
}

function getAccountIdForWebContentsId(webContentsId: number) {
  return webContentsAccountIds.get(webContentsId) ?? null;
}

function getAccountIdForEvent(event: IpcMainEvent | IpcMainInvokeEvent) {
  return getAccountIdForWebContentsId(event.sender.id);
}

function getNotificationIdForEvent(event: IpcMainEvent | IpcMainInvokeEvent) {
  return notificationWindowIds.get(event.sender.id) ?? null;
}

function setAccountSync(accountId: string, state: AccountSummary['syncState'], error: string | null = null) {
  accountSyncStates.set(accountId, state);
  accountSyncErrors.set(accountId, error);
  sendAccountsSnapshot();
  sendRuntimeSnapshot();
}

function updateAccountConfig(accountId: string, transform: (account: AccountConfig) => AccountConfig) {
  const nextAccounts = getAccounts().map((account) => (account.id === accountId ? transform(account) : account));
  safeSettingsSet('accounts', nextAccounts);
  sendSettingsSnapshot();
  sendAccountsSnapshot();
  rebuildMenus();
}

function updateAccountStatus(accountId: string, status: AccountConfig['status'], error: string | null = null) {
  const account = getAccountById(accountId);
  if (!account || account.status === status) {
    if (error !== undefined) {
      accountSyncErrors.set(accountId, error);
      sendAccountsSnapshot();
      sendRuntimeSnapshot();
    }
    return;
  }

  updateAccountConfig(accountId, (candidate) => ({
    ...candidate,
    status,
  }));
  if (error !== undefined) {
    accountSyncErrors.set(accountId, error);
  }
}

function buildRendererUrl(
  entryName: 'index.html' | 'notification.html' | 'external-link-confirmation.html',
  query: URLSearchParams,
) {
  const devRendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (devRendererUrl) {
    const base = devRendererUrl.replace(/\/$/, '');
    const entryPath = entryName === 'index.html' ? '' : `/${entryName}`;
    return `${base}${entryPath}?${query.toString()}`;
  }
  const rendererEntry = pathToFileURL(join(__dirname, `../renderer/${entryName}`));
  rendererEntry.search = query.toString();
  return rendererEntry.toString();
}

function getLocalRendererUrl(provider: 'workspace' | 'gmail', accountId?: string | null) {
  const query = new URLSearchParams({
    provider,
  });
  if (accountId) {
    query.set('accountId', accountId);
  }
  return buildRendererUrl('index.html', query);
}

function getNotificationRendererUrl(notificationId: string) {
  return buildRendererUrl('notification.html', new URLSearchParams({ notificationId }));
}

function getExternalLinkPromptRendererUrl(promptId: string) {
  return buildRendererUrl('external-link-confirmation.html', new URLSearchParams({ promptId }));
}

function setTestApi() {
  if (!TEST_MODE) {
    return;
  }

  globalThis.__PROTON_COMPANION_TEST_API__ = {
    getState() {
      return {
        baseUrl,
        hasTray: Boolean(tray),
        overlayDescription,
        trayTooltip,
        pendingMailto,
        lastExternalUrl,
        pendingExternalUrl,
        lastNotification,
        stagedGmailPollNotificationVersions: [...stagedGmailPollNotifications.keys()].sort((left, right) => left - right),
        stagedGmailPollNotificationCount: [...stagedGmailPollNotifications.values()].reduce(
          (count, batch) => count + batch.items.length,
          0,
        ),
        highestMailboxRenderAckVersion,
        isQuitting,
        mainWindowVisible: mainWindow?.isVisible() ?? false,
        mainWindowMinimized: mainWindow?.isMinimized() ?? false,
        mainWindowMaximized: mainWindow?.isMaximized() ?? false,
        mainWindowMovable: mainWindow?.isMovable() ?? true,
        mainWindowMinimizable: mainWindow?.isMinimizable() ?? true,
        mainWindowMaximizable: mainWindow?.isMaximizable() ?? true,
        runtimeAppId,
        unreadCount: getTotalUnreadCount(),
        activeAccountId: getActiveAccountId(),
        accountWindowCount: accountWindows.size,
        companionWindowCount: companionWindows.size,
        visibleManagedWindowCount: getVisibleManagedWindows().length,
        visibleAccountWindowCount: getVisibleAccountWindowCount(),
        visibleCompanionWindowCount: getVisibleCompanionWindowCount(),
        visibleManagedWindows: getVisibleManagedWindows().map(getManagedWindowLabel),
        workspaceWindowVisible: workspaceWindow?.isVisible() ?? false,
        workspace: getWorkspaceState(),
        accounts: getAccountSummaries(),
        settings: currentSettings(),
        runtime: getRuntimeSnapshot(),
      };
    },
    closeMainWindow() {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      } else if (workspaceWindow && !workspaceWindow.isDestroyed()) {
        workspaceWindow.close();
      } else {
        hideAllWindows();
      }
      setTimeout(() => {
        if (hasVisibleManagedWindow()) {
          hideAllWindows();
        }
      }, 60);
    },
    showMainWindow() {
      return restoreMainWindow();
    },
    minimizeMainWindow() {
      mainWindow?.minimize();
    },
    maximizeMainWindow() {
      mainWindow?.maximize();
    },
    async clearAppData() {
      await clearAppData();
    },
    isPermissionAllowed(permission: string, url = baseUrl) {
      return isTrustedPermissionAllowed(permission, url);
    },
    readClipboardText() {
      return clipboard.readText();
    },
  };
}

function getMailtoFromArgv(argv: string[]) {
  return argv.find((arg) => arg.startsWith('mailto:')) ?? null;
}

function applyLaunchOnLogin(value: boolean) {
  if (process.platform !== 'win32' || !app.isPackaged) {
    return;
  }

  app.setLoginItemSettings({
    openAtLogin: value,
    path: process.execPath,
    args: value ? ['--hidden'] : [],
  });
}

function applyMailtoRegistration(value: boolean) {
  if (process.platform !== 'win32') {
    return;
  }

  if (!value) {
    app.removeAsDefaultProtocolClient('mailto');
    return;
  }

  if (process.defaultApp) {
    app.setAsDefaultProtocolClient('mailto', process.execPath, [resolve(process.argv[1] ?? '.')]);
    return;
  }

  app.setAsDefaultProtocolClient('mailto');
}

function registerAppProtocol() {
  if (process.platform !== 'win32') {
    return;
  }

  if (process.defaultApp) {
    app.setAsDefaultProtocolClient(APP_PROTOCOL, process.execPath, [resolve(process.argv[1] ?? '.')]);
    return;
  }

  app.setAsDefaultProtocolClient(APP_PROTOCOL);
}

function sendSettingsSnapshot() {
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.settingsChanged, currentSettings());
    }
  });
  sendRuntimeSnapshot();
}

function sendAccountsSnapshot() {
  const accounts = getAccountSummaries();
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.accountsChanged, accounts);
    }
  });
  sendRuntimeSnapshot();
  setTestApi();
}

function getRuntimeSnapshot(): RuntimeStatus {
  const protonAccounts = getAccounts().filter((account) => account.provider === 'proton');
  const gmailAccounts = getAccounts().filter((account) => account.provider === 'gmail');
  const gmailErrors = gmailAccounts.filter((account) => account.status !== 'connected').length;
  const gmailLastSyncError =
    gmailAccounts.map((account) => accountSyncErrors.get(account.id) ?? null).find((value) => Boolean(value)) ?? null;
  const gmailOAuthStatus = getGmailOAuthStatus();

  return buildRuntimeStatus({
    notificationsEnabled: currentSettings().notificationsEnabled,
    notificationPermission: currentSettings().notificationsEnabled ? 'granted' : 'denied',
    clipboardReady: isTrustedPermissionAllowed('clipboard-read', baseUrl),
    fileAccessReady: isTrustedPermissionAllowed('fileSystem', baseUrl),
    backgroundMonitoring: shouldKeepRunningInTray(),
    notificationGrouping: notificationCenter.isGroupingActive('proton') || notificationCenter.isGroupingActive('gmail'),
    appVersion: app.getVersion(),
    chromeVersion: process.versions.chrome,
    providerHealth: {
      proton: {
        connectedAccounts: protonAccounts.length,
        errorAccounts: protonAccounts.filter((account) => account.status !== 'connected').length,
        lastSyncError: null,
        groupingActive: notificationCenter.isGroupingActive('proton'),
      },
      gmail: {
        connectedAccounts: gmailAccounts.length,
        errorAccounts: gmailErrors,
        lastSyncError: gmailLastSyncError,
        groupingActive: notificationCenter.isGroupingActive('gmail'),
        oauthConfigured: gmailOAuthStatus.configured,
        oauthSource: gmailOAuthStatus.source,
      },
    },
  });
}

function getGmailOAuthConfigSnapshot(): GmailOAuthConfig | null {
  const config = getUserGmailOAuthConfig();
  if (!config) {
    return null;
  }
  return {
    clientId: config.clientId,
    hasClientSecret: Boolean(config.clientSecret),
    source: 'user',
  };
}

function sendRuntimeSnapshot() {
  const snapshot = getRuntimeSnapshot();
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.runtimeChanged, snapshot);
    }
  });
}

function sendWorkspaceSnapshot() {
  const snapshot = getWorkspaceState();
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.workspaceChanged, snapshot);
    }
  });
}

function sendWorkspaceMailboxUpdated(
  payload: Omit<WorkspaceMailboxUpdateEvent, 'version' | 'occurredAt'>,
): WorkspaceMailboxUpdateEvent {
  bumpWorkspaceMailboxVersion();
  const event: WorkspaceMailboxUpdateEvent = {
    ...payload,
    version: workspaceMailboxVersion,
    occurredAt: workspaceLastUpdatedAt,
  };
  sendWorkspaceSnapshot();
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.workspaceMailboxUpdated, event);
    }
  });
  setTestApi();
  return event;
}

function acknowledgeWorkspaceMailboxRendered(version: number) {
  const normalizedVersion = Math.floor(Number(version));
  if (!Number.isFinite(normalizedVersion) || normalizedVersion <= highestMailboxRenderAckVersion) {
    return;
  }
  highestMailboxRenderAckVersion = normalizedVersion;
  flushStagedGmailPollNotificationsThroughVersion(normalizedVersion);
}

function scheduleLogoHydrationMailboxUpdate() {
  if (logoHydrationMailboxUpdateTimer) {
    clearTimeout(logoHydrationMailboxUpdateTimer);
  }
  logoHydrationMailboxUpdateTimer = setTimeout(() => {
    logoHydrationMailboxUpdateTimer = null;
    invalidateUnifiedGmailCache();
    gmailClient.invalidateThreadSummaryCache();
    sendWorkspaceMailboxUpdated({
      accountId: null,
      provider: 'gmail',
      reason: 'sync',
    });
  }, LOGO_HYDRATION_MAILBOX_UPDATE_DEBOUNCE_MS);
}

function isGmailQuotaError(message: string) {
  return /quota|rate limit|ratelimit|rateLimitExceeded|429|userRateLimitExceeded/i.test(message);
}

function isGmailPermanentDeleteReconnectMessage(message: string | null | undefined) {
  return /permanently delete Trash or Spam conversations/i.test(String(message ?? ''));
}

function isGmailReconnectError(error: unknown) {
  if (error instanceof GmailReconnectRequiredError) {
    return true;
  }
  const message = String(error ?? '');
  return /Google token refresh failed \((400|401|403)\)|invalid_grant|No Gmail token is stored|sign-in session needs to be renewed|reauth[_\s-]*required/i.test(message);
}

function isTransientGmailNetworkError(error: unknown) {
  const message = String(error ?? '');
  return /fetch failed|network\s*error|internet disconnected|socket hang up|timed out|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ERR_NETWORK|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|net::/i.test(
    message,
  );
}

function clearGmailPollBackoff(accountId: string) {
  gmailPollBackoffUntil.delete(accountId);
  gmailPollBackoffMs.delete(accountId);
}

function applyGmailPollBackoff(accountId: string) {
  const currentDelay = gmailPollBackoffMs.get(accountId) ?? GMAIL_POLL_INTERVAL_MS;
  const nextDelay = Math.min(Math.max(currentDelay * 2, GMAIL_POLL_INTERVAL_MS), 5 * 60_000);
  gmailPollBackoffMs.set(accountId, nextDelay);
  gmailPollBackoffUntil.set(accountId, Date.now() + nextDelay);
}

function broadcastNotice(message: string, tone: 'info' | 'success' | 'warn' | 'danger' = 'info') {
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed()) {
      window.webContents.send(IPC.runtimeNotice, { message, tone });
    }
  });
}

function saveBoundsSoon(window: BrowserWindow, ownerAccountId: string | null = null) {
  if (boundsSaveTimer) {
    clearTimeout(boundsSaveTimer);
  }
  boundsSaveTimer = setTimeout(() => {
    if (window.isDestroyed() || window.isMinimized()) {
      return;
    }
    if (ownerAccountId && ownerAccountId !== getActiveAccountId()) {
      return;
    }
    const bounds = window.isMaximized() ? window.getNormalBounds() : window.getBounds();
    safeSettingsSet('lastWindowBounds', getWindowBoundsState(bounds, window.isMaximized()));
    sendSettingsSnapshot();
    rebuildMenus();
  }, 200);
}

let lastTrayBadgeCount = -1;
let cachedTrayImage: NativeImage | null = null;
let unreadIndicatorTimer: NodeJS.Timeout | null = null;

function scheduleUnreadIndicatorRefresh(delay = 250) {
  if (unreadIndicatorTimer) {
    clearTimeout(unreadIndicatorTimer);
  }
  unreadIndicatorTimer = setTimeout(() => {
    unreadIndicatorTimer = null;
    applyUnreadIndicators();
  }, delay);
}

function badgeLabel(count: number) {
  return count > 99 ? '99+' : String(count);
}

function createTrayBadgeOverlay(count: number, size: number) {
  if (count <= 0 || size <= 0) {
    return null;
  }
  const label = badgeLabel(count);
  const fontSize = label.length > 2 ? Math.round(size * 0.52) : Math.round(size * 0.66);
  const x = Math.round(size / 2);
  const y = Math.round(size * 0.68);
  return `
    <g>
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#C2410C" />
      <text x="${x}" y="${y}" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#FFFFFF">${label}</text>
    </g>
  `;
}

function buildBadgedTrayImage(unreadCount: number) {
  const baseIcon = nativeImage.createFromPath(getRuntimeIconPath('ico'));
  if (baseIcon.isEmpty()) {
    return baseIcon;
  }
  const size = baseIcon.getSize();
  const badgeSize = Math.max(14, Math.round(Math.min(size.width, size.height) * 0.6));
  const badgeMarkup = createTrayBadgeOverlay(unreadCount, badgeSize);
  if (!badgeMarkup) {
    return baseIcon;
  }
  const baseDataUrl = baseIcon.toDataURL();
  const badgeLeft = Math.max(0, size.width - badgeSize);
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">
      <image href="${baseDataUrl}" width="${size.width}" height="${size.height}" />
      <g transform="translate(${badgeLeft}, 0)">
        ${badgeMarkup}
      </g>
    </svg>
  `;
  return nativeImage.createFromDataURL(`data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`);
}

function applyUnreadIndicators() {
  const unreadCount = getTotalUnreadCount();
  const overlay = createUnreadOverlay(unreadCount);
  const primaryWindow = mainWindow ?? workspaceWindow ?? getActiveWindow();
  if (primaryWindow && !primaryWindow.isDestroyed()) {
    primaryWindow.setOverlayIcon(overlay, overlayDescription || APP_NAME);
  }
  for (const window of getManagedWindows()) {
    if (window === primaryWindow) {
      continue;
    }
    window.setOverlayIcon(overlay, overlayDescription || APP_NAME);
  }
  if (tray) {
    if (unreadCount !== lastTrayBadgeCount || !cachedTrayImage) {
      cachedTrayImage = unreadCount > 0 ? buildBadgedTrayImage(unreadCount) : nativeImage.createFromPath(getRuntimeIconPath('ico'));
      lastTrayBadgeCount = unreadCount;
    }
    tray.setImage(cachedTrayImage);
  }
}

function updateTrayState() {
  const unreadCount = getTotalUnreadCount();
  overlayDescription = unreadCount > 0 ? `${unreadCount} unread` : '';
  trayTooltip = unreadCount > 0 ? `${APP_NAME} - ${unreadCount} unread` : APP_NAME;
  tray?.setToolTip(trayTooltip);
  app.setBadgeCount(unreadCount);
  applyUnreadIndicators();
  scheduleUnreadIndicatorRefresh();
  sendRuntimeSnapshot();
  sendWorkspaceSnapshot();
  rebuildMenus();
  setTestApi();
}

function getExternalLinkPromptParentWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed() && focused !== externalLinkPromptWindow && focused.isVisible()) {
    return focused;
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    return mainWindow;
  }
  if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
    return workspaceWindow;
  }
  return getManagedWindows().find((window) => window.isVisible()) ?? null;
}

function destroyExternalLinkPromptWindow() {
  if (!externalLinkPromptWindow || externalLinkPromptWindow.isDestroyed()) {
    externalLinkPromptWindow = null;
    return;
  }
  externalLinkPromptWindow.close();
}

function resolveActiveExternalLinkPrompt(confirmed: boolean) {
  const resolver = activeExternalLinkPromptResolver;
  activeExternalLinkPromptResolver = null;
  activeExternalLinkPromptId = null;
  pendingExternalUrl = null;
  setTestApi();
  destroyExternalLinkPromptWindow();
  resolver?.(confirmed);
}

function getExternalLinkPromptStateForEvent(event: IpcMainEvent | IpcMainInvokeEvent): ExternalLinkPromptState | null {
  const promptId = externalLinkPromptWindowIds.get(event.sender.id);
  if (!promptId || !pendingExternalUrl || promptId !== activeExternalLinkPromptId) {
    return null;
  }
  return {
    id: promptId,
    url: pendingExternalUrl,
  };
}

async function showExternalLinkPrompt(promptId: string) {
  const parent = getExternalLinkPromptParentWindow();
  const parentBounds = parent && !parent.isDestroyed() ? parent.getBounds() : null;
  const fallbackBounds = screen.getPrimaryDisplay().workArea;
  const overlayBounds = parentBounds ?? fallbackBounds;
  const window = new BrowserWindow({
    x: overlayBounds.x,
    y: overlayBounds.y,
    width: overlayBounds.width,
    height: overlayBounds.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    movable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    modal: Boolean(parent),
    parent: parent ?? undefined,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      additionalArguments: getRendererArguments('external-link-confirmation', null, promptId),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  const webContentsId = window.webContents.id;
  externalLinkPromptWindow = window;
  externalLinkPromptWindowIds.set(webContentsId, promptId);
  window.on('closed', () => {
    externalLinkPromptWindowIds.delete(webContentsId);
    if (externalLinkPromptWindow === window) {
      externalLinkPromptWindow = null;
    }
    if (activeExternalLinkPromptId === promptId && activeExternalLinkPromptResolver) {
      resolveActiveExternalLinkPrompt(false);
    }
  });
  await loadWindowUrl(window, getExternalLinkPromptRendererUrl(promptId));
  if (window.isDestroyed()) {
    return;
  }
  if (process.platform === 'win32') {
    window.setAppDetails({
      appId: runtimeAppId,
      appIconPath: getRuntimeIconPath('ico'),
      appIconIndex: 0,
      relaunchCommand: process.execPath,
      relaunchDisplayName: APP_NAME,
    });
  }
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.show();
  window.focus();
}

async function processExternalLinkPromptQueue() {
  if (activeExternalLinkPromptResolver || externalLinkPromptQueue.length === 0) {
    return;
  }
  const next = externalLinkPromptQueue.shift();
  if (!next) {
    return;
  }
  activeExternalLinkPromptId = next.id;
  pendingExternalUrl = next.url;
  activeExternalLinkPromptResolver = (confirmed: boolean) => {
    next.resolve(confirmed);
    void processExternalLinkPromptQueue();
  };
  setTestApi();
  try {
    await showExternalLinkPrompt(next.id);
  } catch {
    resolveActiveExternalLinkPrompt(false);
  }
}

function queueExternalLinkPrompt(url: string) {
  return new Promise<boolean>((resolve) => {
    externalLinkPromptQueue.push({
      id: randomUUID(),
      url,
      resolve,
    });
    void processExternalLinkPromptQueue();
  });
}

async function openExternal(url: string) {
  const normalized = String(url ?? '').trim();
  if (!normalized) {
    return;
  }
  const confirmed = await queueExternalLinkPrompt(normalized);
  if (!confirmed) {
    return;
  }
  lastExternalUrl = normalized;
  setTestApi();
  if (!SUPPRESS_EXTERNAL_OPEN) {
    await shell.openExternal(normalized);
  }
}

function normalizeNotificationPayload(payload: unknown, accountId: string | null = null): UnifiedNotification {
  const account = getAccountById(accountId);
  const data = payload && typeof payload === 'object' ? (payload as NotificationRequest) : {};
  const sender = typeof data.sender === 'string' && data.sender.trim() ? data.sender.trim() : account?.label ?? 'Mail';
  const subject =
    typeof data.subject === 'string' && data.subject.trim()
      ? data.subject.trim()
      : typeof data.title === 'string' && data.title.trim()
        ? data.title.trim()
        : 'New email received';
  const snippet =
    typeof data.snippet === 'string' && data.snippet.trim()
      ? data.snippet.trim()
      : typeof data.body === 'string'
        ? data.body.trim()
        : '';

  return {
    provider: data.provider ?? account?.provider ?? 'app',
    accountId,
    notificationKey:
      data.notificationKey ??
      data.threadId ??
      data.messageId ??
      [accountId ?? 'app', sender, subject, snippet].filter(Boolean).join(':'),
    threadId: data.threadId ?? null,
    messageId: data.messageId ?? null,
    sender,
    subject,
    snippet,
    silent: data.silent === true,
    actions:
      account?.provider === 'gmail' && data.threadId
        ? [{ id: 'mark-read', title: 'Mark read' }]
        : [],
  };
}

function showNativeNotification(payload: unknown, accountId: string | null = null) {
  if (!currentSettings().notificationsEnabled) {
    return;
  }

  notificationCenter.enqueue(normalizeNotificationPayload(payload, accountId));
}

function createGmailThreadNotification(accountId: string, thread: GmailThread, notificationKey: string): UnifiedNotification {
  const account = getGmailAccountById(accountId);
  const lastMessage = thread.messages[thread.messages.length - 1] ?? null;
  return {
    provider: 'gmail',
    accountId,
    notificationKey,
    threadId: thread.id,
    messageId: lastMessage?.id ?? null,
    sender: lastMessage?.from || account?.label || 'Gmail',
    subject: thread.subject,
    snippet: thread.snippet,
    silent: false,
    actions: [{ id: 'mark-read', title: 'Mark read' }],
  };
}

function getGmailThreadNotificationSignature(input: {
  id: string;
  messageCount: number;
  date: string | null;
  snippet: string;
}) {
  return [input.id, String(Math.max(0, input.messageCount)), input.date ?? 'no-date', input.snippet.trim().slice(0, 160)].join(':');
}

function getGmailSummaryNotificationSignature(thread: GmailThreadSummary) {
  return getGmailThreadNotificationSignature({
    id: thread.id,
    messageCount: thread.messageCount,
    date: thread.date,
    snippet: thread.snippet,
  });
}

function getGmailThreadNotificationSignatureFromThread(thread: GmailThread) {
  const newestDate =
    thread.messages
      .map((message) => message.date)
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] ?? null;
  return getGmailThreadNotificationSignature({
    id: thread.id,
    messageCount: thread.messages.length,
    date: newestDate,
    snippet: thread.snippet,
  });
}

async function dispatchGmailOpenThread(accountId: string, threadId: string | null) {
  if (threadId) {
    pendingGmailThreadOpen.set(accountId, threadId);
  } else {
    pendingGmailThreadOpen.delete(accountId);
  }
  const window = await ensureWorkspaceWindow();
  if (!window.isDestroyed()) {
    window.webContents.send(IPC.gmailOpenThread, { accountId, threadId });
  }
}

async function openNotificationTarget(item: UnifiedNotification) {
  if (!item.accountId) {
    restoreMainWindow();
    return;
  }

  if (item.provider === 'gmail') {
    await showWorkspaceWindow({ focus: true });
    return;
  }
  await switchAccount(item.accountId, { show: true, focus: true });
}

function buildNotificationFooter(item: UnifiedNotification) {
  const account = getAccountById(item.accountId);
  return item.provider === 'gmail'
    ? [account?.label, account?.email || 'gmail.com'].filter(Boolean).join(' | ')
    : [account?.label, new URL(baseUrl).host].filter(Boolean).join(' | ');
}

function buildNotificationPopupState(items: UnifiedNotification[]): NotificationPopupState {
  const primary = items[items.length - 1];
  const iconPath = getNotificationIconPath(primary.provider);
  const soundPath = getNotificationSoundPath();
  const providerLabel =
    primary.provider === 'gmail' ? 'Gmail' : primary.provider === 'proton' ? 'Proton Mail' : APP_NAME;
  const footer = buildNotificationFooter(primary);
  const itemCount = items.length;
  const moreCount = Math.max(0, itemCount - 1);
  return {
    id: randomUUID(),
    provider: primary.provider,
    accountId: primary.accountId,
    threadId: primary.threadId,
    title: primary.subject,
    sender: primary.sender,
    subject: primary.subject,
    snippet: primary.snippet,
    footer,
    iconPath,
    iconUrl: pathToFileURL(iconPath).toString(),
    soundUrl: pathToFileURL(soundPath).toString(),
    silent: items.every((item) => item.silent),
    itemCount,
    moreCount,
    previews: items.slice(0, 2).map((item) => ({
      sender: item.sender,
      subject: item.subject,
      snippet: item.snippet,
    })),
    actions: [
      {
        id: 'open',
        title:
          primary.provider === 'proton' ? 'Open Proton Mail' : providerLabel === 'Gmail' ? 'Open Gmail' : 'Open Mail',
        tone: 'primary',
      },
      ...(items.length === 1
        ? primary.actions.map((action) => ({
            id: action.id,
            title: action.title,
            tone: 'default' as const,
          }))
        : []),
    ],
  };
}

function getNotificationPopupHeight(payload: NotificationPopupState) {
  return payload.itemCount > 1 || payload.actions.length > 1
    ? NOTIFICATION_POPUP_EXPANDED_HEIGHT
    : NOTIFICATION_POPUP_BASE_HEIGHT;
}

function getNotificationPopupBounds(index: number, height: number) {
  const workArea = screen.getPrimaryDisplay().workArea;
  return {
    width: NOTIFICATION_POPUP_WIDTH,
    height,
    x: Math.round(workArea.x + workArea.width - NOTIFICATION_POPUP_WIDTH - NOTIFICATION_POPUP_MARGIN),
    y: Math.round(
      workArea.y + workArea.height - height - NOTIFICATION_POPUP_MARGIN - index * (height + NOTIFICATION_POPUP_STACK_GAP),
    ),
  };
}

function clearNotificationTimer(notificationId: string) {
  const timer = notificationTimers.get(notificationId);
  if (!timer) {
    return;
  }
  clearTimeout(timer);
  notificationTimers.delete(notificationId);
}

function scheduleNotificationPopupClose(notificationId: string, delayMs = NOTIFICATION_POPUP_AUTO_CLOSE_MS) {
  clearNotificationTimer(notificationId);
  notificationTimers.set(
    notificationId,
    setTimeout(() => {
      void closeNotificationPopup(notificationId);
    }, delayMs),
  );
}

function syncNotificationPopupPositions() {
  let index = 0;
  for (const [notificationId, window] of notificationWindows.entries()) {
    if (window.isDestroyed()) {
      notificationWindows.delete(notificationId);
      continue;
    }
    const payload = notificationPayloads.get(notificationId);
    if (!payload) {
      continue;
    }
    const height = getNotificationPopupHeight(payload);
    const nextBounds = getNotificationPopupBounds(index, height);
    window.setBounds(nextBounds, true);
    index += 1;
  }
}

async function closeNotificationPopup(notificationId: string) {
  clearNotificationTimer(notificationId);
  notificationPayloads.delete(notificationId);
  notificationItems.delete(notificationId);
  const notificationWebContentsId = notificationPopupWebContentsIds.get(notificationId);
  if (typeof notificationWebContentsId === 'number') {
    notificationWindowIds.delete(notificationWebContentsId);
    notificationPopupWebContentsIds.delete(notificationId);
  }
  const window = notificationWindows.get(notificationId);
  if (window && !window.isDestroyed()) {
    notificationWindows.delete(notificationId);
    window.close();
  } else {
    notificationWindows.delete(notificationId);
  }
  syncNotificationPopupPositions();
  setTestApi();
}

async function showNotificationPopup(payload: NotificationPopupState, items: UnifiedNotification[]) {
  for (const existingNotificationId of Array.from(notificationWindows.keys())) {
    await closeNotificationPopup(existingNotificationId);
  }

  notificationPayloads.set(payload.id, payload);
  notificationItems.set(payload.id, items);

  if (notificationWindows.size >= NOTIFICATION_POPUP_MAX_VISIBLE) {
    const oldestNotificationId = notificationWindows.keys().next().value as string | undefined;
    if (oldestNotificationId) {
      await closeNotificationPopup(oldestNotificationId);
    }
  }

  const height = getNotificationPopupHeight(payload);
  const bounds = getNotificationPopupBounds(notificationWindows.size, height);
  const window = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    movable: false,
    fullscreenable: false,
    focusable: true,
    hasShadow: false,
    alwaysOnTop: true,
    roundedCorners: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      additionalArguments: getRendererArguments('notification'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  const notificationWebContentsId = window.webContents.id;

  notificationWindows.set(payload.id, window);
  notificationWindowIds.set(notificationWebContentsId, payload.id);
  notificationPopupWebContentsIds.set(payload.id, notificationWebContentsId);
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setAlwaysOnTop(true, 'screen-saver');
  window.on('closed', () => {
    notificationWindowIds.delete(notificationWebContentsId);
    notificationPopupWebContentsIds.delete(payload.id);
    notificationWindows.delete(payload.id);
    notificationPayloads.delete(payload.id);
    notificationItems.delete(payload.id);
    clearNotificationTimer(payload.id);
    syncNotificationPopupPositions();
    setTestApi();
  });

  await loadWindowUrl(window, getNotificationRendererUrl(payload.id));
  if (!window.isDestroyed()) {
    window.showInactive();
  }
  scheduleNotificationPopupClose(payload.id);
  syncNotificationPopupPositions();
  setTestApi();
}

async function performNotificationPopupAction(notificationId: string, actionId: string) {
  const items = notificationItems.get(notificationId);
  if (!items || items.length === 0) {
    await closeNotificationPopup(notificationId);
    return;
  }

  const first = items[0];
  if (actionId === 'open') {
    await closeNotificationPopup(notificationId);
    await openNotificationTarget(first);
    return;
  }

  if (actionId === 'mark-read' && first.provider === 'gmail' && first.accountId && first.threadId) {
    await markGmailReadFromNotification(first.accountId, first.threadId);
    await closeNotificationPopup(notificationId);
    return;
  }

  await closeNotificationPopup(notificationId);
}

function flushUnifiedNotifications(items: UnifiedNotification[]) {
  if (!currentSettings().notificationsEnabled || items.length === 0) {
    return;
  }

  const payload = buildNotificationPopupState(items);
  lastNotification = {
    title: payload.title,
    body: [payload.sender, payload.snippet].filter(Boolean).join(' - '),
    accountId: payload.accountId,
    provider: payload.provider,
    threadId: payload.threadId,
    iconPath: payload.iconPath,
    toastXml: null,
    popup: payload,
  };
  setTestApi();
  void showNotificationPopup(payload, items);
}

function getAppProtocolUrlFromArgv(argv: string[]) {
  return argv.find((arg) => arg.startsWith(`${APP_PROTOCOL}://`)) ?? null;
}

async function handleAppProtocol(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }

  if (parsed.hostname !== 'notification') {
    return;
  }

  const action = parsed.searchParams.get('action');
  const provider = parsed.searchParams.get('provider');
  const accountId = parsed.searchParams.get('accountId');
  const threadId = parsed.searchParams.get('threadId');

  if (provider === 'gmail' && action === 'mark-read' && accountId && threadId) {
    const account = getGmailAccountById(accountId);
    if (!account) {
      return;
    }
    try {
      await gmailClient.modifyThread(account, threadId, 'read');
      updateAccountUnread(accountId, Math.max(0, (accountUnreadCounts.get(accountId) ?? 1) - 1));
      broadcastNotice(`Marked Gmail thread as read in ${account.label}.`, 'success');
    } catch (error) {
      broadcastNotice(String(error || 'Failed to mark Gmail thread as read.'), 'danger');
    }
  }
}

async function showLastActivePrimarySurface(options: { focus: boolean; syncFrom?: BrowserWindow | null } = { focus: true }) {
  const target = getLastActivePrimarySurface();
  if (target.kind === 'proton' && target.accountId) {
    const window = await ensureAccountWindow(target.accountId);
    return presentManagedWindow(window, {
      focus: options.focus,
      syncFrom: options.syncFrom,
    });
  }
  return showWorkspaceWindow(options);
}

function restoreMainWindow() {
  if (restoreMainWindowInFlight) {
    return restoreMainWindowInFlight;
  }
  const task = (async () => {
    const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow : workspaceWindow;
    if (target && !target.isDestroyed()) {
      return presentManagedWindow(target, { focus: true });
    }
    return showLastActivePrimarySurface({ focus: true });
  })();
  restoreMainWindowInFlight = task;
  void task.finally(() => {
    if (restoreMainWindowInFlight === task) {
      restoreMainWindowInFlight = null;
    }
  });
  return task;
}

function openSettingsPanel() {
  void restoreMainWindow().then((target) => {
    const settingsTarget = target ?? mainWindow ?? workspaceWindow ?? getActiveWindow();
    if (settingsTarget && !settingsTarget.isDestroyed()) {
      settingsTarget.webContents.send(IPC.runtimeOpenPanel);
    }
  }).catch((error) => {
    console.warn('[runtime] Failed to open settings panel:', error);
  });
}

function shouldKeepRunningInTray() {
  return currentSettings().closeToTray || getAccounts().length > 1;
}

function showMainWindow() {
  void restoreMainWindow();
}

function hideAllWindows() {
  getManagedWindows().forEach((window) => {
    if (!window.isDestroyed() && window.isVisible()) {
      window.hide();
    }
  });
  setTestApi();
  sendAccountsSnapshot();
}

function updateAccountUnread(accountId: string, count: number) {
  accountUnreadCounts.set(accountId, Math.max(0, count));
  sendAccountsSnapshot();
  updateTrayState();
}

function applyStoredBounds(window: BrowserWindow) {
  const persistedBounds = currentSettings().lastWindowBounds;
  if (!persistedBounds) {
    return;
  }
  if (persistedBounds.maximized) {
    if (!window.isMaximized()) {
      window.maximize();
    }
    return;
  }
  if (window.isMaximized()) {
    window.unmaximize();
  }
  window.setBounds({
    x: persistedBounds.x,
    y: persistedBounds.y,
    width: persistedBounds.width,
    height: persistedBounds.height,
  });
}

function syncWindowPresentation(source: BrowserWindow, target: BrowserWindow) {
  if (source.isDestroyed() || target.isDestroyed()) {
    return;
  }
  if (source.isMaximized()) {
    if (!target.isMaximized()) {
      target.maximize();
    }
    return;
  }
  if (target.isMaximized()) {
    target.unmaximize();
  }
  target.setBounds(source.getBounds());
}

async function loadWindowUrl(window: BrowserWindow, url: string, attempt = 0): Promise<void> {
  try {
    await window.loadURL(url);
  } catch (error) {
    if (attempt >= 3 || window.isDestroyed()) {
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
    await loadWindowUrl(window, url, attempt + 1);
  }
}

async function reloadWindow(window: BrowserWindow) {
  await new Promise<void>((resolve) => {
    const cleanup = () => {
      window.webContents.off('did-finish-load', handleFinish);
      window.webContents.off('did-fail-load', handleFinish);
    };
    const handleFinish = () => {
      cleanup();
      resolve();
    };
    window.webContents.once('did-finish-load', handleFinish);
    window.webContents.once('did-fail-load', handleFinish);
    window.webContents.reloadIgnoringCache();
  });
}

type ManagedWindowKind = 'account' | 'companion' | 'workspace' | 'notification' | 'external-link-confirmation';

function getRendererArguments(kind: ManagedWindowKind, account?: AccountConfig | null, promptId?: string | null) {
  const args = [`--proton-companion-window=${kind}`];
  if (account) {
    args.push(`--proton-companion-provider=${account.provider}`, `--proton-companion-account-id=${account.id}`);
  }
  if (promptId) {
    args.push(`--proton-companion-external-link-prompt-id=${promptId}`);
  }
  return args;
}

function applyManagedWindowChrome(window: BrowserWindow, accountId: string) {
  webContentsAccountIds.set(window.webContents.id, accountId);
  applyManagedWindowChromeBase(window, nativeIntegrationOptions);
  if (process.platform === 'win32') {
    window.setAppDetails({
      appId: runtimeAppId,
      appIconPath: getRuntimeIconPath('ico'),
      appIconIndex: 0,
      relaunchCommand: process.execPath,
      relaunchDisplayName: APP_NAME,
    });
  }
  setTestApi();
}

function isMailProduct(productKey: ProtonProductKey | null) {
  return productKey === 'mail';
}

function shouldRouteTrustedNavigation(url: string, kind: ManagedWindowKind) {
  const productKey = getTrustedProductKey(url, baseUrl);
  if (!productKey) {
    return false;
  }
  return kind === 'account' ? !isMailProduct(productKey) : isMailProduct(productKey);
}

async function focusWindow(window: BrowserWindow) {
  if (window.isDestroyed()) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
}

async function presentManagedWindow(
  target: BrowserWindow,
  options: { focus?: boolean; show?: boolean; syncFrom?: BrowserWindow | null } = {},
) {
  if (target.isDestroyed()) {
    return target;
  }

  const syncSource =
    options.syncFrom && options.syncFrom !== target && !options.syncFrom.isDestroyed() ? options.syncFrom : null;
  if (syncSource) {
    syncWindowPresentation(syncSource, target);
  }

  for (const window of getVisibleManagedWindows()) {
    if (window !== target && !window.isDestroyed()) {
      window.hide();
    }
  }

  setMainWindow(target);

  if (options.show !== false) {
    if (options.focus !== false) {
      await focusWindow(target);
    } else {
      if (target.isMinimized()) {
        target.restore();
      }
      if (!target.isVisible()) {
        target.show();
      }
    }
  }

  sendSettingsSnapshot();
  sendAccountsSnapshot();
  updateTrayState();
  return target;
}

function setWorkspaceSelection(input: WorkspaceSelectMailboxInput) {
  const account = getAccountById(input.accountId);
  const requestedScope = input.scope;
  const resolvedScope: WorkspaceScope =
    requestedScope === 'gmail' && account?.provider === 'gmail' ? 'gmail' : 'unified';
  const resolvedAccountId = resolvedScope === 'unified' ? null : account?.id ?? null;
  safeSettingsSet('workspaceScope', resolvedScope);
  safeSettingsSet('workspaceAccountId', resolvedAccountId);
  safeSettingsSet('workspaceFolderId', sanitizeWorkspaceFolderId(input.folderId));
  sendSettingsSnapshot();
  sendWorkspaceSnapshot();
}

function buildWorkspaceWindow() {
  const persistedBounds = currentSettings().lastWindowBounds;
  const window = new BrowserWindow({
    title: workspaceWindowTitle,
    width: persistedBounds?.width ?? WINDOW_DEFAULT_BOUNDS.width,
    height: persistedBounds?.height ?? WINDOW_DEFAULT_BOUNDS.height,
    x: persistedBounds?.x,
    y: persistedBounds?.y,
    show: false,
    icon: getRuntimeIconPath('ico'),
    backgroundColor: '#090914',
    autoHideMenuBar: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      additionalArguments: getRendererArguments('workspace'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  workspaceWindow = window;
  applyManagedWindowChromeBase(window, nativeIntegrationOptions);
  if (process.platform === 'win32') {
    window.setAppDetails({
      appId: runtimeAppId,
      appIconPath: getRuntimeIconPath('ico'),
      appIconIndex: 0,
      relaunchCommand: process.execPath,
      relaunchDisplayName: APP_NAME,
    });
  }
  attachWorkspaceExternalNavigationHandlers(window);

  window.on('close', (event) => {
    if (isQuitting) {
      return;
    }
    if (shouldKeepRunningInTray()) {
      event.preventDefault();
      hideAllWindows();
      return;
    }
    event.preventDefault();
    isQuitting = true;
    app.quit();
  });
  window.on('show', () => {
    setMainWindow(window);
    rememberLastActivePrimarySurface({
      kind: 'workspace',
      accountId: null,
    });
    sendAccountsSnapshot();
    applyUnreadIndicators();
    scheduleUnreadIndicatorRefresh();
  });
  window.on('focus', () => {
    setMainWindow(window);
    rememberLastActivePrimarySurface({
      kind: 'workspace',
      accountId: null,
    });
  });
  window.on('hide', () => sendAccountsSnapshot());
  window.on('closed', () => {
    if (workspaceWindow === window) {
      workspaceWindow = null;
    }
    if (mainWindow === window) {
      setMainWindow(null);
    }
    sendAccountsSnapshot();
    setTestApi();
  });
  window.on('resize', () => saveBoundsSoon(window));
  window.on('move', () => saveBoundsSoon(window));
  window.on('maximize', () => saveBoundsSoon(window));
  window.on('unmaximize', () => saveBoundsSoon(window));

  window.webContents.on('did-finish-load', () => {
    void injectExternalLinkClickShim(window);
    sendSettingsSnapshot();
    sendAccountsSnapshot();
    sendWorkspaceSnapshot();
    if (pendingMailto && workspaceWindow === window) {
      window.webContents.send(IPC.appHandleMailto, pendingMailto);
      pendingMailto = null;
      setTestApi();
    }
    const pendingThreadEntries = Array.from(pendingGmailThreadOpen.entries());
    for (const [accountId, threadId] of pendingThreadEntries) {
      window.webContents.send(IPC.gmailOpenThread, { accountId, threadId });
    }
  });

  return window;
}

async function ensureWorkspaceWindow() {
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    return workspaceWindow;
  }
  const window = buildWorkspaceWindow();
  await loadWindowUrl(window, getLocalRendererUrl('workspace'));
  applyStoredBounds(window);
  return window;
}

async function showWorkspaceWindow(options: { focus: boolean; syncFrom?: BrowserWindow | null } = { focus: true }) {
  const window = await ensureWorkspaceWindow();
  return presentManagedWindow(window, {
    focus: options.focus,
    syncFrom: options.syncFrom,
  });
}

async function openMailWindowForAccount(accountId: string, url: string) {
  const window = await ensureAccountWindow(accountId);
  if (!window.isDestroyed() && window.webContents.getURL() !== url) {
    await loadWindowUrl(window, url);
  }
  await presentManagedWindow(window, {
    focus: true,
    syncFrom: mainWindow,
  });
}

function buildCompanionWindow(account: AccountConfig) {
  const persistedBounds = currentSettings().lastWindowBounds;
  const window = new BrowserWindow({
    title: appWindowTitle,
    width: Math.max(1120, persistedBounds?.width ?? WINDOW_DEFAULT_BOUNDS.width),
    height: Math.max(760, persistedBounds?.height ?? WINDOW_DEFAULT_BOUNDS.height),
    x: persistedBounds?.x,
    y: persistedBounds?.y,
    show: false,
    icon: getRuntimeIconPath('ico'),
    backgroundColor: '#090914',
    autoHideMenuBar: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      partition: getAccountPartition(account),
      additionalArguments: getRendererArguments('companion', account),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });
  const webContentsId = window.webContents.id;

  companionWindows.set(account.id, window);
  applyManagedWindowChrome(window, account.id);
  attachTrustedNavigationHandlers(window, account.id, 'companion');

  window.on('show', () => {
    setMainWindow(window);
    sendAccountsSnapshot();
    applyUnreadIndicators();
    scheduleUnreadIndicatorRefresh();
  });
  window.on('focus', () => setMainWindow(window));
  window.on('hide', () => sendAccountsSnapshot());
  window.on('closed', () => {
    companionWindows.delete(account.id);
    webContentsAccountIds.delete(webContentsId);
    sendAccountsSnapshot();
    setTestApi();
  });

  window.webContents.on('did-finish-load', () => {
    void injectExternalLinkClickShim(window);
    void injectNotificationShim(window);
    sendSettingsSnapshot();
    sendAccountsSnapshot();
  });

  return window;
}

async function ensureCompanionWindow(accountId: string, initialUrl: string) {
  const existing = companionWindows.get(accountId);
  if (existing && !existing.isDestroyed()) {
    if (existing.webContents.getURL() !== initialUrl) {
      await loadWindowUrl(existing, initialUrl);
    }
    return existing;
  }

  const account = getAccountById(accountId);
  if (!account) {
    throw new Error(`Unknown account: ${accountId}`);
  }

  const window = buildCompanionWindow(account);
  await loadWindowUrl(window, initialUrl);
  return window;
}

async function openCompanionWindowForAccount(accountId: string, url: string, sourceWindow?: BrowserWindow | null) {
  const window = await ensureCompanionWindow(accountId, url);
  await presentManagedWindow(window, {
    focus: true,
    syncFrom: sourceWindow ?? mainWindow,
  });
  return window;
}

async function routeTrustedNavigation(accountId: string, url: string, sourceWindow: BrowserWindow, kind: ManagedWindowKind) {
  const productKey = getTrustedProductKey(url, baseUrl);
  if (!productKey) {
    await openExternal(url);
    return;
  }

  if (isMailProduct(productKey)) {
    await openMailWindowForAccount(accountId, url);
    return;
  }

  if (kind === 'companion' && companionWindows.get(accountId) === sourceWindow && !sourceWindow.isDestroyed()) {
    if (sourceWindow.webContents.getURL() !== url) {
      await loadWindowUrl(sourceWindow, url);
    }
    await presentManagedWindow(sourceWindow, {
      focus: true,
    });
    return;
  }

  await openCompanionWindowForAccount(accountId, url, sourceWindow);
}

function normalizeExternalContextLink(rawUrl: string) {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
      return parsed.toString();
    }
  } catch {
    if (/^(mailto:|tel:)/i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function attachWorkspaceExternalNavigationHandlers(window: BrowserWindow) {
  const workspaceUrl = getLocalRendererUrl('workspace');
  window.webContents.setWindowOpenHandler(({ url }) => {
    const normalized = normalizeExternalContextLink(url);
    if (normalized) {
      void openExternal(normalized);
    }
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (url === workspaceUrl || url.startsWith(`${workspaceUrl}#`)) {
      return;
    }
    event.preventDefault();
    const normalized = normalizeExternalContextLink(url);
    if (normalized) {
      void openExternal(normalized);
    }
  });
}

function attachTrustedNavigationHandlers(window: BrowserWindow, accountId: string, kind: ManagedWindowKind) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedUrl(url, baseUrl)) {
      void routeTrustedNavigation(accountId, url, window, kind);
      return { action: 'deny' };
    }
    void openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url, baseUrl)) {
      event.preventDefault();
      void openExternal(url);
      return;
    }
    if (shouldRouteTrustedNavigation(url, kind)) {
      event.preventDefault();
      void routeTrustedNavigation(accountId, url, window, kind);
    }
  });
}

async function injectPageShim(window: BrowserWindow, source: string, attempt = 0) {

  try {
    const installed = await window.webContents.executeJavaScript(source);
    if (!installed && attempt < 10) {
      setTimeout(() => {
        if (!window.isDestroyed()) {
          void injectPageShim(window, source, attempt + 1);
        }
      }, 100);
    }
  } catch {
    if (attempt < 10) {
      setTimeout(() => {
        if (!window.isDestroyed()) {
          void injectPageShim(window, source, attempt + 1);
        }
      }, 100);
    }
  }
}

async function injectNotificationShim(window: BrowserWindow) {
  await injectPageShim(window, buildNotificationShimScriptBase(APP_NAME));
}

async function injectExternalLinkClickShim(window: BrowserWindow) {
  await injectPageShim(window, buildExternalLinkClickShimScript(baseUrl));
}

async function injectAccountRail(window: BrowserWindow) {
  await injectPageShim(
    window,
    buildShellUiScriptBase({
      appName: APP_NAME,
      primaryAccountId: PRIMARY_ACCOUNT_ID,
    }),
  );
}

async function injectProtonMailboxObserver(window: BrowserWindow) {
  await injectPageShim(window, buildProtonMailboxObserverScript());
}

async function clearAppData() {
  if (!TEST_MODE) {
    const dialogOptions: MessageBoxOptions = {
      type: 'warning',
      buttons: ['Cancel', 'Clear'],
      cancelId: 0,
      defaultId: 1,
      title: APP_NAME,
      message: 'Clear local app data?',
      detail: 'This signs you out locally, removes the saved session, and resets desktop preferences.',
    };
    const result = mainWindow
      ? await dialog.showMessageBox(mainWindow, dialogOptions)
      : await dialog.showMessageBox(dialogOptions);
    if (result.response !== 1) {
      return;
    }
  }

  const windows = getManagedWindows();
  const sessions = Array.from(new Set(windows.map((window) => window.webContents.session)));

  for (const window of windows) {
    destroyManagedWindow(window);
  }

  accountWindows.clear();
  companionWindows.clear();
  webContentsAccountIds.clear();
  setMainWindow(null);

  for (const ses of sessions) {
    await ses.clearStorageData();
    await ses.clearCache();
  }

  lastNotification = null;
  pendingMailto = null;
  lastExternalUrl = null;
  pendingExternalUrl = null;
  activeExternalLinkPromptId = null;
  const activePromptResolver = activeExternalLinkPromptResolver;
  activeExternalLinkPromptResolver = null;
  externalLinkPromptQueue.length = 0;
  destroyExternalLinkPromptWindow();
  activePromptResolver?.(false);
  if (boundsSaveTimer) {
    clearTimeout(boundsSaveTimer);
    boundsSaveTimer = null;
  }
  settings.reset();
  gmailTokenStore.clearAll();
  applyLaunchOnLogin(false);
  applyMailtoRegistration(false);
  accountUnreadCounts.clear();
  accountSyncStates.clear();
  accountSyncErrors.clear();
  gmailSeenUnreadThreads.clear();
  highestMailboxRenderAckVersion = 0;
  stagedGmailPollNotifications.forEach((batch) => clearStagedGmailPollBatchTimeout(batch));
  stagedGmailPollNotifications.clear();
  if (gmailPollTimer) {
    clearTimeout(gmailPollTimer);
    gmailPollTimer = null;
  }
  await createAccountWindows();

  sendSettingsSnapshot();
  sendWorkspaceSnapshot();
  sendAccountsSnapshot();
  updateTrayState();
  broadcastNotice('App data cleared.', 'success');
  setTestApi();
}

function handleMailto(url: string) {
  pendingMailto = url;
  setTestApi();
  restoreMainWindow();
  const workspaceTarget =
    workspaceWindow && !workspaceWindow.isDestroyed() && !workspaceWindow.webContents.isLoadingMainFrame()
      ? workspaceWindow
      : null;
  const fallbackTarget = mainWindow && !mainWindow.webContents.isLoadingMainFrame() ? mainWindow : null;
  const target = workspaceTarget ?? fallbackTarget;
  if (target) {
    target.webContents.send(IPC.appHandleMailto, url);
    pendingMailto = null;
    setTestApi();
  }
}

function buildContextMenuOptions(): MenuItemConstructorOptions[] {
  return [
    {
      label: 'Show',
      click: () => showMainWindow(),
    },
    {
      label: 'Open settings',
      click: () => openSettingsPanel(),
    },
    { type: 'separator' },
    {
      label: 'Enable notifications',
      type: 'checkbox',
      checked: currentSettings().notificationsEnabled,
      click: () => void updateSetting('notificationsEnabled', !currentSettings().notificationsEnabled),
    },
    {
      label: 'Close to tray',
      type: 'checkbox',
      checked: currentSettings().closeToTray,
      click: () => void updateSetting('closeToTray', !currentSettings().closeToTray),
    },
    {
      label: 'Launch on login',
      type: 'checkbox',
      checked: currentSettings().launchOnLogin,
      click: () => void updateSetting('launchOnLogin', !currentSettings().launchOnLogin),
    },
    {
      label: 'Start minimized',
      type: 'checkbox',
      checked: currentSettings().startMinimized,
      click: () => void updateSetting('startMinimized', !currentSettings().startMinimized),
    },
    {
      label: 'Handle mailto links',
      type: 'checkbox',
      checked: currentSettings().defaultMailtoHandler,
      click: () => void updateSetting('defaultMailtoHandler', !currentSettings().defaultMailtoHandler),
    },
    { type: 'separator' },
    {
      label: 'Manage accounts',
      click: () => openSettingsPanel(),
    },
    {
      label: 'Switch account',
      submenu: getAccountSummaries().map((account) => ({
        label: account.unreadCount > 0 ? `${account.label} (${account.unreadCount})` : account.label,
        type: 'radio',
        checked: account.active,
        click: () => void switchAccount(account.id, { show: true, focus: true }),
      })),
    },
    { type: 'separator' },
    {
      label: 'Clear app data',
      click: () => void clearAppData(),
    },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
}

function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Application',
      submenu: [
        {
          label: 'Show',
          accelerator: 'Ctrl+Shift+M',
          click: () => showMainWindow(),
        },
        {
          label: 'Open settings',
          accelerator: 'CommandOrControl+,',
          click: () => openSettingsPanel(),
        },
        {
          label: 'Clear app data',
          click: () => void clearAppData(),
        },
        { type: 'separator' },
        {
          label: 'Quit',
          accelerator: 'Alt+F4',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: 'Accounts',
      submenu: [
        {
          label: 'Manage accounts',
          click: () => openSettingsPanel(),
        },
        ...getAccountSummaries().map((account) => ({
          label: account.unreadCount > 0 ? `${account.label} (${account.unreadCount})` : account.label,
          type: 'radio' as const,
          checked: account.active,
          click: () => void switchAccount(account.id, { show: true, focus: true }),
        })),
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Preferences',
      submenu: [
        {
          label: 'Enable notifications',
          type: 'checkbox',
          checked: currentSettings().notificationsEnabled,
          click: () => void updateSetting('notificationsEnabled', !currentSettings().notificationsEnabled),
        },
        {
          label: 'Close to tray',
          type: 'checkbox',
          checked: currentSettings().closeToTray,
          click: () => void updateSetting('closeToTray', !currentSettings().closeToTray),
        },
        {
          label: 'Launch on login',
          type: 'checkbox',
          checked: currentSettings().launchOnLogin,
          click: () => void updateSetting('launchOnLogin', !currentSettings().launchOnLogin),
        },
        {
          label: 'Start minimized',
          type: 'checkbox',
          checked: currentSettings().startMinimized,
          click: () => void updateSetting('startMinimized', !currentSettings().startMinimized),
        },
        {
          label: 'Handle mailto links',
          type: 'checkbox',
          checked: currentSettings().defaultMailtoHandler,
          click: () => void updateSetting('defaultMailtoHandler', !currentSettings().defaultMailtoHandler),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' as const }]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Open Proton Mail in browser',
          click: () => void openExternal(baseUrl),
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}

function rebuildMenus() {
  Menu.setApplicationMenu(buildMenu());
  tray?.setContextMenu(Menu.buildFromTemplate(buildContextMenuOptions()));
  tray?.setToolTip(trayTooltip);
  setTestApi();
}

function isTrustedPermissionAllowed(permission: string, candidate: string) {
  return isTrustedPermissionAllowedBase(permission, candidate, nativeIntegrationOptions);
}

async function updateSetting<K extends SettingKey>(key: K, value: AppSettings[K]) {
  const next = safeSettingsSet(key, value);
  if (key === 'launchOnLogin') {
    applyLaunchOnLogin(Boolean(value));
  } else if (key === 'defaultMailtoHandler') {
    applyMailtoRegistration(Boolean(value));
  } else if (key === 'externalLogoEnrichmentEnabled') {
    if (Boolean(value)) {
      logoCache.retryFailedDomains();
    }
    invalidateUnifiedGmailCache();
    sendWorkspaceMailboxUpdated({
      accountId: null,
      provider: 'gmail',
      reason: 'sync',
    });
  }
  sendSettingsSnapshot();
  sendAccountsSnapshot();
  rebuildMenus();
  if (!lastSettingsWriteFailed) {
    broadcastNotice(formatSettingNotice(key, value), 'success');
  }
  return next;
}

function formatSettingNotice(key: SettingKey, value: AppSettings[SettingKey]) {
  switch (key) {
    case 'notificationsEnabled':
      return `Notifications ${value ? 'enabled' : 'disabled'}.`;
    case 'closeToTray':
      return `Close to tray ${value ? 'enabled' : 'disabled'}.`;
    case 'launchOnLogin':
      return `Launch on login ${value ? 'enabled' : 'disabled'}.`;
    case 'startMinimized':
      return `Start minimized ${value ? 'enabled' : 'disabled'}.`;
    case 'defaultMailtoHandler':
      return `Mailto handling ${value ? 'enabled' : 'disabled'}.`;
    case 'externalLogoEnrichmentEnabled':
      return `External logo enrichment ${value ? 'enabled' : 'disabled'}.`;
    case 'theme': {
      const labelMap: Record<string, string> = {
        volt: 'Volt Surge',
        crimson: 'Crimson Vortex',
        glacier: 'Glacier Pulse',
        aurora: 'Neon Flow',
        graphite: 'Chrome Orange',
        flare: 'Chrome Violet',
      };
      const label = labelMap[String(value)] ?? 'Neon Flow';
      return `Theme set to ${label}.`;
    }
    default:
      return 'Settings updated.';
  }
}

function buildAccountConfig(label?: string): AccountConfig {
  const id = randomUUID();
  return {
    id,
    provider: 'proton',
    label: label?.trim() || `Account ${getAccounts().length + 1}`,
    email: null,
    status: 'connected',
    partition: `${ACCOUNT_PARTITION_PREFIX}${id}`,
  };
}

async function addAccount(label?: string) {
  if (!currentSettings().closeToTray) {
    safeSettingsSet('closeToTray', true);
  }
  const account = buildAccountConfig(label);
  safeSettingsSet('accounts', [...getAccounts(), account]);
  accountUnreadCounts.set(account.id, 0);
  await switchAccount(account.id, { show: true, focus: true });
  broadcastNotice(`Added ${account.label}.`, 'success');
  return getAccountSummaries();
}

function buildGmailAccountConfig(input: { label?: string; email: string; tokenKey?: string }): GmailAccountConfig {
  const id = randomUUID();
  const normalizedEmail = input.email.trim().toLowerCase();
  return {
    id,
    provider: 'gmail',
    label: input.label?.trim() || normalizedEmail,
    email: normalizedEmail,
    status: 'connected',
    tokenKey: input.tokenKey?.trim() || `gmail-${id}`,
  };
}

async function addGmailAccount(input: AddGmailAccountInput) {
  if (!currentSettings().closeToTray) {
    safeSettingsSet('closeToTray', true);
  }

  const auth = await gmailClient.authorize(input);
  const normalizedEmail = auth.email.trim().toLowerCase();
  const existingAccount = getGmailAccountByEmail(normalizedEmail);
  if (existingAccount) {
    gmailClient.saveToken(existingAccount, auth.token);
    updateAccountConfig(existingAccount.id, (candidate) =>
      candidate.provider === 'gmail'
        ? {
            ...candidate,
            email: normalizedEmail,
            status: 'connected',
          }
        : candidate,
    );
    accountSyncStates.set(existingAccount.id, 'idle');
    accountSyncErrors.set(existingAccount.id, null);
    await runGmailPollCycle(existingAccount.id, { emitWorkspaceUpdate: false });
    broadcastNotice(`Updated Gmail account ${normalizedEmail}.`, 'success');
    return getAccountSummaries();
  }

  const account = buildGmailAccountConfig({
    label: input.label,
    email: normalizedEmail,
  });
  gmailClient.saveToken(account, auth.token);
  safeSettingsSet('accounts', [...getAccounts(), account]);
  accountUnreadCounts.set(account.id, 0);
  accountSyncStates.set(account.id, 'idle');
  accountSyncErrors.set(account.id, null);
  await runGmailPollCycle(account.id, { emitWorkspaceUpdate: false });
  broadcastNotice(`Connected Gmail account ${account.email}.`, 'success');
  return getAccountSummaries();
}

async function reconnectAccount(accountId: string) {
  const account = getGmailAccountById(accountId);
  if (!account) {
    return getAccountSummaries();
  }

  const auth = await gmailClient.authorize({
    label: account.label,
  });
  const normalizedEmail = auth.email.trim().toLowerCase();
  const duplicateAccount = getGmailAccountByEmail(normalizedEmail, account.id);
  if (duplicateAccount) {
    gmailClient.saveToken(duplicateAccount, auth.token);
    updateAccountConfig(duplicateAccount.id, (candidate) =>
      candidate.provider === 'gmail'
        ? {
            ...candidate,
            email: normalizedEmail,
            status: 'connected',
          }
        : candidate,
    );
    await removeAccount(account.id);
    accountSyncErrors.set(duplicateAccount.id, null);
    await runGmailPollCycle(duplicateAccount.id, { emitWorkspaceUpdate: false });
    broadcastNotice(`Reconnected Gmail account ${normalizedEmail}.`, 'success');
    return getAccountSummaries();
  }
  gmailClient.saveToken(account, auth.token);
  updateAccountConfig(account.id, (candidate) => ({
    ...candidate,
    email: normalizedEmail,
    status: 'connected',
  }));
  accountSyncStates.set(account.id, 'idle');
  accountSyncErrors.set(account.id, null);
  await runGmailPollCycle(account.id, { emitWorkspaceUpdate: false });
  broadcastNotice(`Reconnected Gmail account ${normalizedEmail}.`, 'success');
  return getAccountSummaries();
}

async function renameAccount(accountId: string, label: string) {
  const normalized = label.trim();
  const renamedAccount = getAccountById(accountId);
  if (!normalized) {
    return getAccountSummaries();
  }
  safeSettingsSet(
    'accounts',
    getAccounts().map((account) =>
      account.id === accountId
        ? {
            ...account,
            label: normalized,
          }
        : account,
    ),
  );
  protonMailboxCache.set(
    accountId,
    getProtonMailboxItems(accountId).map((item) => ({
      ...item,
      accountLabel: normalized,
    })),
  );
  touchWorkspaceState();
  sendSettingsSnapshot();
  sendAccountsSnapshot();
  sendWorkspaceMailboxUpdated({
    accountId,
    provider: renamedAccount?.provider ?? null,
    reason: 'sync',
  });
  rebuildMenus();
  if (getAccountById(accountId)) {
    broadcastNotice(`Renamed account to ${normalized}.`, 'success');
  }
  return getAccountSummaries();
}

async function removeAccount(accountId: string) {
  if (accountId === PRIMARY_ACCOUNT_ID) {
    return getAccountSummaries();
  }

  const account = getAccountById(accountId);
  if (!account) {
    return getAccountSummaries();
  }

  const remainingAccounts = getAccounts().filter((candidate) => candidate.id !== accountId);
  if (remainingAccounts.length === 0) {
    return getAccountSummaries();
  }

  const fallbackAccount = remainingAccounts.find((candidate) => candidate.provider === 'proton') ?? remainingAccounts[0] ?? null;
  const fallbackAccountId = fallbackAccount?.id ?? PRIMARY_ACCOUNT_ID;
  if (getActiveAccountId() === accountId) {
    if (fallbackAccount?.provider === 'gmail') {
      await showWorkspaceWindow({ focus: true });
    } else {
      await switchAccount(fallbackAccountId, { show: true, focus: true });
    }
  }

  const accountWindow = accountWindows.get(accountId);
  const companionWindow = companionWindows.get(accountId);
  const managedSessions = new Set(
    [accountWindow, companionWindow]
      .filter((window): window is BrowserWindow => Boolean(window) && !window!.isDestroyed())
      .map((window) => window.webContents.session),
  );

  if (companionWindow && !companionWindow.isDestroyed()) {
    webContentsAccountIds.delete(companionWindow.webContents.id);
    companionWindows.delete(accountId);
    destroyManagedWindow(companionWindow);
  }

  if (accountWindow && !accountWindow.isDestroyed()) {
    webContentsAccountIds.delete(accountWindow.webContents.id);
    accountWindows.delete(accountId);
    destroyManagedWindow(accountWindow);
  }

  if (mainWindow && mainWindow.isDestroyed()) {
    setMainWindow(null);
  }

  accountUnreadCounts.delete(accountId);
  accountSyncStates.delete(accountId);
  accountSyncErrors.delete(accountId);
  protonMailboxCache.delete(accountId);
  protonMailboxHeartbeatAt.delete(accountId);
  safeSettingsSet('accounts', remainingAccounts);
  const nextActiveAccountId =
    currentSettings().activeAccountId === accountId ? fallbackAccountId : currentSettings().activeAccountId;
  safeSettingsSet('activeAccountId', nextActiveAccountId ?? fallbackAccountId);
  if (
    currentSettings().lastActivePrimarySurface.kind === 'proton' &&
    currentSettings().lastActivePrimarySurface.accountId === accountId
  ) {
    const fallbackAccount = getAccountById(nextActiveAccountId ?? fallbackAccountId);
    safeSettingsSet(
      'lastActivePrimarySurface',
      fallbackAccount?.provider === 'proton'
        ? {
            kind: 'proton',
            accountId: fallbackAccount.id,
          }
        : {
            kind: 'workspace',
            accountId: null,
          },
    );
  }
  if (currentSettings().workspaceAccountId === accountId) {
    safeSettingsSet('workspaceScope', 'unified');
    safeSettingsSet('workspaceAccountId', null);
    safeSettingsSet('workspaceFolderId', 'INBOX');
  }

  if (account.provider === 'gmail') {
    gmailClient.deleteToken(account);
    gmailSeenUnreadThreads.delete(accountId);
  }

  if (account.provider === 'proton' && managedSessions.size === 0) {
    managedSessions.add(session.fromPartition(account.partition));
  }

  for (const managedSession of managedSessions) {
    await managedSession.clearStorageData();
    await managedSession.clearCache();
  }

  touchWorkspaceState();
  sendSettingsSnapshot();
  sendWorkspaceSnapshot();
  sendAccountsSnapshot();
  updateTrayState();
  rebuildMenus();
  broadcastNotice(`Removed ${account.label}.`, 'success');
  return getAccountSummaries();
}

function buildAccountWindow(account: AccountConfig) {
  if (account.provider !== 'proton') {
    throw new Error(`Unsupported managed account window provider: ${account.provider}`);
  }
  const persistedBounds = currentSettings().lastWindowBounds;
  const window = new BrowserWindow({
    title: appWindowTitle,
    width: persistedBounds?.width ?? WINDOW_DEFAULT_BOUNDS.width,
    height: persistedBounds?.height ?? WINDOW_DEFAULT_BOUNDS.height,
    x: persistedBounds?.x,
    y: persistedBounds?.y,
    show: false,
    icon: getRuntimeIconPath('ico'),
    backgroundColor: '#090914',
    autoHideMenuBar: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      partition: getAccountPartition(account),
      additionalArguments: getRendererArguments('account', account),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: false,
    },
  });

  accountWindows.set(account.id, window);
  applyManagedWindowChrome(window, account.id);
  attachTrustedNavigationHandlers(window, account.id, 'account');

  window.on('close', (event) => {
    if (isQuitting) {
      return;
    }
    if (shouldKeepRunningInTray()) {
      event.preventDefault();
      hideAllWindows();
      return;
    }
    event.preventDefault();
    isQuitting = true;
    app.quit();
  });

  window.on('show', () => {
    setMainWindow(window);
    rememberLastActivePrimarySurface({
      kind: 'proton',
      accountId: account.id,
    });
    sendAccountsSnapshot();
    applyUnreadIndicators();
    scheduleUnreadIndicatorRefresh();
  });
  window.on('focus', () => {
    setMainWindow(window);
    rememberLastActivePrimarySurface({
      kind: 'proton',
      accountId: account.id,
    });
  });
  window.on('hide', () => sendAccountsSnapshot());
  window.on('resize', () => saveBoundsSoon(window, account.id));
  window.on('move', () => saveBoundsSoon(window, account.id));
  window.on('maximize', () => saveBoundsSoon(window, account.id));
  window.on('unmaximize', () => saveBoundsSoon(window, account.id));

  window.on('page-title-updated', (_event, title) => {
    updateAccountUnread(account.id, parseUnreadCount(title));
  });

  window.webContents.on('did-finish-load', () => {
    void injectExternalLinkClickShim(window);
    void injectNotificationShim(window);
    void injectAccountRail(window);
    void injectProtonMailboxObserver(window);
    sendSettingsSnapshot();
    sendAccountsSnapshot();
    if (pendingMailto && account.id === getActiveAccountId()) {
      window.webContents.send(IPC.appHandleMailto, pendingMailto);
      pendingMailto = null;
      setTestApi();
    }
  });

  return window;
}

async function ensureAccountWindow(accountId: string) {
  const existing = accountWindows.get(accountId);
  if (existing && !existing.isDestroyed()) {
    return existing;
  }
  const account = getAccountById(accountId);
  if (!account || account.provider !== 'proton') {
    throw new Error(`Unknown account: ${accountId}`);
  }
  const window = buildAccountWindow(account);
  await loadWindowUrl(window, baseUrl);
  applyStoredBounds(window);
  return window;
}

async function switchAccount(accountId: string, options: { show: boolean; focus: boolean }) {
  const account = getAccountById(accountId);
  if (!account) {
    return;
  }

  const previousWindow = mainWindow;
  safeSettingsSet('activeAccountId', accountId);
  if (account.provider === 'gmail') {
    setWorkspaceSelection({
      scope: 'gmail',
      accountId: account.id,
      folderId: 'INBOX',
    });
    const workspace = await showWorkspaceWindow({ focus: options.focus, syncFrom: previousWindow });
    for (const window of [...accountWindows.values(), ...companionWindows.values()]) {
      if (window !== workspace && !window.isDestroyed() && window.isVisible()) {
        window.hide();
      }
    }
    if (!workspace.isDestroyed()) {
      if (workspace.isMinimized()) {
        workspace.restore();
      }
      if (!workspace.isVisible()) {
        workspace.show();
      }
      if (options.focus !== false) {
        workspace.focus();
      }
      setMainWindow(workspace);
      sendAccountsSnapshot();
      updateTrayState();
    }
    const enforceWorkspaceVisibility = () => {
      if (getActiveAccountId() !== account.id) {
        return;
      }
      const currentWorkspace = workspaceWindow ?? workspace;
      if (currentWorkspace && !currentWorkspace.isDestroyed()) {
        if (currentWorkspace.isMinimized()) {
          currentWorkspace.restore();
        }
        if (!currentWorkspace.isVisible()) {
          currentWorkspace.show();
        }
        if (options.focus !== false) {
          currentWorkspace.focus();
        }
      }
      for (const window of [...accountWindows.values(), ...companionWindows.values()]) {
        if (window !== currentWorkspace && !window.isDestroyed() && window.isVisible()) {
          window.hide();
        }
      }
    };
    enforceWorkspaceVisibility();
    setTimeout(enforceWorkspaceVisibility, 250);
    return;
  }

  setWorkspaceSelection({
    scope: 'proton',
    accountId: account.id,
    folderId: 'INBOX',
  });
  const nextWindow = await ensureAccountWindow(accountId);
  await presentManagedWindow(nextWindow, {
    focus: options.focus,
    show: options.show,
    syncFrom: previousWindow,
  });
}

async function prewarmProtonAccountWindows() {
  const protonAccounts = getAccounts().filter((account) => account.provider === 'proton');
  for (const account of protonAccounts) {
    try {
      const window = await ensureAccountWindow(account.id);
      if (!window.isDestroyed() && window.isVisible()) {
        window.hide();
      }
    } catch (error) {
      console.warn(`[startup] Failed to prewarm Proton account ${account.id}:`, error);
    }
  }
}

async function prewarmStartupPrimarySurface() {
  const lastActive = getLastActivePrimarySurface();
  if (lastActive.kind === 'proton' && lastActive.accountId) {
    const account = getAccountById(lastActive.accountId);
    if (account?.provider === 'proton') {
      await ensureAccountWindow(lastActive.accountId);
      return;
    }
  }
  await ensureWorkspaceWindow();
}

function normalizeWorkspaceSelectionForStartup() {
  if (getWorkspaceScope() !== 'gmail') {
    return;
  }
  setWorkspaceSelection({
    scope: 'unified',
    folderId: getWorkspaceFolderId(),
  });
}

async function createAccountWindows() {
  const hideOnStart =
    process.argv.includes('--hidden') ||
    currentSettings().startMinimized ||
    app.getLoginItemSettings().wasOpenedAtLogin === true;

  for (const account of getAccounts()) {
    accountUnreadCounts.set(account.id, accountUnreadCounts.get(account.id) ?? 0);
  }
  normalizeWorkspaceSelectionForStartup();
  const prewarmPromise = prewarmProtonAccountWindows();
  if (!hideOnStart) {
    await prewarmPromise;
    const lastActive = getLastActivePrimarySurface();
    await showLastActivePrimarySurface({ focus: true });
    const gmailAccounts = getAccounts().filter((account) => account.provider === 'gmail');
    const protonAccounts = getAccounts().filter((account) => account.provider === 'proton');
    if (gmailAccounts.length > 0 && protonAccounts.length > 0) {
      if (lastActive.kind === 'proton') {
        const prewarmedWorkspace = await ensureWorkspaceWindow();
        if (!prewarmedWorkspace.isDestroyed() && prewarmedWorkspace.isVisible()) {
          prewarmedWorkspace.hide();
        }
      } else {
        const activeProtonId = getActiveAccountId();
        const protonTarget =
          protonAccounts.find((account) => account.id === activeProtonId) ?? protonAccounts[0] ?? null;
        if (protonTarget) {
          const protonWindow = await ensureAccountWindow(protonTarget.id);
          await presentManagedWindow(protonWindow, {
            focus: false,
            syncFrom: workspaceWindow ?? mainWindow ?? null,
          });
        }
      }
    }
  } else {
    try {
      await prewarmStartupPrimarySurface();
    } catch (error) {
      console.warn('[startup] Failed to prewarm startup primary surface:', error);
    }
    void prewarmPromise;
  }
  scheduleGmailPolling();
}

function requireGmailAccount(accountId: string) {
  const account = getGmailAccountById(accountId);
  if (!account) {
    throw new Error(`Unknown Gmail account: ${accountId}`);
  }
  return account;
}

function getGmailSenderLogoUrl(sender: string) {
  return logoCache.getCustomLogoUrl(sender);
}

function hydrateGmailThreadSenderLogos(thread: GmailThread): GmailThread {
  return {
    ...thread,
    messages: thread.messages.map((message) => ({
      ...message,
      senderLogoUrl: getGmailSenderLogoUrl(message.from),
    })),
  };
}

async function listGmailThreads(accountId: string, query?: string, pageToken?: string | null) {
  const account = requireGmailAccount(accountId);
  const result = await gmailClient.listThreads(account, query, pageToken);
  const threads = result.threads.map((thread) => ({
    ...thread,
    senderLogoUrl: getGmailSenderLogoUrl(thread.sender),
  }));
  logoCache.prefetchFromSenders(
    threads.slice(0, 40).map((thread) => thread.sender),
    { forGmail: true },
  );
  return {
    ...result,
    threads,
  };
}

async function getGmailThread(accountId: string, threadId: string) {
  const account = requireGmailAccount(accountId);
  const thread = await gmailClient.getThread(account, threadId);
  return hydrateGmailThreadSenderLogos(thread);
}

async function listGmailLabels(accountId: string) {
  const account = requireGmailAccount(accountId);
  return gmailClient.listLabels(account);
}

async function modifyGmailThread(accountId: string, threadId: string, action: GmailThreadAction) {
  const account = requireGmailAccount(accountId);
  try {
    const thread = hydrateGmailThreadSenderLogos(await gmailClient.modifyThread(account, threadId, action));
    if (action === 'unread' && thread.unread) {
      const seen = new Set(gmailSeenUnreadThreads.get(accountId) ?? []);
      seen.add(getGmailThreadNotificationSignatureFromThread(thread));
      gmailSeenUnreadThreads.set(accountId, seen);
    }
    invalidateUnifiedGmailCache(accountId);
    gmailClient.invalidateThreadSummaryCache(accountId);
    await runGmailPollCycle(accountId, { emitWorkspaceUpdate: false });
    if (action === 'unread' && thread.unread) {
      flushUnifiedNotifications([createGmailThreadNotification(accountId, thread, `${thread.id}:manual-unread:${Date.now()}`)]);
    }
    return thread;
  } catch (error) {
    if (error instanceof GmailReconnectRequiredError) {
      updateAccountStatus(accountId, 'reauth_required', error.message);
      setAccountSync(accountId, 'error', error.message);
      throw new Error(error.message);
    }
    throw error;
  }
}

async function saveGmailDraft(accountId: string, input: GmailComposeInput) {
  const account = requireGmailAccount(accountId);
  return gmailClient.saveDraft(account, input);
}

async function sendGmailMessage(accountId: string, input: GmailComposeInput) {
  const account = requireGmailAccount(accountId);
  const result = await gmailClient.sendMessage(account, input);
  await runGmailPollCycle(accountId, { emitWorkspaceUpdate: false });
  return result;
}

async function downloadGmailAttachment(accountId: string, messageId: string, attachmentId: string, filename: string) {
  const account = requireGmailAccount(accountId);
  const buffer = await gmailClient.getAttachmentContent(account, messageId, attachmentId);
  const targetWindow = accountWindows.get(accountId) ?? mainWindow;
  const defaultPath = filename?.trim() || 'attachment.bin';
  const result = targetWindow
    ? await dialog.showSaveDialog(targetWindow, { defaultPath })
    : await dialog.showSaveDialog({ defaultPath });
  if (result.canceled || !result.filePath) {
    return;
  }
  await writeFile(result.filePath, buffer);
}

function normalizeGmailOAuthInput(input: GmailOAuthConfigInput) {
  const clientId = String(input.clientId ?? '').trim();
  const clientSecretRaw = typeof input.clientSecret === 'string' ? input.clientSecret : '';
  const clientSecret = clientSecretRaw.trim();
  return {
    clientId,
    clientSecret: clientSecret || undefined,
  };
}

function setGmailOAuthConfig(input: GmailOAuthConfigInput): GmailOAuthConfig {
  const normalized = normalizeGmailOAuthInput(input);
  if (!normalized.clientId) {
    throw new Error('Google OAuth client ID is required.');
  }
  let resolvedSecret = normalized.clientSecret;
  if (!resolvedSecret) {
    const existing = getUserGmailOAuthConfig();
    if (existing && existing.clientId === normalized.clientId) {
      resolvedSecret = existing.clientSecret;
    }
  }
  setUserGmailOAuthConfig({
    clientId: normalized.clientId,
    clientSecret: resolvedSecret,
  });
  sendRuntimeSnapshot();
  return getGmailOAuthConfigSnapshot() as GmailOAuthConfig;
}

function clearGmailOAuthConfig() {
  clearUserGmailOAuthConfig();
  sendRuntimeSnapshot();
}

async function markGmailReadFromNotification(accountId: string, threadId: string) {
  const account = requireGmailAccount(accountId);
  await gmailClient.modifyThread(account, threadId, 'read');
  invalidateUnifiedGmailCache(accountId);
  gmailClient.invalidateThreadSummaryCache(accountId);
  await runGmailPollCycle(accountId, { emitWorkspaceUpdate: false });
}

function normalizeSourceUrl(candidate: string | null | undefined) {
  if (!candidate) {
    return null;
  }
  try {
    return new URL(candidate, baseUrl).toString();
  } catch {
    return null;
  }
}

function normalizeProtonMailboxItems(accountId: string, items: ProtonMailboxSummary[]) {
  const account = getAccountById(accountId);
  if (!account) {
    return [] as ProtonMailboxSummary[];
  }
  return items
    .filter((item) => item && typeof item === 'object')
    .slice(0, 40)
    .map((item, index) => {
      const sender = String(item.sender || 'Unknown sender').trim() || 'Unknown sender';
      return {
        id: String(item.id || item.sourceUrl || `${accountId}-row-${index}`),
        accountId,
        accountLabel: account.label,
        accountEmail: account.email,
        sender,
        senderLogoUrl: logoCache.getCustomLogoUrl(sender),
        subject: String(item.subject || '(No subject)').trim() || '(No subject)',
        snippet: String(item.snippet || '').trim(),
        unread: item.unread === true,
        date: typeof item.date === 'string' && item.date.trim() ? item.date.trim() : null,
        sourceUrl: normalizeSourceUrl(item.sourceUrl),
      };
    });
}

function areProtonMailboxItemsEqual(previous: ProtonMailboxSummary[], next: ProtonMailboxSummary[]) {
  if (previous.length !== next.length) {
    return false;
  }
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index];
    const right = next[index];
    if (
      left.id !== right.id ||
      left.accountId !== right.accountId ||
      left.accountLabel !== right.accountLabel ||
      left.accountEmail !== right.accountEmail ||
      left.sender !== right.sender ||
      left.senderLogoUrl !== right.senderLogoUrl ||
      left.subject !== right.subject ||
      left.snippet !== right.snippet ||
      left.unread !== right.unread ||
      left.date !== right.date ||
      left.sourceUrl !== right.sourceUrl
    ) {
      return false;
    }
  }
  return true;
}

async function syncProtonMailbox(accountId: string, items: ProtonMailboxSummary[]) {
  if (!getAccountById(accountId)) {
    return;
  }
  const now = Date.now();
  const previous = protonMailboxCache.get(accountId) ?? [];
  const normalized = normalizeProtonMailboxItems(accountId, items);
  if (areProtonMailboxItemsEqual(previous, normalized)) {
    const lastHeartbeatAt = protonMailboxHeartbeatAt.get(accountId) ?? 0;
    if (now - lastHeartbeatAt < PROTON_MAILBOX_REFRESH_HEARTBEAT_MS) {
      return;
    }
    protonMailboxHeartbeatAt.set(accountId, now);
    sendWorkspaceMailboxUpdated({
      accountId,
      provider: 'proton',
      reason: 'sync',
    });
    return;
  }
  protonMailboxHeartbeatAt.set(accountId, now);
  const previousIds = new Set(previous.map((item) => item.id));
  protonMailboxCache.set(accountId, normalized);
  const newSenders = normalized.filter((item) => !previousIds.has(item.id)).map((item) => item.sender);
  logoCache.prefetchFromSenders(newSenders);
  sendWorkspaceMailboxUpdated({
    accountId,
    provider: 'proton',
    reason: 'sync',
  });
}

function getProtonMailboxItems(accountId: string) {
  return protonMailboxCache.get(accountId) ?? [];
}

function matchesWorkspaceQuery(
  item: Pick<UnifiedMessageSummary, 'sender' | 'subject' | 'snippet' | 'accountLabel' | 'accountEmail'>,
  query?: string,
) {
  const normalized = String(query ?? '').trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return [item.sender, item.subject, item.snippet, item.accountLabel, item.accountEmail ?? '']
    .join(' ')
    .toLowerCase()
    .includes(normalized);
}

function filterUnifiedProtonItems(items: ProtonMailboxSummary[], folderId: WorkspaceFolderId) {
  switch (folderId) {
    case 'UNREAD':
      return items.filter((item) => item.unread);
    case 'INBOX':
      return items;
    default:
      return [];
  }
}

function sortWorkspaceMessages<T extends { date: string | null }>(items: T[]) {
  return [...items].sort((left, right) => {
    const leftTime = left.date ? new Date(left.date).getTime() : 0;
    const rightTime = right.date ? new Date(right.date).getTime() : 0;
    return rightTime - leftTime;
  });
}

function getUnifiedGmailCacheKey(accountId: string, folderId: WorkspaceFolderId, maxPages: number) {
  return `${accountId}:${folderId}:${maxPages}`;
}

function invalidateUnifiedGmailCache(accountId?: string) {
  if (!accountId) {
    unifiedGmailThreadCache.clear();
    return;
  }
  const prefix = `${accountId}:`;
  for (const key of unifiedGmailThreadCache.keys()) {
    if (key.startsWith(prefix)) {
      unifiedGmailThreadCache.delete(key);
    }
  }
}

async function listGmailThreadsPaged(
  account: GmailAccountConfig,
  query: string,
  maxPages: number,
  maxResults: number,
): Promise<GmailThreadSummary[]> {
  const threads: GmailThreadSummary[] = [];
  const seen = new Set<string>();
  let pageToken: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await gmailClient.listThreads(account, query, pageToken, maxResults);
    for (const thread of result.threads) {
      if (thread.id && !seen.has(thread.id)) {
        seen.add(thread.id);
        threads.push(thread);
      }
    }
    if (!result.nextPageToken) {
      break;
    }
    pageToken = result.nextPageToken;
  }
  return threads;
}

async function listUnifiedMessages(
  query?: string,
  folderId: WorkspaceFolderId = 'INBOX',
  options: { bypassCache?: boolean; maxPages?: number } = {},
) {
  const DEFAULT_UNIFIED_MAX_PAGES = 1;
  const bypassCache = options.bypassCache === true;
  const requestedPages = Number.isFinite(options.maxPages)
    ? Math.max(1, Math.floor(options.maxPages as number))
    : DEFAULT_UNIFIED_MAX_PAGES;
  const maxPages = folderId === 'INBOX' || folderId === 'UNREAD' ? requestedPages : 1;
  const maxResults = Math.max(8, Math.min(80, UNIFIED_MAX_RESULTS));
  const cacheExpiresAt = Date.now() + UNIFIED_CACHE_TTL_MS;
  const gmailAccounts = getAccounts().filter((account): account is GmailAccountConfig => account.provider === 'gmail');
  const gmailItems = (
    await mapWithConcurrency(gmailAccounts, UNIFIED_ACCOUNT_CONCURRENCY, async (account) => {
      const cacheKey = getUnifiedGmailCacheKey(account.id, folderId, maxPages);
      if (!bypassCache) {
        const cached = unifiedGmailThreadCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          return cached.items;
        }
      }
      try {
        const threads = await listGmailThreadsPaged(account, buildGmailQueryForFolder(folderId), maxPages, maxResults);
        const mapped = threads.map<UnifiedMessageSummary>((thread) => ({
          id: `gmail:${account.id}:${thread.id}`,
          provider: 'gmail',
          accountId: account.id,
          accountLabel: account.label,
          accountEmail: account.email,
          sender: thread.sender,
          senderLogoUrl: getGmailSenderLogoUrl(thread.sender),
          subject: thread.subject,
          snippet: thread.snippet,
          unread: thread.unread,
          starred: thread.starred,
          date: thread.date,
          threadId: thread.id,
          sourceUrl: null,
        }));
        unifiedGmailThreadCache.set(cacheKey, {
          expiresAt: cacheExpiresAt,
          items: mapped,
        });
        return mapped;
      } catch (error) {
        const message = String(error || 'Failed to load Gmail inbox.');
        if (isTransientGmailNetworkError(error)) {
          if (account.status !== 'reauth_required') {
            updateAccountStatus(account.id, 'connected', null);
            setAccountSync(account.id, 'idle', null);
          } else {
            setAccountSync(account.id, 'idle', accountSyncErrors.get(account.id) ?? message);
          }
        } else {
          setAccountSync(account.id, 'error', message);
        }
        return [];
      }
    })
  ).flat();

  const filtered = sortWorkspaceMessages(gmailItems).filter((item) => matchesWorkspaceQuery(item, query));
  logoCache.prefetchFromSenders(
    filtered.slice(0, 40).map((item) => item.sender),
    { forGmail: true },
  );
  return filtered;
}

async function setWorkspaceCustomDomainIcon(
  input: WorkspaceCustomDomainIconSetInput,
): Promise<WorkspaceCustomDomainIconSetResult> {
  if (!input || typeof input !== 'object') {
    throw new Error('Custom icon payload is required.');
  }
  const imageBase64 = String(input.imageBase64 ?? '').trim();
  if (!imageBase64) {
    throw new Error('Custom icon image is required.');
  }
  let imageBuffer: Buffer;
  try {
    imageBuffer = Buffer.from(imageBase64, 'base64');
  } catch {
    throw new Error('Custom icon payload is invalid.');
  }
  if (!imageBuffer.byteLength) {
    throw new Error('Custom icon payload is empty.');
  }
  const result = await logoCache.setCustomLogoForDomain(
    String(input.domain ?? ''),
    imageBuffer,
    typeof input.mimeType === 'string' ? input.mimeType : null,
  );
  return {
    domain: result.domain,
    logoUrl: result.logoUrl,
  };
}

async function removeWorkspaceCustomDomainIcon(domain: string): Promise<WorkspaceCustomDomainIconRemoveResult> {
  const result = await logoCache.removeCustomLogoForDomain(domain);
  return {
    domain: result.domain,
    removed: result.removed,
  };
}

async function emptyFolder(accountId: string | null | undefined, folder: 'trash' | 'spam') {
  const targets = getAccounts().filter((account): account is GmailAccountConfig => account.provider === 'gmail');
  const filteredTargets = accountId ? targets.filter((account) => account.id === accountId) : targets;
  let totalDeleted = 0;
  const reconnectAccountIds: string[] = [];
  for (const account of filteredTargets) {
    try {
      totalDeleted += folder === 'trash' ? await gmailClient.emptyTrash(account) : await gmailClient.emptySpam(account);
    } catch (error) {
      if (isGmailReconnectError(error)) {
        const reconnectMessage =
          error instanceof GmailReconnectRequiredError
            ? error.message
            : 'Reconnect this Gmail account to continue. Your Google sign-in session needs to be renewed.';
        updateAccountStatus(account.id, 'reauth_required', reconnectMessage);
        setAccountSync(account.id, 'error', reconnectMessage);
        reconnectAccountIds.push(account.id);
        continue;
      }
      throw error;
    }
  }
  await runGmailPollCycle(accountId ?? undefined, { emitWorkspaceUpdate: false });
  sendWorkspaceMailboxUpdated({
    accountId: accountId ?? null,
    provider: accountId ? 'gmail' : 'all',
    reason: 'manual',
  });
  return { deletedCount: totalDeleted, reconnectAccountIds };
}

async function emptyTrash(accountId?: string | null) {
  return emptyFolder(accountId, 'trash');
}

async function emptySpam(accountId?: string | null) {
  return emptyFolder(accountId, 'spam');
}

async function requestProtonMailboxRefresh(targetAccountId?: string | null) {
  const candidateAccounts = getAccounts().filter(
    (account) => account.provider === 'proton' && (!targetAccountId || account.id === targetAccountId),
  );

  for (const account of candidateAccounts) {
    const window = accountWindows.get(account.id);
    if (!window || window.isDestroyed()) {
      continue;
    }
    await window.webContents.executeJavaScript('window.__protonCompanionMailboxSyncNow?.(); true').catch(() => {});
  }
}

async function refreshWorkspace(accountId?: string | null) {
  const account = getAccountById(accountId);
  if (account?.provider === 'gmail') {
    invalidateUnifiedGmailCache(account.id);
    gmailClient.invalidateThreadSummaryCache(account.id);
  } else {
    invalidateUnifiedGmailCache();
    gmailClient.invalidateThreadSummaryCache();
  }
  if (account?.provider === 'gmail') {
    await runGmailPollCycle(account.id, { emitWorkspaceUpdate: false });
  } else if (account?.provider === 'proton') {
    await requestProtonMailboxRefresh(account.id);
  } else {
    await Promise.all([runGmailPollCycle(undefined, { emitWorkspaceUpdate: false }), requestProtonMailboxRefresh()]);
  }
  sendWorkspaceMailboxUpdated({
    accountId: account?.id ?? null,
    provider: account?.provider ?? 'all',
    reason: 'manual',
  });
  return getWorkspaceState();
}

async function openWorkspaceExternalItem(input: WorkspaceExternalItemInput) {
  const account = getAccountById(input.accountId);
  if (!account) {
    return;
  }

  if (input.provider === 'gmail') {
    safeSettingsSet('activeAccountId', account.id);
    setWorkspaceSelection({
      scope: 'gmail',
      accountId: account.id,
      folderId: 'INBOX',
    });
    await showWorkspaceWindow({ focus: true });
    await dispatchGmailOpenThread(account.id, input.threadId ?? null);
    return;
  }

  const targetUrl = normalizeSourceUrl(input.sourceUrl) ?? baseUrl;
  await openMailWindowForAccount(account.id, targetUrl);
}

async function openWorkspaceItem(input: WorkspaceOpenItemInput) {
  await openWorkspaceExternalItem(input);
}

function getProtonDestinationUrl(destination: ProtonWorkspaceDestination) {
  const base = new URL(baseUrl);
  const isHostedProtonEnvironment = base.hostname.endsWith('.proton.me') || base.hostname.endsWith('.protonvpn.com');
  if (!isHostedProtonEnvironment) {
    if (destination === 'calendar') {
      return new URL('/calendar/index.html', baseUrl).toString();
    }
    if (destination === 'drive') {
      return new URL('/drive/index.html', baseUrl).toString();
    }
    return baseUrl;
  }
  switch (destination) {
    case 'calendar':
      return 'https://calendar.proton.me/';
    case 'drive':
      return 'https://drive.proton.me/';
    case 'mail':
    default:
      return baseUrl;
  }
}

async function openProtonDestination(accountId: string, destination: ProtonWorkspaceDestination) {
  const account = getAccountById(accountId);
  if (!account || account.provider !== 'proton') {
    return;
  }
  safeSettingsSet('activeAccountId', account.id);
  const targetUrl = getProtonDestinationUrl(destination);
  if (destination === 'mail') {
    await openMailWindowForAccount(account.id, targetUrl);
    return;
  }
  const sourceWindow = workspaceWindow ?? mainWindow;
  await openCompanionWindowForAccount(account.id, targetUrl, sourceWindow);
}

async function runGmailPollCycle(
  targetAccountId?: string,
  options: {
    emitWorkspaceUpdate?: boolean;
  } = {},
) {
  const gmailAccounts = getAccounts().filter((account): account is GmailAccountConfig => account.provider === 'gmail');
  let refreshedAny = false;
  const pendingPollNotifications: UnifiedNotification[] = [];
  for (const account of gmailAccounts) {
    if (targetAccountId && account.id !== targetAccountId) {
      continue;
    }
    if (gmailPollingAccounts.has(account.id)) {
      continue;
    }
    const backoffUntil = gmailPollBackoffUntil.get(account.id) ?? 0;
    if (backoffUntil > Date.now()) {
      continue;
    }
    gmailPollingAccounts.add(account.id);
    const previousSyncError = accountSyncErrors.get(account.id);
    setAccountSync(account.id, 'syncing', null);
    try {
      const unreadSnapshot = await gmailClient.getUnreadSnapshot(account);
      const unreadThreads = unreadSnapshot.threads;
      updateAccountUnread(account.id, unreadSnapshot.unreadCount);
      const previousSeen = gmailSeenUnreadThreads.get(account.id) ?? new Set<string>();
      const currentSeen = new Set(unreadThreads.map((thread) => getGmailSummaryNotificationSignature(thread)));
      let snapshotChanged = previousSeen.size !== currentSeen.size;
      if (!snapshotChanged) {
        for (const key of currentSeen) {
          if (!previousSeen.has(key)) {
            snapshotChanged = true;
            break;
          }
        }
      }
      for (const thread of unreadThreads) {
        const notificationKey = getGmailSummaryNotificationSignature(thread);
        if (!previousSeen.has(notificationKey)) {
          const notification: UnifiedNotification = {
            provider: 'gmail',
            accountId: account.id,
            notificationKey,
            threadId: thread.id,
            messageId: null,
            sender: thread.sender,
            subject: thread.subject,
            snippet: thread.snippet,
            silent: false,
            actions: [{ id: 'mark-read', title: 'Mark read' }],
          };
          if (options.emitWorkspaceUpdate === false) {
            notificationCenter.enqueue(notification);
          } else {
            pendingPollNotifications.push(notification);
          }
          logoCache.prefetchFromSender(thread.sender, { forGmail: true });
        }
      }
      if (snapshotChanged) {
        gmailClient.invalidateThreadSummaryCache(account.id);
      }
      gmailSeenUnreadThreads.set(account.id, currentSeen);
      invalidateUnifiedGmailCache(account.id);
      clearGmailPollBackoff(account.id);
      const latestSyncError = accountSyncErrors.get(account.id);
      const reconnectSyncError =
        isGmailPermanentDeleteReconnectMessage(latestSyncError) ? latestSyncError : previousSyncError;
      const preserveDeleteReconnect =
        gmailClient.requiresReconnectForPermanentDelete(account) &&
        isGmailPermanentDeleteReconnectMessage(reconnectSyncError);
      if (preserveDeleteReconnect) {
        const reconnectMessage = String(reconnectSyncError ?? '').trim();
        updateAccountStatus(account.id, 'reauth_required', reconnectMessage);
        setAccountSync(account.id, 'idle', reconnectMessage);
      } else {
        updateAccountStatus(account.id, 'connected');
        setAccountSync(account.id, 'idle', null);
      }
      refreshedAny = true;
    } catch (error) {
      const message = String(error || 'Gmail sync failed.');
      const reconnectRequired = isGmailReconnectError(error);
      const transientNetworkError = !reconnectRequired && isTransientGmailNetworkError(error);
      if (isGmailQuotaError(message) || transientNetworkError) {
        applyGmailPollBackoff(account.id);
      } else {
        clearGmailPollBackoff(account.id);
      }
      if (transientNetworkError) {
        if (account.status === 'reauth_required') {
          setAccountSync(account.id, 'idle', previousSyncError ?? message);
        } else {
          updateAccountStatus(account.id, 'connected', null);
          setAccountSync(account.id, 'idle', null);
        }
      } else {
        updateAccountStatus(account.id, reconnectRequired ? 'reauth_required' : 'error', message);
        setAccountSync(account.id, 'error', message);
      }
    } finally {
      gmailPollingAccounts.delete(account.id);
    }
  }
  let mailboxUpdateEvent: WorkspaceMailboxUpdateEvent | null = null;
  if (options.emitWorkspaceUpdate !== false && refreshedAny) {
    mailboxUpdateEvent = sendWorkspaceMailboxUpdated({
      accountId: targetAccountId ?? null,
      provider: targetAccountId ? 'gmail' : 'all',
      reason: 'poll',
    });
  }
  if (pendingPollNotifications.length > 0) {
    if (mailboxUpdateEvent) {
      stageGmailPollNotificationsForMailboxVersion(pendingPollNotifications, mailboxUpdateEvent.version);
    } else {
      enqueueUnifiedNotifications(pendingPollNotifications);
    }
  }
  return refreshedAny;
}

function scheduleGmailPolling() {
  if (gmailPollTimer) {
    clearTimeout(gmailPollTimer);
  }
  const intervalMs = hasVisibleManagedWindow() ? GMAIL_POLL_INTERVAL_MS : GMAIL_HIDDEN_POLL_INTERVAL_MS;
  gmailPollTimer = setTimeout(async () => {
    try {
      await runGmailPollCycle();
    } finally {
      scheduleGmailPolling();
    }
  }, intervalMs);
}

function destroyManagedWindow(window: BrowserWindow) {
  window.removeAllListeners('close');
  window.destroy();
}

function createTray() {
  tray = new Tray(getRuntimeIconPath('ico'));
  tray.setToolTip(trayTooltip);
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
  rebuildMenus();
}

function registerIpc() {
  ipcMain.handle(IPC.appShow, () => {
    return restoreMainWindow();
  });
  ipcMain.handle(IPC.appHide, () => {
    hideAllWindows();
  });
  ipcMain.handle(IPC.appQuit, () => {
    isQuitting = true;
    app.quit();
  });
  ipcMain.handle(IPC.appClearData, () => clearAppData());
  ipcMain.handle(IPC.appOpenExternal, (_event, url: string) => openExternal(url));
  ipcMain.handle(IPC.externalLinkPromptGetCurrent, (event) => getExternalLinkPromptStateForEvent(event));
  ipcMain.handle(IPC.externalLinkPromptCopy, (event, id: string) => {
    const prompt = getExternalLinkPromptStateForEvent(event);
    if (!prompt || prompt.id !== id) {
      return false;
    }
    clipboard.writeText(prompt.url);
    return true;
  });
  ipcMain.handle(IPC.externalLinkPromptRespond, (event, id: string, decision: ExternalLinkPromptDecision) => {
    const prompt = getExternalLinkPromptStateForEvent(event);
    if (!prompt || prompt.id !== id) {
      return;
    }
    resolveActiveExternalLinkPrompt(decision === 'confirm');
  });
  ipcMain.handle(IPC.appHandleMailto, (_event, url: string) => handleMailto(url));
  ipcMain.handle(IPC.notificationShow, (event, payload: unknown) => {
    showNativeNotification(payload, getAccountIdForWebContentsId(event.sender.id));
  });
  ipcMain.handle(IPC.notificationGetCurrent, (event) => {
    const notificationId = getNotificationIdForEvent(event);
    return notificationId ? notificationPayloads.get(notificationId) ?? null : null;
  });
  ipcMain.handle(IPC.notificationAct, async (event, actionId: string) => {
    const notificationId = getNotificationIdForEvent(event);
    if (!notificationId) {
      return;
    }
    await performNotificationPopupAction(notificationId, actionId);
  });
  ipcMain.handle(IPC.notificationDismiss, async (event) => {
    const notificationId = getNotificationIdForEvent(event);
    if (!notificationId) {
      return;
    }
    await closeNotificationPopup(notificationId);
  });
  ipcMain.handle(IPC.accountsList, () => getAccountSummaries());
  ipcMain.handle(IPC.accountsAdd, (_event, label?: string) => addAccount(label));
  ipcMain.handle(IPC.accountsAddGmail, (_event, input: AddGmailAccountInput) =>
    addGmailAccount(input),
  );
  ipcMain.handle(IPC.accountsSwitch, (_event, accountId: string) => switchAccount(accountId, { show: true, focus: true }));
  ipcMain.handle(IPC.accountsRename, (_event, accountId: string, label: string) => renameAccount(accountId, label));
  ipcMain.handle(IPC.accountsRemove, (_event, accountId: string) => removeAccount(accountId));
  ipcMain.handle(IPC.accountsReconnect, (_event, accountId: string) => reconnectAccount(accountId));
  ipcMain.handle(IPC.settingsGet, () => currentSettings());
  ipcMain.handle(IPC.settingsSet, (_event, key: SettingKey, value: AppSettings[SettingKey]) => updateSetting(key, value));
  ipcMain.handle(IPC.runtimeGet, () => getRuntimeSnapshot());
  ipcMain.handle(IPC.runtimeOpenPanel, () => openSettingsPanel());
  ipcMain.handle(IPC.workspaceGetState, () => getWorkspaceState());
  ipcMain.handle(IPC.workspaceMailboxRendered, (_event, version: number) => {
    acknowledgeWorkspaceMailboxRendered(version);
  });
  ipcMain.handle(IPC.workspaceSetMailbox, async (event, input: WorkspaceSelectMailboxInput) => {
    const targetAccountId = getAccountById(input.accountId)?.id ?? null;
    const targetAccount = getAccountById(targetAccountId);
    if (targetAccountId && targetAccount?.provider === 'gmail') {
      safeSettingsSet('activeAccountId', targetAccountId);
    }
    setWorkspaceSelection({
      scope: input.scope,
      accountId: targetAccountId,
      folderId: sanitizeWorkspaceFolderId(input.folderId),
    });
    const requesterAccountId = getAccountIdForEvent(event);
    const requesterWindow = BrowserWindow.fromWebContents(event.sender);
    if (requesterAccountId && requesterWindow && !requesterWindow.isDestroyed()) {
      await showWorkspaceWindow({ focus: true, syncFrom: requesterWindow });
    }
    return getWorkspaceState();
  });
  ipcMain.handle(
    IPC.workspaceSetView,
    async (event, mode: WorkspaceViewMode, accountId?: string | null, folderId?: WorkspaceFolderId | null) => {
      const targetAccountId = getAccountById(accountId)?.id ?? null;
      const targetAccount = getAccountById(targetAccountId);
      if (targetAccountId && targetAccount?.provider === 'gmail') {
        safeSettingsSet('activeAccountId', targetAccountId);
      }
      setWorkspaceSelection({
        scope: mode === 'unified' || !targetAccount ? 'unified' : targetAccount.provider,
        accountId: targetAccountId,
        folderId: sanitizeWorkspaceFolderId(folderId),
      });
      const requesterAccountId = getAccountIdForEvent(event);
      const requesterWindow = BrowserWindow.fromWebContents(event.sender);
      if (requesterAccountId && requesterWindow && !requesterWindow.isDestroyed()) {
        await showWorkspaceWindow({ focus: true, syncFrom: requesterWindow });
      }
      return getWorkspaceState();
    },
  );
  ipcMain.handle(IPC.workspaceRefresh, (_event, accountId?: string | null) => refreshWorkspace(accountId ?? null));
  ipcMain.handle(IPC.workspaceEmptyTrash, (_event, accountId?: string | null) => emptyTrash(accountId ?? null));
  ipcMain.handle(IPC.workspaceEmptySpam, (_event, accountId?: string | null) => emptySpam(accountId ?? null));
  ipcMain.handle(
    IPC.workspaceListUnifiedMessages,
    (
      _event,
      query?: string,
      folderId?: WorkspaceFolderId | null,
      options?: { bypassCache?: boolean; maxPages?: number } | null,
    ) =>
      listUnifiedMessages(query, sanitizeWorkspaceFolderId(folderId ?? getWorkspaceFolderId()), options ?? undefined),
  );
  ipcMain.handle(IPC.workspaceListProtonMessages, (_event, accountId: string) => getProtonMailboxItems(accountId));
  ipcMain.handle(IPC.workspaceOpenExternalItem, (_event, input: WorkspaceExternalItemInput) =>
    openWorkspaceExternalItem(input),
  );
  ipcMain.handle(IPC.workspaceOpenItem, (_event, input: WorkspaceOpenItemInput) => openWorkspaceItem(input));
  ipcMain.handle(IPC.workspaceOpenProtonDestination, (_event, accountId: string, destination: ProtonWorkspaceDestination) =>
    openProtonDestination(accountId, destination),
  );
  ipcMain.handle(IPC.workspaceSyncProtonMailbox, (event, items: ProtonMailboxSummary[]) => {
    const accountId = getAccountIdForEvent(event);
    if (!accountId) {
      return;
    }
    return syncProtonMailbox(accountId, items);
  });
  ipcMain.handle(IPC.workspaceSetCustomDomainIcon, (_event, input: WorkspaceCustomDomainIconSetInput) =>
    setWorkspaceCustomDomainIcon(input),
  );
  ipcMain.handle(IPC.workspaceRemoveCustomDomainIcon, (_event, domain: string) =>
    removeWorkspaceCustomDomainIcon(domain),
  );
  ipcMain.handle(IPC.gmailOAuthGet, () => getGmailOAuthConfigSnapshot());
  ipcMain.handle(IPC.gmailOAuthSet, (_event, input: GmailOAuthConfigInput) => setGmailOAuthConfig(input));
  ipcMain.handle(IPC.gmailOAuthClear, () => clearGmailOAuthConfig());
  ipcMain.handle(IPC.gmailListThreads, (_event, accountId: string, query?: string, pageToken?: string | null) =>
    listGmailThreads(accountId, query, pageToken),
  );
  ipcMain.handle(IPC.gmailGetThread, (_event, accountId: string, threadId: string) => getGmailThread(accountId, threadId));
  ipcMain.handle(IPC.gmailListLabels, (_event, accountId: string) => listGmailLabels(accountId));
  ipcMain.handle(IPC.gmailModifyThread, (_event, accountId: string, threadId: string, action: GmailThreadAction) =>
    modifyGmailThread(accountId, threadId, action),
  );
  ipcMain.handle(IPC.gmailSaveDraft, (_event, accountId: string, input: GmailComposeInput) => saveGmailDraft(accountId, input));
  ipcMain.handle(IPC.gmailSendMessage, (_event, accountId: string, input: GmailComposeInput) => sendGmailMessage(accountId, input));
  ipcMain.handle(
    IPC.gmailDownloadAttachment,
    (_event, accountId: string, messageId: string, attachmentId: string, filename: string) =>
      downloadGmailAttachment(accountId, messageId, attachmentId, filename),
  );
  ipcMain.handle(IPC.gmailMarkReadFromNotification, (_event, accountId: string, threadId: string) =>
    markGmailReadFromNotification(accountId, threadId),
  );
  ipcMain.on(IPC.unreadChanged, (event, nextCount: number) => {
    const accountId = getAccountIdForEvent(event);
    if (!accountId) {
      return;
    }
    updateAccountUnread(accountId, nextCount);
  });
}

app.on('second-instance', (_event, argv) => {
  const protocolUrl = getAppProtocolUrlFromArgv(argv);
  if (protocolUrl) {
    void handleAppProtocol(protocolUrl);
  }
  const mailto = getMailtoFromArgv(argv);
  if (mailto) {
    handleMailto(mailto);
  }
  restoreMainWindow();
});

app.on('activate', () => {
  if (mainWindow || accountWindows.size > 0) {
    restoreMainWindow();
  }
});

const handleWindowAllClosed = ((event: { preventDefault(): void }) => {
  setMainWindow(null);
  if (isQuitting) {
    return;
  }
  event.preventDefault();
}) as unknown as Parameters<typeof app.on>[1];

app.on('window-all-closed', handleWindowAllClosed);

app.on('before-quit', () => {
  isQuitting = true;
  setTestApi();
});

app.whenReady().then(async () => {
  if (app.isPackaged) {
    ensureWindowsMailClientRegistration(APP_NAME, process.execPath);
  }
  applyLaunchOnLogin(currentSettings().launchOnLogin);
  applyMailtoRegistration(currentSettings().defaultMailtoHandler);
  registerAppProtocol();
  registerIpc();
  await logoCache.init();
  await createAccountWindows();
  createTray();
  sendAccountsSnapshot();
  updateTrayState();
  rebuildMenus();
  const initialMailto = getMailtoFromArgv(process.argv);
  if (initialMailto) {
    handleMailto(initialMailto);
  }
  const initialProtocolUrl = getAppProtocolUrlFromArgv(process.argv);
  if (initialProtocolUrl) {
    await handleAppProtocol(initialProtocolUrl);
  }
});

function buildBrowserUserAgent(chromeVersion: string) {
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion} Safari/537.36`;
}

function buildWindowsToastXml(title: string, body: string, footer: string, iconPath: string, actionsMarkup = '') {
  const lines = [title, body, footer].filter(Boolean).map(escapeXml);
  const texts = lines.map((line) => `<text>${line}</text>`).join('');
  const iconUrl = escapeXml(pathToFileURL(iconPath).toString());

  return [
    '<toast>',
    '<visual>',
    '<binding template="ToastGeneric">',
    `<image placement="appLogoOverride" hint-crop="none" src="${iconUrl}"/>`,
    texts,
    '</binding>',
    '</visual>',
    actionsMarkup ? `<actions>${actionsMarkup}</actions>` : '',
    '</toast>',
  ].join('');
}

function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
