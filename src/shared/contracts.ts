export interface WindowBoundsState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
}

export type AccountProvider = 'proton' | 'gmail';

export type AccountStatus = 'connected' | 'reauth_required' | 'error';

export type AccountSyncState = 'idle' | 'syncing' | 'error';

export interface AccountConfigBase {
  id: string;
  provider: AccountProvider;
  label: string;
  email: string | null;
  status: AccountStatus;
}

export interface ProtonAccountConfig extends AccountConfigBase {
  provider: 'proton';
  partition: string;
}

export interface GmailAccountConfig extends AccountConfigBase {
  provider: 'gmail';
  tokenKey: string;
}

export type AccountConfig = ProtonAccountConfig | GmailAccountConfig;

export interface AccountSummary extends AccountConfigBase {
  id: string;
  unreadCount: number;
  active: boolean;
  visible: boolean;
  syncState: AccountSyncState;
  lastSyncError: string | null;
}

export interface ProviderRuntimeHealth {
  connectedAccounts: number;
  errorAccounts: number;
  lastSyncError: string | null;
  groupingActive: boolean;
}

export type GmailOAuthSource = 'bundled' | 'env' | 'user';

export interface GmailOAuthConfigInput {
  clientId: string;
  clientSecret?: string | null;
}

export interface GmailOAuthConfig {
  clientId: string;
  hasClientSecret: boolean;
  source: GmailOAuthSource;
}

export interface RuntimeStatus {
  notificationsEnabled: boolean;
  notificationPermission: 'granted' | 'denied' | 'default';
  clipboardReady: boolean;
  fileAccessReady: boolean;
  online: boolean;
  backgroundMonitoring: boolean;
  notificationGrouping: boolean;
  appVersion: string;
  chromeVersion: string;
  providerHealth: {
    proton: ProviderRuntimeHealth;
    gmail: ProviderRuntimeHealth & {
      oauthConfigured: boolean;
      oauthSource: GmailOAuthSource | null;
    };
  };
}

export interface AppSettings {
  notificationsEnabled: boolean;
  closeToTray: boolean;
  launchOnLogin: boolean;
  startMinimized: boolean;
  defaultMailtoHandler: boolean;
  externalLogoEnrichmentEnabled: boolean;
  theme: WorkspaceTheme;
  lastWindowBounds: WindowBoundsState | null;
  accounts: AccountConfig[];
  activeAccountId: string | null;
  lastActivePrimarySurface: {
    kind: 'workspace' | 'proton';
    accountId: string | null;
  };
  workspaceScope: WorkspaceScope;
  workspaceAccountId: string | null;
  workspaceFolderId: WorkspaceFolderId;
}

export type SettingKey = keyof AppSettings;

export interface NotificationRequest {
  provider?: AccountProvider | 'app';
  accountId?: string | null;
  notificationKey?: string;
  threadId?: string | null;
  messageId?: string | null;
  sender?: string;
  subject?: string;
  snippet?: string;
  title?: string;
  body?: string;
  silent?: boolean;
  actions?: Array<{
    id: string;
    title: string;
  }>;
}

export interface NotificationPopupAction {
  id: string;
  title: string;
  tone?: 'primary' | 'default' | 'danger';
}

export interface NotificationPopupPreview {
  sender: string;
  subject: string;
  snippet: string;
}

export interface NotificationPopupState {
  id: string;
  provider: AccountProvider | 'app';
  accountId: string | null;
  threadId: string | null;
  title: string;
  sender: string;
  subject: string;
  snippet: string;
  footer: string;
  iconPath: string;
  iconUrl: string;
  soundUrl: string;
  silent: boolean;
  itemCount: number;
  moreCount: number;
  previews: NotificationPopupPreview[];
  actions: NotificationPopupAction[];
}

export interface ExternalLinkPromptState {
  id: string;
  url: string;
}

export type ExternalLinkPromptDecision = 'confirm' | 'cancel';

export interface AppApi {
  show(): Promise<void>;
  hide(): Promise<void>;
  quit(): Promise<void>;
  clearData(): Promise<void>;
  openExternal(url: string): Promise<void>;
  handleMailto(url: string): Promise<void>;
  showNotification(payload: NotificationRequest): Promise<void>;
}

export interface NotificationPopupApi {
  getCurrent(): Promise<NotificationPopupState | null>;
  act(actionId: string): Promise<void>;
  dismiss(): Promise<void>;
}

