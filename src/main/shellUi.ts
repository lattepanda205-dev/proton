import { createShellDrawer } from './shellUiDrawer';
import { SHELL_UI_ACCOUNT_SWITCHER_SOURCE } from './shellUiAccountSwitcher';
import { SHELL_UI_STYLES } from './shellUiStyles';
import { SHELL_UI_TOAST_SOURCE } from './shellUiToast';
import type {
  BuildShellUiOptions,
  ShellAccountSwitchIntent,
  ShellAccountSwitcherApi,
  ShellDrawerApi,
  ShellState,
  ShellToastApi,
  ShellUiHelpers,
} from './shellUiTypes';

const getShellUiStyles = () => SHELL_UI_STYLES;

declare const createShellAccountSwitcher: (...args: any[]) => ShellAccountSwitcherApi;
declare const createShellToastApi: (...args: any[]) => ShellToastApi;

function serializeInjectedFunction<T extends (...args: never[]) => unknown>(name: string, fn: T) {
  return `const ${name} = ${fn.toString()};`;
}

function installShellUi(primaryAccountId: string, appName: string) {
  if ((window as typeof window & { __protonCompanionShellInstalled?: boolean }).__protonCompanionShellInstalled) {
    return true;
  }

  if (!window.protonCompanion?.accounts?.list || !window.protonCompanion?.runtime?.get) {
    return false;
  }

  Object.defineProperty(window, '__protonCompanionShellInstalled', {
    configurable: false,
    enumerable: false,
    value: true,
  });

  const style = document.createElement('style');
  style.id = 'proton-companion-shell-style';
  style.textContent = getShellUiStyles();
  document.head.appendChild(style);

  const state: ShellState = {
    accounts: [],
    settings: null,
    runtime: null,
    panelOpen: false,
    accountsOpen: false,
    accountSwitchBusy: false,
    pendingAccountSwitches: 0,
    editingAccountId: null,
    renameDrafts: {},
    addAccountLabel: '',
    gmailConnectBusy: false,
    gmailOAuthClientId: '',
    gmailOAuthClientSecret: '',
    gmailOAuthHasSecret: false,
    gmailOAuthBusy: false,
    gmailOAuthLoaded: false,
    capabilityWarnings: {
      clipboardReady: false,
      fileAccessReady: false,
    },
  };

  const getInitials = (label: string) =>
    String(label || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || '?';

  const AVATAR_ART_VARIANTS = 6;
  const getAvatarArtIndex = (seed: string) => {
    const normalized = String(seed || '').trim().toLowerCase();
    let hash = 0;
    for (let i = 0; i < normalized.length; i += 1) {
      hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
    }
    return String((hash % AVATAR_ART_VARIANTS) + 1);
  };

  const clampBadge = (count: number) => (count > 99 ? '99+' : String(count));
  const getProviderLabel = (provider: 'proton' | 'gmail') => (provider === 'gmail' ? 'Gmail' : 'Proton');
  const formatUnreadCopy = (count: number, singular: string, plural = singular) =>
    count === 1 ? '1 unread ' + singular : String(count) + ' unread ' + plural;

  const isVisibleElement = (element: Element) => {
    if (!(element instanceof HTMLElement)) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width >= 160 && rect.height >= 220;
  };

  const findSidebarHost = () => {
    const selectors = [
      '[data-testid*="sidebar" i]',
      '[class*="sidebar" i]',
      'aside',
      'nav[aria-label]',
      '[role="navigation"]',
    ];
    const candidates = document.querySelectorAll(selectors.join(','));
    let best: Element | null = null;
    let bestScore = -1;

    for (const candidate of Array.from(candidates)) {
      if (!isVisibleElement(candidate)) {
        continue;
      }
      const rect = candidate.getBoundingClientRect();
      if (rect.left > window.innerWidth * 0.34) {
        continue;
      }
      let score = 0;
      if (candidate.matches('aside')) {
        score += 4;
      }
      if (String(candidate.getAttribute('data-testid') || '').toLowerCase().includes('sidebar')) {
        score += 6;
      }
      if (String(candidate.className || '').toLowerCase().includes('sidebar')) {
        score += 4;
      }
      if (candidate.querySelector('button, a')) {
        score += 2;
      }
      if (rect.width >= 220) {
        score += 2;
      }
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }

    return best;
  };

  const getActiveAccount = () => state.accounts.find((account) => account.active) ?? state.accounts[0] ?? null;
  const getTotalUnread = () => state.accounts.reduce((sum, account) => sum + Math.max(0, account.unreadCount || 0), 0);

  const summarizeAccounts = () => {
    const activeAccount = getActiveAccount();
    const activeUnread = Math.max(0, activeAccount?.unreadCount || 0);
    const totalUnread = getTotalUnread();
    const otherUnread = Math.max(0, totalUnread - activeUnread);
    const otherUnreadSources = state.accounts.filter(
      (account) => !account.active && Math.max(0, account.unreadCount || 0) > 0,
    ).length;
    const otherUnreadLabel = otherUnreadSources <= 1 ? 'in another account' : 'in other accounts';
    if (activeUnread > 0 && otherUnread > 0) {
      return formatUnreadCopy(activeUnread, 'in this inbox') + ', ' + formatUnreadCopy(otherUnread, otherUnreadLabel);
    }
    if (activeUnread > 0) {
      return formatUnreadCopy(activeUnread, 'in this inbox');
    }
    if (otherUnread > 0) {
      return formatUnreadCopy(otherUnread, otherUnreadLabel);
    }
    return state.accounts.length === 1 ? '1 account connected' : String(state.accounts.length) + ' accounts connected';
  };

  const summarizeTrigger = () => {
    const activeAccount = getActiveAccount();
    const activeUnread = Math.max(0, activeAccount?.unreadCount || 0);
    const totalUnread = getTotalUnread();
    const otherUnread = Math.max(0, totalUnread - activeUnread);
    if (activeUnread > 0) {
      return activeUnread === 1 ? '1 unread here' : String(activeUnread) + ' unread here';
    }
    if (otherUnread > 0) {
      return otherUnread === 1 ? '1 unread elsewhere' : String(otherUnread) + ' unread elsewhere';
    }
    if (state.accounts.length > 1) {
      return state.accounts.length === 2 ? '2 accounts connected' : String(state.accounts.length) + ' accounts connected';
    }
    return 'Current account';
  };

  const helpers: ShellUiHelpers = {
    getInitials,
    getAvatarArtIndex,
    getProviderLabel,
    clampBadge,
    formatUnreadCopy,
    getActiveAccount,
    getTotalUnread,
    summarizeAccounts,
    summarizeTrigger,
  };

  let accountSwitcher: ShellAccountSwitcherApi;
  let drawerApi: ShellDrawerApi;
  let toastApi: ShellToastApi;
  const accountSwitchQueue: ShellAccountSwitchIntent[] = [];
  let accountSwitchQueueTask: Promise<void> | null = null;

  const syncShellState = () => {
    accountSwitcher.syncState(state.accountsOpen, state.panelOpen);
    drawerApi.syncState(state.panelOpen);
  };

  const setAccountsOpen = (next: boolean) => {
    state.accountsOpen = next;
    if (next) {
      state.panelOpen = false;
    }
    syncShellState();
  };

  const setPanelOpen = (next: boolean) => {
    state.panelOpen = next;
    if (next) {
      state.accountsOpen = false;
    }
    syncShellState();
    if (next) {
      drawerApi.loadGmailOAuthConfig();
    }
  };

  const render = () => {
    ensureMounted();
    accountSwitcher.renderTrigger();
    accountSwitcher.renderPopover();
    drawerApi.renderSettings();
    drawerApi.renderStatus();
    drawerApi.renderAccounts();
    toastApi.updateCapabilityWarnings();
  };

  const executeAccountSwitchIntent = async (intent: ShellAccountSwitchIntent) => {
    if (intent.kind === 'account') {
      await window.protonCompanion.accounts.switch(intent.accountId);
      return;
    }
    await window.protonCompanion.workspace.setMailbox({
      scope: intent.scope,
      accountId: intent.accountId,
      folderId: intent.folderId,
    });
  };

  const processAccountSwitchQueue = async () => {
    if (accountSwitchQueueTask) {
      return accountSwitchQueueTask;
    }
    const task = (async () => {
      while (accountSwitchQueue.length > 0) {
        const intent = accountSwitchQueue.shift();
        if (!intent) {
          continue;
        }
        state.accountSwitchBusy = true;
        state.pendingAccountSwitches = accountSwitchQueue.length;
        render();
        try {
          await executeAccountSwitchIntent(intent);
        } catch (error) {
          toastApi.showToast(String(error || 'Failed to switch account.'), 'danger');
        } finally {
          state.accountSwitchBusy = false;
          state.pendingAccountSwitches = accountSwitchQueue.length;
          render();
        }
      }
    })();
    accountSwitchQueueTask = task;
    void task.finally(() => {
      if (accountSwitchQueueTask === task) {
        accountSwitchQueueTask = null;
      }
      if (accountSwitchQueue.length > 0) {
        void processAccountSwitchQueue();
      }
    });
    return task;
  };

  const queueAccountSwitchIntent = (intent: ShellAccountSwitchIntent) => {
    accountSwitchQueue.push(intent);
    state.pendingAccountSwitches = accountSwitchQueue.length + (state.accountSwitchBusy ? 1 : 0);
    render();
    return processAccountSwitchQueue();
  };

  const openPanel = () => {
    setPanelOpen(true);
    render();
    window.setTimeout(() => drawerApi.focusCloseButton(), 0);
  };

  drawerApi = createShellDrawer({
    appName,
    primaryAccountId,
    state,
    helpers,
    requestRender: () => render(),
    setPanelOpen,
    queueAccountSwitchIntent,
    showToast: (message, tone) => toastApi.showToast(message, tone),
  });

  toastApi = createShellToastApi({
    state,
    toastRack: drawerApi.toastRack,
  });

  accountSwitcher = createShellAccountSwitcher({
    appName,
    state,
    helpers,
    requestRender: () => render(),
    onToggleAccounts: setAccountsOpen,
    onOpenPanel: openPanel,
    queueAccountSwitchIntent,
  });

  const ensureMounted = () => {
    const sidebarHost = findSidebarHost();
    if (sidebarHost instanceof HTMLElement) {
      if (accountSwitcher.root.parentElement !== sidebarHost) {
        sidebarHost.appendChild(accountSwitcher.root);
      }
      accountSwitcher.root.dataset.mode = 'docked';
    } else {
      if (accountSwitcher.root.parentElement !== document.body) {
        document.body.appendChild(accountSwitcher.root);
      }
      accountSwitcher.root.dataset.mode = 'floating';
    }

    if (drawerApi.portal.parentElement !== document.body) {
      document.body.appendChild(drawerApi.portal);
    }
  };

  document.addEventListener('pointerdown', (event) => {
    if (!(event.target instanceof Node)) {
      return;
    }
    if (state.accountsOpen && !accountSwitcher.contains(event.target)) {
      setAccountsOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    const usesCommandModifier = navigator.platform.toLowerCase().includes('mac') ? event.metaKey : event.ctrlKey;
    if (usesCommandModifier && !event.shiftKey && !event.altKey && event.key === ',') {
      event.preventDefault();
      openPanel();
      return;
    }
    if (event.key !== 'Escape') {
      return;
    }
    if (state.panelOpen) {
      setPanelOpen(false);
      return;
    }
    if (state.accountsOpen) {
      setAccountsOpen(false);
    }
  });

  const observer = new MutationObserver(() => ensureMounted());
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  window.addEventListener('resize', ensureMounted);

  const unsubscribeSettings = window.protonCompanion.onSettingsChanged((next) => {
    state.settings = next as never;
    render();
  });
  const unsubscribeAccounts = window.protonCompanion.onAccountsChanged((next) => {
    state.accounts = next as never;
    if (!next.some((account) => account.id === state.editingAccountId)) {
      state.editingAccountId = null;
    }
    render();
  });
  const unsubscribeRuntime = window.protonCompanion.onRuntimeChanged((next) => {
    state.runtime = next as never;
    render();
  });

  window.addEventListener('proton-companion:runtime-open-panel', () => {
    openPanel();
  });

  window.addEventListener('proton-companion:runtime-notice', (event) => {
    const detail = (event as CustomEvent<{ message?: string; tone?: string }>).detail ?? {};
    toastApi.showToast(detail.message ?? '', detail.tone as never);
  });

  window.addEventListener(
    'beforeunload',
    () => {
      unsubscribeSettings();
      unsubscribeAccounts();
      unsubscribeRuntime();
      observer.disconnect();
      window.removeEventListener('resize', ensureMounted);
    },
    { once: true },
  );

  const refreshState = async () => {
    const [settings, accounts, runtime] = await Promise.all([
      window.protonCompanion.settings.get(),
      window.protonCompanion.accounts.list(),
      window.protonCompanion.runtime.get(),
    ]);
    state.settings = settings as never;
    state.accounts = accounts as never;
    state.runtime = runtime as never;
    render();
  };

  syncShellState();
  ensureMounted();
  void refreshState().catch(() => {});
  return true;
}

export { buildNotificationShimScript } from './shellUiNotificationShim';

export function buildShellUiScript(options: BuildShellUiOptions) {
  return `
    (() => {
      const SHELL_UI_STYLES = ${JSON.stringify(SHELL_UI_STYLES)};
      function getShellUiStyles() {
        return SHELL_UI_STYLES;
      }
      ${SHELL_UI_TOAST_SOURCE}
      ${SHELL_UI_ACCOUNT_SWITCHER_SOURCE}
      ${serializeInjectedFunction('createShellDrawer', createShellDrawer)}
      ${serializeInjectedFunction('installShellUi', installShellUi)}
      return installShellUi(${JSON.stringify(options.primaryAccountId)}, ${JSON.stringify(options.appName)});
    })();
  `;
}
