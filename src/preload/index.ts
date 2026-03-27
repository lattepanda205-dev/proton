import { contextBridge, ipcRenderer } from 'electron';

import { IPC } from '../shared/constants';
import type {
  AccountSummary,
  AddGmailAccountInput,
  AppSettings,
  ExternalLinkPromptDecision,
  ExternalLinkPromptState,
  GmailComposeInput,
  GmailLabel,
  GmailListThreadsResult,
  GmailOAuthConfig,
  GmailOAuthConfigInput,
  GmailThread,
  GmailThreadAction,
  NotificationPopupState,
  ProtonMailboxSummary,
  ProtonCompanionApi,
  ProtonWorkspaceDestination,
  RuntimeStatus,
  SettingKey,
  UnifiedMessageSummary,
  WorkspaceExternalItemInput,
  WorkspaceFolderId,
  WorkspaceCustomDomainIconRemoveResult,
  WorkspaceCustomDomainIconSetInput,
  WorkspaceCustomDomainIconSetResult,
  WorkspaceMailboxUpdateEvent,
  WorkspaceMailboxState,
  WorkspaceSelectMailboxInput,
  WorkspaceOpenItemInput,
  WorkspaceViewMode,
} from '../shared/contracts';
import { parseUnreadCount } from '../shared/proton';

const accountListeners = new Set<(accounts: AccountSummary[]) => void>();
const settingsListeners = new Set<(settings: AppSettings) => void>();
const mailtoListeners = new Set<(url: string) => void>();
const runtimeListeners = new Set<(status: RuntimeStatus) => void>();
const workspaceListeners = new Set<(state: WorkspaceMailboxState) => void>();
const workspaceMailboxUpdateListeners = new Set<(event: WorkspaceMailboxUpdateEvent) => void>();
const IDLE_REFRESH_INTERVAL_MS = readPositiveInteger(process.env.PROTON_COMPANION_IDLE_REFRESH_MS, 10_000);
const IDLE_REFRESH_THRESHOLD_MS = readPositiveInteger(process.env.PROTON_COMPANION_IDLE_THRESHOLD_MS, 10_000);
const WINDOW_KIND = getWindowKind();

let cachedSettings: AppSettings | null = null;
let cachedAccounts: AccountSummary[] = [];
let cachedRuntimeStatus: RuntimeStatus | null = null;
let cachedWorkspaceState: WorkspaceMailboxState | null = null;
let unreadDispatchTimer: number | null = null;
let lastUnreadCount = -1;
let lastActivityAt = Date.now();