export interface ExternalLinkPromptApi {
  getCurrent(): Promise<ExternalLinkPromptState | null>;
  copyCurrentUrl(id: string): Promise<boolean>;
  respond(id: string, decision: ExternalLinkPromptDecision): Promise<void>;
}

export interface SettingsApi {
  get(): Promise<AppSettings>;
  set<K extends SettingKey>(key: K, value: AppSettings[K]): Promise<AppSettings>;
}

export interface AccountsApi {
  list(): Promise<AccountSummary[]>;
  add(label?: string): Promise<AccountSummary[]>;
  addGmail(input: AddGmailAccountInput): Promise<AccountSummary[]>;
  switch(id: string): Promise<void>;
  rename(id: string, label: string): Promise<AccountSummary[]>;
  remove(id: string): Promise<AccountSummary[]>;
  reconnect(id: string): Promise<AccountSummary[]>;
}

export interface RuntimeApi {
  get(): Promise<RuntimeStatus>;
  openPanel(): Promise<void>;
}

export interface AddGmailAccountInput {
  label?: string;
}

export type WorkspaceViewMode = 'unified' | 'account';
export type WorkspaceScope = 'unified' | 'gmail' | 'proton';
export type WorkspaceTheme =
  | 'volt'
  | 'crimson'
  | 'glacier'
  | 'aurora'
  | 'graphite'
  | 'flare';
export type WorkspaceFolderId =
  | 'INBOX'
  | 'UNREAD'
  | 'STARRED'
  | 'DRAFTS'
  | 'SENT'
  | 'TRASH'
  | 'SPAM'
  | 'ARCHIVE'
  | 'OUTBOX';

export type WorkspaceMessageProvider = AccountProvider;

export type ProtonWorkspaceDestination = 'mail' | 'calendar' | 'drive';

export interface ProtonMailboxSummary {
  id: string;
  accountId: string;
  accountLabel: string;
  accountEmail: string | null;
  sender: string;
  senderLogoUrl?: string | null;
  subject: string;
  snippet: string;
  unread: boolean;
  date: string | null;
  sourceUrl: string | null;
}

export interface UnifiedMessageSummary {
  id: string;
  provider: WorkspaceMessageProvider;
  accountId: string;
  accountLabel: string;
  accountEmail: string | null;
  sender: string;
  senderLogoUrl?: string | null;
  subject: string;
  snippet: string;
  unread: boolean;
  starred: boolean;
  date: string | null;
  threadId: string | null;
  sourceUrl: string | null;
}

export interface WorkspaceMailboxState {
  scope: WorkspaceScope;
  viewMode: WorkspaceViewMode;
  accountId: string | null;
  provider: AccountProvider | null;
  folderId: WorkspaceFolderId;
  lastUpdatedAt: string | null;
  mailboxVersion: number;
}

export type WorkspaceMailboxRefreshReason = 'poll' | 'manual' | 'sync';

export interface WorkspaceMailboxUpdateEvent {
  version: number;
  accountId: string | null;
  provider: AccountProvider | 'all' | null;
  reason: WorkspaceMailboxRefreshReason;
  occurredAt: string | null;
}

export interface WorkspaceSelectMailboxInput {
  scope: WorkspaceScope;
  accountId?: string | null;
  folderId?: WorkspaceFolderId | null;
}

export interface WorkspaceExternalItemInput {
  provider: WorkspaceMessageProvider;
  accountId: string;
  threadId?: string | null;
  sourceUrl?: string | null;
}

export type WorkspaceOpenItemInput = WorkspaceExternalItemInput;

export interface WorkspaceCustomDomainIconSetInput {
  domain: string;
  imageBase64: string;
  mimeType?: string | null;
}

export interface WorkspaceCustomDomainIconSetResult {
  domain: string;
  logoUrl: string;
}

export interface WorkspaceCustomDomainIconRemoveResult {
  domain: string;
  removed: boolean;
}

export interface GmailLabel {
  id: string;
  name: string;
  system: boolean;
  unreadThreads: number;
  totalThreads: number;
}

export interface GmailThreadSummary {
  id: string;
  subject: string;
  sender: string;
  senderLogoUrl?: string | null;
  snippet: string;
  unread: boolean;
  starred: boolean;
  date: string | null;
  labelIds: string[];
  messageCount: number;
}

export interface GmailListThreadsResult {
  threads: GmailThreadSummary[];
  nextPageToken: string | null;
}

export interface GmailAttachmentInput {
  name: string;
  mimeType: string;
  dataBase64: string;
}

