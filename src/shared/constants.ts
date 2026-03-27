import type { AccountConfig, AppSettings, ProtonAccountConfig } from './contracts';

export const APP_NAME = 'Proton Mail Companion';
export const APP_ID = 'com.protonmail.companion';
export const APP_PROTOCOL = 'proton-mail-companion';
export const DEFAULT_BASE_URL = 'https://mail.proton.me';
export const SETTINGS_FILE_NAME = 'settings.json';
export const GMAIL_TOKEN_FILE_NAME = 'gmail-tokens.json';
export const GMAIL_OAUTH_CONFIG_FILE_NAME = 'gmail-oauth-config.json';
export const PRIMARY_ACCOUNT_ID = 'primary';
export const PRIMARY_ACCOUNT_LABEL = 'Account 1';
export const PRIMARY_ACCOUNT_PARTITION = 'persist:proton-companion';
export const ACCOUNT_PARTITION_PREFIX = 'persist:proton-companion-account-';
export const GMAIL_PARTITION_PREFIX = 'persist:proton-companion-gmail-account-';
export const GMAIL_FULL_ACCESS_SCOPE = 'https://mail.google.com/';
export const GMAIL_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  GMAIL_FULL_ACCESS_SCOPE,
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
] as const;
export const WINDOW_DEFAULT_BOUNDS = {
  width: 1360,
  height: 920,
};

export const DEFAULT_ACCOUNTS: ProtonAccountConfig[] = [
  {
    id: PRIMARY_ACCOUNT_ID,
    provider: 'proton',
    label: PRIMARY_ACCOUNT_LABEL,
    email: null,
    status: 'connected',
    partition: PRIMARY_ACCOUNT_PARTITION,
  },
];

export const IPC = {
  appShow: 'app.show',
  appHide: 'app.hide',
  appQuit: 'app.quit',
  appClearData: 'app.clearData',
  appOpenExternal: 'app.openExternal',
  appHandleMailto: 'app.handleMailto',
  notificationShow: 'app.notificationShow',
  notificationGetCurrent: 'notification.getCurrent',
  notificationAct: 'notification.act',
  notificationDismiss: 'notification.dismiss',
  externalLinkPromptGetCurrent: 'externalLinkPrompt.getCurrent',
  externalLinkPromptCopy: 'externalLinkPrompt.copy',
  externalLinkPromptRespond: 'externalLinkPrompt.respond',
  accountsList: 'accounts.list',
  accountsAdd: 'accounts.add',
  accountsAddGmail: 'accounts.addGmail',
  accountsSwitch: 'accounts.switch',
  accountsRename: 'accounts.rename',
  accountsRemove: 'accounts.remove',
  accountsReconnect: 'accounts.reconnect',
  accountsChanged: 'accounts.changed',
  settingsGet: 'settings.get',
  settingsSet: 'settings.set',
  settingsChanged: 'settings.changed',
  runtimeGet: 'runtime.get',
  runtimeChanged: 'runtime.changed',
  runtimeOpenPanel: 'runtime.openPanel',
  runtimeNotice: 'runtime.notice',
  workspaceChanged: 'workspace.changed',
  workspaceMailboxUpdated: 'workspace.mailboxUpdated',
  workspaceMailboxRendered: 'workspace.mailboxRendered',
  workspaceGetState: 'workspace.getState',
  workspaceSetMailbox: 'workspace.setMailbox',
  workspaceSetView: 'workspace.setView',
  workspaceRefresh: 'workspace.refresh',
  workspaceEmptyTrash: 'workspace.emptyTrash',
  workspaceEmptySpam: 'workspace.emptySpam',
  workspaceListUnifiedMessages: 'workspace.listUnifiedMessages',
  workspaceListProtonMessages: 'workspace.listProtonMessages',
  workspaceOpenExternalItem: 'workspace.openExternalItem',
  workspaceOpenItem: 'workspace.openItem',
  workspaceOpenProtonDestination: 'workspace.openProtonDestination',
  workspaceSyncProtonMailbox: 'workspace.syncProtonMailbox',
  workspaceSetCustomDomainIcon: 'workspace.setCustomDomainIcon',
  workspaceRemoveCustomDomainIcon: 'workspace.removeCustomDomainIcon',
  unreadChanged: 'app.unreadChanged',
  notificationClick: 'app.notificationClick',
  gmailListThreads: 'gmail.listThreads',
  gmailGetThread: 'gmail.getThread',
  gmailListLabels: 'gmail.listLabels',
  gmailModifyThread: 'gmail.modifyThread',
  gmailSaveDraft: 'gmail.saveDraft',
  gmailSendMessage: 'gmail.sendMessage',
  gmailDownloadAttachment: 'gmail.downloadAttachment',
  gmailMarkReadFromNotification: 'gmail.markReadFromNotification',
  gmailOAuthGet: 'gmail.oauth.get',
  gmailOAuthSet: 'gmail.oauth.set',
  gmailOAuthClear: 'gmail.oauth.clear',
  gmailOpenThread: 'gmail.openThread',
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  notificationsEnabled: true,
  closeToTray: true,
  launchOnLogin: false,
  startMinimized: false,
  defaultMailtoHandler: false,
  externalLogoEnrichmentEnabled: true,
  theme: 'aurora',
  lastWindowBounds: null,
  accounts: structuredClone(DEFAULT_ACCOUNTS),
  activeAccountId: PRIMARY_ACCOUNT_ID,
  lastActivePrimarySurface: {
    kind: 'workspace',
    accountId: null,
  },
  workspaceScope: 'unified',
  workspaceAccountId: null,
  workspaceFolderId: 'INBOX',
};