function readPositiveInteger(raw: string | undefined, fallback: number) {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getWindowKind() {
  const value = process.argv.find((entry) => entry.startsWith('--proton-companion-window=')) ?? '';
  if (value.endsWith('=companion')) {
    return 'companion';
  }
  if (value.endsWith('=notification')) {
    return 'notification';
  }
  if (value.endsWith('=gmail')) {
    return 'gmail';
  }
  if (value.endsWith('=workspace')) {
    return 'workspace';
  }
  if (value.endsWith('=external-link-confirmation')) {
    return 'external-link-confirmation';
  }
  return 'account';
}

function dispatchSettingsChanged(next: AppSettings) {
  cachedSettings = next;
  settingsListeners.forEach((listener) => listener(next));
  window.dispatchEvent(new CustomEvent('proton-companion:settings-changed', { detail: next }));
}

function dispatchAccountsChanged(next: AccountSummary[]) {
  cachedAccounts = next;
  accountListeners.forEach((listener) => listener(next));
  window.dispatchEvent(new CustomEvent('proton-companion:accounts-changed', { detail: next }));
}

function mergeRuntimeStatus(next: RuntimeStatus): RuntimeStatus {
  const nativePermission =
    typeof window.Notification !== 'undefined' && typeof window.Notification.permission === 'string'
      ? window.Notification.permission
      : next.notificationPermission;

  return {
    ...next,
    notificationPermission: next.notificationsEnabled ? nativePermission : 'denied',
    online: navigator.onLine,
  };
}

function dispatchRuntimeChanged(next: RuntimeStatus) {
  cachedRuntimeStatus = mergeRuntimeStatus(next);
  runtimeListeners.forEach((listener) => listener(cachedRuntimeStatus as RuntimeStatus));
  window.dispatchEvent(new CustomEvent('proton-companion:runtime-changed', { detail: cachedRuntimeStatus }));
}

function dispatchWorkspaceChanged(next: WorkspaceMailboxState) {
  cachedWorkspaceState = next;
  workspaceListeners.forEach((listener) => listener(next));
  window.dispatchEvent(new CustomEvent('proton-companion:workspace-changed', { detail: next }));
}

function dispatchWorkspaceMailboxUpdated(next: WorkspaceMailboxUpdateEvent) {
  if (cachedWorkspaceState && next.version > cachedWorkspaceState.mailboxVersion) {
    cachedWorkspaceState = {
      ...cachedWorkspaceState,
      mailboxVersion: next.version,
      lastUpdatedAt: next.occurredAt,
    };
  }
  workspaceMailboxUpdateListeners.forEach((listener) => listener(next));
  window.dispatchEvent(new CustomEvent('proton-companion:workspace-mailbox-updated', { detail: next }));
}

async function loadSettings() {
  if (!cachedSettings) {
    cachedSettings = await ipcRenderer.invoke(IPC.settingsGet);
  }
  return cachedSettings ?? (await ipcRenderer.invoke(IPC.settingsGet));
}

async function loadRuntimeStatus() {
  if (!cachedRuntimeStatus) {
    cachedRuntimeStatus = mergeRuntimeStatus(await ipcRenderer.invoke(IPC.runtimeGet));
  }
  return cachedRuntimeStatus ?? mergeRuntimeStatus(await ipcRenderer.invoke(IPC.runtimeGet));
}

async function loadWorkspaceState() {
  if (!cachedWorkspaceState) {
    cachedWorkspaceState = await ipcRenderer.invoke(IPC.workspaceGetState);
  }
  return cachedWorkspaceState ?? (await ipcRenderer.invoke(IPC.workspaceGetState));
}

function notifyMailto(url: string) {
  mailtoListeners.forEach((listener) => listener(url));
  window.dispatchEvent(new CustomEvent('proton-companion:mailto', { detail: { url } }));
}

async function waitForElement(selectors: string[], timeoutMs = 3_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    for (const selector of selectors) {
      const element = document.querySelector<HTMLElement>(selector);
      if (element && element.offsetParent !== null) {
        return element;
      }
    }
    await new Promise((resolve) => window.setTimeout(resolve, 125));
  }
  return null;
}

function assignText(target: HTMLElement, value: string) {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    target.focus();
    target.value = value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }

  target.focus();
  if (target.isContentEditable) {
    target.textContent = value;
    target.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
  }
}

async function tryFillComposeFromMailto(url: string) {
  notifyMailto(url);

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }

  const to = decodeURIComponent(parsed.pathname || '').trim();
  const subject = parsed.searchParams.get('subject') ?? '';
  const body = parsed.searchParams.get('body') ?? '';
  const cc = parsed.searchParams.get('cc') ?? '';
  const bcc = parsed.searchParams.get('bcc') ?? '';

  const composeButton = await waitForElement([
    '[data-testid*="compose" i]',
    '[data-shortcut-target*="compose" i]',
    'button[title*="compose" i]',
    'button[aria-label*="compose" i]',
  ]);
  composeButton?.click();

  const toField = await waitForElement([
    'input[placeholder*="to" i]',
    'input[aria-label*="to" i]',
    'input[name*="to" i]',
  ]);
  if (toField && to) {
    assignText(toField, to);
  }

  const ccField = await waitForElement(['input[placeholder*="cc" i]', 'input[name*="cc" i]'], 750);
  if (ccField && cc) {
    assignText(ccField, cc);
  }

  const bccField = await waitForElement(['input[placeholder*="bcc" i]', 'input[name*="bcc" i]'], 750);
  if (bccField && bcc) {
    assignText(bccField, bcc);
  }

  const subjectField = await waitForElement([
    'input[placeholder*="subject" i]',
    'input[aria-label*="subject" i]',
    'input[name*="subject" i]',
  ]);
  if (subjectField && subject) {
    assignText(subjectField, subject);
  }

  const bodyField = await waitForElement([
    '[contenteditable="true"][role="textbox"]',
    '[contenteditable="true"]',
    'textarea',
  ]);
  if (bodyField && body) {
    assignText(bodyField, body);
  }
}