export interface GmailThreadMessageAttachment {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailThreadMessage {
  id: string;
  threadId: string;
  from: string;
  senderLogoUrl?: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  date: string | null;
  snippet: string;
  htmlBody: string | null;
  textBody: string | null;
  attachments: GmailThreadMessageAttachment[];
  unread: boolean;
  starred: boolean;
  messageIdHeader: string | null;
  references: string[];
}

export interface GmailThread {
  id: string;
  subject: string;
  snippet: string;
  unread: boolean;
  starred: boolean;
  labelIds: string[];
  messages: GmailThreadMessage[];
}

export interface GmailComposeInput {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  textBody?: string;
  htmlBody?: string;
  threadId?: string;
  inReplyTo?: string | null;
  references?: string[];
  attachments?: GmailAttachmentInput[];
  draftId?: string;
}

export type GmailThreadAction =
  | 'read'
  | 'unread'
  | 'star'
  | 'unstar'
  | 'archive'
  | 'trash'
  | 'untrash'
  | 'delete'
  | 'spam'
  | 'move-inbox';

export interface GmailApi {
  getOAuthConfig(): Promise<GmailOAuthConfig | null>;
  setOAuthConfig(input: GmailOAuthConfigInput): Promise<GmailOAuthConfig>;
  clearOAuthConfig(): Promise<void>;
  listThreads(accountId: string, query?: string, pageToken?: string | null): Promise<GmailListThreadsResult>;
  getThread(accountId: string, threadId: string): Promise<GmailThread>;
  listLabels(accountId: string): Promise<GmailLabel[]>;
  modifyThread(accountId: string, threadId: string, action: GmailThreadAction): Promise<GmailThread>;
  saveDraft(accountId: string, input: GmailComposeInput): Promise<{ draftId: string | null; threadId: string | null }>;
  sendMessage(accountId: string, input: GmailComposeInput): Promise<{ threadId: string | null; messageId: string | null }>;
  downloadAttachment(accountId: string, messageId: string, attachmentId: string, filename: string): Promise<void>;
  markReadFromNotification(accountId: string, threadId: string): Promise<void>;
}

export interface WorkspaceApi {
  getState(): Promise<WorkspaceMailboxState>;
  mailboxRendered(version: number): Promise<void>;
  setMailbox(input: WorkspaceSelectMailboxInput): Promise<WorkspaceMailboxState>;
  setView(mode: WorkspaceViewMode, accountId?: string | null, folderId?: WorkspaceFolderId | null): Promise<WorkspaceMailboxState>;
  refresh(accountId?: string | null): Promise<WorkspaceMailboxState>;
  emptyTrash(accountId?: string | null): Promise<{ deletedCount: number; reconnectAccountIds: string[] }>;
  emptySpam(accountId?: string | null): Promise<{ deletedCount: number; reconnectAccountIds: string[] }>;
  listUnifiedMessages(
    query?: string,
    folderId?: WorkspaceFolderId | null,
    options?: { bypassCache?: boolean; maxPages?: number },
  ): Promise<UnifiedMessageSummary[]>;
  listProtonMessages(accountId: string): Promise<ProtonMailboxSummary[]>;
  openExternalItem(input: WorkspaceExternalItemInput): Promise<void>;
  openItem(input: WorkspaceOpenItemInput): Promise<void>;
  openProtonDestination(accountId: string, destination: ProtonWorkspaceDestination): Promise<void>;
  syncProtonMailbox(items: ProtonMailboxSummary[]): Promise<void>;
  setCustomDomainIcon(input: WorkspaceCustomDomainIconSetInput): Promise<WorkspaceCustomDomainIconSetResult>;
  removeCustomDomainIcon(domain: string): Promise<WorkspaceCustomDomainIconRemoveResult>;
}

export interface ProtonCompanionApi {
  app: AppApi;
  notification: NotificationPopupApi;
  externalLinkPrompt: ExternalLinkPromptApi;
  settings: SettingsApi;
  accounts: AccountsApi;
  runtime: RuntimeApi;
  gmail: GmailApi;
  workspace: WorkspaceApi;
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void;
  onAccountsChanged(listener: (accounts: AccountSummary[]) => void): () => void;
  onRuntimeChanged(listener: (status: RuntimeStatus) => void): () => void;
  onWorkspaceChanged(listener: (state: WorkspaceMailboxState) => void): () => void;
  onWorkspaceMailboxUpdated(listener: (event: WorkspaceMailboxUpdateEvent) => void): () => void;
  onMailto(listener: (url: string) => void): () => void;
}
