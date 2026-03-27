export type BuildShellUiOptions = {
  appName: string;
  primaryAccountId: string;
};

export type ShellAccount = {
  id: string;
  provider: 'proton' | 'gmail';
  label: string;
  email: string | null;
  status: 'connected' | 'reauth_required' | 'error';
  unreadCount: number;
  active: boolean;
  visible: boolean;
  syncState: 'idle' | 'syncing' | 'error';
  lastSyncError: string | null;
};

export type ShellSettings = {
  notificationsEnabled: boolean;
  closeToTray: boolean;
  launchOnLogin: boolean;
  startMinimized: boolean;
  defaultMailtoHandler: boolean;
};

export type ShellRuntime = {
  notificationsEnabled: boolean;
  notificationPermission: string;
  clipboardReady: boolean;
  fileAccessReady: boolean;
  online: boolean;
  backgroundMonitoring: boolean;
  notificationGrouping: boolean;
  appVersion: string;
  chromeVersion: string;
  providerHealth: {
    proton: {
      connectedAccounts: number;
      errorAccounts: number;
      lastSyncError: string | null;
      groupingActive: boolean;
    };
    gmail: {
      connectedAccounts: number;
      errorAccounts: number;
      lastSyncError: string | null;
      groupingActive: boolean;
      oauthConfigured: boolean;
      oauthSource: 'bundled' | 'env' | 'user' | null;
    };
  };
};

export type ShellState = {
  accounts: ShellAccount[];
  settings: ShellSettings | null;
  runtime: ShellRuntime | null;
  panelOpen: boolean;
  accountsOpen: boolean;
  accountSwitchBusy: boolean;
  pendingAccountSwitches: number;
  editingAccountId: string | null;
  renameDrafts: Record<string, string>;
  addAccountLabel: string;
  gmailConnectBusy: boolean;
  gmailOAuthClientId: string;
  gmailOAuthClientSecret: string;
  gmailOAuthHasSecret: boolean;
  gmailOAuthBusy: boolean;
  gmailOAuthLoaded: boolean;
  capabilityWarnings: {
    clipboardReady: boolean;
    fileAccessReady: boolean;
  };
};

export type ShellAccountSwitchIntent =
  | {
      kind: 'account';
      accountId: string;
    }
  | {
      kind: 'workspace';
      scope: 'gmail' | 'unified';
      accountId?: string | null;
      folderId: 'INBOX';
    };

export type ShellUiTone = 'info' | 'success' | 'warn' | 'danger';

export type ShellUiHelpers = {
  getInitials(label: string): string;
  getAvatarArtIndex(seed: string): string;
  getProviderLabel(provider: ShellAccount['provider']): string;
  clampBadge(count: number): string;
  formatUnreadCopy(count: number, singular: string, plural?: string): string;
  getActiveAccount(): ShellAccount | null;
  getTotalUnread(): number;
  summarizeAccounts(): string;
  summarizeTrigger(): string;
};

export type ShellToastApi = {
  showToast(message: string, tone?: ShellUiTone): void;
  updateCapabilityWarnings(): void;
};

export type ShellAccountSwitcherApi = {
  root: HTMLElement;
  contains(target: Node): boolean;
  syncState(accountsOpen: boolean, panelOpen: boolean): void;
  renderTrigger(): void;
  renderPopover(): void;
};

export type ShellDrawerApi = {
  portal: HTMLDivElement;
  toastRack: HTMLDivElement;
  syncState(panelOpen: boolean): void;
  focusCloseButton(): void;
  renderSettings(): void;
  renderStatus(): void;
  renderAccounts(): void;
  loadGmailOAuthConfig(): void;
};