function inferUnreadCount() {
  const titleCount = parseUnreadCount(document.title);
  if (titleCount > 0) {
    return titleCount;
  }

  const candidates = collectUnreadCandidates();

  let highest = 0;
  for (const candidate of candidates) {
    highest = Math.max(highest, parseBadgeCount(candidate.textContent));
  }
  return highest;
}

function parseBadgeCount(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  const match = normalized.match(/^\(?(\d{1,3})(\+)?\)?$/);
  if (!match) {
    return 0;
  }

  const amount = Number.parseInt(match[1] ?? '0', 10);
  return match[2] ? Math.max(amount, 99) : amount;
}

function getUnreadContextText(element: HTMLElement) {
  const row = element.closest(
    'button, a, [role="button"], [role="link"], li, [data-testid*="item" i], [data-testid*="row" i], [class*="item" i], [class*="row" i]',
  );
  const source = (row instanceof HTMLElement ? row : element) as HTMLElement;
  return [
    source.textContent ?? '',
    source.getAttribute('aria-label') ?? '',
    source.getAttribute('title') ?? '',
    source.getAttribute('data-testid') ?? '',
    source.className?.toString() ?? '',
  ]
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isUnreadSidebarCandidate(candidate: HTMLElement) {
  const context = getUnreadContextText(candidate);
  if (!context) {
    return false;
  }

  const blockedContext =
    /\b(all mail|archive|spam|trash|sent|drafts|starred|folders|labels|newsletters|views|more)\b/i;
  if (blockedContext.test(context) && !/\bunread\b/i.test(context)) {
    return false;
  }

  return /\b(inbox|unread)\b/i.test(context);
}

function collectUnreadCandidates() {
  const candidates = new Set<HTMLElement>();

  for (const candidate of Array.from(
    document.querySelectorAll('[aria-label*="unread" i], [title*="unread" i], [data-testid*="unread" i]'),
  ) as HTMLElement[]) {
    if (!candidate.closest('#proton-companion-account-rail')) {
      candidates.add(candidate);
    }
  }

  for (const host of Array.from(
    document.querySelectorAll('[data-testid*="sidebar" i], [class*="sidebar" i], aside, nav[aria-label], [role="navigation"]'),
  ) as HTMLElement[]) {
    for (const candidate of Array.from(
      host.querySelectorAll('[data-testid*="count" i], [data-testid*="badge" i], [class*="badge" i], [class*="counter" i]'),
    ) as HTMLElement[]) {
      if (!candidate.closest('#proton-companion-account-rail') && isUnreadSidebarCandidate(candidate)) {
        candidates.add(candidate);
      }
    }
  }

  return Array.from(candidates);
}

function scheduleUnreadDispatch() {
  if (unreadDispatchTimer !== null) {
    window.clearTimeout(unreadDispatchTimer);
  }

  unreadDispatchTimer = window.setTimeout(() => {
    const next = inferUnreadCount();
    if (next !== lastUnreadCount) {
      lastUnreadCount = next;
      ipcRenderer.send(IPC.unreadChanged, next);
    }
  }, 150);
}

function observeUnreadSignals() {
  scheduleUnreadDispatch();
  const titleElement = document.querySelector('title');
  if (titleElement) {
    new MutationObserver(() => scheduleUnreadDispatch()).observe(titleElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  new MutationObserver(() => scheduleUnreadDispatch()).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

function markUserActivity() {
  lastActivityAt = Date.now();
}

function hasMessageUrlHint() {
  let url: URL;
  try {
    url = new URL(window.location.href);
  } catch {
    return false;
  }

  const combined = `${url.pathname}${url.search}${url.hash}`.toLowerCase();
  if (/([?&#])(message|conversation|thread|msg|mail)=/.test(combined)) {
    return true;
  }
  if (/(\/message\/|\/conversation\/|\/thread\/)/.test(combined)) {
    return true;
  }
  if (/(\/(inbox|all|archive|sent|drafts|spam|trash|starred|snoozed|label|folder)\/[^/?#]+)/.test(combined)) {
    return true;
  }
  return false;
}

function isLikelyMessageViewElement(element: HTMLElement) {
  if (!isVisibleElement(element)) {
    return false;
  }
  if (
    element.closest(
      '[data-proton-thread], [data-testid*="message-row" i], [class*="message-row" i], [data-testid*="conversation-row" i], [class*="conversation-row" i]',
    )
  ) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  if (rect.height < 80 && rect.width < 200) {
    return false;
  }
  return true;
}

function isMessageViewActive() {
  if (hasMessageUrlHint()) {
    return true;
  }

  const selectors = [
    '[data-testid*="message-view" i]',
    '[data-testid*="conversation-view" i]',
    '[data-testid*="message-header" i]',
    '[data-testid*="message-body" i]',
    '[data-testid*="thread-view" i]',
    '[class*="message-view" i]',
    '[class*="conversation-view" i]',
    '[class*="message-body" i]',
    '[class*="thread-view" i]',
    'article[aria-label*="message" i]',
    '[role="main"] [role="article"]',
  ];

  for (const selector of selectors) {
    for (const node of Array.from(document.querySelectorAll(selector)) as Element[]) {
      if (node instanceof HTMLElement && isLikelyMessageViewElement(node)) {
        return true;
      }
    }
  }
  return false;
}

function hasVisibleMatch(root: ParentNode, selectors: string[]) {
  for (const selector of selectors) {
    for (const node of Array.from(root.querySelectorAll(selector)) as Element[]) {
      if (node instanceof HTMLElement && isVisibleElement(node)) {
        return true;
      }
    }
  }
  return false;
}

function isMailboxListVisible() {
  if (isMessageViewActive()) {
    return false;
  }

  const root = document.querySelector('main, [role="main"]') ?? document.body;
  const rowSelectors = [
    '[data-proton-thread]',
    '[data-testid*="message-row" i]',
    '[data-testid*="conversation-row" i]',
    '[class*="message-row" i]',
    '[class*="conversation-row" i]',
  ];
  if (hasVisibleMatch(root, rowSelectors)) {
    return true;
  }

  const containerSelectors = [
    '[data-testid*="message-list" i]',
    '[data-testid*="conversation-list" i]',
    '[class*="message-list" i]',
    '[class*="conversation-list" i]',
    '[class*="mailbox" i]',
    '[data-testid*="empty" i]',
    '[class*="empty" i]',
  ];
  return hasVisibleMatch(root, containerSelectors);
}

function findRefreshControl() {
  const selectors = [
    '.navigationItem-btn-refresh',
    '[class*="navigationitem-btn-refresh" i]',
    '[class*="btn-refresh" i]',
    '[data-testid*="refresh" i]',
    '[data-shortcut-target*="refresh" i]',
    'button[aria-label*="refresh" i]',
    'button[title*="refresh" i]',
    '[role="button"][aria-label*="refresh" i]',
    '[role="button"][title*="refresh" i]',
    '[aria-label*="refresh" i]',
    '[title*="refresh" i]',
  ];

  const clickableSelectors = 'button, [role="button"], a, [tabindex]';
  const seen = new Set<HTMLElement>();
  const ranked: Array<{ element: HTMLElement; score: number }> = [];

  for (const selector of selectors) {
    for (const node of Array.from(document.querySelectorAll(selector)) as Element[]) {
      const candidate =
        (node.closest(clickableSelectors) as HTMLElement | null) ??
        (node instanceof HTMLElement ? node : null);
      if (!candidate || seen.has(candidate)) {
        continue;
      }
      seen.add(candidate);
      ranked.push({
        element: candidate,
        score: scoreRefreshControl(candidate),
      });
    }
  }

  ranked.sort((left, right) => right.score - left.score);
  return ranked[0]?.element ?? null;
}

function scoreRefreshControl(element: HTMLElement) {
  const text = [
    element.getAttribute('aria-label') ?? '',
    element.getAttribute('title') ?? '',
    element.getAttribute('data-testid') ?? '',
    element.className?.toString() ?? '',
    element.textContent ?? '',
  ]
    .join(' ')
    .toLowerCase();

  let score = 0;
  if (text.includes('navigationitem-btn-refresh')) {
    score += 40;
  }
  if (text.includes('refresh')) {
    score += 24;
  }
  if (text.includes('inbox')) {
    score += 8;
  }
  if (element.closest('[aria-current="page"], .active, [data-active="true"], [data-state="inbox"]')) {
    score += 12;
  }
  if (isVisibleElement(element)) {
    score += 4;
  }
  return score;
}

function isVisibleElement(element: HTMLElement) {
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return false;
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function hasEditableFocus() {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement)) {
    return false;
  }

  return (
    activeElement.isContentEditable ||
    activeElement instanceof HTMLInputElement ||
    activeElement instanceof HTMLTextAreaElement ||
    activeElement instanceof HTMLSelectElement
  );
}

function clickRefreshControl() {
  const control = findRefreshControl();
  if (!control) {
    return false;
  }
  if (!isVisibleElement(control)) {
    return false;
  }

  control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
  control.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
  control.click();
  return true;
}

function observeIdleRefresh() {
  const activityEvents = ['mousedown', 'mousemove', 'keydown', 'pointerdown', 'touchstart', 'scroll', 'focus'];
  activityEvents.forEach((type) => {
    window.addEventListener(type, markUserActivity, { capture: true, passive: true });
  });

  window.setInterval(() => {
    if (Date.now() - lastActivityAt < IDLE_REFRESH_THRESHOLD_MS) {
      return;
    }
    if (hasEditableFocus()) {
      return;
    }
    if (!isMailboxListVisible()) {
      return;
    }
    clickRefreshControl();
  }, IDLE_REFRESH_INTERVAL_MS);
}

const api: ProtonCompanionApi = {
  app: {
    show: () => ipcRenderer.invoke(IPC.appShow),
    hide: () => ipcRenderer.invoke(IPC.appHide),
    quit: () => ipcRenderer.invoke(IPC.appQuit),
    clearData: () => ipcRenderer.invoke(IPC.appClearData),
    openExternal: (url: string) => ipcRenderer.invoke(IPC.appOpenExternal, url),
    handleMailto: (url: string) => ipcRenderer.invoke(IPC.appHandleMailto, url),
    showNotification: (payload) => ipcRenderer.invoke(IPC.notificationShow, payload),
  },
  notification: {
    getCurrent: () => ipcRenderer.invoke(IPC.notificationGetCurrent) as Promise<NotificationPopupState | null>,
    act: (actionId: string) => ipcRenderer.invoke(IPC.notificationAct, actionId),
    dismiss: () => ipcRenderer.invoke(IPC.notificationDismiss),
  },
  externalLinkPrompt: {
    getCurrent: () => ipcRenderer.invoke(IPC.externalLinkPromptGetCurrent) as Promise<ExternalLinkPromptState | null>,
    copyCurrentUrl: (id: string) => ipcRenderer.invoke(IPC.externalLinkPromptCopy, id) as Promise<boolean>,
    respond: (id: string, decision: ExternalLinkPromptDecision) =>
      ipcRenderer.invoke(IPC.externalLinkPromptRespond, id, decision),
  },
  settings: {
    get: () => loadSettings(),
    set: async <K extends SettingKey>(key: K, value: AppSettings[K]) => {
      const next = await ipcRenderer.invoke(IPC.settingsSet, key, value);
      dispatchSettingsChanged(next);
      return next;
    },
  },
  accounts: {
    list: async () => {
      cachedAccounts = await ipcRenderer.invoke(IPC.accountsList);
      return cachedAccounts;
    },
    add: async (label?: string) => {
      const next = await ipcRenderer.invoke(IPC.accountsAdd, label);
      dispatchAccountsChanged(next);
      return next;
    },
    addGmail: async (input: AddGmailAccountInput) => {
      const next = await ipcRenderer.invoke(IPC.accountsAddGmail, input);
      dispatchAccountsChanged(next);
      return next;
    },
    switch: (id: string) => ipcRenderer.invoke(IPC.accountsSwitch, id),
    rename: async (id: string, label: string) => {
      const next = await ipcRenderer.invoke(IPC.accountsRename, id, label);
      dispatchAccountsChanged(next);
      return next;
    },
    remove: async (id: string) => {
      const next = await ipcRenderer.invoke(IPC.accountsRemove, id);
      dispatchAccountsChanged(next);
      return next;
    },
    reconnect: async (id: string) => {
      const next = await ipcRenderer.invoke(IPC.accountsReconnect, id);
      dispatchAccountsChanged(next);
      return next;
    },
  },
  runtime: {
    get: () => loadRuntimeStatus(),
    openPanel: () => ipcRenderer.invoke(IPC.runtimeOpenPanel),
  },
  gmail: {
    getOAuthConfig: () => ipcRenderer.invoke(IPC.gmailOAuthGet) as Promise<GmailOAuthConfig | null>,
    setOAuthConfig: (input: GmailOAuthConfigInput) =>
      ipcRenderer.invoke(IPC.gmailOAuthSet, input) as Promise<GmailOAuthConfig>,
    clearOAuthConfig: () => ipcRenderer.invoke(IPC.gmailOAuthClear),
    listThreads: (accountId: string, query?: string, pageToken?: string | null) =>
      ipcRenderer.invoke(IPC.gmailListThreads, accountId, query, pageToken) as Promise<GmailListThreadsResult>,
    getThread: (accountId: string, threadId: string) =>
      ipcRenderer.invoke(IPC.gmailGetThread, accountId, threadId) as Promise<GmailThread>,
    listLabels: (accountId: string) => ipcRenderer.invoke(IPC.gmailListLabels, accountId) as Promise<GmailLabel[]>,
    modifyThread: (accountId: string, threadId: string, action: GmailThreadAction) =>
      ipcRenderer.invoke(IPC.gmailModifyThread, accountId, threadId, action) as Promise<GmailThread>,
    saveDraft: (accountId: string, input: GmailComposeInput) =>
      ipcRenderer.invoke(IPC.gmailSaveDraft, accountId, input) as Promise<{ draftId: string | null; threadId: string | null }>,
    sendMessage: (accountId: string, input: GmailComposeInput) =>
      ipcRenderer.invoke(IPC.gmailSendMessage, accountId, input) as Promise<{ threadId: string | null; messageId: string | null }>,
    downloadAttachment: (accountId: string, messageId: string, attachmentId: string, filename: string) =>
      ipcRenderer.invoke(IPC.gmailDownloadAttachment, accountId, messageId, attachmentId, filename),
    markReadFromNotification: (accountId: string, threadId: string) =>
      ipcRenderer.invoke(IPC.gmailMarkReadFromNotification, accountId, threadId),
  },
  workspace: {
    getState: () => loadWorkspaceState(),
    mailboxRendered: (version: number) => ipcRenderer.invoke(IPC.workspaceMailboxRendered, version),
    setMailbox: async (input: WorkspaceSelectMailboxInput) => {
      const next = await ipcRenderer.invoke(IPC.workspaceSetMailbox, input);
      cachedWorkspaceState = next;
      return next;
    },
    setView: async (mode: WorkspaceViewMode, accountId?: string | null, folderId?: WorkspaceFolderId | null) => {
      const next = await ipcRenderer.invoke(IPC.workspaceSetView, mode, accountId ?? null, folderId ?? null);
      cachedWorkspaceState = next;
      return next;
    },
    refresh: async (accountId?: string | null) => {
      const next = await ipcRenderer.invoke(IPC.workspaceRefresh, accountId ?? null);
      cachedWorkspaceState = next;
      return next;
    },
    emptyTrash: (accountId?: string | null) =>
      ipcRenderer.invoke(IPC.workspaceEmptyTrash, accountId ?? null) as Promise<{
        deletedCount: number;
        reconnectAccountIds: string[];
      }>,
    emptySpam: (accountId?: string | null) =>
      ipcRenderer.invoke(IPC.workspaceEmptySpam, accountId ?? null) as Promise<{
        deletedCount: number;
        reconnectAccountIds: string[];
      }>,
    listUnifiedMessages: (
      query?: string,
      folderId?: WorkspaceFolderId | null,
      options?: { bypassCache?: boolean; maxPages?: number },
    ) =>
      ipcRenderer.invoke(IPC.workspaceListUnifiedMessages, query, folderId ?? null, options ?? null) as Promise<
        UnifiedMessageSummary[]
      >,
    listProtonMessages: (accountId: string) =>
      ipcRenderer.invoke(IPC.workspaceListProtonMessages, accountId) as Promise<ProtonMailboxSummary[]>,
    openExternalItem: (input: WorkspaceExternalItemInput) =>
      ipcRenderer.invoke(IPC.workspaceOpenExternalItem, input),
    openItem: (input: WorkspaceOpenItemInput) => ipcRenderer.invoke(IPC.workspaceOpenItem, input),
    openProtonDestination: (accountId: string, destination: ProtonWorkspaceDestination) =>
      ipcRenderer.invoke(IPC.workspaceOpenProtonDestination, accountId, destination),
    syncProtonMailbox: (items: ProtonMailboxSummary[]) => ipcRenderer.invoke(IPC.workspaceSyncProtonMailbox, items),
    setCustomDomainIcon: (input: WorkspaceCustomDomainIconSetInput) =>
      ipcRenderer.invoke(IPC.workspaceSetCustomDomainIcon, input) as Promise<WorkspaceCustomDomainIconSetResult>,
    removeCustomDomainIcon: (domain: string) =>
      ipcRenderer.invoke(IPC.workspaceRemoveCustomDomainIcon, domain) as Promise<WorkspaceCustomDomainIconRemoveResult>,
  },
  onSettingsChanged(listener) {
    settingsListeners.add(listener);
    return () => settingsListeners.delete(listener);
  },
  onAccountsChanged(listener) {
    accountListeners.add(listener);
    return () => accountListeners.delete(listener);
  },
  onRuntimeChanged(listener) {
    runtimeListeners.add(listener);
    return () => runtimeListeners.delete(listener);
  },
  onWorkspaceChanged(listener) {
    workspaceListeners.add(listener);
    return () => workspaceListeners.delete(listener);
  },
  onWorkspaceMailboxUpdated(listener) {
    workspaceMailboxUpdateListeners.add(listener);
    return () => workspaceMailboxUpdateListeners.delete(listener);
  },
  onMailto(listener) {
    mailtoListeners.add(listener);
    return () => mailtoListeners.delete(listener);
  },
};

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('protonCompanion', api);

  ipcRenderer.on(IPC.settingsChanged, (_event, next: AppSettings) => {
    dispatchSettingsChanged(next);
  });

  ipcRenderer.on(IPC.accountsChanged, (_event, next: AccountSummary[]) => {
    dispatchAccountsChanged(next);
  });

  ipcRenderer.on(IPC.runtimeChanged, (_event, next: RuntimeStatus) => {
    dispatchRuntimeChanged(next);
  });

  ipcRenderer.on(IPC.workspaceChanged, (_event, next: WorkspaceMailboxState) => {
    dispatchWorkspaceChanged(next);
  });

  ipcRenderer.on(IPC.workspaceMailboxUpdated, (_event, next: WorkspaceMailboxUpdateEvent) => {
    dispatchWorkspaceMailboxUpdated(next);
  });

  ipcRenderer.on(IPC.appHandleMailto, (_event, url: string) => {
    if (WINDOW_KIND === 'account') {
      void tryFillComposeFromMailto(url);
      return;
    }
    notifyMailto(url);
  });

  ipcRenderer.on(IPC.runtimeOpenPanel, () => {
    window.dispatchEvent(new Event('proton-companion:runtime-open-panel'));
  });

  ipcRenderer.on(IPC.runtimeNotice, (_event, payload: { message?: string; tone?: string } | undefined) => {
    window.dispatchEvent(
      new CustomEvent('proton-companion:runtime-notice', {
        detail: {
          message: typeof payload?.message === 'string' ? payload.message : '',
          tone: typeof payload?.tone === 'string' ? payload.tone : 'info',
        },
      }),
    );
  });

  ipcRenderer.on(IPC.gmailOpenThread, (_event, payload: { accountId?: string; threadId?: string } | undefined) => {
    window.dispatchEvent(
      new CustomEvent('proton-companion:gmail-open-thread', {
        detail: {
          accountId: typeof payload?.accountId === 'string' ? payload.accountId : '',
          threadId: typeof payload?.threadId === 'string' ? payload.threadId : '',
        },
      }),
    );
  });

  window.addEventListener('DOMContentLoaded', () => {
    void loadSettings();
    void loadRuntimeStatus();
    void loadWorkspaceState();
    if (WINDOW_KIND === 'account' && window.location.protocol.startsWith('http')) {
      observeUnreadSignals();
      observeIdleRefresh();
    }
  });

  const handleRuntimeConnectivityChange = () => {
    if (!cachedRuntimeStatus) {
      return;
    }
    dispatchRuntimeChanged(cachedRuntimeStatus);
  };
  window.addEventListener('online', handleRuntimeConnectivityChange);
  window.addEventListener('offline', handleRuntimeConnectivityChange);
}
