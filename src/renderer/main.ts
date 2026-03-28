import './styles.css';

import type {
  AccountSummary,
  AppSettings,
  GmailAttachmentInput,
  GmailThreadAction,
  GmailComposeInput,
  GmailLabel,
  GmailThread,
  GmailThreadSummary,
  ProtonMailboxSummary,
  RuntimeStatus,
  UnifiedMessageSummary,
  WorkspaceFolderId,
  WorkspaceMailboxRefreshReason,
  WorkspaceMailboxUpdateEvent,
  WorkspaceMailboxState,
  WorkspaceTheme,
} from '../shared/contracts';
import { buildGmailQueryForFolder } from '../shared/gmail';

type StatusTone = 'good' | 'warn' | 'danger';
type SyncClusterTone = 'idle' | 'good' | 'syncing' | 'warn' | 'danger';
type LiveActivitySource = 'action' | 'background' | 'system';

type LiveActivityEntry = {
  id: number;
  message: string;
  tone: StatusTone;
  source: LiveActivitySource;
  occurredAt: number;
  count: number;
};

type ComposeState = {
  open: boolean;
  accountId: string | null;
  mode: 'new' | 'reply' | 'replyAll';
  draftId: string | null;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  previewOpen: boolean;
  threadId: string | null;
  inReplyTo: string | null;
  references: string[];
  attachments: GmailAttachmentInput[];
};

type CustomDomainIconCropState = {
  open: boolean;
  domain: string;
  fileName: string;
  sourceDataUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
  saving: boolean;
};

type ReaderSelection = {
  scope: 'unified' | 'account';
  provider: 'gmail' | 'proton';
  accountId: string;
  selectionId: string;
  threadId: string | null;
  subject: string;
  sender: string;
  date: string | null;
  snippet: string;
  accountLabel: string;
  sourceUrl: string | null;
};

type ContextMenuTarget = {
  scope: 'gmail' | 'unified' | 'proton';
  provider: 'gmail' | 'proton';
  accountId: string;
  threadId: string | null;
  selectionId: string;
  sourceUrl: string | null;
  unread: boolean;
  starred: boolean;
  labelIds: string[];
  sender: string;
};

type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
  target: ContextMenuTarget | null;
};

type MultiSelectState = {
  enabled: boolean;
  selectedIds: Set<string>;
};

type MailboxCacheEntry = {
  gmailThreads?: GmailThreadSummary[];
  gmailLabels?: GmailLabel[];
  gmailNextPageToken?: string | null;
  selectedThreadId?: string | null;
  unifiedMessages?: UnifiedMessageSummary[];
  selectedUnifiedMessageId?: string | null;
  unifiedPageLimit?: number;
  unifiedHasMore?: boolean;
  protonMessages?: ProtonMailboxSummary[];
  selectedProtonMessageId?: string | null;
};

type PersistedMailboxSnapshot = {
  version: number;
  savedAt: number;
  scope: WorkspaceMailboxState['scope'];
  accountId: string | null;
  folderId: WorkspaceFolderId;
  query: string;
  entry: MailboxCacheEntry;
};

type ViewState = {
  accounts: AccountSummary[];
  settings: AppSettings | null;
  runtime: RuntimeStatus | null;
  workspace: WorkspaceMailboxState | null;
  unifiedMessages: UnifiedMessageSummary[];
  protonMessages: ProtonMailboxSummary[];
  gmailLabels: GmailLabel[];
  gmailThreads: GmailThreadSummary[];
  selectedUnifiedMessageId: string | null;
  selectedProtonMessageId: string | null;
  selectedThreadId: string | null;
  selectedThread: GmailThread | null;
  selectedThreadAccountId: string | null;
  selectedReader: ReaderSelection | null;
  selectedLabelId: string;
  selectedLabelName: string;
  nextPageToken: string | null;
  searchQuery: string;
  unifiedPageLimit: number;
  unifiedHasMore: boolean;
  loadingMailbox: boolean;
  mailboxRefreshing: boolean;
  loadingThread: boolean;
  busyAction: string | null;
  statusText: string;
  statusTone: StatusTone;
  statusSource: LiveActivitySource;
  liveActivities: LiveActivityEntry[];
  liveActivityCounter: number;
  lastManualRefreshAt: number | null;
  lastMailboxUpdateReason: WorkspaceMailboxRefreshReason | null;
  readerBufferedUpdateCount: number;
  readerBufferedUpdateAt: number | null;
  pickerOpen: boolean;
  manageOpen: boolean;
  gmailAccountsExpanded: boolean;
  utilityMenuOpen: boolean;
  readerMenuOpen: boolean;
  contextMenu: ContextMenuState;
  multiSelect: MultiSelectState;
  renameDrafts: Record<string, string>;
  addProtonLabel: string;
  gmailConnectBusy: boolean;
  gmailOAuthDraft: {
    clientId: string;
    clientSecret: string;
  };
  gmailOAuthHasSecret: boolean;
  gmailOAuthLoaded: boolean;
  gmailOAuthBusy: boolean;
  pendingCustomDomainIconDomain: string | null;
  customDomainIconCrop: CustomDomainIconCropState | null;
  compose: ComposeState;
};

type MailboxLoadOptions = {
  resetSelection?: boolean;
  background?: boolean;
  preserveThread?: boolean;
  bypassCache?: boolean;
  maxPages?: number;
  notice?: string | null;
  tone?: StatusTone;
};

type RenderSnapshot = {
  sidebarScrollTop: number;
  listScrollTop: number;
  readerScrollTop: number;
  focusSelector: string | null;
  selectionStart: number | null;
  selectionEnd: number | null;
};

type ExplicitGmailSelection = {
  scope: 'gmail' | 'unified';
  accountId: string;
  threadId: string;
};

type UnifiedAutoRefreshDebugEntry = {
  at: number;
  folderId: WorkspaceFolderId;
};

type LoadedThreadCacheEntry = {
  thread: GmailThread;
  cachedAt: number;
};

const expandedMessageIds = new Set<string>();
const expandedBodyMessageIds = new Set<string>();
const LONG_PRESS_MS = 2000;
const MAILBOX_PERSIST_KEY = 'pc:mailbox-cache:v1';
const MAILBOX_PERSIST_VERSION = 1;
const MAILBOX_PERSIST_TTL_MS = 30 * 60 * 1000;
const MAILBOX_PERSIST_MAX_ITEMS = 200;
const STATUS_AUTO_CLEAR_MS = 8000;
const LIVE_ACTIVITY_RETENTION_MS = 3 * 60_000;
const LIVE_ACTIVITY_RECENT_WINDOW_MS = 90_000;
const LIVE_ACTIVITY_DEDUPE_WINDOW_MS = 1200;
const COMPACT_STATUS_MAX_CHARS = 44;
const UNIFIED_INBOX_AUTO_REFRESH_MS = 10_000;
const UNIFIED_OTHER_AUTO_REFRESH_MS = 10_000;
const UNIFIED_AUTO_REFRESH_DEBUG_MAX_ITEMS = 256;
const UNIFIED_AUTO_REFRESH_OTHER_FOLDERS: WorkspaceFolderId[] = [
  'UNREAD',
  'STARRED',
  'DRAFTS',
  'SENT',
  'TRASH',
  'SPAM',
  'ARCHIVE',
];
const DEFAULT_THEME: WorkspaceTheme = 'aurora';
const WORKSPACE_THEME_GROUPS: Array<{ label: string; themes: Array<{ id: WorkspaceTheme; label: string }> }> = [
  {
    label: 'Cinematic',
    themes: [
      { id: 'volt', label: 'Volt Surge' },
      { id: 'crimson', label: 'Crimson Vortex' },
      { id: 'glacier', label: 'Glacier Pulse' },
    ],
  },
  {
    label: 'Dark',
    themes: [
      { id: 'aurora', label: 'Neon Flow' },
      { id: 'graphite', label: 'Chrome Orange' },
      { id: 'flare', label: 'Chrome Violet' },
    ],
  },
];
const WORKSPACE_THEME_LABELS = new Map<WorkspaceTheme, string>(
  WORKSPACE_THEME_GROUPS.flatMap((group) => group.themes.map((theme) => [theme.id, theme.label] as const)),
);
const DARK_WORKSPACE_THEMES = new Set<WorkspaceTheme>(['aurora', 'volt', 'crimson', 'glacier', 'graphite', 'flare']);
const CUSTOM_DOMAIN_ICON_MAX_BYTES = 2 * 1024 * 1024;
const CUSTOM_DOMAIN_ICON_PREVIEW_SIZE = 220;
const CUSTOM_DOMAIN_ICON_OUTPUT_SIZE = 96;
const THREAD_CACHE_TTL_MS = 45_000;
const THREAD_CACHE_MAX_ITEMS = 120;

type RenderContext = {
  currentAccount: AccountSummary | null;
  unified: UnifiedMessageSummary | null;
  currentScope: WorkspaceMailboxState['scope'];
  folderLabel: string;
  mailboxTitle: string;
  mailboxTitleFull: string;
  switcherTitle: string;
  switcherTitleFull: string;
  headerCopy: string;
  readerTitle: string;
  updatedCopy: string;
};

type ShellNodes = {
  topSummary: HTMLElement;
  sidebarBody: HTMLElement;
  searchInput: HTMLInputElement;
  updatedCopy: HTMLElement;
  folderTitle: HTMLElement;
  editButton: HTMLButtonElement;
  status: HTMLElement;
  listAlerts: HTMLElement;
  threadList: HTMLElement;
  listFab: HTMLElement;
  listFoot: HTMLElement;
  readerTitle: HTMLElement;
  readerActionsTop: HTMLElement;
  readerBody: HTMLElement;
  contextMenuHost: HTMLElement;
  composePanel: HTMLFormElement;
  composeBackdrop: HTMLElement;
  composeAvatar: HTMLElement;
  composeMode: HTMLElement;
  composeAccountLabel: HTMLElement;
  composeAccountEmail: HTMLElement;
  composeAccountSelect: HTMLElement;
  composeTo: HTMLInputElement;
  composeCc: HTMLInputElement;
  composeBcc: HTMLInputElement;
  composeSubject: HTMLInputElement;
  composeBody: HTMLTextAreaElement;
  composeAttachments: HTMLElement;
  composeMeta: HTMLElement;
  composeSubmit: HTMLButtonElement;
  composePreview: HTMLElement;
  manageHost: HTMLElement;
  pickerHost: HTMLElement;
  utilityMenuHost: HTMLElement;
};

const FOLDER_COPY: Record<WorkspaceFolderId, string> = {
  INBOX: 'Inbox',
  UNREAD: 'Unread',
  STARRED: 'Starred',
  DRAFTS: 'Drafts',
  SENT: 'Sent',
  TRASH: 'Trash',
  SPAM: 'Spam',
  ARCHIVE: 'Archive',
  OUTBOX: 'Outbox',
};

type IconName =
  | 'archive'
  | 'circle'
  | 'check'
  | 'chevron-down'
  | 'close'
  | 'compose'
  | 'preview'
  | 'delete'
  | 'draft'
  | 'font'
  | 'inbox'
  | 'mic'
  | 'minimize'
  | 'menu'
  | 'more'
  | 'outbox'
  | 'paperclip'
  | 'plus'
  | 'refresh'
  | 'reply'
  | 'restore'
  | 'search'
  | 'sent'
  | 'spam'
  | 'star'
  | 'trash'
  | 'unread';

const FOLDER_ICON_NAME: Record<WorkspaceFolderId, IconName> = {
  INBOX: 'inbox',
  UNREAD: 'unread',
  STARRED: 'star',
  DRAFTS: 'draft',
  SENT: 'sent',
  TRASH: 'trash',
  SPAM: 'spam',
  ARCHIVE: 'archive',
  OUTBOX: 'outbox',
};

  const renderIcon = (name: IconName, className = 'ws-svg-icon') => {
  switch (name) {
    case 'archive':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5h16v10.25A2.25 2.25 0 0 1 17.75 20h-11.5A2.25 2.25 0 0 1 4 17.75V7.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3 4.5h18v3H3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 12h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'circle':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.3" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>`;
    case 'check':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.2 4.2L19 6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'chevron-down':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="m6.5 9.5 5.5 5 5.5-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'close':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
    case 'compose':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.5V20h2.5L17.8 8.7 15.3 6.2 4 17.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m13.9 7.6 2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 20h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'preview':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.6-6 9-6 9 6 9 6-3.6 6-9 6-9-6-9-6Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
    case 'delete':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7V5.75A1.75 1.75 0 0 1 9.75 4h4.5A1.75 1.75 0 0 1 16 5.75V7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5 7h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 7.5v10.25A2.25 2.25 0 0 0 9.25 20h5.5A2.25 2.25 0 0 0 17 17.75V7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'draft':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5h10.5L19 9v9.5A1.5 1.5 0 0 1 17.5 20h-11A1.5 1.5 0 0 1 5 18.5v-13Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15.5 5.5V9H19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.5 13h7M8.5 16h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'font':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 19h12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8.5 19 12 5l3.5 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.7 14h4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'inbox':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-11Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M4 9.5h4.2l1.6 2h4.4l1.6-2H20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
    case 'mic':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0V7Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 11a7 7 0 0 0 14 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M12 18v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'minimize':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
    case 'menu':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
    case 'more':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="17.5" cy="12" r="1.6" fill="currentColor"/></svg>`;
    case 'outbox':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="m8.5 8.5 3.5-3.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 13.5v4A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'paperclip':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7v8a3 3 0 0 0 6 0V6a4 4 0 0 0-8 0v9a5 5 0 0 0 10 0V9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'plus':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
    case 'refresh':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6v5h-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 11A7.5 7.5 0 1 1 12 4.5c2.2 0 4.17.95 5.55 2.47" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'reply':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 8-5 4 5 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12h7.5A6.5 6.5 0 0 1 19 18.5V19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'restore':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 8-4 4 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 12h7a5 5 0 1 1 0 10h-1.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'search':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'sent':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 11.5 19 5l-4.8 14-3.1-5.2L4.5 11.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M11 13.8 19 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'spam':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5 20 18H4l8-13.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5v4.5M12 17h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'star':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 4.5 2.35 4.76 5.25.76-3.8 3.7.9 5.23L12 16.5l-4.7 2.45.9-5.23-3.8-3.7 5.25-.76L12 4.5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`;
    case 'trash':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7V5.75A1.75 1.75 0 0 1 9.75 4h4.5A1.75 1.75 0 0 1 16 5.75V7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5 7h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 7.5v10.25A2.25 2.25 0 0 0 9.25 20h5.5A2.25 2.25 0 0 0 17 17.75V7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M10 11v5M14 11v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
    case 'unread':
      return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>`;
  }
};

const PRIMARY_FOLDER_ORDER: WorkspaceFolderId[] = ['INBOX', 'UNREAD', 'STARRED', 'DRAFTS', 'SENT', 'TRASH', 'SPAM', 'ARCHIVE'];

const params = new URLSearchParams(window.location.search);
const provider = params.get('provider');
const initialAccountId = params.get('accountId') ?? null;
const root = document.querySelector<HTMLDivElement>('#app');

if (!root) {
  throw new Error('Renderer root element is missing.');
}

const renderStartupError = (error: unknown) => {
  const message = String(error instanceof Error && error.stack ? error.stack : error ?? 'Workspace bootstrap failed.');
  root.innerHTML = `
    <div class="ws-empty-shell">
      <div>
        <h1>Workspace failed to load</h1>
        <p>${message
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;')}</p>
      </div>
    </div>
  `;
};

if (!provider || !['workspace', 'gmail'].includes(provider)) {
  root.innerHTML =
    '<div class="ws-empty-shell"><div><h1>Unsupported workspace</h1><p>This renderer now serves the unified workspace only.</p></div></div>';
} else {
  void mountWorkspace(root, provider === 'gmail' ? initialAccountId : null).catch((error) => {
    console.error(error);
    renderStartupError(error);
  });
}

async function mountWorkspace(container: HTMLDivElement, preferredAccountId: string | null) {
  const initialAccounts = await window.protonCompanion.accounts.list();
  let initialWorkspace = await window.protonCompanion.workspace.getState();
  if (initialWorkspace.scope === 'proton') {
    initialWorkspace = await window.protonCompanion.workspace.setMailbox({
      scope: 'unified',
      folderId: initialWorkspace.folderId,
    });
  }
  if (preferredAccountId) {
    initialWorkspace = await window.protonCompanion.workspace.setMailbox({
      scope: 'gmail',
      accountId: preferredAccountId,
      folderId: initialWorkspace.folderId,
    });
  }
  const [initialSettings, initialRuntime] = await Promise.all([
    window.protonCompanion.settings.get(),
    window.protonCompanion.runtime.get(),
  ]);

  const state: ViewState = {
    accounts: initialAccounts,
    settings: initialSettings,
    runtime: initialRuntime,
    workspace: initialWorkspace,
    unifiedMessages: [],
    protonMessages: [],
    gmailLabels: [],
    gmailThreads: [],
    selectedUnifiedMessageId: null,
    selectedProtonMessageId: null,
    selectedThreadId: null,
    selectedThread: null,
    selectedThreadAccountId: null,
    selectedReader: null,
    selectedLabelId: initialWorkspace.folderId,
    selectedLabelName: FOLDER_COPY[initialWorkspace.folderId],
    nextPageToken: null,
    searchQuery: '',
    unifiedPageLimit: 1,
    unifiedHasMore: true,
    loadingMailbox: true,
    mailboxRefreshing: false,
    loadingThread: false,
    busyAction: null,
    statusText: '',
    statusTone: 'good',
    statusSource: 'system',
    liveActivities: [],
    liveActivityCounter: 0,
    lastManualRefreshAt: null,
    lastMailboxUpdateReason: null,
    readerBufferedUpdateCount: 0,
    readerBufferedUpdateAt: null,
    pickerOpen: false,
    manageOpen: false,
    gmailAccountsExpanded: false,
    utilityMenuOpen: false,
    readerMenuOpen: false,
    contextMenu: {
      open: false,
      x: 0,
      y: 0,
      target: null,
    },
    multiSelect: {
      enabled: false,
      selectedIds: new Set<string>(),
    },
    renameDrafts: {},
    addProtonLabel: '',
    gmailConnectBusy: false,
    gmailOAuthDraft: {
      clientId: '',
      clientSecret: '',
    },
    gmailOAuthHasSecret: false,
    gmailOAuthLoaded: false,
    gmailOAuthBusy: false,
    pendingCustomDomainIconDomain: null,
    customDomainIconCrop: null,
    compose: {
      open: false,
      accountId: null,
      mode: 'new',
      draftId: null,
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      body: '',
      previewOpen: false,
      threadId: null,
      inReplyTo: null,
      references: [],
      attachments: [],
    },
  };
  const mailboxCache = new Map<string, MailboxCacheEntry>();
  let draftTimer: number | null = null;
  let mailboxPersistTimer: number | null = null;
  let statusClearTimer: number | null = null;
  let suppressWorkspaceEventLoadKey: string | null = null;
  let mailboxRequestToken = 0;
  let threadRequestToken = 0;
  let lastInteractionAt = Date.now();
  let lastReaderSelectionText = '';
  let silentRefreshTimer: number | null = null;
  let actionRefreshTimer: number | null = null;
  let pendingMailboxBypassCache = false;
  let pendingActionRefreshAckVersion = 0;
  let longPressTimer: number | null = null;
  let longPressTargetId: string | null = null;
  let longPressStartX = 0;
  let longPressStartY = 0;
  let longPressActivated = false;
  let longPressStartedAt = 0;
  let suppressClickUntil = 0;
  let suppressManualMailboxUpdate = false;
  let shellNodes: ShellNodes | null = null;
  let activeTheme: string | null = null;
  let activeScrollRegion: HTMLElement | null = null;
  let unifiedPrefetchToken = 0;
  let unifiedPrefetchInFlight = false;
  const boundMessageFrameDocuments = new WeakMap<HTMLIFrameElement, Document>();
  const messageFrameResizeQueues = new WeakMap<HTMLIFrameElement, { pending: boolean }>();
  const messageFrameResizeObservers = new WeakMap<HTMLIFrameElement, ResizeObserver>();
  const messageFrameMutationObservers = new WeakMap<HTMLIFrameElement, MutationObserver>();
  const messageFrameLoadHandlers = new WeakSet<HTMLIFrameElement>();
  const messageFrameResizePrimed = new WeakSet<HTMLIFrameElement>();
  const autoReadInFlight = new Set<string>();
  const loadedThreadCache = new Map<string, LoadedThreadCacheEntry>();
  const inFlightThreadLoads = new Map<string, Promise<GmailThread>>();
  const regionCache = new Map<string, string>();
  let lastKnownProtonAccountId: string | null = null;
  let explicitGmailSelection: ExplicitGmailSelection | null = null;
  let statusRenderPulse = 0;
  let pendingMailboxRenderAckVersion = 0;
  let sentMailboxRenderAckVersion = 0;
  let mailboxRenderAckScheduled = false;
  let mailboxRenderAckInFlight = false;
  let unifiedAutoRefreshTickTimer: number | null = null;
  let nextUnifiedInboxRefreshAt: number | null = null;
  let nextUnifiedOthersRefreshAt: number | null = null;
  let pendingUnifiedInboxRefresh = false;
  let pendingUnifiedOthersRefresh = false;
  let unifiedInboxCountdownSeconds = 0;
  let renderAnimationFrame: number | null = null;
  let customDomainIconCropImage: HTMLImageElement | null = null;
  let customDomainIconCropDrag: { pointerId: number; lastX: number; lastY: number } | null = null;
  const unifiedAutoRefreshDebugCalls: UnifiedAutoRefreshDebugEntry[] = [];

  const ensureUnifiedAutoRefreshDebugBridge = () => {
    const target = window as Window & {
      __PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__?: {
        calls: UnifiedAutoRefreshDebugEntry[];
        reset: () => number;
      };
    };
    if (target.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__) {
      return;
    }
    target.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__ = {
      calls: unifiedAutoRefreshDebugCalls,
      reset: () => {
        unifiedAutoRefreshDebugCalls.length = 0;
        return Date.now();
      },
    };
  };

  const recordUnifiedAutoRefreshDebugCall = (folderId: WorkspaceFolderId) => {
    ensureUnifiedAutoRefreshDebugBridge();
    unifiedAutoRefreshDebugCalls.push({
      at: Date.now(),
      folderId,
    });
    if (unifiedAutoRefreshDebugCalls.length > UNIFIED_AUTO_REFRESH_DEBUG_MAX_ITEMS) {
      unifiedAutoRefreshDebugCalls.splice(
        0,
        unifiedAutoRefreshDebugCalls.length - UNIFIED_AUTO_REFRESH_DEBUG_MAX_ITEMS,
      );
    }
  };
  ensureUnifiedAutoRefreshDebugBridge();

  const clearStatusTimer = () => {
    if (statusClearTimer !== null) {
      window.clearTimeout(statusClearTimer);
      statusClearTimer = null;
    }
  };

  const trimLiveActivities = () => {
    const now = Date.now();
    state.liveActivities = state.liveActivities.filter((entry) => now - entry.occurredAt <= LIVE_ACTIVITY_RETENTION_MS);
  };

  const pushLiveActivity = (
    message: string,
    tone: StatusTone = 'good',
    source: LiveActivitySource = 'action',
    occurredAt = Date.now(),
  ) => {
    const normalizedMessage = String(message ?? '').trim();
    if (!normalizedMessage) {
      return;
    }
    trimLiveActivities();
    const latest = state.liveActivities[0] ?? null;
    if (
      latest &&
      latest.message === normalizedMessage &&
      latest.tone === tone &&
      latest.source === source &&
      occurredAt - latest.occurredAt <= LIVE_ACTIVITY_DEDUPE_WINDOW_MS
    ) {
      latest.occurredAt = occurredAt;
      latest.count += 1;
    } else {
      state.liveActivities.unshift({
        id: state.liveActivityCounter + 1,
        message: normalizedMessage,
        tone,
        source,
        occurredAt,
        count: 1,
      });
      state.liveActivityCounter += 1;
    }
    if (state.liveActivities.length > 32) {
      state.liveActivities.length = 32;
    }
    statusRenderPulse += 1;
  };

  const clearStatus = () => {
    if (!state.statusText) {
      return;
    }
    state.statusText = '';
    clearStatusTimer();
    syncStatusRegion();
  };

  const scheduleStatusClear = (
    expectedText: string,
    expectedTone: StatusTone,
    expectedSource: LiveActivitySource,
    clearDelayMs = STATUS_AUTO_CLEAR_MS,
  ) => {
    clearStatusTimer();
    statusClearTimer = window.setTimeout(() => {
      if (
        state.statusText === expectedText &&
        state.statusTone === expectedTone &&
        state.statusSource === expectedSource
      ) {
        state.statusText = '';
        syncStatusRegion();
      }
    }, clearDelayMs);
  };

  const setStatus = (
    text: string,
    tone: StatusTone = 'good',
    options: {
      source?: LiveActivitySource;
      sticky?: boolean;
      skipActivity?: boolean;
    } = {},
  ) => {
    const normalizeStatusCopy = (value: string, statusTone: StatusTone, statusSource: LiveActivitySource) => {
      const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
      if (!normalized) {
        return '';
      }
      const lower = normalized.toLowerCase();
      const pickByRules = (rules: Array<[RegExp, string]>) => {
        for (const [pattern, label] of rules) {
          if (pattern.test(lower)) {
            return label;
          }
        }
        return null;
      };
      const titleWords = (input: string, fallback: string) => {
        const words = input.match(/[a-z0-9]+/gi) ?? [];
        if (words.length === 0) {
          return fallback;
        }
        return words
          .slice(0, 2)
          .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
          .join(' ');
      };

      if (statusTone === 'good') {
        const action = pickByRules([
          [/^thread updated:\s*read\b/, 'Read'],
          [/^thread updated:\s*unread\b/, 'Unread'],
          [/^thread updated:\s*star\b/, 'Starred'],
          [/^thread updated:\s*unstar\b/, 'Unstarred'],
          [/^thread updated:\s*archive\b/, 'Archived'],
          [/^thread updated:\s*trash\b/, 'Trashed'],
          [/^thread updated:\s*delete\b/, 'Deleted'],
          [/^thread updated:\s*move-inbox\b/, 'In Inbox'],
          [/^thread updated:\s*spam\b/, 'Spammed'],
          [/thread restored from trash/, 'Restored'],
          [/thread permanently deleted/, 'Deleted'],
          [/thread moved to trash/, 'Trashed'],
          [/thread archived/, 'Archived'],
          [/thread moved to inbox/, 'In Inbox'],
          [/thread marked as spam/, 'Spammed'],
          [/marked conversations as read/, 'Read'],
          [/marked conversations as unread/, 'Unread'],
          [/marked conversations as spam/, 'Spammed'],
          [/marked conversations as done|marked as done/, 'Done'],
          [/^selected \d+ conversations$/, 'Selected'],
          [/^loaded more gmail conversations$|^loaded older emails$/, 'Loaded'],
          [/^background sync checked for new mail$|^checked for new mail$/, 'Checked'],
          [/^background sync applied mailbox updates$|^mailbox refreshed$|^mailbox updated$/, 'Updated'],
          [/^search updated$/, 'Searched'],
          [/^message sent$/, 'Sent'],
          [/^draft saved$/, 'Saved'],
          [/^saved gmail oauth client/, 'Saved'],
          [/^cleared gmail oauth client/, 'Cleared'],
          [/^saved .+/, 'Downloaded'],
          [/^gmail account reconnected/, 'Reconnected'],
          [/^connected gmail account/, 'Connected'],
          [/^renamed account to /, 'Renamed'],
          [/^theme set to /, 'Theme'],
          [/ enabled$/, 'Enabled'],
          [/ disabled$/, 'Disabled'],
          [/^emptied trash|^emptied spam/, 'Emptied'],
          [/already empty$/, 'Already Empty'],
          [/^opened in proton mail$/, 'Opened'],
        ]);
        if (action) {
          return action;
        }
        const sourceTrimmed = statusSource === 'background' ? normalized.replace(/^background sync\s*/i, '') : normalized;
        return titleWords(sourceTrimmed.replace(/^thread updated:\s*/i, ''), 'Updated');
      }

      if (statusTone === 'warn') {
        const warning = pickByRules([
          [/multi-edit is only available/, 'Gmail Only'],
          [/connect a gmail account|no proton accounts connected/, 'Connect Account'],
          [/unified inbox is empty|no gmail conversations/, 'No Mail'],
          [/this message does not include a source link/, 'No Source'],
          [/account name cannot be empty/, 'Name Required'],
          [/google sign-in is not configured/, 'OAuth Needed'],
          [/domain not blocked/, 'Spam Only'],
          [/unable to open this link|invalid or unsupported/, 'Invalid Link'],
          [/no conversations to select/, 'Select None'],
          [/reconnect|permission|scope insufficient/, 'Reconnect'],
        ]);
        if (warning) {
          return warning;
        }
        return 'Warning';
      }

      const failure = pickByRules([
        [/reconnect|permission|scope insufficient/, 'Reconnect'],
        [/unable to open this link|invalid or unsupported/, 'Invalid Link'],
        [/open reply/, 'Reply Failed'],
        [/download attachment/, 'Download Failed'],
        [/save draft|save gmail oauth|save /, 'Save Failed'],
        [/send message/, 'Send Failed'],
        [/load conversation|load mailbox|load unified|load gmail|load proton|refresh mailbox|load more/, 'Load Failed'],
        [/update thread|update conversations/, 'Update Failed'],
        [/delete|remove account/, 'Delete Failed'],
        [/empty trash|empty spam/, 'Empty Failed'],
        [/start google sign-in/, 'Sign-in Failed'],
        [/rename account/, 'Rename Failed'],
        [/compose|mailto/, 'Compose Failed'],
      ]);
      if (failure) {
        return failure;
      }
      if (/failed|error invoking remote method|exception/i.test(lower)) {
        return 'Failed';
      }
      return 'Failed';
    };
    const normalizedText = String(text ?? '').trim();
    const source = options.source ?? 'action';
    if (!normalizedText) {
      clearStatus();
      return;
    }
    const displayText = normalizeStatusCopy(normalizedText, tone, source);
    if (!options.skipActivity) {
      pushLiveActivity(displayText, tone, source);
    } else {
      statusRenderPulse += 1;
    }
    state.statusText = displayText;
    state.statusTone = tone;
    state.statusSource = source;
    const sticky = options.sticky ?? tone !== 'good';
    if (!sticky) {
      scheduleStatusClear(displayText, tone, source);
    } else {
      clearStatusTimer();
    }
    syncStatusRegion();
  };

  const isMailboxRenderAckSuppressedForTest = () => {
    const host = window as Window & {
      __PROTON_COMPANION_DISABLE_MAILBOX_RENDER_ACK__?: boolean;
    };
    return host.__PROTON_COMPANION_DISABLE_MAILBOX_RENDER_ACK__ === true;
  };

  const flushPendingMailboxRenderAck = async () => {
    if (mailboxRenderAckInFlight || isMailboxRenderAckSuppressedForTest()) {
      return;
    }
    if (pendingMailboxRenderAckVersion <= sentMailboxRenderAckVersion) {
      return;
    }
    mailboxRenderAckInFlight = true;
    const targetVersion = pendingMailboxRenderAckVersion;
    try {
      await window.protonCompanion.workspace.mailboxRendered(targetVersion);
      sentMailboxRenderAckVersion = Math.max(sentMailboxRenderAckVersion, targetVersion);
    } catch {
      // Allow retry on the next scheduled flush.
    } finally {
      mailboxRenderAckInFlight = false;
      if (
        pendingMailboxRenderAckVersion > sentMailboxRenderAckVersion &&
        !mailboxRenderAckScheduled &&
        !isMailboxRenderAckSuppressedForTest()
      ) {
        mailboxRenderAckScheduled = true;
        window.setTimeout(() => {
          mailboxRenderAckScheduled = false;
          void flushPendingMailboxRenderAck();
        }, 180);
      }
    }
  };

  const queueMailboxRenderAck = (version: number) => {
    const normalizedVersion = Math.floor(Number(version));
    if (!Number.isFinite(normalizedVersion) || normalizedVersion <= 0) {
      return;
    }
    if (normalizedVersion <= sentMailboxRenderAckVersion) {
      return;
    }
    pendingMailboxRenderAckVersion = Math.max(pendingMailboxRenderAckVersion, normalizedVersion);
    if (mailboxRenderAckScheduled) {
      return;
    }
    mailboxRenderAckScheduled = true;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        mailboxRenderAckScheduled = false;
        void flushPendingMailboxRenderAck();
      });
    });
  };

  const isMailboxUpdateRelevantToCurrentScope = (update: WorkspaceMailboxUpdateEvent) => {
    const workspace = state.workspace;
    const provider = update.provider;
    if (!workspace) {
      return provider === 'all' || provider === 'gmail';
    }
    if (workspace.scope === 'unified') {
      return provider === 'all' || provider === 'gmail';
    }
    if (workspace.scope === 'gmail') {
      if (provider !== 'all' && provider !== 'gmail') {
        return false;
      }
      if (update.accountId && workspace.accountId && update.accountId !== workspace.accountId) {
        return false;
      }
      return true;
    }
    return false;
  };

  const formatActivityAge = (occurredAt: number) => {
    const diff = Math.max(0, Date.now() - occurredAt);
    if (diff < 5000) {
      return 'now';
    }
    if (diff < 60_000) {
      return `${Math.max(1, Math.floor(diff / 1000))}s`;
    }
    if (diff < 60 * 60_000) {
      return `${Math.max(1, Math.floor(diff / 60_000))}m`;
    }
    return `${Math.max(1, Math.floor(diff / (60 * 60_000)))}h`;
  };

  const clearBufferedReaderUpdates = () => {
    state.readerBufferedUpdateCount = 0;
    state.readerBufferedUpdateAt = null;
  };

  const noteBufferedReaderUpdate = () => {
    state.readerBufferedUpdateCount += 1;
    state.readerBufferedUpdateAt = Date.now();
  };

  const closeInlineMenus = () => {
    const hadOpen = state.utilityMenuOpen || state.readerMenuOpen || state.contextMenu.open;
    state.utilityMenuOpen = false;
    state.readerMenuOpen = false;
    state.contextMenu.open = false;
    state.contextMenu.target = null;
    return hadOpen;
  };

  const setManageOpen = (next: boolean, reason: string) => {
    state.manageOpen = next;
    if (next) {
      state.pickerOpen = false;
    }
    closeInlineMenus();
    if (next) {
      void loadGmailOAuthConfig();
    }
  };

  const getFolderDisplayName = (folderId: WorkspaceFolderId) => {
    if (folderId === 'ARCHIVE' && getCurrentAccount()?.provider === 'gmail') {
      return 'All Mail';
    }
    return FOLDER_COPY[folderId] ?? 'Inbox';
  };
  const createWorkspaceLoadKey = (
    scope: WorkspaceMailboxState['scope'],
    accountId: string | null | undefined,
    folderId: WorkspaceFolderId | null | undefined,
  ) => `${scope}:${accountId ?? ''}:${folderId ?? 'INBOX'}`;

  const clearExplicitGmailSelection = () => {
    explicitGmailSelection = null;
  };

  const setExplicitGmailSelection = (scope: ExplicitGmailSelection['scope'], accountId: string, threadId: string) => {
    explicitGmailSelection = {
      scope,
      accountId,
      threadId,
    };
  };

  const hasExplicitGmailSelection = (
    scope: ExplicitGmailSelection['scope'],
    accountId: string | null | undefined,
    threadId: string | null | undefined,
  ) =>
    Boolean(
      explicitGmailSelection &&
        scope === explicitGmailSelection.scope &&
        accountId === explicitGmailSelection.accountId &&
        threadId === explicitGmailSelection.threadId,
    );

  const normalizeQueryKey = (query: string) => query.trim().toLowerCase();

  const getMailboxCacheKey = (
    scope: WorkspaceMailboxState['scope'],
    accountId: string | null | undefined,
    folderId: WorkspaceFolderId | null | undefined,
    query: string,
  ) => `${scope}:${accountId ?? ''}:${folderId ?? 'INBOX'}:${normalizeQueryKey(query)}`;

  const trimMailboxItems = <T>(items?: T[]) => (items ? items.slice(0, MAILBOX_PERSIST_MAX_ITEMS) : undefined);

  const buildPersistedMailboxSnapshot = (): PersistedMailboxSnapshot | null => {
    if (!state.workspace || state.searchQuery.trim()) {
      return null;
    }
    const scope = state.workspace.scope;
    const accountId = scope === 'unified' ? null : state.workspace.accountId;
    const folderId = state.workspace.folderId ?? 'INBOX';
    const query = normalizeQueryKey(state.searchQuery);
    const key = getMailboxCacheKey(scope, accountId, folderId, query);
    const cached = mailboxCache.get(key);
    if (!cached) {
      return null;
    }
    const entry: MailboxCacheEntry = {
      gmailThreads: trimMailboxItems(cached.gmailThreads),
      gmailLabels: cached.gmailLabels ? [...cached.gmailLabels] : undefined,
      gmailNextPageToken: cached.gmailNextPageToken ?? null,
      selectedThreadId: cached.selectedThreadId ?? null,
      unifiedMessages: trimMailboxItems(cached.unifiedMessages),
      selectedUnifiedMessageId: cached.selectedUnifiedMessageId ?? null,
      protonMessages: trimMailboxItems(cached.protonMessages),
      selectedProtonMessageId: cached.selectedProtonMessageId ?? null,
    };
    return {
      version: MAILBOX_PERSIST_VERSION,
      savedAt: Date.now(),
      scope,
      accountId,
      folderId,
      query,
      entry,
    };
  };

  const savePersistedMailboxSnapshot = () => {
    mailboxPersistTimer = null;
    const snapshot = buildPersistedMailboxSnapshot();
    if (!snapshot) {
      return;
    }
    try {
      localStorage.setItem(MAILBOX_PERSIST_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore persistence errors.
    }
  };

  const schedulePersistedMailboxSnapshot = () => {
    if (mailboxPersistTimer !== null) {
      window.clearTimeout(mailboxPersistTimer);
    }
    mailboxPersistTimer = window.setTimeout(savePersistedMailboxSnapshot, 800);
  };

  const loadPersistedMailboxSnapshot = (): PersistedMailboxSnapshot | null => {
    try {
      const raw = localStorage.getItem(MAILBOX_PERSIST_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw) as PersistedMailboxSnapshot;
      if (!parsed || parsed.version !== MAILBOX_PERSIST_VERSION) {
        localStorage.removeItem(MAILBOX_PERSIST_KEY);
        return null;
      }
      if (Date.now() - parsed.savedAt > MAILBOX_PERSIST_TTL_MS) {
        localStorage.removeItem(MAILBOX_PERSIST_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  };

  const prunePersistedMailboxSnapshot = (accounts: AccountSummary[]) => {
    const snapshot = loadPersistedMailboxSnapshot();
    if (!snapshot) {
      return;
    }
    if (snapshot.scope === 'unified') {
      return;
    }
    if (!snapshot.accountId) {
      localStorage.removeItem(MAILBOX_PERSIST_KEY);
      return;
    }
    if (!accounts.some((account) => account.id === snapshot.accountId && account.provider === snapshot.scope)) {
      localStorage.removeItem(MAILBOX_PERSIST_KEY);
    }
  };

  const restorePersistedMailboxSnapshot = () => {
    const snapshot = loadPersistedMailboxSnapshot();
    if (!snapshot) {
      return false;
    }
    if (snapshot.scope !== 'unified' && !snapshot.accountId) {
      return false;
    }
    if (
      snapshot.scope !== 'unified' &&
      !state.accounts.some((account) => account.id === snapshot.accountId && account.provider === snapshot.scope)
    ) {
      localStorage.removeItem(MAILBOX_PERSIST_KEY);
      return false;
    }
    const key = getMailboxCacheKey(snapshot.scope, snapshot.accountId, snapshot.folderId, snapshot.query);
    const sanitizedEntry: MailboxCacheEntry = {
      ...snapshot.entry,
      selectedThreadId: null,
      selectedUnifiedMessageId: null,
      selectedProtonMessageId: null,
    };
    mailboxCache.set(key, sanitizedEntry);
    return restoreMailboxCache(snapshot.scope, snapshot.accountId, snapshot.folderId, snapshot.query);
  };

  const snapshotMailboxCache = () => {
    if (!state.workspace) {
      return;
    }
    const key = getMailboxCacheKey(
      state.workspace.scope,
      state.workspace.accountId,
      state.workspace.folderId,
      state.searchQuery,
    );
    if (state.workspace.scope === 'gmail') {
      mailboxCache.set(key, {
        gmailThreads: [...state.gmailThreads],
        gmailLabels: [...state.gmailLabels],
        gmailNextPageToken: state.nextPageToken,
        selectedThreadId: state.selectedThreadId,
      });
      schedulePersistedMailboxSnapshot();
      return;
    }
    if (state.workspace.scope === 'unified') {
      mailboxCache.set(key, {
        unifiedMessages: [...state.unifiedMessages],
        selectedUnifiedMessageId: state.selectedUnifiedMessageId,
        unifiedPageLimit: state.unifiedPageLimit,
        unifiedHasMore: state.unifiedHasMore,
      });
      schedulePersistedMailboxSnapshot();
      return;
    }
    mailboxCache.set(key, {
      protonMessages: [...state.protonMessages],
      selectedProtonMessageId: state.selectedProtonMessageId,
    });
    schedulePersistedMailboxSnapshot();
  };

  const restoreMailboxCache = (
    scope: WorkspaceMailboxState['scope'],
    accountId: string | null | undefined,
    folderId: WorkspaceFolderId | null | undefined,
    query: string,
  ) => {
    const key = getMailboxCacheKey(scope, accountId, folderId, query);
    const cached = mailboxCache.get(key);
    if (!cached) {
      return false;
    }
    if (scope === 'gmail') {
      state.gmailThreads = cached.gmailThreads ? [...cached.gmailThreads] : [];
      state.gmailLabels = cached.gmailLabels ? [...cached.gmailLabels] : [];
      state.nextPageToken = cached.gmailNextPageToken ?? null;
      state.unifiedMessages = [];
      state.protonMessages = [];
      state.unifiedPageLimit = 1;
      state.unifiedHasMore = true;
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
      state.selectedThreadId = null;
      syncSelectedReader(null, true);
      return true;
    }
    if (scope === 'unified') {
      state.unifiedMessages = cached.unifiedMessages ? [...cached.unifiedMessages] : [];
      state.protonMessages = [];
      state.gmailThreads = [];
      state.gmailLabels = [];
      state.nextPageToken = null;
      state.unifiedPageLimit = cached.unifiedPageLimit ?? 1;
      state.unifiedHasMore = cached.unifiedHasMore ?? true;
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
      state.selectedUnifiedMessageId = null;
      syncSelectedReader(null, true);
      return true;
    }
    state.protonMessages = cached.protonMessages ? [...cached.protonMessages] : [];
    state.unifiedMessages = [];
    state.gmailThreads = [];
    state.gmailLabels = [];
    state.nextPageToken = null;
    state.unifiedPageLimit = 1;
    state.unifiedHasMore = true;
    state.selectedThread = null;
    state.selectedThreadAccountId = null;
    state.selectedProtonMessageId = null;
    syncSelectedReader(null, true);
    return true;
  };

  const restoreMailboxCacheForCurrentView = () => {
    if (!state.workspace) {
      return false;
    }
    return restoreMailboxCache(
      state.workspace.scope,
      state.workspace.accountId,
      state.workspace.folderId,
      state.searchQuery,
    );
  };
  const getWorkspaceLoadKey = (workspace: WorkspaceMailboxState | null) =>
    createWorkspaceLoadKey(workspace?.scope ?? 'unified', workspace?.accountId ?? null, workspace?.folderId ?? 'INBOX');

  const getAccountById = (accountId: string | null | undefined) =>
    state.accounts.find((account) => account.id === accountId) ?? null;

  const getCurrentAccount = () =>
    state.workspace?.scope && state.workspace.scope !== 'unified' ? getAccountById(state.workspace.accountId) : null;

  const getGmailAccounts = () => state.accounts.filter((account) => account.provider === 'gmail');
  const getProtonAccounts = () => state.accounts.filter((account) => account.provider === 'proton');

  const syncLastKnownProtonAccount = (
    accounts: AccountSummary[] = state.accounts,
    settings: AppSettings | null = state.settings,
  ) => {
    const protonAccounts = accounts.filter((account) => account.provider === 'proton');
    if (protonAccounts.length === 0) {
      lastKnownProtonAccountId = null;
      return;
    }
    if (lastKnownProtonAccountId && !protonAccounts.some((account) => account.id === lastKnownProtonAccountId)) {
      lastKnownProtonAccountId = null;
    }
    const lastActive = settings?.lastActivePrimarySurface;
    if (lastActive?.kind === 'proton' && lastActive.accountId) {
      const match = protonAccounts.find((account) => account.id === lastActive.accountId);
      if (match) {
        lastKnownProtonAccountId = match.id;
        return;
      }
    }
    const activeProton = accounts.find((account) => account.active && account.provider === 'proton');
    if (activeProton) {
      lastKnownProtonAccountId = activeProton.id;
    }
  };

  const getQuickProtonTarget = () => {
    const protonAccounts = getProtonAccounts();
    if (protonAccounts.length === 0) {
      return null;
    }
    if (lastKnownProtonAccountId) {
      const match = protonAccounts.find((account) => account.id === lastKnownProtonAccountId);
      if (match) {
        return match;
      }
    }
    return protonAccounts[0];
  };
  syncLastKnownProtonAccount();

  const prefetchUnifiedFolders = async (
    options: {
      refreshExistingFolders?: WorkspaceFolderId[];
      bypassCache?: boolean;
      applyCurrentView?: boolean;
    } = {},
  ) => {
    if (unifiedPrefetchInFlight) {
      return;
    }
    if (!state.workspace || state.workspace.scope !== 'unified') {
      return;
    }
    if (state.searchQuery.trim()) {
      return;
    }
    unifiedPrefetchInFlight = true;
    const token = ++unifiedPrefetchToken;
    const query = state.searchQuery;
    const refreshExistingFolders = new Set(options.refreshExistingFolders ?? []);
    let didUpdate = false;
    try {
      for (const folderId of PRIMARY_FOLDER_ORDER) {
        if (!state.workspace || state.workspace.scope !== 'unified') {
          break;
        }
        if (token !== unifiedPrefetchToken) {
          break;
        }
        const key = getMailboxCacheKey('unified', null, folderId, query);
        const cached = mailboxCache.get(key);
        if (cached && !refreshExistingFolders.has(folderId)) {
          continue;
        }
        const messages = await window.protonCompanion.workspace.listUnifiedMessages(query, folderId, {
          bypassCache: options.bypassCache === true,
          maxPages: UNIFIED_PAGE_LIMIT_DEFAULT,
        });
        if (token !== unifiedPrefetchToken) {
          break;
        }
        const selectedUnifiedMessageId =
          cached?.selectedUnifiedMessageId && messages.some((item) => item.id === cached.selectedUnifiedMessageId)
            ? cached.selectedUnifiedMessageId
            : null;
        mailboxCache.set(key, {
          unifiedMessages: messages,
          selectedUnifiedMessageId,
          unifiedPageLimit: cached?.unifiedPageLimit ?? UNIFIED_PAGE_LIMIT_DEFAULT,
          unifiedHasMore: cached?.unifiedHasMore ?? true,
        });
        if (
          options.applyCurrentView === true &&
          state.workspace?.scope === 'unified' &&
          state.workspace.folderId === folderId &&
          state.searchQuery === query
        ) {
          restoreMailboxCacheForCurrentView();
        }
        didUpdate = true;
      }
    } catch {
      // Ignore background prefetch errors.
    } finally {
      if (token === unifiedPrefetchToken) {
        unifiedPrefetchInFlight = false;
        if (didUpdate && state.workspace?.scope === 'unified' && !state.searchQuery.trim()) {
          render();
        }
      }
    }
  };

  const isUnifiedAutoRefreshActive = () => state.workspace?.scope === 'unified';

  const isUnifiedAutoRefreshBusy = () =>
    state.loadingMailbox ||
    state.loadingThread ||
    Boolean(state.busyAction) ||
    state.compose.open ||
    state.multiSelect.enabled;

  const updateUnifiedInboxCountdown = (now = Date.now()) => {
    if (!isUnifiedAutoRefreshActive() || nextUnifiedInboxRefreshAt === null) {
      if (unifiedInboxCountdownSeconds !== 0) {
        unifiedInboxCountdownSeconds = 0;
        if (shellNodes) {
          syncStatusRegion();
        }
      }
      return;
    }
    const nextValue = pendingUnifiedInboxRefresh
      ? 0
      : Math.max(0, Math.ceil((nextUnifiedInboxRefreshAt - now) / 1000));
    if (nextValue === unifiedInboxCountdownSeconds) {
      return;
    }
    unifiedInboxCountdownSeconds = nextValue;
    if (shellNodes) {
      syncStatusRegion();
    }
  };

  const stopUnifiedAutoRefreshController = () => {
    if (unifiedAutoRefreshTickTimer !== null) {
      window.clearInterval(unifiedAutoRefreshTickTimer);
      unifiedAutoRefreshTickTimer = null;
    }
    nextUnifiedInboxRefreshAt = null;
    nextUnifiedOthersRefreshAt = null;
    pendingUnifiedInboxRefresh = false;
    pendingUnifiedOthersRefresh = false;
    updateUnifiedInboxCountdown();
  };

  const runUnifiedAutoRefreshTick = () => {
    if (!isUnifiedAutoRefreshActive()) {
      stopUnifiedAutoRefreshController();
      return;
    }
    const now = Date.now();
    if (nextUnifiedInboxRefreshAt === null) {
      nextUnifiedInboxRefreshAt = now + UNIFIED_INBOX_AUTO_REFRESH_MS;
    }
    if (nextUnifiedOthersRefreshAt === null) {
      nextUnifiedOthersRefreshAt = now + UNIFIED_OTHER_AUTO_REFRESH_MS;
    }
    while (nextUnifiedInboxRefreshAt <= now) {
      pendingUnifiedInboxRefresh = true;
      nextUnifiedInboxRefreshAt += UNIFIED_INBOX_AUTO_REFRESH_MS;
    }
    while (nextUnifiedOthersRefreshAt <= now) {
      pendingUnifiedOthersRefresh = true;
      nextUnifiedOthersRefreshAt += UNIFIED_OTHER_AUTO_REFRESH_MS;
    }
    if (
      !isUnifiedAutoRefreshBusy() &&
      (pendingUnifiedInboxRefresh || pendingUnifiedOthersRefresh) &&
      !unifiedPrefetchInFlight &&
      !state.searchQuery.trim()
    ) {
      const refreshFolders: WorkspaceFolderId[] = [];
      const applyCurrentView = getLockedReaderThreadContext() === null;
      const runInboxRefresh = pendingUnifiedInboxRefresh;
      const runOthersRefresh = pendingUnifiedOthersRefresh;
      if (runInboxRefresh) {
        refreshFolders.push('INBOX');
        pendingUnifiedInboxRefresh = false;
      }
      if (runOthersRefresh) {
        refreshFolders.push(...UNIFIED_AUTO_REFRESH_OTHER_FOLDERS);
        pendingUnifiedOthersRefresh = false;
      }
      if (refreshFolders.length > 0) {
        refreshFolders.forEach((folderId) => recordUnifiedAutoRefreshDebugCall(folderId));
        void prefetchUnifiedFolders({
          refreshExistingFolders: refreshFolders,
          bypassCache: true,
          applyCurrentView,
        }).finally(() => {
          if (pendingUnifiedInboxRefresh || pendingUnifiedOthersRefresh) {
            runUnifiedAutoRefreshTick();
          }
        });
      }
    }
    updateUnifiedInboxCountdown(now);
  };

  const syncUnifiedAutoRefreshController = () => {
    if (!isUnifiedAutoRefreshActive()) {
      stopUnifiedAutoRefreshController();
      return;
    }
    const now = Date.now();
    if (nextUnifiedInboxRefreshAt === null) {
      nextUnifiedInboxRefreshAt = now + UNIFIED_INBOX_AUTO_REFRESH_MS;
      pendingUnifiedInboxRefresh = false;
    }
    if (nextUnifiedOthersRefreshAt === null) {
      nextUnifiedOthersRefreshAt = now + UNIFIED_OTHER_AUTO_REFRESH_MS;
      pendingUnifiedOthersRefresh = false;
    }
    if (unifiedAutoRefreshTickTimer === null) {
      unifiedAutoRefreshTickTimer = window.setInterval(runUnifiedAutoRefreshTick, 1000);
    }
    runUnifiedAutoRefreshTick();
  };

  const isMultiSelectAllowed = () => {
    if (!state.workspace) {
      return false;
    }
    if (state.workspace.scope === 'unified') {
      return true;
    }
    return state.workspace.scope === 'gmail' && getCurrentAccount()?.provider === 'gmail';
  };

  const getVisibleMultiSelectIds = () => {
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      return state.unifiedMessages.map((item) => item.id);
    }
    if (currentAccount.provider === 'gmail') {
      return state.gmailThreads.map((thread) => thread.id);
    }
    return [] as string[];
  };

  const clearMultiSelect = (renderAfter = false) => {
    if (!state.multiSelect.enabled && state.multiSelect.selectedIds.size === 0) {
      return;
    }
    state.multiSelect.enabled = false;
    state.multiSelect.selectedIds.clear();
    if (renderAfter) {
      render();
    }
  };

  const setMultiSelectEnabled = (enabled: boolean, seedThreadId?: string | null) => {
    state.multiSelect.enabled = enabled;
    state.multiSelect.selectedIds.clear();
    if (enabled && seedThreadId) {
      state.multiSelect.selectedIds.add(seedThreadId);
    }
    render();
  };

  const toggleMultiSelectThread = (threadId: string) => {
    if (!state.multiSelect.enabled) {
      return;
    }
    if (state.multiSelect.selectedIds.has(threadId)) {
      state.multiSelect.selectedIds.delete(threadId);
    } else {
      state.multiSelect.selectedIds.add(threadId);
    }
    render();
  };

  const pruneMultiSelect = (ids: string[]) => {
    if (!state.multiSelect.enabled) {
      return;
    }
    const existing = new Set(ids);
    let changed = false;
    for (const selectedId of state.multiSelect.selectedIds) {
      if (!existing.has(selectedId)) {
        state.multiSelect.selectedIds.delete(selectedId);
        changed = true;
      }
    }
    if (changed) {
      render();
    }
  };

  const resolveContextMenuTarget = (element: HTMLElement): ContextMenuTarget | null => {
    const unifiedId = element.dataset.unifiedId ?? null;
    if (unifiedId) {
      const item = state.unifiedMessages.find((message) => message.id === unifiedId) ?? null;
      if (!item) {
        return null;
      }
      if (item.provider === 'gmail') {
        if (!item.threadId) {
          return null;
        }
        return {
          scope: 'unified',
          provider: 'gmail',
          accountId: item.accountId,
          threadId: item.threadId,
          selectionId: item.id,
          sourceUrl: item.sourceUrl,
          unread: item.unread,
          starred: item.starred,
          labelIds: [],
          sender: item.sender,
        };
      }
      return {
        scope: 'unified',
        provider: 'proton',
        accountId: item.accountId,
        threadId: null,
        selectionId: item.id,
        sourceUrl: item.sourceUrl,
        unread: item.unread,
        starred: false,
        labelIds: [],
        sender: item.sender,
      };
    }

    const threadId = element.dataset.threadId ?? null;
    if (threadId) {
      const currentAccount = getCurrentAccount();
      if (!currentAccount || currentAccount.provider !== 'gmail') {
        return null;
      }
      const thread = state.gmailThreads.find((item) => item.id === threadId) ?? null;
      if (!thread) {
        return null;
      }
      return {
        scope: 'gmail',
        provider: 'gmail',
        accountId: currentAccount.id,
        threadId,
        selectionId: threadId,
        sourceUrl: null,
        unread: thread.unread,
        starred: thread.starred,
        labelIds: thread.labelIds ?? [],
        sender: thread.sender,
      };
    }

    const protonId = element.dataset.protonId ?? null;
    if (protonId) {
      const protonMessage = state.protonMessages.find((item) => item.id === protonId) ?? null;
      if (!protonMessage) {
        return null;
      }
      return {
        scope: 'proton',
        provider: 'proton',
        accountId: protonMessage.accountId,
        threadId: null,
        selectionId: protonMessage.id,
        sourceUrl: protonMessage.sourceUrl ?? null,
        unread: protonMessage.unread,
        starred: false,
        labelIds: [],
        sender: protonMessage.sender,
      };
    }
    return null;
  };

  const clearLongPress = () => {
    if (longPressTimer !== null) {
      window.clearTimeout(longPressTimer);
      longPressTimer = null;
    }
    longPressTargetId = null;
    longPressStartedAt = 0;
  };

  const startLongPress = (threadId: string, event: MouseEvent | PointerEvent) => {
    if (!isMultiSelectAllowed() || state.multiSelect.enabled) {
      return false;
    }
    clearLongPress();
    longPressActivated = false;
    longPressTargetId = threadId;
    longPressStartedAt = Date.now();
    longPressStartX = event.clientX;
    longPressStartY = event.clientY;
    longPressTimer = window.setTimeout(() => {
      if (!longPressTargetId || !isMultiSelectAllowed()) {
        return;
      }
      longPressActivated = true;
      setMultiSelectEnabled(true, longPressTargetId);
      suppressClickUntil = Date.now() + 1000;
      clearLongPress();
    }, LONG_PRESS_MS);
    return true;
  };

  const commitLongPressIfElapsed = () => {
    if (!longPressTargetId || longPressActivated || state.multiSelect.enabled || !isMultiSelectAllowed()) {
      return;
    }
    if (Date.now() - longPressStartedAt >= LONG_PRESS_MS) {
      longPressActivated = true;
      setMultiSelectEnabled(true, longPressTargetId);
      suppressClickUntil = Date.now() + 1000;
    }
  };

  const getSelectedUnifiedMessage = () =>
    state.unifiedMessages.find((message) => message.id === state.selectedUnifiedMessageId) ?? null;

  const getSelectedProtonMessage = () =>
    state.protonMessages.find((message) => message.id === state.selectedProtonMessageId) ?? null;

  const createReaderSelectionFromUnified = (item: UnifiedMessageSummary): ReaderSelection => ({
    scope: 'unified',
    provider: item.provider,
    accountId: item.accountId,
    selectionId: item.id,
    threadId: item.threadId,
    subject: getDisplaySubject(item.subject, item.snippet, 'Conversation'),
    sender: getDisplaySender(item.sender, item.accountLabel),
    date: item.date,
    snippet: item.snippet,
    accountLabel: item.accountLabel,
    sourceUrl: item.sourceUrl,
  });

  const createReaderSelectionFromGmailThread = (
    accountId: string,
    accountLabel: string,
    thread: GmailThreadSummary,
  ): ReaderSelection => ({
    scope: 'account',
    provider: 'gmail',
    accountId,
    selectionId: thread.id,
    threadId: thread.id,
    subject: getDisplaySubject(thread.subject, thread.snippet, 'Conversation'),
    sender: getDisplaySender(thread.sender),
    date: thread.date,
    snippet: thread.snippet,
    accountLabel,
    sourceUrl: null,
  });

  const createReaderSelectionFromProton = (item: ProtonMailboxSummary): ReaderSelection => ({
    scope: 'account',
    provider: 'proton',
    accountId: item.accountId,
    selectionId: item.id,
    threadId: null,
    subject: getDisplaySubject(item.subject, item.snippet, 'Message'),
    sender: getDisplaySender(item.sender, item.accountLabel),
    date: item.date,
    snippet: item.snippet,
    accountLabel: item.accountLabel,
    sourceUrl: item.sourceUrl,
  });

  const matchesReaderSelection = (selection: ReaderSelection | null, next: ReaderSelection) =>
    Boolean(
      selection &&
      selection.scope === next.scope &&
      selection.provider === next.provider &&
      selection.accountId === next.accountId &&
      selection.selectionId === next.selectionId,
    );

  const syncSelectedReader = (next: ReaderSelection | null, force = false) => {
    if (!next) {
      if (force) {
        state.selectedReader = null;
      }
      return;
    }
    if (force || !matchesReaderSelection(state.selectedReader, next)) {
      state.selectedReader = next;
    }
  };

  const getCurrentThreadContext = () => {
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider === 'gmail' && state.selectedThreadId) {
      return {
        accountId: currentAccount.id,
        threadId: state.selectedThreadId,
      };
    }
    const unified = getSelectedUnifiedMessage();
    if (unified?.provider === 'gmail' && unified.threadId) {
      return {
        accountId: unified.accountId,
        threadId: unified.threadId,
      };
    }
    if (state.workspace?.scope === 'unified' && explicitGmailSelection?.scope === 'unified') {
      return {
        accountId: explicitGmailSelection.accountId,
        threadId: explicitGmailSelection.threadId,
      };
    }
    return null;
  };

  const getActiveRowSelector = () => {
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      return state.selectedUnifiedMessageId
        ? `[data-unified-id="${escapeAttribute(state.selectedUnifiedMessageId)}"]`
        : null;
    }
    if (currentAccount.provider === 'gmail') {
      return state.selectedThreadId ? `[data-thread-id="${escapeAttribute(state.selectedThreadId)}"]` : null;
    }
    return state.selectedProtonMessageId
      ? `[data-proton-id="${escapeAttribute(state.selectedProtonMessageId)}"]`
      : null;
  };

  const revealActiveRow = (focus = false) => {
    const selector = getActiveRowSelector();
    if (!selector) {
      return;
    }
    window.requestAnimationFrame(() => {
      const row = container.querySelector<HTMLElement>(selector);
      row?.scrollIntoView({
        block: 'nearest',
      });
      if (focus) {
        row?.focus({
          preventScroll: true,
        });
      }
    });
  };

  const getTargetElement = (target: EventTarget | null) => {
    if (target instanceof Element) {
      return target;
    }
    if (target instanceof Node) {
      return target.parentElement;
    }
    return null;
  };

  const getScrollRegionFromTarget = (target: EventTarget | null) => getTargetElement(target)?.closest<HTMLElement>('[data-scroll-region]') ?? null;

  const getScrollRegionFromPath = (event: Event) => {
    if (typeof event.composedPath !== 'function') {
      return null;
    }
    for (const candidate of event.composedPath()) {
      if (candidate instanceof HTMLElement && candidate.hasAttribute('data-scroll-region') && container.contains(candidate)) {
        return candidate;
      }
    }
    return null;
  };

  const getTrackedScrollRegion = () => {
    if (
      activeScrollRegion &&
      activeScrollRegion.isConnected &&
      container.contains(activeScrollRegion) &&
      activeScrollRegion.getClientRects().length > 0
    ) {
      return activeScrollRegion;
    }
    activeScrollRegion = null;
    return null;
  };

  const getScrollRegionFromEventTarget = (event: Event) => getScrollRegionFromPath(event) ?? getScrollRegionFromTarget(event.target);

  const getScrollRegionForEvent = (event: Event, explicitRegion: HTMLElement | null = null) => {
    if (explicitRegion && explicitRegion.isConnected && explicitRegion.getClientRects().length > 0) {
      return explicitRegion;
    }
    return getScrollRegionFromEventTarget(event) ?? getTrackedScrollRegion();
  };

  const trackScrollRegion = (event: Event) => {
    const region = getScrollRegionFromEventTarget(event);
    if (region) {
      activeScrollRegion = region;
      return;
    }
    getTrackedScrollRegion();
  };

  const applyWheelToRegion = (region: HTMLElement, deltaX: number, deltaY: number) => {
    const previousTop = region.scrollTop;
    const previousLeft = region.scrollLeft;
    region.scrollTop += deltaY;
    if (deltaX !== 0) {
      region.scrollLeft += deltaX;
    }
    return region.scrollTop !== previousTop || region.scrollLeft !== previousLeft;
  };

  const resolveExternalLink = (link: HTMLAnchorElement | HTMLAreaElement, doc: Document) => {
    const fallbackBaseUri = getMessageLinkFallbackBase(doc);
    const rawHref = (link.getAttribute('href') ?? '').trim();
    const computedHref = String(link.href ?? '').trim();
    if (computedHref) {
      const normalizedComputed = normalizeExternalHref(computedHref, doc, fallbackBaseUri);
      if (normalizedComputed) {
        return normalizedComputed;
      }
    }
    return normalizeExternalHref(rawHref, doc, fallbackBaseUri);
  };

  const openExternalFromReader = async (url: string) => {
    try {
      await window.protonCompanion.app.openExternal(url);
    } catch (error) {
      setStatus(String(error || 'Failed to open link in browser.'), 'danger');
    }
  };

  const isPlainPrimaryClick = (event: MouseEvent) =>
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

  const isExternalLinkClickEvent = (event: MouseEvent) => event.button === 0 || event.button === 1;

  const selectUnifiedMessage = (
    unifiedId: string | null,
    options: {
      notice?: string | null;
      scrollIntoView?: boolean;
      focusRow?: boolean;
      markAsReadOnView?: boolean;
      explicit?: boolean;
    } = {},
  ) => {
    clearBufferedReaderUpdates();
    state.selectedUnifiedMessageId = unifiedId;
    const selected = getSelectedUnifiedMessage();
    if (options.explicit && selected?.provider === 'gmail' && selected.threadId) {
      setExplicitGmailSelection('unified', selected.accountId, selected.threadId);
    } else if (options.explicit) {
      clearExplicitGmailSelection();
    }
    syncSelectedReader(selected ? createReaderSelectionFromUnified(selected) : null, true);
    const explicitSelection =
      selected?.provider === 'gmail' && selected.threadId
        ? hasExplicitGmailSelection('unified', selected.accountId, selected.threadId)
        : false;
    const shouldLoadThread = Boolean(
      explicitSelection &&
      selected?.provider === 'gmail' &&
      selected.threadId &&
      (state.selectedThread?.id !== selected.threadId || state.selectedThreadAccountId !== selected.accountId),
    );
    if (!explicitSelection) {
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
    } else if (shouldLoadThread) {
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
    }
    render();
    snapshotMailboxCache();
    if (options.scrollIntoView || options.focusRow) {
      revealActiveRow(Boolean(options.focusRow));
    }
    if (selected?.provider === 'gmail' && selected.threadId && explicitSelection) {
      void loadSelectedGmailThread(selected.accountId, selected.threadId, {
        notice: options.notice ?? null,
        markAsReadOnView: Boolean(options.markAsReadOnView),
      });
    }
  };

  const selectProtonMessage = (
    protonId: string | null,
    options: {
      scrollIntoView?: boolean;
      focusRow?: boolean;
    } = {},
  ) => {
    clearBufferedReaderUpdates();
    state.selectedProtonMessageId = protonId;
    const selected = getSelectedProtonMessage();
    syncSelectedReader(selected ? createReaderSelectionFromProton(selected) : null, true);
    render();
    snapshotMailboxCache();
    if (options.scrollIntoView || options.focusRow) {
      revealActiveRow(Boolean(options.focusRow));
    }
  };

  const selectGmailThread = (
    threadId: string | null,
    options: {
      notice?: string | null;
      scrollIntoView?: boolean;
      focusRow?: boolean;
      markAsReadOnView?: boolean;
      explicit?: boolean;
    } = {},
  ) => {
    clearBufferedReaderUpdates();
    state.selectedThreadId = threadId;
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider !== 'gmail' || !state.selectedThreadId) {
      if (options.explicit) {
        clearExplicitGmailSelection();
      }
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
      render();
      if (options.scrollIntoView || options.focusRow) {
        revealActiveRow(Boolean(options.focusRow));
      }
      return;
    }
    if (options.explicit) {
      setExplicitGmailSelection('gmail', currentAccount.id, state.selectedThreadId);
    }
    const explicitSelection = hasExplicitGmailSelection('gmail', currentAccount.id, state.selectedThreadId);
    const selectedSummary = state.gmailThreads.find((thread) => thread.id === state.selectedThreadId) ?? null;
    syncSelectedReader(
      selectedSummary ? createReaderSelectionFromGmailThread(currentAccount.id, currentAccount.label, selectedSummary) : null,
      true,
    );
    if (!explicitSelection || state.selectedThread?.id !== state.selectedThreadId || state.selectedThreadAccountId !== currentAccount.id) {
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
    }
    render();
    snapshotMailboxCache();
    if (options.scrollIntoView || options.focusRow) {
      revealActiveRow(Boolean(options.focusRow));
    }
    if (explicitSelection) {
      void loadSelectedGmailThread(currentAccount.id, state.selectedThreadId, {
        notice: options.notice ?? null,
        markAsReadOnView: Boolean(options.markAsReadOnView),
      });
    }
  };

  const clearActiveSelection = (options: { renderAfter?: boolean; snapshot?: boolean } = {}) => {
    const renderAfter = options.renderAfter ?? true;
    const shouldSnapshot = options.snapshot ?? true;
    let changed = false;
    if (state.workspace?.scope === 'unified') {
      if (state.selectedUnifiedMessageId !== null) {
        state.selectedUnifiedMessageId = null;
        changed = true;
      }
    } else if (state.workspace?.scope === 'gmail') {
      if (state.selectedThreadId !== null) {
        state.selectedThreadId = null;
        changed = true;
      }
    } else if (state.workspace?.scope === 'proton') {
      if (state.selectedProtonMessageId !== null) {
        state.selectedProtonMessageId = null;
        changed = true;
      }
    }
    if (state.selectedThread !== null || state.selectedThreadAccountId !== null || state.selectedReader !== null) {
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
      syncSelectedReader(null, true);
      changed = true;
    }
    if (state.multiSelect.enabled || state.multiSelect.selectedIds.size > 0) {
      state.multiSelect.enabled = false;
      state.multiSelect.selectedIds.clear();
      changed = true;
    }
    clearExplicitGmailSelection();
    if (!changed) {
      return;
    }
    clearBufferedReaderUpdates();
    if (shouldSnapshot) {
      snapshotMailboxCache();
    }
    if (renderAfter) {
      render();
    }
  };

  const moveSelectionBy = (delta: number) => {
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      if (state.unifiedMessages.length === 0) {
        return false;
      }
      const currentIndex = state.selectedUnifiedMessageId
        ? state.unifiedMessages.findIndex((item) => item.id === state.selectedUnifiedMessageId)
        : -1;
      const nextIndex =
        currentIndex === -1
          ? delta > 0
            ? 0
            : state.unifiedMessages.length - 1
          : Math.max(0, Math.min(state.unifiedMessages.length - 1, currentIndex + delta));
      const nextId = state.unifiedMessages[nextIndex]?.id ?? null;
      if (nextId === state.selectedUnifiedMessageId) {
        revealActiveRow(true);
        return true;
      }
      selectUnifiedMessage(nextId, {
        notice: null,
        scrollIntoView: true,
        focusRow: true,
        markAsReadOnView: true,
        explicit: true,
      });
      return true;
    }
    if (currentAccount.provider === 'gmail') {
      if (state.gmailThreads.length === 0) {
        return false;
      }
      const currentIndex = state.selectedThreadId
        ? state.gmailThreads.findIndex((thread) => thread.id === state.selectedThreadId)
        : -1;
      const nextIndex =
        currentIndex === -1
          ? delta > 0
            ? 0
            : state.gmailThreads.length - 1
          : Math.max(0, Math.min(state.gmailThreads.length - 1, currentIndex + delta));
      const nextId = state.gmailThreads[nextIndex]?.id ?? null;
      if (nextId === state.selectedThreadId) {
        revealActiveRow(true);
        return true;
      }
      selectGmailThread(nextId, {
        notice: null,
        scrollIntoView: true,
        focusRow: true,
        markAsReadOnView: true,
        explicit: true,
      });
      return true;
    }
    if (state.protonMessages.length === 0) {
      return false;
    }
    const currentIndex = state.selectedProtonMessageId
      ? state.protonMessages.findIndex((item) => item.id === state.selectedProtonMessageId)
      : -1;
    const nextIndex =
      currentIndex === -1
        ? delta > 0
          ? 0
          : state.protonMessages.length - 1
        : Math.max(0, Math.min(state.protonMessages.length - 1, currentIndex + delta));
    const nextId = state.protonMessages[nextIndex]?.id ?? null;
    if (nextId === state.selectedProtonMessageId) {
      revealActiveRow(true);
      return true;
    }
    selectProtonMessage(nextId, {
      scrollIntoView: true,
      focusRow: true,
    });
    return true;
  };

  const isTypingTarget = (target: EventTarget | null) => {
    const element = getTargetElement(target);
    if (!element) {
      return false;
    }
    return Boolean(
      element.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]') ||
      (element instanceof HTMLElement && element.isContentEditable) ||
      element.closest('.ws-compose-panel[data-open="true"]'),
    );
  };

  const handleWorkspaceKeydown = (event: KeyboardEvent) => {
    const target = event.target;
    if (handleReaderCopyShortcut(event)) {
      return;
    }
    if (event.key === 'Escape' && state.customDomainIconCrop?.open) {
      closeCustomDomainIconCrop(true);
      event.preventDefault();
      return;
    }
    if (state.customDomainIconCrop?.open) {
      return;
    }
    if (event.key === 'Escape' && (state.utilityMenuOpen || state.readerMenuOpen || state.contextMenu.open)) {
      closeInlineMenus();
      render();
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter' && target instanceof HTMLInputElement && target.dataset.role === 'search') {
      event.preventDefault();
      state.searchQuery = target.value;
      runSearch();
      return;
    }
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTypingTarget(target) ||
      state.manageOpen ||
      state.pickerOpen
    ) {
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        if (moveSelectionBy(1)) {
          event.preventDefault();
        }
        return;
      case 'ArrowUp':
        if (moveSelectionBy(-1)) {
          event.preventDefault();
        }
        return;
      case 'Delete':
        if (!state.busyAction && !state.loadingThread && getCurrentThreadContext() && !isTrashMailboxView()) {
          event.preventDefault();
          void runGmailThreadAction('trash');
        }
        return;
      default:
        return;
    }
  };

  const isOverlayScrollRegion = (region: HTMLElement) => {
    const value = region.dataset.scrollRegion;
    return value === 'picker' || value === 'manage';
  };

  const handleWorkspaceWheel = (event: WheelEvent, explicitRegion: HTMLElement | null = null) => {
    if (event.defaultPrevented) {
      return;
    }
    const region = getScrollRegionForEvent(event, explicitRegion);
    if (!region) {
      return;
    }
    if (region.scrollHeight <= region.clientHeight && region.scrollWidth <= region.clientWidth) {
      if (isOverlayScrollRegion(region)) {
        event.preventDefault();
        markInteraction();
      }
      return;
    }
    const didScroll = applyWheelToRegion(region, event.deltaX, event.deltaY);
    if (didScroll || isOverlayScrollRegion(region)) {
      event.preventDefault();
      markInteraction();
    }
  };

  const resolveComposeAccountId = () => {
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider === 'gmail') {
      return currentAccount.id;
    }
    const gmailAccounts = getGmailAccounts();
    return gmailAccounts.length === 1 ? gmailAccounts[0]?.id ?? null : null;
  };

  const getInitials = (value: string) =>
    value
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((segment) => segment[0]?.toUpperCase() ?? '')
      .join('') || '?';

  const AVATAR_ART_VARIANTS = 6;
  const getAvatarArtSeed = (
    provider: string,
    label?: string | null,
    email?: string | null,
    id?: string | null,
  ) => {
    const raw = email || label || id || provider;
    return `${provider}:${String(raw || provider).trim().toLowerCase()}`;
  };
  const getAvatarArtIndex = (seed: string) => {
    const normalized = String(seed || '').trim().toLowerCase();
    let hash = 0;
    for (let i = 0; i < normalized.length; i += 1) {
      hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
    }
    return String((hash % AVATAR_ART_VARIANTS) + 1);
  };

  const extractEmailAddress = (value: string) => {
    const match = String(value).match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    return match?.[0]?.toLowerCase() ?? null;
  };

  const extractDomainFromSender = (value: string | null | undefined) => {
    const normalized = String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!normalized) {
      return null;
    }
    const email = extractEmailAddress(normalized);
    if (email) {
      const candidate = email.split('@')[1] ?? '';
      return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(candidate) ? candidate : null;
    }
    const domainMatch = normalized.match(/(?:^|[\s(<["'])@?([a-z0-9.-]+\.[a-z]{2,})(?=$|[\s)>,"';:!?])/i);
    const candidate = domainMatch?.[1]?.replace(/^\.+|\.+$/g, '') ?? '';
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(candidate) ? candidate : null;
  };

  const senderMatchesDomain = (sender: string | null | undefined, domain: string) => {
    const normalizedDomain = String(domain ?? '').trim().toLowerCase();
    if (!normalizedDomain) {
      return false;
    }
    const senderDomain = extractDomainFromSender(sender);
    if (!senderDomain) {
      return false;
    }
    return senderDomain === normalizedDomain || senderDomain.endsWith(`.${normalizedDomain}`);
  };

  const applyCustomDomainIconToVisibleState = (domain: string, logoUrl: string | null) => {
    state.gmailThreads = state.gmailThreads.map((thread) =>
      senderMatchesDomain(thread.sender, domain)
        ? {
            ...thread,
            senderLogoUrl: logoUrl,
          }
        : thread,
    );
    state.unifiedMessages = state.unifiedMessages.map((item) =>
      senderMatchesDomain(item.sender, domain)
        ? {
            ...item,
            senderLogoUrl: logoUrl,
          }
        : item,
    );
    state.protonMessages = state.protonMessages.map((item) =>
      senderMatchesDomain(item.sender, domain)
        ? {
            ...item,
            senderLogoUrl: logoUrl,
          }
        : item,
    );
    if (state.selectedThread) {
      state.selectedThread = {
        ...state.selectedThread,
        messages: state.selectedThread.messages.map((message) =>
          senderMatchesDomain(message.from, domain)
            ? {
                ...message,
                senderLogoUrl: logoUrl,
              }
            : message,
        ),
      };
    }
  };

  const getMailboxIdentity = (value: string | null | undefined, fallback = 'Unknown sender') => {
    const normalized = normalizeMailboxText(value);
    const email = extractEmailAddress(normalized ?? '');
    return {
      displayName: getDisplaySender(normalized ?? value, fallback),
      email,
    };
  };

  const normalizeMailboxText = (value: string | null | undefined) => String(value ?? '').replace(/\s+/g, ' ').trim();

  const isPlaceholderSubject = (value: string | null | undefined) => /^\(?\s*no subject\s*\)?$/i.test(normalizeMailboxText(value));

  const getDisplaySender = (value: string | null | undefined, fallback = 'Unknown sender') => {
    const normalized = normalizeMailboxText(value);
    if (!normalized) {
      return fallback;
    }
    if (normalized.startsWith('<') && normalized.endsWith('>')) {
      return normalized.slice(1, -1).trim() || fallback;
    }
    const namedMatch = normalized.match(/^(.*?)\s*<[^>]+>\s*$/);
    if (namedMatch?.[1]) {
      const displayName = namedMatch[1].replace(/^"(.+)"$/, '$1').trim();
      if (displayName) {
        return displayName;
      }
    }
    return normalized;
  };

  const getDisplaySubject = (subject: string | null | undefined, snippet: string | null | undefined, fallback = 'Message') => {
    const normalizedSubject = normalizeMailboxText(subject);
    if (normalizedSubject && !isPlaceholderSubject(normalizedSubject)) {
      return normalizedSubject;
    }
    const normalizedSnippet = normalizeMailboxText(snippet);
    return normalizedSnippet || fallback;
  };

  const getDisplaySnippet = (
    subject: string | null | undefined,
    snippet: string | null | undefined,
    fallback = '',
  ) => {
    const normalizedSnippet = normalizeMailboxText(snippet);
    if (!normalizedSnippet) {
      return fallback;
    }
    return getDisplaySubject(subject, snippet, '') === normalizedSnippet ? '' : normalizedSnippet;
  };

  const truncateListCopy = (value: string, maxChars: number) => {
    const normalized = normalizeMailboxText(value);
    if (!normalized || normalized.length <= maxChars) {
      return normalized;
    }
    return `${normalized.slice(0, maxChars).trimEnd()}...`;
  };

  const truncateAccountTitle = (value: string, maxChars: number) => {
    const normalized = normalizeMailboxText(value);
    if (!normalized || normalized.length <= maxChars) {
      return normalized;
    }
    const email = extractEmailAddress(normalized);
    if (email && normalized.toLowerCase() === email && maxChars > 18) {
      const atIndex = email.indexOf('@');
      if (atIndex > 1) {
        const suffixLength = Math.min(Math.max(8, Math.floor(maxChars * 0.35)), email.length - atIndex + 2);
        const prefixLength = Math.max(6, maxChars - 3 - suffixLength);
        return `${email.slice(0, prefixLength)}...${email.slice(email.length - suffixLength)}`;
      }
    }
    return `${normalized.slice(0, maxChars - 3).trimEnd()}...`;
  };

  const getSenderAvatarSources = (
    _provider: 'gmail' | 'proton',
    _sender: string | null | undefined,
    logoUrl: string | null | undefined,
  ) => {
    const sources: string[] = [];
    const normalizedLogoUrl = typeof logoUrl === 'string' ? logoUrl.trim() : '';
    if (normalizedLogoUrl) {
      sources.push(normalizedLogoUrl);
    }
    return [...new Set(sources)];
  };

  const getKnownGmailSenderLogoUrl = (sender: string | null | undefined) => {
    const domain = extractDomainFromSender(sender);
    if (!domain) {
      return null;
    }
    const matchThread = state.gmailThreads.find(
      (thread) => extractDomainFromSender(thread.sender) === domain && Boolean(thread.senderLogoUrl),
    );
    if (matchThread?.senderLogoUrl) {
      return matchThread.senderLogoUrl;
    }
    const matchUnified = state.unifiedMessages.find(
      (item) =>
        item.provider === 'gmail' && extractDomainFromSender(item.sender) === domain && Boolean(item.senderLogoUrl),
    );
    return matchUnified?.senderLogoUrl ?? null;
  };

  const formatAccountSubline = (account: AccountSummary) =>
    account.email || (account.provider === 'gmail' ? 'Connected Gmail' : 'Proton session');

  const getProviderLabel = (provider: AccountSummary['provider']) => (provider === 'gmail' ? 'Gmail' : 'Proton');

  const clampCount = (count: number) => (count > 99 ? '99+' : String(count));

  const getBuildLabel = () => `Build ${state.runtime?.appVersion ?? 'dev'}`;

  const getGmailAccountNumber = (accountId: string | null | undefined) => {
    const index = getGmailAccounts().findIndex((account) => account.id === accountId);
    return index >= 0 ? index + 1 : null;
  };

  const getWorkspaceAccountLabel = (accountId: string | null | undefined) => {
    const accountNumber = getGmailAccountNumber(accountId);
    return accountNumber ? `Account ${accountNumber}` : 'Gmail Account';
  };

  const getAccountIdentityTitle = (account: AccountSummary | null | undefined) => {
    if (!account) {
      return '';
    }
    const label = normalizeMailboxText(account.label);
    const email = normalizeMailboxText(account.email);
    if (account.provider === 'gmail') {
      if (label && email && label.toLowerCase() === email.toLowerCase()) {
        return email;
      }
      return label || email || getWorkspaceAccountLabel(account.id);
    }
    return label || email || 'Proton Mail';
  };

  const formatConnectedAccountCount = () => {
    const count = getGmailAccounts().length;
    return `${count} ${count === 1 ? 'account' : 'accounts'} connected`;
  };

  const getUnreadTotal = () =>
    getGmailAccounts().reduce((total, account) => total + Math.max(0, account.unreadCount), 0);

  const getProtonUnreadTotal = () =>
    getProtonAccounts().reduce((total, account) => total + Math.max(0, account.unreadCount), 0);

  const getTotalAccountUnread = () =>
    state.accounts.reduce((total, account) => total + Math.max(0, account.unreadCount), 0);

  const getWorkspaceSwitcherAccounts = () => state.accounts.filter((account) => account.provider === 'gmail');

  const getOAuthSourceCopy = () => {
    const source = state.runtime?.providerHealth.gmail.oauthSource;
    switch (source) {
      case 'user':
        return 'saved OAuth client';
      case 'bundled':
        return 'bundled OAuth client';
      case 'env':
        return 'environment OAuth client';
      default:
        return 'OAuth client';
    }
  };

  const getWorkspaceTriggerTitle = (currentScope: WorkspaceMailboxState['scope'], currentAccount: AccountSummary | null) =>
    currentScope === 'unified' ? 'All Gmail Accounts' : getAccountIdentityTitle(currentAccount) || getWorkspaceAccountLabel(currentAccount?.id);

  const getWorkspaceTriggerInitials = (currentScope: WorkspaceMailboxState['scope'], currentAccount: AccountSummary | null) =>
    currentScope === 'unified' ? 'AG' : getInitials(currentAccount?.label ?? 'Gmail');

  const getWorkspaceTriggerProvider = (currentScope: WorkspaceMailboxState['scope'], currentAccount: AccountSummary | null) =>
    currentScope === 'unified' ? 'gmail' : currentAccount?.provider ?? 'gmail';

  const getRelevantGmailAccounts = () => {
    if (state.workspace?.scope === 'gmail' && state.workspace.accountId) {
      const account = getAccountById(state.workspace.accountId);
      return account?.provider === 'gmail' ? [account] : [];
    }
    return getGmailAccounts();
  };

  const getLockedReaderThreadContext = () => {
    const thread = state.selectedThread;
    if (!thread || !state.selectedThreadAccountId) {
      return null;
    }
    const currentContext = getCurrentThreadContext();
    if (!currentContext) {
      return null;
    }
    if (currentContext.accountId !== state.selectedThreadAccountId || currentContext.threadId !== thread.id) {
      return null;
    }
    return currentContext;
  };

  const getUnifiedMailboxSignature = (items: UnifiedMessageSummary[]) =>
    items
      .map(
        (item) =>
          `${item.id}:${item.unread ? 'u' : 'r'}:${item.starred ? 's' : 'n'}:${item.threadId ?? ''}:${item.date ?? ''}`,
      )
      .join('|');

  const getGmailMailboxSignature = (items: GmailThreadSummary[]) =>
    items
      .map(
        (item) =>
          `${item.id}:${item.unread ? 'u' : 'r'}:${item.starred ? 's' : 'n'}:${item.messageCount ?? 0}:${item.date ?? ''}`,
      )
      .join('|');

  const getNearestVisibleId = <T extends { id: string }>(previousItems: T[], nextItems: T[], previousId: string | null) => {
    if (nextItems.length === 0) {
      return null;
    }
    if (!previousId) {
      return nextItems[0]?.id ?? null;
    }
    const previousIndex = previousItems.findIndex((item) => item.id === previousId);
    if (previousIndex === -1) {
      return nextItems[0]?.id ?? null;
    }
    return nextItems[Math.min(previousIndex, nextItems.length - 1)]?.id ?? null;
  };

  const getAccountHealthModel = (account: AccountSummary): { tone: SyncClusterTone; label: string; detail: string } => {
    if (account.provider === 'gmail') {
      if (account.syncState === 'syncing') {
        return {
          tone: 'syncing',
          label: 'Syncing',
          detail: 'Checking Gmail for new mail',
        };
      }
      if (account.status === 'reauth_required') {
        return {
          tone: 'warn',
          label: 'Reconnect',
          detail: 'Permissions need to be refreshed',
        };
      }
      if (account.status === 'error' || account.syncState === 'error') {
        return {
          tone: 'danger',
          label: 'Attention',
          detail: normalizeMailboxText(account.lastSyncError) || 'Gmail sync failed',
        };
      }
      return {
        tone: 'good',
        label: 'Live',
        detail: 'Background sync is healthy',
      };
    }
    if (account.status === 'error') {
      return {
        tone: 'danger',
        label: 'Attention',
        detail: normalizeMailboxText(account.lastSyncError) || 'Desktop session needs review',
      };
    }
    return {
      tone: 'good',
      label: 'Ready',
      detail: 'Desktop session is linked',
    };
  };

  const renderAccountHealthPill = (account: AccountSummary, testId: string | null = null) => {
    const model = getAccountHealthModel(account);
    return `<span class="ws-account-health-pill" data-tone="${model.tone}" ${testId ? `data-testid="${testId}"` : ''}>${escapeHtml(model.label)}</span>`;
  };

  const getWorkspaceHealthPillModel = () => {
    const gmailAccounts = getGmailAccounts();
    if (gmailAccounts.some((account) => account.syncState === 'syncing')) {
      return { tone: 'syncing' as const, label: 'Syncing' };
    }
    if (gmailAccounts.some((account) => account.status === 'reauth_required')) {
      return { tone: 'warn' as const, label: 'Reconnect' };
    }
    if (gmailAccounts.some((account) => account.status === 'error' || account.syncState === 'error')) {
      return { tone: 'danger' as const, label: 'Attention' };
    }
    return { tone: 'good' as const, label: 'Live' };
  };

  const getSwitcherAccountMeta = (account: AccountSummary) => {
    const providerCopy = getProviderLabel(account.provider);
    return account.email ? `${providerCopy} | ${account.email}` : `${providerCopy} | ${formatAccountSubline(account)}`;
  };
  const getRenderableAccountsKey = (accounts: AccountSummary[]) =>
    JSON.stringify(
      accounts.map((account) => ({
        id: account.id,
        provider: account.provider,
        label: account.label,
        email: account.email,
        status: account.status,
        unreadCount: account.unreadCount,
        syncState: account.syncState,
        lastSyncError: account.lastSyncError,
      })),
    );

  const markInteraction = () => {
    lastInteractionAt = Date.now();
  };

  const isSelectionInside = (selection: Selection, root: HTMLElement) => {
    const anchor = selection.anchorNode;
    const focus = selection.focusNode;
    return (anchor instanceof Node && root.contains(anchor)) || (focus instanceof Node && root.contains(focus));
  };

  const hasActiveReaderSelection = () => {
    const nodes = ensureShellNodes();
    const selection = window.getSelection();
    if (
      selection &&
      selection.rangeCount > 0 &&
      !selection.isCollapsed &&
      isSelectionInside(selection, nodes.readerBody)
    ) {
      return true;
    }
    const frames = nodes.readerBody.querySelectorAll<HTMLIFrameElement>('.ws-message-html');
    for (const frame of Array.from(frames)) {
      try {
        const frameSelection = frame.contentWindow?.getSelection();
        if (frameSelection && frameSelection.rangeCount > 0 && !frameSelection.isCollapsed) {
          return true;
        }
      } catch {
        // Ignore iframe selection access failures.
      }
    }
    return false;
  };

  const getSelectionText = (selection: Selection | null | undefined) => {
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      return '';
    }
    return selection.toString();
  };

  const getReaderSelectionText = (preferredDocument?: Document) => {
    if (preferredDocument) {
      const preferredText = getSelectionText(preferredDocument.defaultView?.getSelection());
      if (preferredText) {
        lastReaderSelectionText = preferredText;
        return preferredText;
      }
    }

    const nodes = ensureShellNodes();
    const rootSelection = window.getSelection();
    if (
      rootSelection &&
      rootSelection.rangeCount > 0 &&
      !rootSelection.isCollapsed &&
      isSelectionInside(rootSelection, nodes.readerBody)
    ) {
      const rootText = rootSelection.toString();
      if (rootText) {
        lastReaderSelectionText = rootText;
        return rootText;
      }
    }

    const frames = nodes.readerBody.querySelectorAll<HTMLIFrameElement>('.ws-message-html');
    for (const frame of Array.from(frames)) {
      try {
        const frameText = getSelectionText(frame.contentWindow?.getSelection());
        if (frameText) {
          lastReaderSelectionText = frameText;
          return frameText;
        }
      } catch {
        // Ignore iframe selection access failures.
      }
    }
    return lastReaderSelectionText;
  };

  const copyTextToClipboard = async (text: string) => {
    if (!text) {
      return false;
    }
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback.
      }
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      textarea.style.top = '0';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      return copied;
    } catch {
      return false;
    }
  };

  const isCopyShortcut = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    return key === 'c' && (event.ctrlKey || event.metaKey) && !event.altKey;
  };

  const handleReaderCopyShortcut = (event: KeyboardEvent, preferredDocument?: Document) => {
    if (event.defaultPrevented || !isCopyShortcut(event) || isTypingTarget(event.target)) {
      return false;
    }
    const selectionText = getReaderSelectionText(preferredDocument);
    if (!selectionText) {
      return false;
    }
    event.preventDefault();
    void copyTextToClipboard(selectionText);
    return true;
  };

  const getFocusableSelector = (element: Element | null) => {
    if (!(element instanceof HTMLElement) || !container.contains(element)) {
      return null;
    }
    const role = element.getAttribute('data-role');
    if (role) {
      return `[data-role="${escapeAttribute(role)}"]`;
    }
    const renameInput = element.getAttribute('data-rename-input');
    if (renameInput) {
      return `[data-rename-input="${escapeAttribute(renameInput)}"]`;
    }
    const unifiedId = element.getAttribute('data-unified-id');
    if (unifiedId) {
      return `[data-unified-id="${escapeAttribute(unifiedId)}"]`;
    }
    const threadId = element.getAttribute('data-thread-id');
    if (threadId) {
      return `[data-thread-id="${escapeAttribute(threadId)}"]`;
    }
    const protonId = element.getAttribute('data-proton-id');
    if (protonId) {
      return `[data-proton-id="${escapeAttribute(protonId)}"]`;
    }
    return null;
  };

  const captureRenderSnapshot = (): RenderSnapshot => {
    const activeElement = document.activeElement;
    const inputLike =
      activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement ? activeElement : null;
    return {
      sidebarScrollTop: container.querySelector<HTMLElement>('.ws-sidebar-body')?.scrollTop ?? 0,
      listScrollTop: container.querySelector<HTMLElement>('.ws-thread-list')?.scrollTop ?? 0,
      readerScrollTop: container.querySelector<HTMLElement>('.ws-reader-body')?.scrollTop ?? 0,
      focusSelector: getFocusableSelector(activeElement),
      selectionStart: inputLike?.selectionStart ?? null,
      selectionEnd: inputLike?.selectionEnd ?? null,
    };
  };

  const restoreRenderSnapshot = (snapshot: RenderSnapshot) => {
    const sidebar = container.querySelector<HTMLElement>('.ws-sidebar-body');
    const list = container.querySelector<HTMLElement>('.ws-thread-list');
    const reader = container.querySelector<HTMLElement>('.ws-reader-body');
    if (sidebar) {
      sidebar.scrollTop = snapshot.sidebarScrollTop;
    }
    if (list) {
      list.scrollTop = snapshot.listScrollTop;
    }
    if (reader) {
      reader.scrollTop = snapshot.readerScrollTop;
    }
    if (snapshot.focusSelector) {
      const nextFocus = container.querySelector<HTMLElement>(snapshot.focusSelector);
      if (nextFocus) {
        nextFocus.focus({ preventScroll: true });
        if (
          (nextFocus instanceof HTMLInputElement || nextFocus instanceof HTMLTextAreaElement) &&
          snapshot.selectionStart !== null &&
          snapshot.selectionEnd !== null
        ) {
          nextFocus.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
        }
      }
    }
  };

  const formatUpdatedCopy = () => {
    const timestamp = state.workspace?.lastUpdatedAt ?? null;
    if (!timestamp) {
      return 'Ready';
    }
    const diff = Math.max(0, Date.now() - new Date(timestamp).getTime());
    if (diff < 60_000) {
      return 'Updated just now';
    }
    const HOUR_MS = 60 * 60_000;
    const DAY_MS = 24 * HOUR_MS;
    if (diff < HOUR_MS) {
      const minutes = Math.max(1, Math.floor(diff / 60_000));
      return `Updated ${minutes}m ago`;
    }
    if (diff < DAY_MS) {
      const hours = Math.max(1, Math.floor(diff / HOUR_MS));
      return `Updated ${hours}h ago`;
    }
    const days = Math.max(1, Math.floor(diff / DAY_MS));
    return `Updated ${days}d ago`;
  };

  const getSyncClusterModel = (updatedCopy: string) => {
    const gmailAccounts = getRelevantGmailAccounts();
    const syncingCount = gmailAccounts.filter((account) => account.syncState === 'syncing').length;
    const reconnectAccount = gmailAccounts.find((account) => account.status === 'reauth_required');
    const errorAccount =
      gmailAccounts.find((account) => account.status === 'error' || account.syncState === 'error') ?? null;
    const latestError =
      reconnectAccount?.lastSyncError ??
      errorAccount?.lastSyncError ??
      state.runtime?.providerHealth.gmail.lastSyncError ??
      null;
    const recentManualUpdate =
      state.lastManualRefreshAt !== null && Date.now() - state.lastManualRefreshAt < 20_000;
    const bufferedUpdateCopy =
      state.readerBufferedUpdateCount > 0
        ? `${state.readerBufferedUpdateCount} list update${state.readerBufferedUpdateCount === 1 ? '' : 's'} held while you read`
        : null;
    const accountScopeCopy =
      state.workspace?.scope === 'gmail'
        ? gmailAccounts[0]?.email ?? gmailAccounts[0]?.label ?? 'Focused Gmail account'
        : `${gmailAccounts.length} Gmail account${gmailAccounts.length === 1 ? '' : 's'} in workspace`;

    if (state.runtime?.online === false) {
      return {
        tone: 'warn' as const,
        title: 'Offline',
        detail: bufferedUpdateCopy ?? 'Updates will resume when the connection returns',
        chips: [updatedCopy],
      };
    }
    if (state.mailboxRefreshing || syncingCount > 0) {
      return {
        tone: 'syncing' as const,
        title:
          state.lastMailboxUpdateReason === 'manual' || state.mailboxRefreshing
            ? 'Refreshing mailbox'
            : syncingCount > 1
              ? `Syncing ${syncingCount} Gmail accounts`
              : 'Syncing Gmail',
        detail: bufferedUpdateCopy ?? 'Background updates are being applied without leaving your reader',
        chips: [updatedCopy, accountScopeCopy],
      };
    }
    if (reconnectAccount) {
      return {
        tone: 'warn' as const,
        title: 'Reconnect Gmail',
        detail: normalizeMailboxText(latestError) || `${reconnectAccount.label} needs a new Google sign-in`,
        chips: [updatedCopy],
      };
    }
    if (errorAccount || latestError) {
      return {
        tone: 'danger' as const,
        title: 'Sync needs attention',
        detail: normalizeMailboxText(latestError) || 'A Gmail account failed to refresh',
        chips: [updatedCopy],
      };
    }
    if (recentManualUpdate) {
      return {
        tone: 'good' as const,
        title: 'Refresh complete',
        detail: bufferedUpdateCopy ?? accountScopeCopy,
        chips: [updatedCopy],
      };
    }
    if (bufferedUpdateCopy) {
      return {
        tone: 'good' as const,
        title: 'New activity waiting',
        detail: bufferedUpdateCopy,
        chips: [updatedCopy, accountScopeCopy],
      };
    }
    return {
      tone: 'idle' as const,
      title: updatedCopy,
      detail: accountScopeCopy,
      chips: [],
    };
  };

  const renderSyncCluster = (updatedCopy: string) => {
    const model = getSyncClusterModel(updatedCopy);
    return `
      <div class="ws-sync-cluster" data-testid="workspace-sync-cluster" data-state="${model.tone}">
        <span class="ws-sync-cluster-copy">
          <span class="ws-sync-cluster-title">${escapeHtml(model.title)}</span>
          <span class="ws-sync-cluster-detail">${escapeHtml(model.detail)}</span>
        </span>
        ${
          model.chips.length > 0
            ? `<span class="ws-sync-cluster-chips">${model.chips
                .map((chip) => `<span class="ws-sync-chip">${escapeHtml(chip)}</span>`)
                .join('')}</span>`
            : ''
        }
      </div>
    `;
  };

  const parseThreadDate = (value: string | null) => {
    if (!value) {
      return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      const fromNumeric = new Date(trimmed.length <= 10 ? numeric * 1000 : numeric);
      if (!Number.isNaN(fromNumeric.getTime())) {
        return fromNumeric;
      }
    }
    const normalized = trimmed.replace(/\.(\d{3})\d+Z$/i, '.$1Z');
    const parsed = new Date(normalized);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
    return null;
  };

  const formatCompactThreadDate = (value: string | null) => {
    const date = parseThreadDate(value);
    if (!date) {
      return '';
    }
    const timestamp = date.getTime();
    if (Number.isNaN(timestamp)) {
      return '';
    }
    const diff = Math.max(0, Date.now() - timestamp);
    const HOUR_MS = 60 * 60_000;
    const DAY_MS = 24 * HOUR_MS;
    const RELATIVE_DAY_LIMIT_MS = 8 * DAY_MS;
    if (diff < HOUR_MS) {
      return `${Math.max(1, Math.floor(diff / 60_000))}m`;
    }
    if (diff < 24 * 60 * 60_000) {
      return `${Math.max(1, Math.floor(diff / HOUR_MS))}h`;
    }
    if (diff < RELATIVE_DAY_LIMIT_MS) {
      return `${Math.max(1, Math.floor(diff / DAY_MS))}d`;
    }
    return `${Math.max(1, Math.floor(diff / DAY_MS))}d`;
  };

  const formatExpandedMessageDate = (value: string | null) => {
    const date = parseThreadDate(value);
    if (!date) {
      return '';
    }
    const day = date.toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const time = date.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    return `${day} at ${time}`;
  };

  const isTrashMailboxView = () => state.selectedLabelId === 'TRASH';

  const getThreadActionStatusLabel = (action: GmailThreadAction) => {
    switch (action) {
      case 'archive':
        return 'Thread archived';
      case 'delete':
        return 'Thread permanently deleted';
      case 'move-inbox':
        return 'Thread moved to Inbox';
      case 'spam':
        return 'Thread marked as spam';
      case 'trash':
        return 'Thread moved to Trash';
      case 'untrash':
        return 'Thread restored from Trash';
      default:
        return `Thread updated: ${action}`;
    }
  };

  const buildThreadQuery = () => buildGmailQueryForFolder(state.selectedLabelId as WorkspaceFolderId, state.searchQuery);

  const readFileAsBase64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
      reader.onload = () => {
        const result = String(reader.result ?? '');
        resolve(result.includes(',') ? result.split(',')[1] ?? '' : '');
      };
      reader.readAsDataURL(file);
    });

  const readFileAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
      reader.onload = () => {
        const result = String(reader.result ?? '');
        if (!result.startsWith('data:image/')) {
          reject(new Error('Selected file is not a supported image.'));
          return;
        }
        resolve(result);
      };
      reader.readAsDataURL(file);
    });

  const loadImageFromDataUrl = (dataUrl: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to load selected image.'));
      image.src = dataUrl;
    });

  const clampCustomCropAxis = (value: number) => Math.max(-1, Math.min(1, value));

  const getCustomCropMetrics = (crop: CustomDomainIconCropState, viewportSize: number) => {
    const sourceWidth = Math.max(1, crop.sourceWidth);
    const sourceHeight = Math.max(1, crop.sourceHeight);
    const fitScale = Math.max(viewportSize / sourceWidth, viewportSize / sourceHeight);
    const zoom = Math.max(1, crop.zoom);
    const scale = fitScale * zoom;
    const drawWidth = sourceWidth * scale;
    const drawHeight = sourceHeight * scale;
    const maxOffsetX = Math.max(0, (drawWidth - viewportSize) / 2);
    const maxOffsetY = Math.max(0, (drawHeight - viewportSize) / 2);
    const offsetX = clampCustomCropAxis(crop.offsetX) * maxOffsetX;
    const offsetY = clampCustomCropAxis(crop.offsetY) * maxOffsetY;
    return {
      drawWidth,
      drawHeight,
      maxOffsetX,
      maxOffsetY,
      drawX: (viewportSize - drawWidth) / 2 + offsetX,
      drawY: (viewportSize - drawHeight) / 2 + offsetY,
    };
  };

  const applyCustomCropDragDelta = (crop: CustomDomainIconCropState, deltaX: number, deltaY: number, viewportSize: number) => {
    const metrics = getCustomCropMetrics(crop, viewportSize);
    if (metrics.maxOffsetX > 0) {
      const nextOffsetX = clampCustomCropAxis((crop.offsetX * metrics.maxOffsetX + deltaX) / metrics.maxOffsetX);
      crop.offsetX = Number.isFinite(nextOffsetX) ? nextOffsetX : 0;
    } else {
      crop.offsetX = 0;
    }
    if (metrics.maxOffsetY > 0) {
      const nextOffsetY = clampCustomCropAxis((crop.offsetY * metrics.maxOffsetY + deltaY) / metrics.maxOffsetY);
      crop.offsetY = Number.isFinite(nextOffsetY) ? nextOffsetY : 0;
    } else {
      crop.offsetY = 0;
    }
  };

  const parseAddressField = (value: string) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

  const applyPrefixToLines = (value: string, prefix: string) =>
    value
      .split(/\r\n|\r|\n/g)
      .map((line) => `${prefix}${line}`)
      .join('\n');

  const applyNumberedPrefixToLines = (value: string) =>
    value
      .split(/\r\n|\r|\n/g)
      .map((line, index) => `${index + 1}. ${line}`)
      .join('\n');

  const renderComposeInlineMarkdown = (value: string) => {
    let html = escapeHtml(value);
    html = html.replace(
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/gi,
      (_match, label: string, url: string) =>
        `<a href="${escapeAttribute(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`,
    );
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*(?=[^*]|$)/g, '$1<em>$2</em>');
    html = html.replace(/__([^_\n]+)__/g, '<u>$1</u>');
    html = html.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
    return html;
  };

  const formatComposeBodyHtml = (value: string) => {
    const normalized = (value ?? '').replace(/\r\n|\r/g, '\n');
    if (!normalized.trim()) {
      return '';
    }
    const lines = normalized.split('\n');
    const blocks: string[] = [];
    let index = 0;
    while (index < lines.length) {
      const line = lines[index] ?? '';
      if (!line.trim()) {
        blocks.push('<div><br></div>');
        index += 1;
        continue;
      }
      if (/^\s*-\s+/.test(line)) {
        const items: string[] = [];
        while (index < lines.length && /^\s*-\s+/.test(lines[index] ?? '')) {
          const item = (lines[index] ?? '').replace(/^\s*-\s+/, '');
          items.push(`<li>${renderComposeInlineMarkdown(item)}</li>`);
          index += 1;
        }
        blocks.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index] ?? '')) {
          const item = (lines[index] ?? '').replace(/^\s*\d+\.\s+/, '');
          items.push(`<li>${renderComposeInlineMarkdown(item)}</li>`);
          index += 1;
        }
        blocks.push(`<ol>${items.join('')}</ol>`);
        continue;
      }
      if (/^\s*>\s+/.test(line)) {
        const quotes: string[] = [];
        while (index < lines.length && /^\s*>\s+/.test(lines[index] ?? '')) {
          const item = (lines[index] ?? '').replace(/^\s*>\s+/, '');
          quotes.push(renderComposeInlineMarkdown(item));
          index += 1;
        }
        blocks.push(`<blockquote>${quotes.join('<br>')}</blockquote>`);
        continue;
      }
      blocks.push(`<div>${renderComposeInlineMarkdown(line)}</div>`);
      index += 1;
    }
    return blocks.join('');
  };

  const buildComposeInput = (): GmailComposeInput => {
    const htmlBody = formatComposeBodyHtml(state.compose.body);
    return {
      to: parseAddressField(state.compose.to),
      cc: parseAddressField(state.compose.cc),
      bcc: parseAddressField(state.compose.bcc),
      subject: state.compose.subject || '(No subject)',
      textBody: state.compose.body,
      htmlBody: htmlBody ? `<div>${htmlBody}</div>` : undefined,
      threadId: state.compose.threadId ?? undefined,
      inReplyTo: state.compose.inReplyTo,
      references: state.compose.references,
      attachments: state.compose.attachments,
      draftId: state.compose.draftId ?? undefined,
    };
  };

  const closeCompose = () => {
    state.compose = {
      open: false,
      accountId: null,
      mode: 'new',
      draftId: null,
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      body: '',
      previewOpen: false,
      threadId: null,
      inReplyTo: null,
      references: [],
      attachments: [],
    };
    render();
  };

  const queueDraftSave = () => {
    if (draftTimer !== null) {
      window.clearTimeout(draftTimer);
    }
    draftTimer = window.setTimeout(async () => {
      if (!state.compose.accountId) {
        return;
      }
      const payload = buildComposeInput();
      if (payload.to.length === 0 && !payload.subject.trim() && !payload.textBody?.trim() && (payload.attachments?.length ?? 0) === 0) {
        return;
      }
      try {
        const result = await window.protonCompanion.gmail.saveDraft(state.compose.accountId, payload);
        state.compose.draftId = result.draftId;
        syncComposePanel(getRenderContext());
        setStatus('Draft saved');
      } catch (error) {
        setStatus(String(error || 'Failed to save draft.'), 'warn');
      }
    }, 1200);
  };

  const applyComposeFormat = (
    action: 'bold' | 'italic' | 'underline' | 'strike' | 'bullet-list' | 'numbered-list' | 'quote' | 'link',
  ) => {
    if (!state.compose.open) {
      return;
    }
    const nodes = ensureShellNodes();
    const textarea = nodes.composeBody;
    const value = textarea.value ?? state.compose.body ?? '';
    const startRaw = textarea.selectionStart ?? value.length;
    const endRaw = textarea.selectionEnd ?? startRaw;
    const start = Math.max(0, Math.min(startRaw, endRaw));
    const end = Math.max(0, Math.max(startRaw, endRaw));
    const selected = value.slice(start, end);
    const hasSelection = selected.length > 0;
    let replacement = selected;
    let nextSelectionStart = start;
    let nextSelectionEnd = start;
    switch (action) {
      case 'bold': {
        const base = hasSelection ? selected : 'bold text';
        replacement = `**${base}**`;
        nextSelectionStart = hasSelection ? start + replacement.length : start + 2;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'italic': {
        const base = hasSelection ? selected : 'italic text';
        replacement = `*${base}*`;
        nextSelectionStart = hasSelection ? start + replacement.length : start + 1;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'underline': {
        const base = hasSelection ? selected : 'underlined text';
        replacement = `__${base}__`;
        nextSelectionStart = hasSelection ? start + replacement.length : start + 2;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'strike': {
        const base = hasSelection ? selected : 'strikethrough text';
        replacement = `~~${base}~~`;
        nextSelectionStart = hasSelection ? start + replacement.length : start + 2;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'bullet-list': {
        const base = hasSelection ? selected : 'list item';
        replacement = applyPrefixToLines(base, '- ');
        nextSelectionStart = hasSelection ? start + replacement.length : start + 2;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'numbered-list': {
        const base = hasSelection ? selected : 'list item';
        replacement = applyNumberedPrefixToLines(base);
        nextSelectionStart = hasSelection ? start + replacement.length : start + 3;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'quote': {
        const base = hasSelection ? selected : 'quoted text';
        replacement = applyPrefixToLines(base, '> ');
        nextSelectionStart = hasSelection ? start + replacement.length : start + 2;
        nextSelectionEnd = hasSelection ? nextSelectionStart : nextSelectionStart + base.length;
        break;
      }
      case 'link': {
        const label = hasSelection ? selected : 'link text';
        replacement = `[${label}](https://)`;
        nextSelectionStart = start + label.length + 3;
        nextSelectionEnd = nextSelectionStart + 'https://'.length;
        break;
      }
      default:
        return;
    }
    state.compose.body = value.slice(0, start) + replacement + value.slice(end);
    render();
    queueDraftSave();
    window.requestAnimationFrame(() => {
      const current = ensureShellNodes().composeBody;
      current.focus();
      current.setSelectionRange(nextSelectionStart, nextSelectionEnd);
    });
  };

  const openCompose = (mode: ComposeState['mode'] = 'new', accountId = resolveComposeAccountId()) => {
    if (!accountId && getGmailAccounts().length === 0) {
      setStatus('Connect a Gmail account to compose from the workspace.', 'warn');
      return;
    }
    state.compose = {
      open: true,
      accountId,
      mode,
      draftId: null,
      to: '',
      cc: '',
      bcc: '',
      subject: '',
      body: '',
      previewOpen: false,
      threadId: null,
      inReplyTo: null,
      references: [],
      attachments: [],
    };
    render();
  };

  const openReply = (replyAll: boolean) => {
    const thread = state.selectedThread;
    const accountId = state.selectedThreadAccountId;
    if (!thread || !accountId) {
      return;
    }
    const currentAccount = getAccountById(accountId);
    const lastMessage = thread.messages[thread.messages.length - 1];
    if (!lastMessage) {
      return;
    }
    const ownAddress = String(currentAccount?.email ?? '').toLowerCase();
    const replyTargets = [lastMessage.from]
      .concat(replyAll ? [...lastMessage.to, ...lastMessage.cc] : [])
      .filter(Boolean)
      .filter((entry, index, entries) => entries.findIndex((candidate) => candidate.toLowerCase() === entry.toLowerCase()) === index)
      .filter((entry) => !ownAddress || !entry.toLowerCase().includes(ownAddress));

    state.compose = {
      open: true,
      accountId,
      mode: replyAll ? 'replyAll' : 'reply',
      draftId: null,
      to: replyTargets.join(', '),
      cc: replyAll ? lastMessage.cc.join(', ') : '',
      bcc: '',
      subject: lastMessage.subject.startsWith('Re:') ? lastMessage.subject : `Re: ${lastMessage.subject}`,
      body:
        '\n\n' + (lastMessage.textBody ?? lastMessage.snippet),
      previewOpen: false,
      threadId: thread.id,
      inReplyTo: lastMessage.messageIdHeader,
      references: [...lastMessage.references, lastMessage.messageIdHeader ?? ''].filter(Boolean),
      attachments: [],
    };
    render();
  };

  const shouldShowMailboxLoader = (background: boolean) => {
    if (background) {
      return false;
    }
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      return state.unifiedMessages.length === 0;
    }
    return state.gmailThreads.length === 0;
  };

  const toThreadCacheKey = (accountId: string, threadId: string) => `${accountId}:${threadId}`;

  const pruneThreadCache = () => {
    if (loadedThreadCache.size <= THREAD_CACHE_MAX_ITEMS) {
      return;
    }
    const overflowCount = loadedThreadCache.size - THREAD_CACHE_MAX_ITEMS;
    const staleKeys = [...loadedThreadCache.entries()]
      .sort((left, right) => left[1].cachedAt - right[1].cachedAt)
      .slice(0, overflowCount)
      .map(([key]) => key);
    staleKeys.forEach((key) => {
      loadedThreadCache.delete(key);
    });
  };

  const cacheLoadedThread = (accountId: string, thread: GmailThread) => {
    if (!thread.id) {
      return;
    }
    loadedThreadCache.set(toThreadCacheKey(accountId, thread.id), {
      thread,
      cachedAt: Date.now(),
    });
    pruneThreadCache();
  };

  const getCachedLoadedThread = (accountId: string, threadId: string) => {
    const key = toThreadCacheKey(accountId, threadId);
    const cached = loadedThreadCache.get(key);
    if (!cached) {
      return null;
    }
    if (Date.now() - cached.cachedAt > THREAD_CACHE_TTL_MS) {
      loadedThreadCache.delete(key);
      return null;
    }
    return cached.thread;
  };

  const fetchThreadDetail = async (
    accountId: string,
    threadId: string,
    options: {
      preferCache?: boolean;
    } = {},
  ) => {
    const preferCache = options.preferCache ?? true;
    if (preferCache) {
      const cached = getCachedLoadedThread(accountId, threadId);
      if (cached) {
        return cached;
      }
    }
    const key = toThreadCacheKey(accountId, threadId);
    const pending = inFlightThreadLoads.get(key);
    if (pending) {
      return pending;
    }
    const request = window.protonCompanion.gmail
      .getThread(accountId, threadId)
      .then((thread) => {
        cacheLoadedThread(accountId, thread);
        return thread;
      })
      .finally(() => {
        inFlightThreadLoads.delete(key);
      });
    inFlightThreadLoads.set(key, request);
    return request;
  };

  const loadSelectedGmailThread = async (
    accountId: string,
    threadId: string,
    options: {
      notice?: string | null;
      showLoader?: boolean;
      markAsReadOnView?: boolean;
    } = {},
  ) => {
    const requestToken = ++threadRequestToken;
    const reuseLoadedThread =
      state.selectedThread?.id === threadId && state.selectedThreadAccountId === accountId;
    const cachedThread = getCachedLoadedThread(accountId, threadId);
    const shouldShowLoader = options.showLoader ?? (!reuseLoadedThread && !cachedThread);
    if (!reuseLoadedThread) {
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
    }
    if (shouldShowLoader) {
      state.loadingThread = true;
      renderNow();
    }
    try {
      const thread = cachedThread ?? (await fetchThreadDetail(accountId, threadId));
      if (requestToken !== threadRequestToken) {
        return;
      }
      const currentContext = getCurrentThreadContext();
      if (!currentContext || currentContext.accountId !== accountId || currentContext.threadId !== threadId) {
        return;
      }
      state.selectedThread = thread;
      expandedMessageIds.clear();
      expandedBodyMessageIds.clear();
      state.selectedThreadAccountId = accountId;
      cacheLoadedThread(accountId, thread);
      const selectedThreadSenderLogoUrl =
        thread.messages.find((message) => typeof message.senderLogoUrl === 'string' && message.senderLogoUrl.trim())
          ?.senderLogoUrl ?? null;
      state.unifiedMessages = state.unifiedMessages.map((item) =>
        item.provider === 'gmail' && item.accountId === accountId && item.threadId === threadId
          ? {
              ...item,
              unread: false,
              senderLogoUrl: selectedThreadSenderLogoUrl ?? item.senderLogoUrl ?? null,
            }
          : item,
      );
      state.gmailThreads = state.gmailThreads.map((thread) =>
        thread.id === threadId
          ? {
              ...thread,
              unread: false,
              senderLogoUrl: selectedThreadSenderLogoUrl ?? thread.senderLogoUrl ?? null,
          }
          : thread,
      );
      if (options.markAsReadOnView && thread.unread) {
        const autoReadKey = `${accountId}:${threadId}`;
        if (!autoReadInFlight.has(autoReadKey)) {
          autoReadInFlight.add(autoReadKey);
          void runGmailThreadActionFor(accountId, threadId, 'read', {
            silent: true,
            skipBusyState: true,
          }).finally(() => {
            autoReadInFlight.delete(autoReadKey);
          });
        }
      }
      if (options.notice) {
        setStatus(options.notice);
      }
    } catch (error) {
      setStatus(String(error || 'Failed to load conversation.'), 'danger');
    } finally {
      if (requestToken === threadRequestToken) {
        state.loadingThread = false;
        renderNow();
      }
    }
  };

  const appendGmailThreads = (incoming: GmailThreadSummary[]) => {
    if (incoming.length === 0) {
      return;
    }
    const existing = new Set(state.gmailThreads.map((thread) => thread.id));
    const appended = incoming.filter((thread) => !existing.has(thread.id));
    if (appended.length > 0) {
      state.gmailThreads = [...state.gmailThreads, ...appended];
    }
  };

  const shouldPrefetchGmailThreads = () =>
    !state.searchQuery.trim() && (state.selectedLabelId === 'INBOX' || state.selectedLabelId === 'UNREAD');

  const PREFETCH_PAGE_LIMIT = 2;
  const PREFETCH_TARGET_COUNT = 260;
  const PREFETCH_DELAY_MS = 320;
  const UNIFIED_PAGE_LIMIT_DEFAULT = 1;
  const UNIFIED_PAGE_LIMIT_MAX = 4;

  const resetUnifiedPagination = () => {
    state.unifiedPageLimit = UNIFIED_PAGE_LIMIT_DEFAULT;
    state.unifiedHasMore = true;
  };

  const prefetchNextGmailThreads = async (
    accountId: string,
    pageToken: string | null,
    requestToken: number,
    remainingPages = PREFETCH_PAGE_LIMIT,
  ) => {
    if (!pageToken || remainingPages <= 0 || !shouldPrefetchGmailThreads()) {
      return;
    }
    try {
      const result = await window.protonCompanion.gmail.listThreads(accountId, buildThreadQuery(), pageToken);
      if (requestToken !== mailboxRequestToken) {
        return;
      }
      if (state.workspace?.scope !== 'gmail' || state.workspace.accountId !== accountId) {
        return;
      }
      const previousLength = state.gmailThreads.length;
      appendGmailThreads(result.threads);
      state.nextPageToken = result.nextPageToken;
      if (state.gmailThreads.length !== previousLength || state.nextPageToken !== pageToken) {
        render();
      }
      snapshotMailboxCache();
      if (
        result.nextPageToken &&
        remainingPages > 1 &&
        state.gmailThreads.length < PREFETCH_TARGET_COUNT &&
        requestToken === mailboxRequestToken &&
        state.workspace?.scope === 'gmail' &&
        state.workspace.accountId === accountId
      ) {
        window.setTimeout(
          () => void prefetchNextGmailThreads(accountId, result.nextPageToken, requestToken, remainingPages - 1),
          PREFETCH_DELAY_MS,
        );
      }
    } catch {
      // Ignore background prefetch errors.
    }
  };

  const loadUnifiedMailbox = async (options: MailboxLoadOptions = {}) => {
    const requestToken = ++mailboxRequestToken;
    const resetSelection = options.resetSelection ?? false;
    const previousPageLimit = state.unifiedPageLimit;
    const pageLimit =
      options.maxPages !== undefined
        ? Math.max(UNIFIED_PAGE_LIMIT_DEFAULT, Math.min(UNIFIED_PAGE_LIMIT_MAX, options.maxPages))
        : state.unifiedPageLimit || UNIFIED_PAGE_LIMIT_DEFAULT;
    const previousItems = state.unifiedMessages;
    const previousLength = previousItems.length;
    const previousSelectionId = state.selectedUnifiedMessageId;
    const previousSignature = getUnifiedMailboxSignature(previousItems);
    const previousLockedThread = getLockedReaderThreadContext();
    const isPaginationAttempt = options.maxPages !== undefined && pageLimit > previousPageLimit;
    state.mailboxRefreshing = true;
    if (shouldShowMailboxLoader(Boolean(options.background))) {
      state.loadingMailbox = true;
      renderNow();
    }
    try {
      const folderId = state.workspace?.folderId ?? 'INBOX';
      const shouldRetryOnEmpty =
        options.bypassCache !== true &&
        options.maxPages === undefined &&
        !state.searchQuery.trim() &&
        getGmailAccounts().length > 0;
      let messages = await window.protonCompanion.workspace.listUnifiedMessages(state.searchQuery, folderId, {
        bypassCache: options.bypassCache === true,
        maxPages: pageLimit,
      });
      if (requestToken !== mailboxRequestToken) {
        return;
      }
      let filteredMessages = folderId === 'UNREAD' ? messages.filter((item) => item.unread) : messages;
      if (shouldRetryOnEmpty && filteredMessages.length === 0) {
        messages = await window.protonCompanion.workspace.listUnifiedMessages(state.searchQuery, folderId, {
          bypassCache: true,
          maxPages: pageLimit,
        });
        if (requestToken !== mailboxRequestToken) {
          return;
        }
        filteredMessages = folderId === 'UNREAD' ? messages.filter((item) => item.unread) : messages;
      }
      state.unifiedPageLimit = pageLimit;
      if (isPaginationAttempt) {
        state.unifiedHasMore = filteredMessages.length > previousLength;
      } else if (pageLimit === UNIFIED_PAGE_LIMIT_DEFAULT) {
        state.unifiedHasMore = true;
      }
      const previousSelectedUnified =
        previousSelectionId !== null
          ? previousItems.find((item) => item.id === previousSelectionId) ?? null
          : null;
      state.unifiedMessages = filteredMessages;
      state.protonMessages = [];
      state.gmailLabels = [];
      state.gmailThreads = [];
      state.nextPageToken = null;
      pruneMultiSelect(state.unifiedMessages.map((item) => item.id));
      const canPreserveSelectionOutsideList = Boolean(
        !resetSelection &&
          options.preserveThread &&
          previousSelectionId &&
          previousSelectedUnified?.provider === 'gmail' &&
          previousSelectedUnified.threadId &&
          hasExplicitGmailSelection('unified', previousSelectedUnified.accountId, previousSelectedUnified.threadId),
      );
      let selectionDisappeared = false;
      if (resetSelection) {
        state.selectedUnifiedMessageId = null;
        clearExplicitGmailSelection();
      } else if (state.selectedUnifiedMessageId && !state.unifiedMessages.some((item) => item.id === state.selectedUnifiedMessageId)) {
        if (canPreserveSelectionOutsideList) {
          state.selectedUnifiedMessageId = previousSelectionId;
        } else {
          selectionDisappeared = true;
          state.selectedUnifiedMessageId = null;
          clearBufferedReaderUpdates();
          clearExplicitGmailSelection();
        }
      }
      const selected = getSelectedUnifiedMessage();
      const selectionChanged = selected?.id !== previousSelectionId;
      if (selected) {
        syncSelectedReader(createReaderSelectionFromUnified(selected), selectionChanged || !state.selectedReader);
      } else if (!canPreserveSelectionOutsideList) {
        syncSelectedReader(null, true);
      }
      snapshotMailboxCache();
      renderNow();
      void prefetchUnifiedFolders({
        refreshExistingFolders: options.bypassCache === true ? ['TRASH', 'SPAM'] : [],
        bypassCache: options.bypassCache === true,
      });
      const activeThreadContext =
        selected?.provider === 'gmail' && selected.threadId
          ? { accountId: selected.accountId, threadId: selected.threadId }
          : canPreserveSelectionOutsideList &&
              previousSelectedUnified?.provider === 'gmail' &&
              previousSelectedUnified.threadId
            ? {
                accountId: previousSelectedUnified.accountId,
                threadId: previousSelectedUnified.threadId,
              }
            : null;
      const canPreserveLoadedThread = Boolean(
        activeThreadContext &&
          options.preserveThread &&
          hasExplicitGmailSelection('unified', activeThreadContext.accountId, activeThreadContext.threadId) &&
          state.selectedThread?.id === activeThreadContext.threadId &&
          state.selectedThreadAccountId === activeThreadContext.accountId,
      );
      const shouldLoadThread = Boolean(
        activeThreadContext &&
          hasExplicitGmailSelection('unified', activeThreadContext.accountId, activeThreadContext.threadId) &&
          (!options.preserveThread ||
            state.selectedThread?.id !== activeThreadContext.threadId ||
            state.selectedThreadAccountId !== activeThreadContext.accountId),
      );
      const nextSignature = getUnifiedMailboxSignature(state.unifiedMessages);
      const listChangedWhileReading = Boolean(
        options.background &&
          options.preserveThread &&
          previousLockedThread &&
          activeThreadContext &&
          activeThreadContext.accountId === previousLockedThread.accountId &&
          activeThreadContext.threadId === previousLockedThread.threadId &&
          canPreserveLoadedThread &&
          previousSignature !== nextSignature,
      );
      if (listChangedWhileReading) {
        noteBufferedReaderUpdate();
      }
      const selectionNotice = selectionDisappeared ? 'Conversation moved out of this mailbox.' : options.notice ?? null;
      if (activeThreadContext && shouldLoadThread) {
        await loadSelectedGmailThread(activeThreadContext.accountId, activeThreadContext.threadId, {
          notice: selectionNotice,
          showLoader: !options.background && !state.selectedThread,
        });
      } else if (activeThreadContext) {
        if (!canPreserveLoadedThread) {
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
        }
        if (selectionNotice) {
          setStatus(selectionNotice, selectionDisappeared ? 'warn' : options.tone ?? 'good');
        }
      } else {
        if (!canPreserveSelectionOutsideList) {
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
        }
        if (selectionNotice) {
          setStatus(selectionNotice, selectionDisappeared ? 'warn' : options.tone ?? 'good');
        } else if (!options.background && state.unifiedMessages.length === 0 && !canPreserveSelectionOutsideList) {
          setStatus('Unified inbox is empty', 'warn');
        }
      }
    } catch (error) {
      setStatus(String(error || 'Failed to load unified inbox.'), 'danger');
    } finally {
      if (requestToken === mailboxRequestToken) {
        state.loadingMailbox = false;
        state.mailboxRefreshing = false;
        renderNow();
      }
    }
  };

  const loadGmailMailbox = async (accountId: string, options: MailboxLoadOptions = {}) => {
    const requestToken = ++mailboxRequestToken;
    const resetSelection = options.resetSelection ?? false;
    const previousThreads = state.gmailThreads;
    const previousSelectedThreadId = state.selectedThreadId;
    const previousSignature = getGmailMailboxSignature(previousThreads);
    const previousLockedThread = getLockedReaderThreadContext();
    const account = getAccountById(accountId);
    state.mailboxRefreshing = true;
    if (shouldShowMailboxLoader(Boolean(options.background))) {
      state.loadingMailbox = true;
      renderNow();
    }
    try {
      const [labels, threads] = await Promise.all([
        window.protonCompanion.gmail.listLabels(accountId),
        window.protonCompanion.gmail.listThreads(accountId, buildThreadQuery()),
      ]);
      if (requestToken !== mailboxRequestToken) {
        return;
      }
      let threadsResult = threads;
      if (options.bypassCache !== true && !state.searchQuery.trim() && threadsResult.threads.length === 0) {
        threadsResult = await window.protonCompanion.gmail.listThreads(accountId, buildThreadQuery());
        if (requestToken !== mailboxRequestToken) {
          return;
        }
      }
      state.gmailLabels = labels;
      state.gmailThreads = threadsResult.threads;
      state.nextPageToken = threadsResult.nextPageToken;
      pruneMultiSelect(state.gmailThreads.map((thread) => thread.id));
      state.unifiedMessages = [];
      state.protonMessages = [];
      const canPreserveSelectionOutsideList = Boolean(
        !resetSelection &&
          options.preserveThread &&
          previousSelectedThreadId &&
          hasExplicitGmailSelection('gmail', accountId, previousSelectedThreadId),
      );
      let selectionDisappeared = false;
      if (resetSelection) {
        state.selectedThreadId = null;
        clearExplicitGmailSelection();
      } else if (state.selectedThreadId && !state.gmailThreads.some((thread) => thread.id === state.selectedThreadId)) {
        if (canPreserveSelectionOutsideList) {
          state.selectedThreadId = previousSelectedThreadId;
        } else {
          selectionDisappeared = true;
          state.selectedThreadId = null;
          clearBufferedReaderUpdates();
          clearExplicitGmailSelection();
        }
      }
      const selectedSummary = state.gmailThreads.find((thread) => thread.id === state.selectedThreadId) ?? null;
      if (selectedSummary && account) {
        syncSelectedReader(
          createReaderSelectionFromGmailThread(account.id, account.label, selectedSummary),
          selectedSummary.id !== previousSelectedThreadId || !state.selectedReader,
        );
      } else if (!canPreserveSelectionOutsideList || state.selectedThreadAccountId !== accountId) {
        syncSelectedReader(null, true);
      }
      snapshotMailboxCache();
      renderNow();
      const canOpenSelectedThread =
        state.selectedThreadId !== null && hasExplicitGmailSelection('gmail', accountId, state.selectedThreadId);
      const canPreserveLoadedThread = Boolean(
        state.selectedThreadId &&
          options.preserveThread &&
          canOpenSelectedThread &&
          state.selectedThread?.id === state.selectedThreadId &&
          state.selectedThreadAccountId === accountId,
      );
      const nextSignature = getGmailMailboxSignature(state.gmailThreads);
      const listChangedWhileReading = Boolean(
        options.background &&
          options.preserveThread &&
          previousLockedThread &&
          state.selectedThreadId &&
          previousLockedThread.accountId === accountId &&
          previousLockedThread.threadId === state.selectedThreadId &&
          canPreserveLoadedThread &&
          previousSignature !== nextSignature,
      );
      if (listChangedWhileReading) {
        noteBufferedReaderUpdate();
      }
      const selectionNotice = selectionDisappeared ? 'Conversation moved out of this mailbox.' : options.notice ?? null;
      if (state.selectedThreadId && canOpenSelectedThread) {
        const shouldLoadThread =
          !options.preserveThread ||
          !state.selectedThread ||
          previousSelectedThreadId !== state.selectedThreadId ||
          state.selectedThreadAccountId !== accountId ||
          state.selectedThread.id !== state.selectedThreadId;
        if (shouldLoadThread) {
          await loadSelectedGmailThread(accountId, state.selectedThreadId, {
            notice: selectionNotice,
            showLoader: !options.background && !state.selectedThread,
          });
        } else if (selectionNotice) {
          setStatus(selectionNotice, selectionDisappeared ? 'warn' : options.tone ?? 'good');
        }
      } else {
        state.selectedThread = null;
        state.selectedThreadAccountId = null;
        if (selectionNotice) {
          setStatus(selectionNotice, selectionDisappeared ? 'warn' : options.tone ?? 'good');
        } else if (!state.selectedThreadId && !options.background) {
          setStatus('No Gmail conversations in this mailbox', 'warn');
        }
      }
      if (shouldPrefetchGmailThreads() && state.nextPageToken) {
        void prefetchNextGmailThreads(accountId, state.nextPageToken, requestToken, PREFETCH_PAGE_LIMIT);
      }
    } catch (error) {
      setStatus(String(error || 'Failed to load Gmail mailbox.'), 'danger');
    } finally {
      if (requestToken === mailboxRequestToken) {
        state.loadingMailbox = false;
        state.mailboxRefreshing = false;
        renderNow();
      }
    }
  };

  const loadProtonMailbox = async (accountId: string, options: MailboxLoadOptions = {}) => {
    const requestToken = ++mailboxRequestToken;
    const resetSelection = options.resetSelection ?? false;
    state.mailboxRefreshing = true;
    if (shouldShowMailboxLoader(Boolean(options.background))) {
      state.loadingMailbox = true;
      renderNow();
    }
    try {
      const items = await window.protonCompanion.workspace.listProtonMessages(accountId);
      if (requestToken !== mailboxRequestToken) {
        return;
      }
      const folderId = state.workspace?.folderId ?? 'INBOX';
      const folderFiltered =
        folderId === 'UNREAD' ? items.filter((item) => item.unread) : folderId === 'INBOX' ? items : [];
      const normalizedQuery = state.searchQuery.trim().toLowerCase();
      state.protonMessages = folderFiltered.filter((item) =>
        [item.sender, item.subject, item.snippet, item.accountLabel, item.accountEmail ?? '']
          .join(' ')
          .toLowerCase()
          .includes(normalizedQuery),
      );
      state.unifiedMessages = [];
      state.gmailLabels = [];
      state.gmailThreads = [];
      state.nextPageToken = null;
      const previousSelectionId = state.selectedProtonMessageId;
      if (resetSelection) {
        state.selectedProtonMessageId = null;
      } else if (
        state.selectedProtonMessageId &&
        !state.protonMessages.some((item) => item.id === state.selectedProtonMessageId)
      ) {
        state.selectedProtonMessageId = null;
        clearBufferedReaderUpdates();
      }
      const selected = getSelectedProtonMessage();
      if (selected) {
        syncSelectedReader(createReaderSelectionFromProton(selected), selected.id !== previousSelectionId || !state.selectedReader);
      } else {
        syncSelectedReader(null, true);
      }
      snapshotMailboxCache();
      renderNow();
      state.selectedThread = null;
      state.selectedThreadAccountId = null;
      if (options.notice) {
        setStatus(options.notice, options.tone ?? 'good');
      } else if (!options.background) {
        setStatus(
          state.protonMessages.length > 0
            ? 'Proton summaries updated'
            : folderId === 'INBOX' || folderId === 'UNREAD'
              ? 'No Proton messages were detected in this inbox view'
              : `Proton ${getFolderDisplayName(folderId).toLowerCase()} is not available inline yet`,
          state.protonMessages.length > 0 ? 'good' : 'warn',
        );
      }
    } catch (error) {
      setStatus(String(error || 'Failed to load Proton summaries.'), 'danger');
    } finally {
      if (requestToken === mailboxRequestToken) {
        state.loadingMailbox = false;
        state.mailboxRefreshing = false;
        renderNow();
      }
    }
  };

  const loadMailboxForCurrentView = async (options: MailboxLoadOptions = {}) => {
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      await loadUnifiedMailbox(options);
      return;
    }
    if (currentAccount.provider !== 'gmail') {
      await loadUnifiedMailbox(options);
      return;
    }
    await loadGmailMailbox(currentAccount.id, options);
  };

  const scheduleSilentMailboxRefresh = (update: WorkspaceMailboxUpdateEvent) => {
    if (silentRefreshTimer !== null) {
      window.clearTimeout(silentRefreshTimer);
    }
    const isRelevant = isMailboxUpdateRelevantToCurrentScope(update);
    if (!isRelevant) {
      return;
    }
    if (state.loadingMailbox || state.loadingThread || state.busyAction) {
      if (update.reason === 'poll' || update.reason === 'sync') {
        pendingMailboxBypassCache = true;
      }
      pendingActionRefreshAckVersion = Math.max(pendingActionRefreshAckVersion, update.version);
      scheduleActionMailboxRefresh(800);
      return;
    }
    const waitMs = Math.max(0, 300 - (Date.now() - lastInteractionAt));
    silentRefreshTimer = window.setTimeout(() => {
      void loadMailboxForCurrentView({
        background: true,
        preserveThread: true,
        bypassCache: update.reason === 'poll' || update.reason === 'sync',
      }).finally(() => {
        queueMailboxRenderAck(update.version);
      });
    }, waitMs);
  };

  const scheduleActionMailboxRefresh = (delayMs = 600) => {
    if (actionRefreshTimer !== null) {
      window.clearTimeout(actionRefreshTimer);
    }
    actionRefreshTimer = window.setTimeout(() => {
      actionRefreshTimer = null;
      if (state.loadingMailbox || state.loadingThread || state.busyAction) {
        scheduleActionMailboxRefresh(600);
        return;
      }
      const bypassCache = pendingMailboxBypassCache;
      pendingMailboxBypassCache = false;
      const ackVersion = pendingActionRefreshAckVersion;
      pendingActionRefreshAckVersion = 0;
      void loadMailboxForCurrentView({
        background: true,
        preserveThread: true,
        bypassCache,
      }).finally(() => {
        if (ackVersion > 0) {
          queueMailboxRenderAck(ackVersion);
        }
      });
    }, delayMs);
  };

  const refreshMailbox = async () => {
    const currentAccount = getCurrentAccount();
    clearBufferedReaderUpdates();
    state.lastManualRefreshAt = null;
    suppressManualMailboxUpdate = true;
    state.mailboxRefreshing = true;
    renderNow();
    try {
      suppressWorkspaceEventLoadKey = getWorkspaceLoadKey(state.workspace);
      state.workspace = await window.protonCompanion.workspace.refresh(currentAccount?.id ?? null);
      state.lastMailboxUpdateReason = 'manual';
      if (shellNodes) {
        syncUpdatedCopyRegion(formatUpdatedCopy());
      }
      await loadMailboxForCurrentView({
        background: true,
        preserveThread: true,
        bypassCache: true,
      });
      state.lastManualRefreshAt = Date.now();
      setStatus('Mailbox refreshed');
    } catch (error) {
      setStatus(String(error || 'Failed to refresh mailbox.'), 'danger');
    } finally {
      suppressManualMailboxUpdate = false;
      state.mailboxRefreshing = false;
      renderNow();
    }
  };

  const selectUnifiedView = async () => {
    if (state.workspace?.scope === 'unified') {
      state.pickerOpen = false;
      closeInlineMenus();
      render();
      return;
    }
    clearBufferedReaderUpdates();
    state.lastMailboxUpdateReason = null;
    state.lastManualRefreshAt = null;
    clearActiveSelection({ renderAfter: false, snapshot: false });
    suppressWorkspaceEventLoadKey = createWorkspaceLoadKey('unified', null, state.workspace?.folderId ?? 'INBOX');
    state.workspace = await window.protonCompanion.workspace.setMailbox({
      scope: 'unified',
      folderId: state.workspace?.folderId ?? 'INBOX',
    });
    resetUnifiedPagination();
    state.searchQuery = '';
    state.selectedLabelId = state.workspace.folderId;
    state.selectedLabelName = getFolderDisplayName(state.workspace.folderId);
    state.pickerOpen = false;
    closeInlineMenus();
    const restored = restoreMailboxCacheForCurrentView();
    if (restored) {
      renderNow();
    }
    await loadMailboxForCurrentView({
      resetSelection: !restored,
      preserveThread: restored,
      background: restored,
    });
    clearActiveSelection();
  };

  const selectAccountView = async (accountId: string, folderId: WorkspaceFolderId = 'INBOX') => {
    const account = getAccountById(accountId);
    if (!account) {
      state.pickerOpen = false;
      closeInlineMenus();
      render();
      return;
    }
    clearBufferedReaderUpdates();
    state.lastMailboxUpdateReason = null;
    state.lastManualRefreshAt = null;
    clearActiveSelection({ renderAfter: false, snapshot: false });
    if (account.provider === 'proton') {
      state.pickerOpen = false;
      closeInlineMenus();
      render();
      await window.protonCompanion.accounts.switch(account.id);
      return;
    }
    if (state.workspace?.scope === 'gmail' && state.workspace.accountId === accountId && state.selectedLabelId === folderId) {
      state.pickerOpen = false;
      closeInlineMenus();
      render();
      return;
    }
    suppressWorkspaceEventLoadKey = createWorkspaceLoadKey('gmail', accountId, folderId);
    state.workspace = await window.protonCompanion.workspace.setMailbox({
      scope: 'gmail',
      accountId,
      folderId,
    });
    state.searchQuery = '';
    state.selectedLabelId = state.workspace.folderId;
    state.selectedLabelName = getFolderDisplayName(state.workspace.folderId);
    state.pickerOpen = false;
    closeInlineMenus();
    const restored = restoreMailboxCacheForCurrentView();
    if (restored) {
      renderNow();
    }
    await loadMailboxForCurrentView({
      resetSelection: !restored,
      preserveThread: restored,
      background: restored,
    });
    clearActiveSelection();
  };

  const selectFolder = async (folderId: WorkspaceFolderId) => {
    const currentAccount = getCurrentAccount();
    closeInlineMenus();
    clearBufferedReaderUpdates();
    state.lastMailboxUpdateReason = null;
    state.lastManualRefreshAt = null;
    clearActiveSelection({ renderAfter: false, snapshot: false });
    suppressWorkspaceEventLoadKey = createWorkspaceLoadKey(
      currentAccount ? currentAccount.provider : 'unified',
      currentAccount?.id ?? null,
      folderId,
    );
    state.workspace = await window.protonCompanion.workspace.setMailbox({
      scope: currentAccount ? currentAccount.provider : 'unified',
      accountId: currentAccount?.id ?? null,
      folderId,
    });
    if (state.workspace.scope === 'unified') {
      resetUnifiedPagination();
    }
    state.selectedLabelId = state.workspace.folderId;
    state.selectedLabelName = getFolderDisplayName(state.workspace.folderId);
    const restored = restoreMailboxCacheForCurrentView();
    if (restored) {
      renderNow();
    }
    await loadMailboxForCurrentView({
      resetSelection: !restored,
      preserveThread: restored,
      background: restored,
    });
    clearActiveSelection();
  };

  const attachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) {
      return;
    }
    const next = await Promise.all(
      Array.from(files).map(async (file) => ({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataBase64: await readFileAsBase64(file),
      })),
    );
    state.compose.attachments = [...state.compose.attachments, ...next];
    render();
    queueDraftSave();
  };

  const closeCustomDomainIconCrop = (renderAfter = false) => {
    const canvas = container.querySelector<HTMLCanvasElement>('[data-role="custom-domain-icon-crop-canvas"]');
    canvas?.classList.remove('is-dragging');
    customDomainIconCropDrag = null;
    state.customDomainIconCrop = null;
    state.pendingCustomDomainIconDomain = null;
    customDomainIconCropImage = null;
    if (renderAfter) {
      render();
    }
  };

  const openCustomDomainIconPicker = (domain: string) => {
    const normalizedDomain = String(domain ?? '').trim().toLowerCase();
    if (!normalizedDomain) {
      setStatus('This sender does not include a valid domain.', 'warn');
      return;
    }
    state.pendingCustomDomainIconDomain = normalizedDomain;
    const input = container.querySelector<HTMLInputElement>('[data-role="custom-domain-icon-input"]');
    if (!input) {
      setStatus('Custom icon picker is unavailable.', 'danger');
      return;
    }
    input.value = '';
    input.click();
  };

  const beginCustomDomainIconCrop = async (domain: string, file: File) => {
    if (!file.type.startsWith('image/')) {
      throw new Error('Custom icon must be an image file.');
    }
    if (file.size > CUSTOM_DOMAIN_ICON_MAX_BYTES) {
      throw new Error('Custom icon must be 2 MB or less.');
    }
    const dataUrl = await readFileAsDataUrl(file);
    const image = await loadImageFromDataUrl(dataUrl);
    customDomainIconCropImage = image;
    state.customDomainIconCrop = {
      open: true,
      domain,
      fileName: file.name || `${domain}.png`,
      sourceDataUrl: dataUrl,
      sourceWidth: image.naturalWidth || image.width || CUSTOM_DOMAIN_ICON_OUTPUT_SIZE,
      sourceHeight: image.naturalHeight || image.height || CUSTOM_DOMAIN_ICON_OUTPUT_SIZE,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
      saving: false,
    };
    render();
  };

  const handleCustomDomainIconFileSelection = async (files: FileList | null) => {
    const pendingDomain = state.pendingCustomDomainIconDomain;
    state.pendingCustomDomainIconDomain = null;
    if (!pendingDomain || !files || files.length === 0) {
      return;
    }
    try {
      await beginCustomDomainIconCrop(pendingDomain, files[0]);
    } catch (error) {
      setStatus(String(error || 'Failed to open custom icon.'), 'danger');
      closeCustomDomainIconCrop(true);
    }
  };

  const beginCustomDomainIconCropDrag = (event: PointerEvent) => {
    const crop = state.customDomainIconCrop;
    if (!crop?.open || crop.saving) {
      return false;
    }
    if (event.button !== 0) {
      return false;
    }
    const canvas = event.target;
    if (!(canvas instanceof HTMLCanvasElement) || canvas.dataset.role !== 'custom-domain-icon-crop-canvas') {
      return false;
    }
    customDomainIconCropDrag = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    canvas.classList.add('is-dragging');
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Ignore pointer-capture failures.
    }
    event.preventDefault();
    return true;
  };

  const moveCustomDomainIconCropDrag = (event: PointerEvent) => {
    const drag = customDomainIconCropDrag;
    const crop = state.customDomainIconCrop;
    if (!drag || !crop?.open || crop.saving || drag.pointerId !== event.pointerId) {
      return false;
    }
    const canvas = container.querySelector<HTMLCanvasElement>('[data-role="custom-domain-icon-crop-canvas"]');
    if (!(canvas instanceof HTMLCanvasElement)) {
      return false;
    }
    const deltaX = event.clientX - drag.lastX;
    const deltaY = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (deltaX === 0 && deltaY === 0) {
      return true;
    }
    const viewportSize = Math.min(canvas.width, canvas.height);
    applyCustomCropDragDelta(crop, deltaX, deltaY, viewportSize);
    syncCustomDomainIconCropPreview();
    event.preventDefault();
    return true;
  };

  const endCustomDomainIconCropDrag = (event: PointerEvent) => {
    const drag = customDomainIconCropDrag;
    if (!drag || drag.pointerId !== event.pointerId) {
      return false;
    }
    customDomainIconCropDrag = null;
    const canvas = container.querySelector<HTMLCanvasElement>('[data-role="custom-domain-icon-crop-canvas"]');
    if (canvas instanceof HTMLCanvasElement) {
      canvas.classList.remove('is-dragging');
      try {
        if (canvas.hasPointerCapture(event.pointerId)) {
          canvas.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore pointer-capture failures.
      }
    }
    event.preventDefault();
    return true;
  };

  const syncCustomDomainIconCropPreview = () => {
    const crop = state.customDomainIconCrop;
    if (!crop?.open || !customDomainIconCropImage) {
      return;
    }
    const canvas = container.querySelector<HTMLCanvasElement>('[data-role="custom-domain-icon-crop-canvas"]');
    if (!(canvas instanceof HTMLCanvasElement)) {
      return;
    }
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }
    const viewportSize = Math.min(canvas.width, canvas.height);
    const metrics = getCustomCropMetrics(crop, viewportSize);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'rgba(8, 16, 30, 0.14)';
    context.fillRect(0, 0, viewportSize, viewportSize);
    context.drawImage(customDomainIconCropImage, metrics.drawX, metrics.drawY, metrics.drawWidth, metrics.drawHeight);
  };

  const saveCustomDomainIconCrop = async () => {
    const crop = state.customDomainIconCrop;
    if (!crop || !customDomainIconCropImage) {
      return;
    }
    crop.saving = true;
    render();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = CUSTOM_DOMAIN_ICON_OUTPUT_SIZE;
      canvas.height = CUSTOM_DOMAIN_ICON_OUTPUT_SIZE;
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('Failed to prepare icon export.');
      }
      const metrics = getCustomCropMetrics(crop, CUSTOM_DOMAIN_ICON_OUTPUT_SIZE);
      context.clearRect(0, 0, CUSTOM_DOMAIN_ICON_OUTPUT_SIZE, CUSTOM_DOMAIN_ICON_OUTPUT_SIZE);
      context.drawImage(customDomainIconCropImage, metrics.drawX, metrics.drawY, metrics.drawWidth, metrics.drawHeight);
      const payload = canvas.toDataURL('image/png');
      const imageBase64 = payload.includes(',') ? payload.split(',')[1] ?? '' : '';
      if (!imageBase64) {
        throw new Error('Failed to encode custom icon.');
      }
      const result = await window.protonCompanion.workspace.setCustomDomainIcon({
        domain: crop.domain,
        imageBase64,
        mimeType: 'image/png',
      });
      applyCustomDomainIconToVisibleState(result.domain, result.logoUrl);
      closeCustomDomainIconCrop();
      renderNow();
      await loadMailboxForCurrentView({
        background: true,
        preserveThread: false,
        bypassCache: true,
      });
      setStatus(`Custom icon saved for ${result.domain}`);
      render();
    } catch (error) {
      if (state.customDomainIconCrop) {
        state.customDomainIconCrop.saving = false;
      }
      setStatus(String(error || 'Failed to save custom icon.'), 'danger');
      render();
    }
  };

  const removeCustomDomainIcon = async (domain: string) => {
    try {
      const result = await window.protonCompanion.workspace.removeCustomDomainIcon(domain);
      if (result.removed) {
        applyCustomDomainIconToVisibleState(result.domain, null);
      }
      renderNow();
      await loadMailboxForCurrentView({
        background: true,
        preserveThread: false,
        bypassCache: true,
      });
      if (result.removed) {
        setStatus(`Custom icon removed for ${result.domain}`);
      } else {
        setStatus(`No custom icon set for ${result.domain}`, 'warn');
      }
    } catch (error) {
      setStatus(String(error || 'Failed to remove custom icon.'), 'danger');
    }
  };

  const saveDraft = async () => {
    if (!state.compose.accountId) {
      setStatus('Pick a Gmail account before saving a draft.', 'warn');
      return;
    }
    try {
      const result = await window.protonCompanion.gmail.saveDraft(state.compose.accountId, buildComposeInput());
      state.compose.draftId = result.draftId;
      syncComposePanel(getRenderContext());
      setStatus('Draft saved');
    } catch (error) {
      setStatus(String(error || 'Failed to save draft.'), 'danger');
    }
  };

  const sendCompose = async () => {
    if (!state.compose.accountId) {
      setStatus('Pick a Gmail account before sending.', 'warn');
      return;
    }
    const payload = buildComposeInput();
    if (payload.to.length === 0) {
      setStatus('Add at least one recipient before sending.', 'warn');
      return;
    }
    state.busyAction = 'send';
    render();
    try {
      await window.protonCompanion.gmail.sendMessage(state.compose.accountId, payload);
      closeCompose();
      await refreshMailbox();
      setStatus('Message sent');
    } catch (error) {
      setStatus(String(error || 'Failed to send message.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const isThreadSelected = (accountId: string, threadId: string) => {
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider === 'gmail') {
      return currentAccount.id === accountId && state.selectedThreadId === threadId;
    }
    const unified = getSelectedUnifiedMessage();
    return Boolean(unified?.provider === 'gmail' && unified.accountId === accountId && unified.threadId === threadId);
  };

  const removesThreadFromMailbox = (action: GmailThreadAction) =>
    action === 'delete' ||
    (action === 'read' && state.selectedLabelId === 'UNREAD') ||
    (action === 'unstar' && state.selectedLabelId === 'STARRED') ||
    (action === 'archive' && (state.selectedLabelId === 'INBOX' || state.selectedLabelId === 'UNREAD')) ||
    (action === 'trash' && state.selectedLabelId !== 'TRASH') ||
    (action === 'untrash' && state.selectedLabelId === 'TRASH') ||
    (action === 'spam' && state.selectedLabelId !== 'SPAM') ||
    (action === 'move-inbox' && state.selectedLabelId !== 'INBOX');

  const getNextListId = <T extends { id: string }>(items: T[], index: number) =>
    items[index + 1]?.id ?? items[index - 1]?.id ?? null;

  const updateGmailSummaryFromThread = (summary: GmailThreadSummary, thread: GmailThread): GmailThreadSummary => ({
    ...summary,
    subject: thread.subject || summary.subject,
    snippet: thread.snippet || summary.snippet,
    unread: thread.unread,
    starred: thread.starred,
    labelIds: thread.labelIds ?? summary.labelIds,
  });

  const updateUnifiedSummaryFromThread = (summary: UnifiedMessageSummary, thread: GmailThread): UnifiedMessageSummary => ({
    ...summary,
    subject: thread.subject || summary.subject,
    snippet: thread.snippet || summary.snippet,
    unread: thread.unread,
    starred: thread.starred,
  });

  const applyGmailThreadUpdate = (
    threadId: string,
    action: GmailThreadAction,
    nextThread: GmailThread,
  ): { removed: boolean; nextId: string | null } => {
    const index = state.gmailThreads.findIndex((thread) => thread.id === threadId);
    if (index === -1) {
      return { removed: false, nextId: null };
    }
    if (removesThreadFromMailbox(action)) {
      const nextId = getNextListId(state.gmailThreads, index);
      state.gmailThreads.splice(index, 1);
      return { removed: true, nextId };
    }
    state.gmailThreads[index] = updateGmailSummaryFromThread(state.gmailThreads[index], nextThread);
    return { removed: false, nextId: null };
  };

  const applyUnifiedThreadUpdate = (
    accountId: string,
    threadId: string,
    action: GmailThreadAction,
    nextThread: GmailThread,
  ): { removed: boolean; removedId: string | null; nextId: string | null } => {
    const index = state.unifiedMessages.findIndex(
      (item) => item.provider === 'gmail' && item.accountId === accountId && item.threadId === threadId,
    );
    if (index === -1) {
      return { removed: false, removedId: null, nextId: null };
    }
    const removedId = state.unifiedMessages[index].id;
    if (removesThreadFromMailbox(action)) {
      const nextId = getNextListId(state.unifiedMessages, index);
      state.unifiedMessages.splice(index, 1);
      return { removed: true, removedId, nextId };
    }
    state.unifiedMessages[index] = updateUnifiedSummaryFromThread(state.unifiedMessages[index], nextThread);
    return { removed: false, removedId, nextId: null };
  };

  const getUnifiedSelectionId = (accountId: string, threadId: string) =>
    state.unifiedMessages.find(
      (item) => item.provider === 'gmail' && item.accountId === accountId && item.threadId === threadId,
    )?.id ?? null;

  const getSelectedUnifiedItems = () =>
    state.unifiedMessages.filter(
      (item) =>
        item.provider === 'gmail' &&
        Boolean(item.threadId) &&
        state.multiSelect.selectedIds.has(item.id),
    );

  const runGmailThreadActionFor = async (
    accountId: string,
    threadId: string,
    action: GmailThreadAction,
    options: {
      silent?: boolean;
      skipBusyState?: boolean;
    } = {},
  ) => {
    if (
      action === 'delete' &&
      !window.confirm('Permanently delete this trashed conversation? This cannot be undone.')
    ) {
      return;
    }
    const selected = isThreadSelected(accountId, threadId);
    const shouldReset = selected && removesThreadFromMailbox(action);
    if (!options.skipBusyState) {
      state.busyAction = action;
      render();
    }
    try {
      const nextThread = await window.protonCompanion.gmail.modifyThread(accountId, threadId, action);
      cacheLoadedThread(accountId, nextThread);
      const isGmailWorkspace = state.workspace?.scope === 'gmail' && state.workspace.accountId === accountId;
      const isUnifiedWorkspace = state.workspace?.scope === 'unified';
      if (isGmailWorkspace) {
        const update = applyGmailThreadUpdate(threadId, action, nextThread);
        if (update.removed && state.selectedThreadId === threadId) {
          state.selectedThreadId = null;
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
          clearExplicitGmailSelection();
          syncSelectedReader(null, true);
        }
      } else if (isUnifiedWorkspace) {
        const update = applyUnifiedThreadUpdate(accountId, threadId, action, nextThread);
        if (update.removed && state.selectedUnifiedMessageId === update.removedId) {
          state.selectedUnifiedMessageId = null;
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
          clearExplicitGmailSelection();
          syncSelectedReader(null, true);
        }
      }
      if (selected && !shouldReset) {
        state.selectedThread = nextThread;
        state.selectedThreadAccountId = accountId;
      } else if (selected && shouldReset) {
        state.selectedThread = null;
        state.selectedThreadAccountId = null;
      }
      if (!options.silent) {
        setStatus(getThreadActionStatusLabel(action));
      }
      snapshotMailboxCache();
      scheduleActionMailboxRefresh();
    } catch (error) {
      if (!options.silent) {
        setStatus(String(error || 'Failed to update thread.'), 'danger');
      } else {
        console.warn('Auto mark-read failed', error);
      }
    } finally {
      if (!options.skipBusyState) {
        state.busyAction = null;
      }
      render();
    }
  };

  const runCompositeThreadActionFor = async (
    accountId: string,
    threadId: string,
    actions: GmailThreadAction[],
    statusLabel: string,
  ) => {
    const selected = isThreadSelected(accountId, threadId);
    const shouldReset = selected && actions.some((action) => removesThreadFromMailbox(action));
    state.busyAction = 'mark-done';
    render();
    try {
      let updatedThread: GmailThread | null = null;
      for (const action of actions) {
        updatedThread = await window.protonCompanion.gmail.modifyThread(accountId, threadId, action);
      }
      if (updatedThread) {
        cacheLoadedThread(accountId, updatedThread);
        const effectiveAction = actions[actions.length - 1];
        const isGmailWorkspace = state.workspace?.scope === 'gmail' && state.workspace.accountId === accountId;
        const isUnifiedWorkspace = state.workspace?.scope === 'unified';
        if (isGmailWorkspace) {
          const update = applyGmailThreadUpdate(threadId, effectiveAction, updatedThread);
          if (update.removed && state.selectedThreadId === threadId) {
            state.selectedThreadId = null;
            state.selectedThread = null;
            state.selectedThreadAccountId = null;
            clearExplicitGmailSelection();
            syncSelectedReader(null, true);
          }
        } else if (isUnifiedWorkspace) {
          const update = applyUnifiedThreadUpdate(accountId, threadId, effectiveAction, updatedThread);
          if (update.removed && state.selectedUnifiedMessageId === update.removedId) {
            state.selectedUnifiedMessageId = null;
            state.selectedThread = null;
            state.selectedThreadAccountId = null;
            clearExplicitGmailSelection();
            syncSelectedReader(null, true);
          }
        }
        if (selected && !shouldReset) {
          state.selectedThread = updatedThread;
          state.selectedThreadAccountId = accountId;
        } else if (selected && shouldReset) {
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
        }
      }
      setStatus(statusLabel);
      snapshotMailboxCache();
      scheduleActionMailboxRefresh();
    } catch (error) {
      setStatus(String(error || 'Failed to update thread.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const openReplyForThread = async (accountId: string, threadId: string, replyAll: boolean) => {
    try {
      const thread = await fetchThreadDetail(accountId, threadId);
      const currentAccount = getAccountById(accountId);
      const lastMessage = thread.messages[thread.messages.length - 1];
      if (!lastMessage) {
        return;
      }
      const ownAddress = String(currentAccount?.email ?? '').toLowerCase();
      const replyTargets = [lastMessage.from]
        .concat(replyAll ? [...lastMessage.to, ...lastMessage.cc] : [])
        .filter(Boolean)
        .filter((entry, index, entries) => entries.findIndex((candidate) => candidate.toLowerCase() === entry.toLowerCase()) === index)
        .filter((entry) => !ownAddress || !entry.toLowerCase().includes(ownAddress));

      state.compose = {
        open: true,
        accountId,
        mode: replyAll ? 'replyAll' : 'reply',
        draftId: null,
        to: replyTargets.join(', '),
        cc: replyAll ? lastMessage.cc.join(', ') : '',
        bcc: '',
        subject: lastMessage.subject.startsWith('Re:') ? lastMessage.subject : `Re: ${lastMessage.subject}`,
        body: '\n\n' + (lastMessage.textBody ?? lastMessage.snippet),
        previewOpen: false,
        threadId: thread.id,
        inReplyTo: lastMessage.messageIdHeader,
        references: [...lastMessage.references, lastMessage.messageIdHeader ?? ''].filter(Boolean),
        attachments: [],
      };
      render();
    } catch (error) {
      setStatus(String(error || 'Failed to open reply.'), 'danger');
    }
  };

  const runBulkThreadAction = async (action: GmailThreadAction, statusLabel: string) => {
    const currentAccount = getCurrentAccount();
    if (!currentAccount || currentAccount.provider !== 'gmail') {
      setStatus('Multi-edit is only available in Gmail account view.', 'warn');
      return;
    }
    const threadIds = [...state.multiSelect.selectedIds];
    if (threadIds.length === 0) {
      return;
    }
    state.busyAction = `bulk-${action}`;
    render();
    try {
      for (const threadId of threadIds) {
        const nextThread = await window.protonCompanion.gmail.modifyThread(currentAccount.id, threadId, action);
        cacheLoadedThread(currentAccount.id, nextThread);
        applyGmailThreadUpdate(threadId, action, nextThread);
        if (state.selectedThreadId === threadId) {
          if (!removesThreadFromMailbox(action)) {
            state.selectedThread = nextThread;
            state.selectedThreadAccountId = currentAccount.id;
          } else {
            state.selectedThread = null;
            state.selectedThreadAccountId = null;
          }
        }
      }
      clearMultiSelect();
      if (state.selectedThreadId && !state.gmailThreads.some((thread) => thread.id === state.selectedThreadId)) {
        state.selectedThreadId = null;
        state.selectedThread = null;
        state.selectedThreadAccountId = null;
        clearExplicitGmailSelection();
        syncSelectedReader(null, true);
      }
      setStatus(statusLabel);
      snapshotMailboxCache();
      scheduleActionMailboxRefresh();
    } catch (error) {
      setStatus(String(error || 'Failed to update conversations.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const runBulkUnifiedThreadAction = async (action: GmailThreadAction, statusLabel: string) => {
    if (state.workspace?.scope !== 'unified') {
      setStatus('Multi-edit is only available in Gmail account view.', 'warn');
      return;
    }
    const items = getSelectedUnifiedItems();
    if (items.length === 0) {
      return;
    }
    state.busyAction = `bulk-${action}`;
    render();
    try {
      for (const item of items) {
        const threadId = item.threadId ?? null;
        if (!threadId) {
          continue;
        }
        const nextThread = await window.protonCompanion.gmail.modifyThread(item.accountId, threadId, action);
        cacheLoadedThread(item.accountId, nextThread);
        applyUnifiedThreadUpdate(item.accountId, threadId, action, nextThread);
        if (state.selectedUnifiedMessageId === item.id) {
          if (!removesThreadFromMailbox(action)) {
            state.selectedThread = nextThread;
            state.selectedThreadAccountId = item.accountId;
          } else {
            state.selectedThread = null;
            state.selectedThreadAccountId = null;
          }
        }
      }
      clearMultiSelect();
      if (
        state.selectedUnifiedMessageId &&
        !state.unifiedMessages.some((item) => item.id === state.selectedUnifiedMessageId)
      ) {
        state.selectedUnifiedMessageId = null;
        state.selectedThread = null;
        state.selectedThreadAccountId = null;
        clearExplicitGmailSelection();
        syncSelectedReader(null, true);
      }
      setStatus(statusLabel);
      snapshotMailboxCache();
      scheduleActionMailboxRefresh();
    } catch (error) {
      setStatus(String(error || 'Failed to update conversations.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const runBulkMarkDone = async () => {
    const currentAccount = getCurrentAccount();
    if (!currentAccount || currentAccount.provider !== 'gmail') {
      setStatus('Multi-edit is only available in Gmail account view.', 'warn');
      return;
    }
    const threadIds = [...state.multiSelect.selectedIds];
    if (threadIds.length === 0) {
      return;
    }
    state.busyAction = 'bulk-mark-done';
    render();
    try {
      for (const threadId of threadIds) {
        await window.protonCompanion.gmail.modifyThread(currentAccount.id, threadId, 'read');
        const nextThread = await window.protonCompanion.gmail.modifyThread(currentAccount.id, threadId, 'archive');
        cacheLoadedThread(currentAccount.id, nextThread);
        applyGmailThreadUpdate(threadId, 'archive', nextThread);
        if (state.selectedThreadId === threadId) {
          state.selectedThread = null;
          state.selectedThreadAccountId = null;
        }
      }
      clearMultiSelect();
      if (state.selectedThreadId && !state.gmailThreads.some((thread) => thread.id === state.selectedThreadId)) {
        state.selectedThreadId = null;
        state.selectedThread = null;
        state.selectedThreadAccountId = null;
        clearExplicitGmailSelection();
        syncSelectedReader(null, true);
      }
      setStatus('Marked conversations as done');
      snapshotMailboxCache();
      scheduleActionMailboxRefresh();
    } catch (error) {
      setStatus(String(error || 'Failed to update conversations.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const handleBulkAction = (action: string) => {
    const useUnifiedBulk = state.workspace?.scope === 'unified';
    switch (action) {
      case 'select-all': {
        const ids = getVisibleMultiSelectIds();
        if (ids.length === 0) {
          setStatus('No conversations to select.', 'warn');
          return;
        }
        state.multiSelect.selectedIds = new Set(ids);
        setStatus(`Selected ${ids.length} conversations`);
        render();
        return;
      }
      case 'read':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('read', 'Marked conversations as read')
          : runBulkThreadAction('read', 'Marked conversations as read'));
        return;
      case 'unread':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('unread', 'Marked conversations as unread')
          : runBulkThreadAction('unread', 'Marked conversations as unread'));
        return;
      case 'star':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('star', 'Starred conversations')
          : runBulkThreadAction('star', 'Starred conversations'));
        return;
      case 'unstar':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('unstar', 'Unstarred conversations')
          : runBulkThreadAction('unstar', 'Unstarred conversations'));
        return;
      case 'archive':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('archive', 'Archived conversations')
          : runBulkThreadAction('archive', 'Archived conversations'));
        return;
      case 'trash':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('trash', 'Moved conversations to Trash')
          : runBulkThreadAction('trash', 'Moved conversations to Trash'));
        return;
      case 'move-inbox':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('move-inbox', 'Moved conversations to Inbox')
          : runBulkThreadAction('move-inbox', 'Moved conversations to Inbox'));
        return;
      case 'spam':
        void (useUnifiedBulk
          ? runBulkUnifiedThreadAction('spam', 'Marked conversations as spam')
          : runBulkThreadAction('spam', 'Marked conversations as spam'));
        return;
      case 'cancel':
        clearMultiSelect(true);
        return;
      default:
        return;
    }
  };

  const openProtonContextTarget = async (target: ContextMenuTarget) => {
    if (target.provider !== 'proton') {
      return;
    }
    try {
      await window.protonCompanion.workspace.openItem({
        provider: 'proton',
        accountId: target.accountId,
        sourceUrl: target.sourceUrl ?? null,
      });
      setStatus('Opened in Proton Mail');
    } catch (error) {
      setStatus(String(error || 'Failed to open Proton message.'), 'danger');
    }
  };

  const handleContextAction = (action: string) => {
    const target = state.contextMenu.target;
    closeInlineMenus();
    if (!target) {
      render();
      return;
    }
    if (action === 'open-proton-item') {
      void openProtonContextTarget(target);
      return;
    }
    if (action === 'open-source-link') {
      if (!target.sourceUrl) {
        setStatus('This message does not include a source link.', 'warn');
        return;
      }
      void openExternalFromReader(target.sourceUrl);
      return;
    }
    const senderDomain = extractDomainFromSender(target.sender);
    switch (action) {
      case 'set-custom-domain-icon':
        if (!senderDomain) {
          setStatus('This sender does not include a valid domain.', 'warn');
          return;
        }
        openCustomDomainIconPicker(senderDomain);
        return;
      case 'remove-custom-domain-icon':
        if (!senderDomain) {
          setStatus('This sender does not include a valid domain.', 'warn');
          return;
        }
        void removeCustomDomainIcon(senderDomain);
        return;
      default:
        break;
    }
    if (target.provider !== 'gmail' || !target.threadId) {
      return;
    }
    const threadId = target.threadId;
    switch (action) {
      case 'reply-today':
        void openReplyForThread(target.accountId, threadId, false);
        return;
      case 'mark-done':
        void runCompositeThreadActionFor(target.accountId, threadId, ['read', 'archive'], 'Marked as done');
        return;
      case 'block-domain':
        void (async () => {
          await runGmailThreadActionFor(target.accountId, threadId, 'spam');
          setStatus('Domain not blocked; spammed this thread only.', 'warn');
        })();
        return;
      case 'multi-edit':
        if (!isMultiSelectAllowed()) {
          setStatus('Multi-edit is only available in Gmail account view.', 'warn');
          return;
        }
        if (target.scope === 'unified') {
          setMultiSelectEnabled(true, getUnifiedSelectionId(target.accountId, threadId));
        } else {
          setMultiSelectEnabled(true, threadId);
        }
        return;
      case 'mark-read':
      case 'mark-unread':
      case 'star':
      case 'unstar':
      case 'archive':
      case 'trash':
      case 'delete':
      case 'spam':
      case 'move-inbox':
        void runGmailThreadActionFor(
          target.accountId,
          threadId,
          action === 'mark-read'
            ? 'read'
            : action === 'mark-unread'
              ? 'unread'
              : (action as GmailThreadAction),
        );
        return;
      default:
        return;
    }
  };

  const runGmailThreadAction = async (action: GmailThreadAction) => {
    const context = getCurrentThreadContext();
    if (!context) {
      return;
    }
    await runGmailThreadActionFor(context.accountId, context.threadId, action);
  };

  const runEmptyTrash = async () => {
    const currentAccount = getCurrentAccount();
    if (!window.confirm('Permanently delete all conversations in Trash? This cannot be undone.')) {
      return;
    }
    state.busyAction = 'empty-trash';
    render();
    try {
      const accountId = currentAccount?.provider === 'gmail' && state.workspace?.scope !== 'unified' ? currentAccount.id : null;
      const result = await window.protonCompanion.workspace.emptyTrash(accountId);
      await loadMailboxForCurrentView({ background: true, preserveThread: false, resetSelection: true });
      setStatus(result.deletedCount > 0 ? `Emptied trash (${result.deletedCount})` : 'Trash is already empty');
    } catch (error) {
      setStatus(String(error || 'Failed to empty trash.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const reconnectCurrentGmail = async () => {
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider !== 'gmail') {
      return;
    }
    state.busyAction = 'reconnect-gmail';
    render();
    try {
      await window.protonCompanion.accounts.reconnect(currentAccount.id);
      await selectAccountView(currentAccount.id, state.selectedLabelId as WorkspaceFolderId);
      setStatus('Gmail account reconnected.');
    } catch (error) {
      setStatus(String(error || 'Failed to reconnect account.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const openSelectedUnifiedMessage = async () => {
    const selected = getSelectedUnifiedMessage();
    if (!selected || selected.provider !== 'gmail') {
      return;
    }
    await selectAccountView(selected.accountId, state.workspace?.folderId ?? 'INBOX');
    if (selected.threadId) {
      selectGmailThread(selected.threadId, {
        notice: null,
        explicit: true,
      });
    }
  };

  const applyMailto = async (url: string) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    const composeAccountId = resolveComposeAccountId();
    if (!composeAccountId && getGmailAccounts().length === 0) {
      setStatus('Connect a Gmail account before handling mailto links in the workspace.', 'warn');
      return;
    }
    state.compose = {
      open: true,
      accountId: composeAccountId,
      mode: 'new',
      draftId: null,
      to: decodeURIComponent(parsed.pathname || ''),
      cc: parsed.searchParams.get('cc') ?? '',
      bcc: parsed.searchParams.get('bcc') ?? '',
      subject: parsed.searchParams.get('subject') ?? '',
      body: parsed.searchParams.get('body') ?? '',
      previewOpen: false,
      threadId: null,
      inReplyTo: null,
      references: [],
      attachments: [],
    };
    render();
  };

  const toggleSetting = async (key: keyof AppSettings) => {
    if (!state.settings) {
      return;
    }
    const next = !Boolean(state.settings[key]);
    state.settings = await window.protonCompanion.settings.set(key, next as never);
    setStatus(`${key} ${next ? 'enabled' : 'disabled'}`);
  };

  const setTheme = async (theme: WorkspaceTheme) => {
    if (!state.settings) {
      return;
    }
    if (state.settings.theme === theme) {
      return;
    }
    state.settings = await window.protonCompanion.settings.set('theme', theme as never);
    applyThemeFromSettings(state.settings);
    setStatus(`Theme set to ${getThemeLabel(theme)}`);
  };

  const connectGmail = async () => {
    if (!state.runtime?.providerHealth.gmail.oauthConfigured) {
      setStatus('Google sign-in is not configured yet. Save an OAuth client to enable Gmail.', 'warn');
      return;
    }
    state.gmailConnectBusy = true;
    setManageOpen(false, 'connect-gmail');
    state.pickerOpen = false;
    closeInlineMenus();
    render();
    try {
      await window.protonCompanion.accounts.addGmail({});
    } catch (error) {
      setStatus(String(error || 'Failed to start Google sign-in.'), 'danger');
    } finally {
      state.gmailConnectBusy = false;
      render();
    }
  };

  const runEmptySpam = async () => {
    const currentAccount = getCurrentAccount();
    if (!window.confirm('Permanently delete all conversations in Spam? This cannot be undone.')) {
      return;
    }
    state.busyAction = 'empty-spam';
    render();
    try {
      const accountId = currentAccount?.provider === 'gmail' && state.workspace?.scope !== 'unified' ? currentAccount.id : null;
      const result = await window.protonCompanion.workspace.emptySpam(accountId);
      await loadMailboxForCurrentView({ background: true, preserveThread: false, resetSelection: true });
      setStatus(result.deletedCount > 0 ? `Emptied spam (${result.deletedCount})` : 'Spam is already empty');
    } catch (error) {
      setStatus(String(error || 'Failed to empty spam.'), 'danger');
    } finally {
      state.busyAction = null;
      render();
    }
  };

  const loadGmailOAuthConfig = async () => {
    if (state.gmailOAuthBusy) {
      return;
    }
    state.gmailOAuthBusy = true;
    render();
    try {
      const config = await window.protonCompanion.gmail.getOAuthConfig();
      state.gmailOAuthDraft.clientId = config?.clientId ?? '';
      state.gmailOAuthDraft.clientSecret = '';
      state.gmailOAuthHasSecret = config?.hasClientSecret ?? false;
      state.gmailOAuthLoaded = true;
    } catch (error) {
      setStatus(String(error || 'Failed to load Gmail OAuth config.'), 'danger');
    } finally {
      state.gmailOAuthBusy = false;
      render();
    }
  };

  const saveGmailOAuthConfig = async () => {
    if (state.gmailOAuthBusy) {
      return;
    }
    const clientId = state.gmailOAuthDraft.clientId.trim();
    const clientSecret = state.gmailOAuthDraft.clientSecret.trim();
    if (!clientId) {
      setStatus('Google OAuth client ID is required.', 'warn');
      return;
    }
    state.gmailOAuthBusy = true;
    render();
    try {
      const config = await window.protonCompanion.gmail.setOAuthConfig({
        clientId,
        clientSecret: clientSecret || null,
      });
      state.gmailOAuthDraft.clientId = config.clientId;
      state.gmailOAuthDraft.clientSecret = '';
      state.gmailOAuthHasSecret = config.hasClientSecret;
      state.gmailOAuthLoaded = true;
      setStatus('Saved Gmail OAuth client.', 'good');
    } catch (error) {
      setStatus(String(error || 'Failed to save Gmail OAuth client.'), 'danger');
    } finally {
      state.gmailOAuthBusy = false;
      render();
    }
  };

  const clearGmailOAuthConfig = async () => {
    if (state.gmailOAuthBusy) {
      return;
    }
    state.gmailOAuthBusy = true;
    render();
    try {
      await window.protonCompanion.gmail.clearOAuthConfig();
      state.gmailOAuthDraft.clientId = '';
      state.gmailOAuthDraft.clientSecret = '';
      state.gmailOAuthHasSecret = false;
      state.gmailOAuthLoaded = true;
      setStatus('Cleared Gmail OAuth client.', 'good');
    } catch (error) {
      setStatus(String(error || 'Failed to clear Gmail OAuth client.'), 'danger');
    } finally {
      state.gmailOAuthBusy = false;
      render();
    }
  };

  const addProtonAccount = async () => {
    setManageOpen(false, 'add-proton');
    state.pickerOpen = false;
    closeInlineMenus();
    render();
    try {
      await window.protonCompanion.accounts.add(state.addProtonLabel.trim() || undefined);
      state.addProtonLabel = '';
    } catch (error) {
      setStatus(String(error || 'Failed to add Proton account.'), 'danger');
      render();
    }
  };

  const saveRename = async (accountId: string) => {
    const label = String(state.renameDrafts[accountId] ?? '').trim();
    if (!label) {
      setStatus('Account name cannot be empty.', 'warn');
      return;
    }
    try {
      await window.protonCompanion.accounts.rename(accountId, label);
      setStatus(`Renamed account to ${label}`);
    } catch (error) {
      setStatus(String(error || 'Failed to rename account.'), 'danger');
    }
  };

  const renderThreadAvatar = (
    provider: 'gmail' | 'proton',
    sender: string,
    fallbackLabel: string,
    className = 'ws-thread-icon',
    logoUrl: string | null = null,
  ) => {
    const avatarSources = getSenderAvatarSources(provider, sender, logoUrl);
    return `
      <span class="${className} ws-thread-provider-${provider}" data-image-state="${avatarSources.length > 0 ? 'loading' : 'failed'}">
        ${avatarSources.length > 0
          ? `<img class="ws-thread-avatar-image" alt="" loading="eager" decoding="async" referrerpolicy="no-referrer" src="${escapeAttribute(avatarSources[0] ?? '')}" data-avatar-sources="${escapeAttribute(JSON.stringify(avatarSources))}" data-avatar-index="0" />`
          : ''}
        <span class="ws-thread-avatar-fallback">${escapeHtml(getInitials(getDisplaySender(sender, fallbackLabel) || fallbackLabel))}</span>
      </span>
    `;
  };

  const renderThreadIndicators = (options: {
    unread: boolean;
    starred: boolean;
    messageCount?: number;
  }) => {
    const parts: string[] = [];
    if (options.messageCount && options.messageCount > 1) {
      parts.push(`<span class="ws-thread-count">${options.messageCount}</span>`);
    }
    if (options.starred) {
      parts.push(
        `<span class="ws-thread-indicator ws-thread-indicator-star" aria-hidden="true">${renderIcon('star', 'ws-svg-icon ws-thread-star-icon')}</span>`,
      );
    }
    if (options.unread) {
      parts.push('<span class="ws-thread-indicator ws-thread-indicator-unread" aria-hidden="true"></span>');
    }
    if (parts.length === 0) {
      return '';
    }
    return `
      <span class="ws-thread-meta">
        ${parts.join('')}
      </span>
    `;
  };

  const renderGmailMessages = (thread: GmailThread) => {
    const messageColorMode = DARK_WORKSPACE_THEMES.has(getPreferredTheme()) ? 'dark' : 'light';
    return thread.messages
      .map((message, index) => {
        const sender = getMailboxIdentity(message.from);
        const senderLogoUrl = message.senderLogoUrl ?? getKnownGmailSenderLogoUrl(message.from);
        const summaryRecipient = message.to[0] ?? 'Unknown recipient';
        const expandedDate = formatExpandedMessageDate(message.date);
        const isExpanded = expandedMessageIds.has(message.id);
        const shouldCollapse = thread.messages.length > 1;
        const isOlderMessage = index < thread.messages.length - 1;
        const isBodyExpanded = expandedBodyMessageIds.has(message.id);
        const isCollapsed = shouldCollapse && isOlderMessage && !isBodyExpanded;
        const compactSnippet = normalizeMailboxText(message.snippet);
        if (isCollapsed) {
          return `
            <article class="ws-message-card ws-message-card-collapsed" data-message-id="${escapeAttribute(message.id)}">
              <div class="ws-message-collapse-row">
                <div class="ws-message-sender-block">
                  ${renderThreadAvatar('gmail', message.from, sender.displayName, 'ws-thread-icon ws-message-avatar', senderLogoUrl)}
                  <div class="ws-message-sender-copy">
                    <div class="ws-message-sender-name">${escapeHtml(sender.displayName)}</div>
                  </div>
                </div>
                <div class="ws-message-collapse-meta">
                  <button class="ws-message-collapse-toggle" type="button" data-message-toggle="${escapeAttribute(message.id)}">Show message</button>
                </div>
              </div>
              ${compactSnippet ? `<div class="ws-message-collapse-snippet">${escapeHtml(compactSnippet)}</div>` : ''}
            </article>
          `;
        }
        const detailRows = [
          {
            label: 'To',
            value: message.to.join(', ') || summaryRecipient,
          },
          ...(message.cc.length > 0
            ? [
                {
                  label: 'Cc',
                  value: message.cc.join(', '),
                },
              ]
            : []),
          ...(expandedDate
            ? [
                {
                  label: 'Date',
                  value: expandedDate,
                },
              ]
            : []),
        ];
        const attachments = message.attachments
          .map(
            (attachment) =>
              `<button class="ws-chip-button" data-download-attachment="${attachment.attachmentId}" data-message-id="${message.id}" data-filename="${escapeAttribute(attachment.filename)}">${escapeHtml(attachment.filename)}</button>`,
          )
          .join('');
        const body = message.htmlBody
              ? `<div class="ws-message-frame" data-frame-loading="true" aria-busy="true">
                  <iframe class="ws-message-html" data-message-html="true" sandbox="allow-same-origin" scrolling="no" srcdoc="${escapeAttribute(buildMessageSrcDoc(message.htmlBody, { mode: messageColorMode }))}"></iframe>
                </div>`
          : `<div class="ws-message-body">${escapeHtml(message.textBody ?? message.snippet).replace(/\n/g, '<br />')}</div>`;
        return `
          <article class="ws-message-card" data-expanded="true">
            <div class="ws-message-head">
              <div class="ws-message-sender-block">
                ${renderThreadAvatar('gmail', message.from, sender.displayName, 'ws-thread-icon ws-message-avatar', senderLogoUrl)}
                <div class="ws-message-sender-copy">
                  <div class="ws-message-sender-name">${escapeHtml(sender.displayName)}</div>
                  ${isExpanded ? `<div class="ws-message-sender-secondary">${escapeHtml(sender.email ?? summaryRecipient)}</div>` : ''}
                  ${!isExpanded ? `<div class="ws-message-detail-inline">To: ${escapeHtml(message.to.join(', ') || summaryRecipient)}</div>` : ''}
                  <button class="ws-message-detail-toggle" type="button" data-detail-toggle="${escapeAttribute(message.id)}">
                    ${isExpanded ? 'Hide Details' : 'More Details'}
                  </button>
                </div>
              </div>
              <div class="ws-message-head-meta">
                ${shouldCollapse && isOlderMessage ? `<button class="ws-message-collapse-toggle" type="button" data-message-toggle="${escapeAttribute(message.id)}">Collapse</button>` : ''}
              </div>
            </div>
            ${
              isExpanded
                ? `<div class="ws-message-detail-grid">
                    ${detailRows
                      .map(
                        (detail) => `
                          <div class="ws-message-detail-row">
                            <span class="ws-message-detail-label">${escapeHtml(detail.label)}:</span>
                            <span class="ws-message-detail-value">${escapeHtml(detail.value)}</span>
                          </div>
                        `,
                      )
                      .join('')}
                  </div>`
                : ''
            }
            <div class="ws-message-card-content">
              ${body}
              ${attachments ? `<div class="ws-pill-row ws-attachments">${attachments}</div>` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  };

  const isGmailAccountError = (account: AccountSummary) =>
    account.provider === 'gmail' && (account.status !== 'connected' || account.syncState === 'error');

  const getGmailErrorAccount = (candidates: AccountSummary[]) =>
    candidates.find((account) => isGmailAccountError(account)) ?? null;

  const renderListEmpty = (title: string, copy: string) =>
    `<div class="ws-list-empty"><h2>${title}</h2><p>${copy}</p></div>`;

  const renderGmailErrorEmpty = (
    fallbackTitle: string,
    fallbackCopy: string,
    candidates: AccountSummary[],
    allowWhenSearching: boolean,
  ) => {
    if (!allowWhenSearching && state.searchQuery.trim()) {
      return renderListEmpty(fallbackTitle, fallbackCopy);
    }
    const errorAccount = getGmailErrorAccount(candidates);
    if (!errorAccount) {
      return renderListEmpty(fallbackTitle, fallbackCopy);
    }
    const errorCopy = errorAccount.lastSyncError ?? 'Reconnect Gmail to load messages.';
    return `
      <div class="ws-list-empty ws-list-empty-error">
        <div class="ws-list-empty-card">
          <h2>Gmail sync failed</h2>
          <p>${escapeHtml(errorCopy)}</p>
          <button class="ws-secondary-button" data-reconnect-account="${escapeAttribute(errorAccount.id)}">Reconnect Gmail</button>
        </div>
      </div>
    `;
  };

  const getFailedGmailAccounts = () =>
    state.accounts.filter((account) => account.provider === 'gmail' && account.status !== 'connected');

  const renderListAlerts = () => {
    const failedAccounts = getFailedGmailAccounts();
    if (failedAccounts.length === 0) {
      return '';
    }
    const header =
      failedAccounts.length === 1
        ? 'Gmail sync failed'
        : `Gmail sync failed for ${failedAccounts.length} accounts`;
    return `
      <div class="ws-alert-card" data-tone="danger">
        <div class="ws-alert-header">${escapeHtml(header)}</div>
        <div class="ws-alert-items">
          ${failedAccounts
            .map((account) => {
              const accountLabel = account.label || account.email || 'Gmail account';
              const errorCopy = account.lastSyncError ?? 'Reconnect Gmail to continue syncing.';
              return `
                <div class="ws-alert-item">
                  <div class="ws-alert-copy">
                    <div class="ws-alert-title">${escapeHtml(accountLabel)}</div>
                    <div class="ws-alert-desc">${escapeHtml(errorCopy)}</div>
                  </div>
                  <button class="ws-secondary-button" data-reconnect-account="${escapeAttribute(account.id)}">Reconnect</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  };

  const renderListRows = () => {
    const currentAccount = getCurrentAccount();
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      if (state.unifiedMessages.length === 0) {
        return state.loadingMailbox
          ? '<div class="ws-loader">Loading mailbox</div>'
          : renderGmailErrorEmpty(
              'No conversations found',
              'Try another folder or search query.',
              getGmailAccounts(),
              false,
            );
      }
      const multiSelectEnabled = state.multiSelect.enabled && isMultiSelectAllowed();
      return `${state.unifiedMessages
        .map((item) => {
          const sender = getDisplaySender(item.sender, item.accountLabel);
          const senderPreview = sender;
          const subject = getDisplaySubject(item.subject, item.snippet, 'Conversation');
          const subjectPreview = truncateListCopy(subject, 32);
          const sourceLabel = getWorkspaceAccountLabel(item.accountId);
          const sourcePreview = sourceLabel;
          const snippet = getDisplaySnippet(item.subject, item.snippet, `Open ${sourceLabel}`);
          const snippetPreview = truncateListCopy(snippet, 32);
          const ageLabel = formatCompactThreadDate(item.date) || formatCompactThreadDate(state.workspace?.lastUpdatedAt ?? null) || '1m';
          const isSelected = multiSelectEnabled && state.multiSelect.selectedIds.has(item.id);
          return `
              <button class="ws-thread-item" data-testid="workspace-unified-item" data-unified-id="${escapeAttribute(item.id)}" data-active="${item.id === state.selectedUnifiedMessageId}" data-unread="${item.unread}" data-selected="${isSelected}" data-multi="${multiSelectEnabled}">
                ${renderThreadAvatar(item.provider, item.sender || sender, sender || item.accountLabel, 'ws-thread-icon', item.senderLogoUrl ?? null)}
                <div class="ws-thread-copy">
                <div class="ws-thread-line ws-thread-line-top">
                  <span class="ws-thread-sender" title="${escapeAttribute(sender)}">${escapeHtml(senderPreview)}</span>
                  ${renderThreadIndicators({ unread: item.unread, starred: item.starred })}
                </div>
                <div class="ws-thread-subject" title="${escapeAttribute(subject)}">${escapeHtml(subjectPreview)}</div>
                <div class="ws-thread-line ws-thread-line-bottom">
                  <span class="ws-thread-snippet" title="${escapeAttribute(snippet)}">${escapeHtml(snippetPreview)}</span>
                  <span class="ws-thread-source" title="${escapeAttribute(sourceLabel)}">${escapeHtml(sourcePreview)}</span>
                </div>
              </div>
              <span class="ws-thread-age-pin" title="${escapeAttribute(ageLabel)}">${escapeHtml(ageLabel)}</span>
              ${multiSelectEnabled
                ? `<span class="ws-thread-select" aria-checked="${isSelected}" role="checkbox">
                    ${isSelected ? renderIcon('check', 'ws-svg-icon ws-thread-check') : ''}
                  </span>`
                : ''}
            </button>
          `;
        })
        .join('')}`;
    }
    if (currentAccount.provider === 'gmail') {
      if (state.gmailThreads.length === 0) {
        return state.loadingMailbox
          ? '<div class="ws-loader">Loading mailbox</div>'
          : renderGmailErrorEmpty(
              'No Gmail conversations',
              'This label is empty right now.',
              [currentAccount],
              false,
            );
      }
      const multiSelectEnabled = state.multiSelect.enabled && isMultiSelectAllowed();
      return `${state.gmailThreads
        .map((thread) => {
          const sender = getDisplaySender(thread.sender);
          const senderPreview = sender;
          const subject = getDisplaySubject(thread.subject, thread.snippet, 'Conversation');
          const subjectPreview = truncateListCopy(subject, 32);
          const snippet = getDisplaySnippet(thread.subject, thread.snippet);
          const snippetPreview = truncateListCopy(snippet, 32);
          const ageLabel =
            formatCompactThreadDate(thread.date) || formatCompactThreadDate(state.workspace?.lastUpdatedAt ?? null) || '1m';
          const isSelected = multiSelectEnabled && state.multiSelect.selectedIds.has(thread.id);
          return `
            <button class="ws-thread-item" data-testid="workspace-gmail-thread" data-thread-id="${escapeAttribute(thread.id)}" data-active="${thread.id === state.selectedThreadId}" data-unread="${thread.unread}" data-selected="${isSelected}" data-multi="${multiSelectEnabled}">
              ${renderThreadAvatar('gmail', thread.sender, sender, 'ws-thread-icon', thread.senderLogoUrl ?? null)}
              <div class="ws-thread-copy">
                <div class="ws-thread-line ws-thread-line-top">
                  <span class="ws-thread-sender" title="${escapeAttribute(sender)}">${escapeHtml(senderPreview)}</span>
                  ${renderThreadIndicators({
                    unread: thread.unread,
                    starred: thread.starred,
                    messageCount: thread.messageCount,
                  })}
                </div>
                <div class="ws-thread-subject" title="${escapeAttribute(subject)}">${escapeHtml(subjectPreview)}</div>
                <div class="ws-thread-line ws-thread-line-bottom">
                    <span class="ws-thread-snippet" title="${escapeAttribute(snippet)}">${escapeHtml(snippetPreview)}</span>
                  </div>
                </div>
              <span class="ws-thread-age-pin" title="${escapeAttribute(ageLabel)}">${escapeHtml(ageLabel)}</span>
              ${multiSelectEnabled
                ? `<span class="ws-thread-select" aria-checked="${isSelected}" role="checkbox">
                    ${isSelected ? renderIcon('check', 'ws-svg-icon ws-thread-check') : ''}
                  </span>`
                : ''}
            </button>
          `;
        })
        .join('')}`;
    }
    return state.loadingMailbox
      ? '<div class="ws-loader">Loading mailbox</div>'
      : '<div class="ws-list-empty"><h2>No Gmail conversations</h2><p>Connect a Gmail account to populate this workspace.</p></div>';
  };

  const renderSidebarContent = (context: RenderContext) => {
    const currentAccount = getCurrentAccount();
    const gmailLabelMap = new Map<string, GmailLabel>();
    for (const label of state.gmailLabels) {
      const idKey = String(label.id ?? '').trim().toLowerCase();
      const nameKey = String(label.name ?? '').trim().toLowerCase();
      if (idKey) {
        gmailLabelMap.set(idKey, label);
      }
      if (nameKey) {
        gmailLabelMap.set(nameKey, label);
      }
    }
    const activeGmailId = state.workspace?.scope === 'gmail' ? state.workspace.accountId : null;
    const sortedGmailAccounts = [...getGmailAccounts()].sort((left, right) => {
      const leftActive = left.id === activeGmailId;
      const rightActive = right.id === activeGmailId;
      if (leftActive !== rightActive) {
        return leftActive ? -1 : 1;
      }
      const leftLabel = String(left.label || '').toLowerCase();
      const rightLabel = String(right.label || '').toLowerCase();
      if (leftLabel !== rightLabel) {
        return leftLabel.localeCompare(rightLabel);
      }
      const leftEmail = String(left.email || '').toLowerCase();
      const rightEmail = String(right.email || '').toLowerCase();
      return leftEmail.localeCompare(rightEmail);
    });
    const renderCount = (folderId: WorkspaceFolderId, count: number | null) => {
      const normalizedCount = Math.max(0, count ?? 0);
      if (normalizedCount <= 0) {
        return '';
      }
      const countCopy = clampCount(normalizedCount);
      const countLabel = folderId === 'UNREAD' ? `${normalizedCount} pending unread emails` : `${normalizedCount} conversations`;
      const testId = folderId === 'UNREAD' ? 'workspace-folder-unread-count' : `workspace-folder-count-${folderId.toLowerCase()}`;
      return `<span class="${normalizedCount > 0 ? 'ws-badge' : 'ws-pill'}" data-testid="${testId}" aria-label="${escapeAttribute(countLabel)}">${escapeHtml(countCopy)}</span>`;
    };
    const getUnifiedCountForFolder = (folderId: WorkspaceFolderId) => {
      const key = getMailboxCacheKey('unified', null, folderId, state.searchQuery);
      const cached = mailboxCache.get(key);
      const messages =
        cached?.unifiedMessages ??
        (state.workspace?.scope === 'unified' && state.workspace.folderId === folderId ? state.unifiedMessages : null);
      if (!messages) {
        return null;
      }
      if (folderId === 'TRASH' || folderId === 'SPAM') {
        return messages.length;
      }
      return messages.reduce((total, item) => total + (item.unread ? 1 : 0), 0);
    };
    const resolveFolderCount = (folderId: WorkspaceFolderId) => {
      if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
        return getUnifiedCountForFolder(folderId);
      }
      if (folderId === 'UNREAD') {
        return Math.max(0, currentAccount.unreadCount);
      }
      if (currentAccount.provider === 'gmail') {
        const labelKey = folderId.toLowerCase();
        const label = gmailLabelMap.get(labelKey);
        if (!label) {
          return folderId === 'INBOX' ? Math.max(0, currentAccount.unreadCount) : null;
        }
        if (folderId === 'TRASH' || folderId === 'SPAM') {
          return Math.max(0, label.totalThreads);
        }
        return Math.max(0, label.unreadThreads);
      }
      return null;
    };
    const renderFolderButton = (folderId: WorkspaceFolderId) => {
      const folderName = getFolderDisplayName(folderId);
      const folderCount = resolveFolderCount(folderId);
      const normalizedCount = Math.max(0, folderCount ?? 0);
      const countAccessibleCopy =
        normalizedCount > 0
          ? folderId === 'UNREAD'
            ? `${folderName}, ${normalizedCount} pending unread emails`
            : `${folderName}, ${normalizedCount} conversations`
          : folderName;
      return `
      <button class="ws-folder-link" data-folder-id="${folderId}" data-active="${state.selectedLabelId === folderId}" aria-label="${escapeAttribute(countAccessibleCopy)}" title="${escapeAttribute(countAccessibleCopy)}">
        <span class="ws-folder-link-start">
          <span class="ws-folder-icon">${renderIcon(FOLDER_ICON_NAME[folderId], 'ws-svg-icon ws-folder-svg')}</span>
          <span class="ws-folder-name">${escapeHtml(folderName)}</span>
        </span>
        ${renderCount(folderId, folderCount)}
      </button>
    `;
    };

    const unifiedActive = state.workspace?.scope === 'unified';
    const quickProtonTarget = getQuickProtonTarget();
    const quickProtonDisabled = !quickProtonTarget;
    const gmailUnreadTotal = getUnreadTotal();
    const protonUnreadTotal = getProtonUnreadTotal();
    const workspaceHealth = getWorkspaceHealthPillModel();
    const protonUnreadCopy = protonUnreadTotal === 1 ? '1 unread' : `${protonUnreadTotal} unread`;
    const quickProtonLabel = quickProtonDisabled
      ? 'Quick Proton unavailable (no Proton accounts connected)'
      : `Quick Proton: ${quickProtonTarget.label ?? 'Proton'}${protonUnreadTotal > 0 ? ` (${protonUnreadCopy})` : ''}`;
    const quickProtonSubtitle = quickProtonDisabled
      ? 'No Proton accounts connected'
      : `Switch to ${quickProtonTarget.label ?? 'Proton'}`;
    const mailboxProvider = getWorkspaceTriggerProvider(context.currentScope, context.currentAccount);
    const mailboxInitials = getInitials(context.mailboxTitleFull);

    return `
      <div class="ws-sidebar-section ws-sidebar-accounts">
        <div class="ws-sidebar-label">Accounts</div>
        <div class="ws-sidebar-account-stack">
          <button class="ws-sidebar-account-card" data-view="unified" data-active="${unifiedActive}" aria-selected="${unifiedActive}" title="All Gmail Accounts">
            <span class="ws-sidebar-account-avatar" data-provider="gmail" data-avatar-art="${getAvatarArtIndex('gmail:all')}">
              ${escapeHtml(getWorkspaceTriggerInitials('unified', null))}
              ${gmailUnreadTotal > 0 ? `<span class="ws-sidebar-avatar-badge" aria-hidden="true">${escapeHtml(clampCount(gmailUnreadTotal))}</span>` : ''}
            </span>
            <span class="ws-sidebar-account-copy">
              <strong>All Gmail Accounts</strong>
              <span class="ws-sidebar-account-meta-row">
                <small>View every Gmail account together</small>
                <span class="ws-account-health-pill" data-tone="${workspaceHealth.tone}">${escapeHtml(workspaceHealth.label)}</span>
              </span>
            </span>
            ${
              sortedGmailAccounts.length > 0
                ? `<span class="ws-sidebar-account-toggle" data-gmail-list-toggle="true" data-expanded="${state.gmailAccountsExpanded}" aria-expanded="${state.gmailAccountsExpanded}" title="${escapeAttribute(state.gmailAccountsExpanded ? 'Collapse Gmail accounts' : 'Expand Gmail accounts')}">
                    ${renderIcon('chevron-down', 'ws-svg-icon ws-sidebar-account-toggle-icon')}
                  </span>`
                : ''
            }
          </button>
          ${
            state.gmailAccountsExpanded
              ? sortedGmailAccounts
                  .map((account) => {
                    const fullTitle = getAccountIdentityTitle(account);
                    const displayTitle = truncateAccountTitle(fullTitle, 30);
                    const active = state.workspace?.scope === 'gmail' && state.workspace.accountId === account.id;
                    const accountUnreadTotal = Math.max(0, account.unreadCount ?? 0);
                    return `
                      <button class="ws-sidebar-account-card" data-select-account="${escapeAttribute(account.id)}" data-active="${active}" aria-selected="${active}" title="${escapeAttribute(fullTitle)}">
                          <span class="ws-sidebar-account-avatar" data-provider="${escapeAttribute(account.provider)}" data-avatar-art="${escapeAttribute(
                            getAvatarArtIndex(getAvatarArtSeed(account.provider, account.label, account.email, account.id)),
                          )}">
                          ${escapeHtml(getInitials(account.label ?? 'Gmail'))}
                          ${accountUnreadTotal > 0 ? `<span class="ws-sidebar-avatar-badge" aria-hidden="true">${escapeHtml(clampCount(accountUnreadTotal))}</span>` : ''}
                        </span>
                        <span class="ws-sidebar-account-copy">
                          <strong title="${escapeAttribute(fullTitle)}" aria-label="${escapeAttribute(fullTitle)}">${escapeHtml(displayTitle)}</strong>
                          <span class="ws-sidebar-account-meta-row">
                            <small>${escapeHtml(getSwitcherAccountMeta(account))}</small>
                            ${renderAccountHealthPill(account)}
                          </span>
                        </span>
                      </button>
                    `;
                  })
                  .join('')
              : ''
          }
          <div class="ws-sidebar-card ws-sidebar-mailbox-card">
            <span class="ws-sidebar-avatar" data-provider="${escapeAttribute(mailboxProvider)}" data-avatar-art="${escapeAttribute(
              getAvatarArtIndex(getAvatarArtSeed(mailboxProvider, context.mailboxTitleFull, null, null)),
            )}">${escapeHtml(mailboxInitials)}</span>
            <div class="ws-sidebar-card-copy">
              <div class="ws-sidebar-title" data-testid="workspace-mailbox-title" title="${escapeAttribute(context.mailboxTitleFull)}" aria-label="${escapeAttribute(context.mailboxTitleFull)}">${escapeHtml(context.mailboxTitle)}</div>
              <div class="ws-sidebar-subtitle">${escapeHtml(context.headerCopy)}</div>
            </div>
          </div>
          <button class="ws-sidebar-account-card ws-sidebar-account-card-proton" data-action="quick-proton" data-testid="workspace-quick-proton" ${quickProtonDisabled ? 'disabled' : ''} aria-disabled="${quickProtonDisabled ? 'true' : 'false'}" aria-label="${escapeAttribute(quickProtonLabel)}" title="${escapeAttribute(quickProtonLabel)}">
            <span class="ws-sidebar-account-avatar" data-provider="proton" data-avatar-art="${escapeAttribute(
              getAvatarArtIndex(getAvatarArtSeed('proton', quickProtonTarget?.label ?? 'Proton', quickProtonTarget?.email ?? null, quickProtonTarget?.id ?? null)),
            )}">
              ${escapeHtml(getInitials(quickProtonTarget?.label ?? 'Proton'))}
              ${protonUnreadTotal > 0 ? `<span class="ws-sidebar-avatar-badge" aria-hidden="true">${escapeHtml(clampCount(protonUnreadTotal))}</span>` : ''}
            </span>
            <span class="ws-sidebar-account-copy">
              <strong>Quick Proton</strong>
              <small>${escapeHtml(quickProtonSubtitle)}</small>
            </span>
          </button>
        </div>
      </div>
      <div class="ws-folder-section">
        <div class="ws-folder-head">
          <span class="ws-folder-title">Main Folders</span>
        </div>
        <div class="ws-folder-list">
          ${PRIMARY_FOLDER_ORDER.map(renderFolderButton).join('')}
        </div>
      </div>
        <div class="ws-folder-section ws-folder-section-secondary">
          <div class="ws-folder-title">Workspace</div>
          <button class="ws-utility-link" data-action="manage-accounts">Manage</button>
        </div>
      `;
    };
  const renderReaderContent = () => {
    const currentAccount = getCurrentAccount();
    const selectedReader = state.selectedReader;
    if (selectedReader?.provider === 'gmail' && state.selectedThread && getLockedReaderThreadContext()) {
      return `<div class="ws-message-list">${renderGmailMessages(state.selectedThread)}</div>`;
    }
    if (selectedReader?.provider === 'gmail' && state.loadingThread) {
      return '<div class="ws-reader-empty ws-reader-empty-loading"><div><h2>Opening conversation...</h2><p>Loading message content.</p></div></div>';
    }
    if (!state.workspace || state.workspace.scope === 'unified' || !currentAccount) {
      return '<div class="ws-reader-empty"><div><h2>Select a conversation</h2><p>Unified Gmail conversations will appear here.</p></div></div>';
    }
    return '<div class="ws-reader-empty"><div><h2>Select a conversation</h2><p>Thread details and compose tools will appear here.</p></div></div>';
  };

  const renderActionPill = (
    action: string,
    label: string,
    icon: IconName,
    disabled = false,
    extraClass = '',
    testId: string | null = null,
  ) =>
    `<button class="${['ws-action-pill', extraClass].filter(Boolean).join(' ')}" data-action="${action}" ${testId ? `data-testid="${testId}"` : ''} aria-label="${label}" title="${label}" ${disabled ? 'disabled' : ''}><span class="ws-action-pill-icon">${renderIcon(icon, 'ws-svg-icon ws-reader-command-icon')}</span><span class="ws-action-pill-label">${escapeHtml(label)}</span></button>`;

  const renderMenuItem = (
    action: string,
    label: string,
    icon: IconName | null = null,
    disabled = false,
    extraClass = '',
    testId: string | null = null,
  ) =>
    `<button class="${['ws-menu-item', extraClass].filter(Boolean).join(' ')}" data-action="${action}" ${testId ? `data-testid="${testId}"` : ''} ${disabled ? 'disabled' : ''}>${icon ? `<span class="ws-menu-item-icon">${renderIcon(icon, 'ws-svg-icon ws-reader-command-icon')}</span>` : ''}<span class="ws-menu-item-label">${escapeHtml(label)}</span></button>`;

  const renderInlineMenu = (
    kind: 'utility' | 'reader',
    trigger: string,
    items: string,
    testId: string,
    extraClass = '',
  ) => {
    const open = kind === 'utility' ? state.utilityMenuOpen : state.readerMenuOpen;
    return `
      <div class="${['ws-inline-menu', extraClass].filter(Boolean).join(' ')}" data-open="${open}">
        ${trigger}
        <button class="ws-inline-menu-backdrop" data-action="close-${kind}-menu" aria-label="Close menu"></button>
        <div class="ws-inline-menu-panel" data-testid="${testId}" role="menu">
          ${items}
        </div>
      </div>
    `;
  };

  const getContextMenuEstimatedHeight = (target: ContextMenuTarget) => {
    const panelVerticalPadding = 16;
    const rowGap = 4;
    const itemHeight = 34;
    const dividerHeight = 9;
    if (target.provider === 'proton') {
      const itemCount = 2;
      const rowCount = itemCount;
      return panelVerticalPadding + itemCount * itemHeight + Math.max(0, rowCount - 1) * rowGap;
    }
    const senderDomain = extractDomainFromSender(target.sender);
    const itemCount = senderDomain ? 12 : 10;
    const dividerCount = senderDomain ? 5 : 4;
    const rowCount = itemCount + dividerCount;
    return (
      panelVerticalPadding +
      itemCount * itemHeight +
      dividerCount * dividerHeight +
      Math.max(0, rowCount - 1) * rowGap
    );
  };

  const getContextMenuPosition = () => {
    const target = state.contextMenu.target;
    const padding = 12;
    const menuWidth = 260;
    const menuHeight = target ? getContextMenuEstimatedHeight(target) : 320;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const clampedMenuHeight = Math.min(menuHeight, Math.max(0, viewportHeight - padding * 2));
    const maxLeft = Math.max(padding, viewportWidth - menuWidth - padding);
    const maxTop = Math.max(padding, viewportHeight - clampedMenuHeight - padding);
    return {
      left: Math.min(Math.max(state.contextMenu.x, padding), maxLeft),
      top: Math.min(Math.max(state.contextMenu.y, padding), maxTop),
    };
  };

  const renderContextMenuItem = (action: string, label: string, disabled = false) =>
    `<button class="ws-context-menu-item" data-context-action="${action}" ${disabled ? 'disabled' : ''}>${escapeHtml(label)}</button>`;

  const renderContextMenu = () => {
    if (!state.contextMenu.open || !state.contextMenu.target) {
      return '';
    }
    const target = state.contextMenu.target;
    const position = getContextMenuPosition();
    if (target.provider === 'proton') {
      const hasSourceUrl = Boolean(target.sourceUrl);
      return `
        <div class="ws-context-menu" data-open="true">
          <button class="ws-context-menu-backdrop" data-action="close-context-menu" aria-label="Close menu"></button>
          <div class="ws-context-menu-panel" role="menu" style="left:${position.left}px; top:${position.top}px;">
            ${renderContextMenuItem('open-proton-item', 'Open in Proton Mail')}
            ${renderContextMenuItem('open-source-link', 'Open source link in browser', !hasSourceUrl)}
          </div>
        </div>
      `;
    }
    const markReadAction = target.unread ? 'mark-read' : 'mark-unread';
    const markReadLabel = target.unread ? 'Mark as Read' : 'Mark as Unread';
    const starAction = target.starred ? 'unstar' : 'star';
    const starLabel = target.starred ? 'Unstar' : 'Star';
    const inTrash = target.labelIds.includes('TRASH') || state.selectedLabelId === 'TRASH';
    const inInbox = target.labelIds.includes('INBOX') || state.selectedLabelId === 'INBOX';
    const multiEditAllowed = isMultiSelectAllowed();
    const senderDomain = extractDomainFromSender(target.sender);

    return `
      <div class="ws-context-menu" data-open="true">
        <button class="ws-context-menu-backdrop" data-action="close-context-menu" aria-label="Close menu"></button>
        <div class="ws-context-menu-panel" role="menu" style="left:${position.left}px; top:${position.top}px;">
          ${renderContextMenuItem(markReadAction, markReadLabel)}
          ${renderContextMenuItem(starAction, starLabel)}
          <div class="ws-context-menu-divider"></div>
          ${renderContextMenuItem('reply-today', 'Reply Today')}
          ${renderContextMenuItem('mark-done', 'Mark as Done')}
          <div class="ws-context-menu-divider"></div>
          ${renderContextMenuItem('move-inbox', 'Move', inInbox)}
          ${renderContextMenuItem(inTrash ? 'delete' : 'trash', 'Delete')}
          ${renderContextMenuItem('archive', 'Archive')}
          <div class="ws-context-menu-divider"></div>
          ${renderContextMenuItem('spam', 'Block Sender (Mark Spam)')}
          ${renderContextMenuItem('block-domain', 'Block Whole Domain')}
          ${senderDomain
            ? `
              <div class="ws-context-menu-divider"></div>
              ${renderContextMenuItem('set-custom-domain-icon', `Set/Replace Custom Icon (${senderDomain})`)}
              ${renderContextMenuItem('remove-custom-domain-icon', `Remove Custom Icon (${senderDomain})`)}
            `
            : ''}
          <div class="ws-context-menu-divider"></div>
          ${renderContextMenuItem('multi-edit', 'Multi Edit', !multiEditAllowed)}
        </div>
      </div>
    `;
  };

  const renderCustomDomainIconCropModal = () => {
    const crop = state.customDomainIconCrop;
    if (!crop?.open) {
      return '';
    }
    const zoomPercent = Math.max(100, Math.min(450, Math.round(crop.zoom * 100)));
    return `
      <div class="ws-custom-icon-overlay" data-open="true">
        <button class="ws-custom-icon-backdrop" type="button" data-action="close-custom-domain-icon-crop" aria-label="Close crop modal"></button>
        <section class="ws-custom-icon-panel" role="dialog" aria-modal="true" aria-label="Crop custom icon">
          <div class="ws-overline">Custom Domain Icon</div>
          <h3>Crop icon for ${escapeHtml(crop.domain)}</h3>
          <div class="ws-custom-icon-file">${escapeHtml(crop.fileName || 'Selected image')}</div>
          <div class="ws-custom-icon-canvas-wrap">
            <canvas class="ws-custom-icon-canvas" data-role="custom-domain-icon-crop-canvas" width="${CUSTOM_DOMAIN_ICON_PREVIEW_SIZE}" height="${CUSTOM_DOMAIN_ICON_PREVIEW_SIZE}"></canvas>
            <span class="ws-custom-icon-guide" aria-hidden="true"></span>
          </div>
          <div class="ws-custom-icon-hint">Drag the image to position it inside the circle.</div>
          <label class="ws-custom-icon-field">
            <span>Zoom ${zoomPercent}%</span>
            <input type="range" min="100" max="450" step="1" data-role="custom-domain-icon-zoom" value="${zoomPercent}" />
          </label>
          <div class="ws-custom-icon-actions">
            <button class="ws-secondary-button" type="button" data-action="close-custom-domain-icon-crop" ${crop.saving ? 'disabled' : ''}>Cancel</button>
            <button class="ws-primary-button" type="button" data-action="save-custom-domain-icon-crop" ${crop.saving ? 'disabled' : ''}>${crop.saving ? 'Saving...' : 'Save Icon'}</button>
          </div>
        </section>
      </div>
    `;
  };

  const renderReaderActions = () => {
    const currentThreadContext = getCurrentThreadContext();
    const currentAccount = getCurrentAccount();
    if (currentThreadContext) {
      const thread = state.selectedThread;
      const unread = thread?.unread ?? false;
      const starred = thread?.starred ?? false;
      const disableMailboxAction = Boolean(state.busyAction || state.loadingThread || !thread);
      const trashView = isTrashMailboxView();
      const reconnectDelete = trashView && currentAccount?.provider === 'gmail' && currentAccount.status === 'reauth_required';
      const overflowMenu = renderInlineMenu(
        'reader',
        `<button class="ws-action-pill ws-action-pill-ghost ws-action-pill-more" data-testid="workspace-reader-overflow" data-action="toggle-reader-menu" aria-haspopup="menu" aria-expanded="${state.readerMenuOpen}"><span class="ws-action-pill-icon">${renderIcon('more', 'ws-svg-icon ws-reader-command-icon')}</span><span class="ws-action-pill-label">More</span></button>`,
        [
          renderMenuItem(
            `mark-${unread ? 'read' : 'unread'}`,
            unread ? 'Mark read' : 'Mark unread',
            'check',
            disableMailboxAction,
            '',
            'workspace-reader-toggle-read',
          ),
          renderMenuItem(
            starred ? 'unstar' : 'star',
            starred ? 'Unstar' : 'Star',
            'star',
            disableMailboxAction,
            '',
            'workspace-reader-toggle-star',
          ),
        ].join(''),
        'workspace-reader-overflow-menu',
        'ws-inline-menu-reader',
      );
      return `
        ${trashView
          ? `
            ${renderActionPill('reply', 'Reply', 'reply', !state.selectedThread, '', 'workspace-reader-primary-action')}
            ${renderActionPill('untrash', 'Restore', 'restore', disableMailboxAction, '', 'workspace-reader-primary-action')}
            ${
              reconnectDelete
                ? `<button class="ws-action-pill ws-action-pill-danger ws-reader-reconnect" data-testid="workspace-reader-primary-action" data-action="reconnect-current-gmail" ${state.busyAction === 'reconnect-gmail' ? 'disabled' : ''}><span class="ws-action-pill-label">${state.busyAction === 'reconnect-gmail' ? 'Reconnecting Gmail...' : 'Reconnect Gmail'}</span></button>`
                : renderActionPill('delete', 'Delete permanently', 'delete', disableMailboxAction, 'ws-action-pill-danger', 'workspace-reader-primary-action')
            }
          `
          : `
            ${renderActionPill('reply', 'Reply', 'reply', !state.selectedThread, '', 'workspace-reader-primary-action')}
            ${renderActionPill('archive', 'Archive', 'archive', disableMailboxAction, '', 'workspace-reader-primary-action')}
            ${renderActionPill('trash', 'Trash', 'trash', disableMailboxAction, 'ws-action-pill-danger', 'workspace-reader-primary-action')}
          `}
        ${overflowMenu}
      `;
    }
    return '';
  };

  const renderManagePanel = () => {
    const gmailConfigured = Boolean(state.runtime?.providerHealth.gmail.oauthConfigured);
    const oauthStatusCopy = gmailConfigured
      ? `Using ${getOAuthSourceCopy()}.`
      : 'Google sign-in is not configured yet. Add a Gmail OAuth client below.';
    const oauthDraft = state.gmailOAuthDraft;
    const oauthHelpCopy = !state.gmailOAuthLoaded && state.gmailOAuthBusy
      ? 'Loading saved OAuth client...'
      : oauthDraft.clientId
        ? `Saved client ID loaded. ${state.gmailOAuthHasSecret ? 'Client secret stored.' : 'No client secret stored.'}`
        : 'No saved OAuth client yet. Save a client ID to override the bundled or env configuration.';
    const oauthBusy = state.gmailOAuthBusy ? 'disabled' : '';
    const oauthSaveDisabled = state.gmailOAuthBusy || !oauthDraft.clientId.trim() ? 'disabled' : '';
    const oauthClearDisabled = state.gmailOAuthBusy || (!state.gmailOAuthLoaded && !oauthDraft.clientId.trim()) ? 'disabled' : '';
    const themeValue = getPreferredTheme();
    const themeOptions = WORKSPACE_THEME_GROUPS
      .map(
        (group) =>
          `<optgroup label="${group.label}">${group.themes
            .map(
              (theme) =>
                `<option value="${theme.id}" ${theme.id === themeValue ? 'selected' : ''}>${theme.label}</option>`,
            )
            .join('')}</optgroup>`,
      )
      .join('');

    return `
    <div class="ws-overlay" data-open="${state.manageOpen}">
      <div class="ws-overlay-backdrop" data-action="close-manage"></div>
      <aside class="ws-overlay-panel" data-testid="workspace-manage-panel" data-scroll-region="manage">
        <div class="ws-overlay-head">
          <div>
            <div class="ws-overline">Desktop Controls</div>
            <h2>Accounts and settings</h2>
            <div class="ws-build-label" data-testid="workspace-build-label">${escapeHtml(getBuildLabel())}</div>
          </div>
          <button class="ws-icon-button ws-manage-close" data-action="close-manage" aria-label="Close panel">
            ${renderIcon('close', 'ws-svg-icon ws-action-svg')}
            <span>Close</span>
          </button>
        </div>
        <section class="ws-overlay-section">
          <div class="ws-overline">Settings</div>
          ${state.settings
      ? ([
        ['notificationsEnabled', 'Enable notifications'],
        ['closeToTray', 'Close to tray'],
        ['launchOnLogin', 'Launch on login'],
        ['startMinimized', 'Start minimized'],
        ['defaultMailtoHandler', 'Handle mailto links'],
        ['externalLogoEnrichmentEnabled', 'External logo enrichment'],
      ] as Array<[keyof AppSettings, string]>)
        .map(
          ([key, label]) => `
                    <button class="ws-setting-row" data-toggle-setting="${key}">
                      <span>${label}</span>
                      <span class="ws-toggle" data-on="${Boolean(state.settings?.[key])}">${Boolean(state.settings?.[key]) ? 'On' : 'Off'}</span>
                    </button>
                  `,
        )
        .join('')
      : ''}
          <div class="ws-field-row ws-theme-row">
            <label class="ws-field-label" for="workspace-theme-select">Theme</label>
            <select class="ws-field ws-theme-select" id="workspace-theme-select" data-role="theme-select">
              ${themeOptions}
            </select>
          </div>
        </section>
        <section class="ws-overlay-section">
          <div class="ws-overline">Accounts</div>
          ${state.accounts
      .map((account) => {
        const accountStatusCopy =
          account.provider === 'gmail'
            ? account.status === 'reauth_required'
              ? 'Reconnect needed for Gmail'
              : account.status === 'error'
                ? 'Gmail needs attention'
                : 'Gmail session is linked'
            : 'Desktop session is linked';
        return `
                  <div class="ws-account-row" data-testid="workspace-account-row" data-account-id="${escapeAttribute(account.id)}">
                    <div class="ws-account-avatar" data-provider="${account.provider}" data-avatar-art="${escapeAttribute(
                      getAvatarArtIndex(getAvatarArtSeed(account.provider, account.label, account.email, account.id)),
                    )}">${escapeHtml(getInitials(account.label))}</div>
                  <div class="ws-account-copy">
                    <div class="ws-account-name-row">
                      <div class="ws-account-name">${escapeHtml(account.label)}</div>
                    </div>
                    <div class="ws-account-meta">${escapeHtml(formatAccountSubline(account))}</div>
                    <div class="ws-account-status">${escapeHtml(accountStatusCopy)}</div>
                  </div>
                  <div class="ws-account-actions">
                    ${account.provider === 'gmail' && account.status !== 'connected' ? `<button class="ws-chip-button" data-reconnect-account="${escapeAttribute(account.id)}">Reconnect</button>` : ''}
                    ${account.id !== 'primary' ? `<button class="ws-chip-button ws-chip-danger" data-remove-account="${escapeAttribute(account.id)}">Remove</button>` : ''}
                  </div>
                  <div class="ws-account-edit">
                    <input class="ws-inline-input" data-rename-input="${escapeAttribute(account.id)}" value="${escapeAttribute(state.renameDrafts[account.id] ?? account.label)}" />
                    <button class="ws-chip-button" data-save-rename="${escapeAttribute(account.id)}">Save</button>
                  </div>
                </div>
              `;
      })
      .join('')}
        </section>
        <section class="ws-overlay-section">
          <div class="ws-overline">Connect</div>
          <div class="ws-connect-row">
            <input class="ws-inline-input" data-role="add-proton-input" placeholder="New Proton account label" value="${escapeAttribute(state.addProtonLabel)}" />
            <button class="ws-primary-button" data-action="add-proton">Add Proton</button>
          </div>
          <button class="ws-google-button" data-testid="workspace-connect-gmail" data-action="connect-gmail" ${state.gmailConnectBusy || !gmailConfigured ? 'disabled' : ''}>Continue with Google</button>
          <div class="ws-field-help">${escapeHtml(oauthStatusCopy)}</div>
          <div class="ws-connect-row">
            <input class="ws-inline-input" data-role="gmail-oauth-client-id" placeholder="Google OAuth client ID" value="${escapeAttribute(oauthDraft.clientId)}" ${oauthBusy} />
          </div>
          <div class="ws-connect-row">
            <input class="ws-inline-input" data-role="gmail-oauth-client-secret" type="password" placeholder="Client secret (optional)" value="${escapeAttribute(oauthDraft.clientSecret)}" ${oauthBusy} />
          </div>
          <div class="ws-connect-row">
            <button class="ws-secondary-button" data-action="save-gmail-oauth" ${oauthSaveDisabled}>Save OAuth</button>
            <button class="ws-secondary-button" data-action="clear-gmail-oauth" ${oauthClearDisabled}>Clear</button>
          </div>
          <div class="ws-field-help">${escapeHtml(oauthHelpCopy)}</div>
        </section>
      </aside>
    </div>
  `;
  };

  const renderPicker = () => {
    const gmailUnreadTotal = getUnreadTotal();
    const workspaceHealth = getWorkspaceHealthPillModel();
    return `
      <div class="ws-picker" data-open="${state.pickerOpen}">
        <button class="ws-picker-backdrop" data-action="close-picker" aria-label="Close account picker"></button>
        <div class="ws-picker-panel" data-testid="workspace-picker-panel">
          <div class="ws-picker-head">
            <div>
              <div class="ws-overline">Quick Switch</div>
              <div class="ws-picker-title">Accounts</div>
            </div>
            <div class="ws-picker-meta">${escapeHtml(formatConnectedAccountCount())}</div>
          </div>
          <div class="ws-picker-list" role="listbox" data-scroll-region="picker">
            <button class="ws-picker-tile ws-picker-row" data-testid="workspace-picker-unified" data-view="unified" data-active="${state.workspace?.scope === 'unified'}" aria-selected="${state.workspace?.scope === 'unified'}" title="All Gmail Accounts">
              <span class="ws-account-avatar ws-switcher-avatar" data-provider="gmail" data-avatar-art="${getAvatarArtIndex('gmail:all')}">AG</span>
              <span class="ws-picker-tile-copy">
                <strong>All Gmail Accounts</strong>
                <span class="ws-picker-meta-row">
                  <small>View every Gmail account together</small>
                  <span class="ws-account-health-pill" data-tone="${workspaceHealth.tone}">${escapeHtml(workspaceHealth.label)}</span>
                </span>
              </span>
              ${gmailUnreadTotal > 0 ? `<span class="ws-picker-row-badge">${escapeHtml(clampCount(gmailUnreadTotal))}</span>` : ''}
            </button>
            ${getWorkspaceSwitcherAccounts()
              .map((account) => {
                const fullTitle = getAccountIdentityTitle(account);
                const displayTitle = truncateAccountTitle(fullTitle, 42);
                return `
                  <button
                    class="ws-picker-tile ws-picker-row"
                    data-testid="workspace-picker-account"
                    data-provider="${account.provider}"
                    data-select-account="${escapeAttribute(account.id)}"
                    data-active="${state.workspace?.scope === 'gmail' && state.workspace.accountId === account.id}"
                    aria-selected="${state.workspace?.scope === 'gmail' && state.workspace.accountId === account.id}"
                    title="${escapeAttribute(fullTitle)}"
                  >
                    <span class="ws-account-avatar ws-switcher-avatar" data-provider="${account.provider}" data-avatar-art="${escapeAttribute(
                      getAvatarArtIndex(getAvatarArtSeed(account.provider, account.label, account.email, account.id)),
                    )}">${escapeHtml(getInitials(account.label))}</span>
                    <span class="ws-picker-tile-copy">
                      <strong title="${escapeAttribute(fullTitle)}" aria-label="${escapeAttribute(fullTitle)}">${escapeHtml(displayTitle)}</strong>
                      <span class="ws-picker-meta-row">
                        <small>${escapeHtml(getSwitcherAccountMeta(account))}</small>
                        ${renderAccountHealthPill(account)}
                      </span>
                    </span>
                    ${account.unreadCount > 0 ? `<span class="ws-picker-row-badge">${escapeHtml(clampCount(account.unreadCount))}</span>` : ''}
                  </button>
                `;
              })
              .join('')}
          </div>
          <div class="ws-picker-actions">
            <button class="ws-secondary-button" data-testid="workspace-picker-connect-gmail" data-action="connect-gmail" ${state.gmailConnectBusy ? 'disabled' : ''}>Add Google</button>
            <button class="ws-secondary-button" data-testid="workspace-picker-manage" data-action="open-manage">Manage</button>
          </div>
        </div>
      </div>
    `;
  };

  const runSearch = () => {
    clearBufferedReaderUpdates();
    state.lastMailboxUpdateReason = null;
    state.lastManualRefreshAt = null;
    if (state.workspace?.scope === 'unified') {
      resetUnifiedPagination();
    }
    void loadMailboxForCurrentView({
      resetSelection: true,
      preserveThread: false,
      notice: 'Search updated',
    });
  };

  const loadMoreThreads = async () => {
    const currentAccount = getCurrentAccount();
    if (currentAccount?.provider !== 'gmail' || !state.nextPageToken) {
      return;
    }
    state.mailboxRefreshing = true;
    render();
    try {
      const result = await window.protonCompanion.gmail.listThreads(currentAccount.id, buildThreadQuery(), state.nextPageToken);
      state.gmailThreads = [...state.gmailThreads, ...result.threads];
      state.nextPageToken = result.nextPageToken;
      setStatus('Loaded more Gmail conversations');
      snapshotMailboxCache();
    } catch (error) {
      setStatus(String(error || 'Failed to load more conversations.'), 'danger');
    } finally {
      state.loadingMailbox = false;
      state.mailboxRefreshing = false;
      render();
    }
  };

  const getClosest = <T extends HTMLElement = HTMLElement>(target: EventTarget | null, selector: string) => {
    const element =
      target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
    if (!element) {
      return null;
    }
    const matched = element.closest(selector);
    return matched instanceof HTMLElement && container.contains(matched) ? (matched as T) : null;
  };

    const handleAction = (action: string) => {
      switch (action) {
        case 'new-email':
          closeInlineMenus();
          openCompose('new');
          return;
        case 'quick-proton': {
          closeInlineMenus();
          const target = getQuickProtonTarget();
          if (!target) {
            setStatus('No Proton accounts connected.', 'warn');
            return;
          }
          void selectAccountView(target.id);
          return;
        }
        case 'refresh':
          closeInlineMenus();
          void refreshMailbox();
          return;
        case 'multi-edit':
          if (!isMultiSelectAllowed()) {
            setStatus('Multi-edit is only available in Gmail account view.', 'warn');
            return;
          }
          setMultiSelectEnabled(true);
          return;
        case 'reply':
          closeInlineMenus();
          openReply(false);
          return;
      case 'mark-read':
      case 'mark-unread':
      case 'star':
      case 'unstar':
      case 'archive':
      case 'trash':
      case 'untrash':
      case 'spam':
      case 'move-inbox':
      case 'delete':
        closeInlineMenus();
        void runGmailThreadAction(
          action === 'mark-read' ? 'read' : action === 'mark-unread' ? 'unread' : (action as GmailThreadAction),
        );
        return;
      case 'empty-trash':
        closeInlineMenus();
        void runEmptyTrash();
        return;
      case 'empty-spam':
        closeInlineMenus();
        void runEmptySpam();
        return;
      case 'cancel-multi-edit':
        clearMultiSelect(true);
        return;
      case 'close-context-menu':
        state.contextMenu.open = false;
        state.contextMenu.target = null;
        render();
        return;
      case 'close-custom-domain-icon-crop':
        closeCustomDomainIconCrop(true);
        return;
      case 'save-custom-domain-icon-crop':
        void saveCustomDomainIconCrop();
        return;
      case 'reconnect-trash':
        closeInlineMenus();
        setManageOpen(true, 'reconnect-trash');
        return;
      case 'toggle-utility-menu':
        state.utilityMenuOpen = !state.utilityMenuOpen;
        if (state.utilityMenuOpen) {
          state.readerMenuOpen = false;
          state.pickerOpen = false;
        }
        render();
        return;
      case 'close-utility-menu':
        state.utilityMenuOpen = false;
        render();
        return;
      case 'toggle-reader-menu':
        state.readerMenuOpen = !state.readerMenuOpen;
        if (state.readerMenuOpen) {
          state.utilityMenuOpen = false;
        }
        render();
        return;
      case 'close-reader-menu':
        state.readerMenuOpen = false;
        render();
        return;
      case 'toggle-picker':
        state.pickerOpen = !state.pickerOpen;
        if (state.pickerOpen) {
          setManageOpen(false, 'toggle-picker');
          closeInlineMenus();
        }
        render();
        return;
      case 'open-manage':
      case 'manage-accounts':
        closeInlineMenus();
        setManageOpen(true, action);
        state.pickerOpen = false;
        render();
        return;
      case 'close-manage':
        setManageOpen(false, 'close-manage');
        render();
        return;
      case 'close-picker':
        state.pickerOpen = false;
        closeInlineMenus();
        render();
        return;
      case 'connect-gmail':
        void connectGmail();
        return;
      case 'save-gmail-oauth':
        void saveGmailOAuthConfig();
        return;
      case 'clear-gmail-oauth':
        void clearGmailOAuthConfig();
        return;
      case 'add-proton':
        void addProtonAccount();
        return;
      case 'apply-search':
        runSearch();
        return;
      case 'attach':
        container.querySelector<HTMLInputElement>('[data-role="file-input"]')?.click();
        return;
      case 'compose-format-bold':
        applyComposeFormat('bold');
        return;
      case 'compose-format-italic':
        applyComposeFormat('italic');
        return;
      case 'compose-format-underline':
        applyComposeFormat('underline');
        return;
      case 'compose-format-strike':
        applyComposeFormat('strike');
        return;
      case 'compose-format-bullet-list':
        applyComposeFormat('bullet-list');
        return;
      case 'compose-format-numbered-list':
        applyComposeFormat('numbered-list');
        return;
      case 'compose-format-quote':
        applyComposeFormat('quote');
        return;
      case 'compose-format-link':
        applyComposeFormat('link');
        return;
      case 'close-compose':
        closeCompose();
        return;
      case 'toggle-preview':
        state.compose.previewOpen = !state.compose.previewOpen;
        render();
        return;
      case 'send-compose':
        void sendCompose();
        return;
      case 'save-draft':
        void saveDraft();
        return;
      case 'load-more':
        if (state.workspace?.scope === 'unified') {
          void loadMoreUnifiedMessages();
          return;
        }
        void loadMoreThreads();
        return;
      case 'reconnect-current-gmail':
        void reconnectCurrentGmail();
        return;
      default:
        return;
    }
  };

  const getRenderContext = (): RenderContext => {
    const currentAccount = getCurrentAccount();
    const unified = getSelectedUnifiedMessage();
    const folderLabel = getFolderDisplayName(state.workspace?.folderId ?? 'INBOX');
    const currentScope = state.workspace?.scope ?? 'unified';
    const switcherTitleFull = getWorkspaceTriggerTitle(currentScope, currentAccount);
    const switcherTitle = truncateAccountTitle(switcherTitleFull, 40);
    const mailboxTitleFull =
      !state.workspace || currentScope === 'unified' || !currentAccount
        ? `Unified ${folderLabel}`
        : getAccountIdentityTitle(currentAccount);
    const mailboxTitle = truncateAccountTitle(mailboxTitleFull, 34);
    const headerCopy = formatConnectedAccountCount();

    return {
      currentAccount,
      unified,
      currentScope,
      folderLabel,
      mailboxTitle,
      mailboxTitleFull,
      switcherTitle,
      switcherTitleFull,
      headerCopy,
      readerTitle:
        state.selectedThread && getLockedReaderThreadContext()
          ? getDisplaySubject(state.selectedThread.subject, state.selectedThread.snippet, 'Conversation')
          : 'Select a message',
      updatedCopy: formatUpdatedCopy(),
    };
  };

  const renderTopSummary = (context: RenderContext) => `
    <div class="ws-brand">
      <span class="ws-brand-mark" aria-hidden="true">MW</span>
      <div class="ws-brand-copy">
        <span class="ws-overline">Premium Workspace</span>
        <span class="ws-brand-wordmark">Mail Workspace</span>
      </div>
    </div>
    <div class="ws-top-meta">
      <div class="ws-top-meta-eyebrow">${escapeHtml(context.currentScope === 'unified' ? 'Unified Gmail desk' : 'Focused mailbox')}</div>
      <div class="ws-top-meta-title">${escapeHtml(context.mailboxTitleFull)}</div>
      <div class="ws-top-meta-copy">${escapeHtml(`${context.folderLabel} / ${context.headerCopy}`)}</div>
    </div>
  `;

  const renderUtilityMenu = () =>
    renderInlineMenu(
      'utility',
      `<button class="ws-action-pill ws-action-pill-ghost ws-utility-button" data-testid="workspace-manage-trigger" data-action="toggle-utility-menu" aria-haspopup="menu" aria-expanded="${state.utilityMenuOpen}"><span class="ws-action-pill-icon">${renderIcon('more', 'ws-svg-icon ws-toolbar-svg')}</span><span class="ws-action-pill-label">More</span></button>`,
      renderMenuItem('open-manage', 'Manage accounts', null, false, '', 'workspace-utility-manage'),
      'workspace-utility-menu',
      'ws-inline-menu-utility',
    );

  const renderBulkActionIconButton = (
    action: string,
    label: string,
    icon: IconName,
    disabled = false,
    extraClass = '',
  ) =>
    `<button class="${['ws-bulk-icon-button', extraClass].filter(Boolean).join(' ')}" data-bulk-action="${action}" data-testid="workspace-bulk-action-${action}" aria-label="${label}" title="${label}" ${disabled ? 'disabled' : ''}><span class="ws-button-icon">${renderIcon(icon, 'ws-svg-icon ws-bulk-action-svg')}</span></button>`;

  const renderListFoot = (context: RenderContext) => {
    const isTrash = state.selectedLabelId === 'TRASH';
    const isSpam = state.selectedLabelId === 'SPAM';
    const isPurgeFolder = isTrash || isSpam;
    const currentAccount = getCurrentAccount();
    const multiSelectActive = state.multiSelect.enabled && isMultiSelectAllowed();
    const bulkAllowed =
      multiSelectActive && (context.currentScope === 'unified' || context.currentAccount?.provider === 'gmail');
    if (bulkAllowed) {
      const selectableCount = getVisibleMultiSelectIds().length;
      const selectedCount = state.multiSelect.selectedIds.size;
      const disableBulk = selectedCount === 0 || Boolean(state.busyAction);
      const disableSelectAll = selectableCount === 0 || selectableCount === selectedCount || Boolean(state.busyAction);
      return `
        <div class="ws-pane-foot-stack">
          <div class="ws-bulk-actions">
            <span class="ws-bulk-count" data-testid="workspace-bulk-selected-count">${selectedCount} selected</span>
            <div class="ws-bulk-icon-toolbar" role="toolbar" aria-label="Bulk actions">
              ${renderBulkActionIconButton('select-all', 'Select all', 'check', disableSelectAll, 'ws-bulk-icon-button-select-all')}
              ${renderBulkActionIconButton('read', 'Mark as read', 'check', disableBulk)}
              ${renderBulkActionIconButton('unread', 'Mark as unread', 'unread', disableBulk)}
              ${renderBulkActionIconButton('star', 'Star', 'star', disableBulk)}
              ${renderBulkActionIconButton('unstar', 'Unstar', 'star', disableBulk, 'ws-bulk-icon-button-unstar')}
              ${renderBulkActionIconButton('archive', 'Archive', 'archive', disableBulk)}
              ${renderBulkActionIconButton('trash', 'Move to trash', 'trash', disableBulk, 'ws-bulk-icon-button-danger')}
              ${renderBulkActionIconButton('move-inbox', 'Move to inbox', 'inbox', disableBulk)}
              ${renderBulkActionIconButton('spam', 'Mark as spam', 'spam', disableBulk, 'ws-bulk-icon-button-danger')}
              ${renderBulkActionIconButton('cancel', 'Cancel selection', 'close', false)}
            </div>
          </div>
        </div>
      `;
    }
    const canReconnect =
      isPurgeFolder &&
      state.workspace?.provider === 'gmail' &&
      (state.workspace?.scope === 'unified'
        ? state.accounts.some((account) => account.provider === 'gmail' && account.status === 'reauth_required')
        : currentAccount?.provider === 'gmail' && currentAccount.status === 'reauth_required');
    const renderRefreshControl = () => `
      <button class="ws-pane-foot-refresh" data-testid="workspace-refresh" data-action="refresh" aria-label="Refresh mailbox" title="Refresh mailbox">
        <span class="ws-pane-foot-refresh-icon">${renderIcon('refresh', 'ws-svg-icon ws-pane-foot-refresh-svg')}</span>
      </button>
    `;
    const renderPurgeFolderAction = () => {
      const action = isTrash ? 'empty-trash' : 'empty-spam';
      const title = isTrash ? 'Empty Trash' : 'Empty Spam';
      const icon: IconName = isTrash ? 'trash' : 'spam';
      const disabled = state.busyAction === action ? 'disabled' : '';
      const reconnectCopy = state.workspace?.scope === 'unified' ? 'Reconnect Gmail Accounts' : 'Reconnect Gmail';
      return `
        <div class="ws-pane-foot-stack">
          <button class="ws-pane-danger-button" data-action="${action}" ${disabled}>
            <span class="ws-pane-danger-icon">${renderIcon(icon, 'ws-svg-icon ws-toolbar-svg')}</span>
            <span class="ws-pane-danger-copy">
              <span class="ws-pane-danger-title">${title}</span>
              <span class="ws-pane-danger-subtitle">Permanently delete all conversations</span>
            </span>
          </button>
          ${canReconnect ? `<button class="ws-secondary-button" data-action="reconnect-trash">${reconnectCopy}</button>` : ''}
        </div>
      `;
    };
    if (context.currentScope === 'unified' && !isPurgeFolder) {
      const disabled = state.unifiedHasMore ? '' : 'disabled';
      return `
        <div class="ws-pane-foot-row">
          <button class="ws-pane-foot-action" data-action="load-more" ${disabled}>
            <span class="ws-pane-foot-action-icon">${renderIcon('chevron-down', 'ws-svg-icon ws-pane-foot-action-svg')}</span>
            <span class="ws-pane-foot-action-label">Load older emails</span>
          </button>
          ${renderRefreshControl()}
        </div>
      `;
    }
    if (context.currentAccount?.provider === 'gmail') {
      if (isPurgeFolder) {
        return `
          <div class="ws-pane-foot-row">
            ${renderPurgeFolderAction()}
            ${renderRefreshControl()}
          </div>
        `;
      }
      return `
        <div class="ws-pane-foot-row">
          <button class="ws-pane-foot-action" data-action="load-more" ${state.nextPageToken ? '' : 'disabled'}>
            <span class="ws-pane-foot-action-icon">${renderIcon('chevron-down', 'ws-svg-icon ws-pane-foot-action-svg')}</span>
            <span class="ws-pane-foot-action-label">Load older emails</span>
          </button>
          ${renderRefreshControl()}
        </div>
      `;
    }
    if (isPurgeFolder) {
      return `
        <div class="ws-pane-foot-row">
          ${renderPurgeFolderAction()}
          ${renderRefreshControl()}
        </div>
      `;
    }
    return `
      <button class="ws-pane-foot-action" data-testid="workspace-refresh" data-action="refresh">
        <span class="ws-pane-foot-action-icon">${renderIcon('refresh', 'ws-svg-icon ws-pane-foot-action-svg')}</span>
        <span class="ws-pane-foot-action-label">Refresh</span>
      </button>
    `;
  };

  const renderListFab = () => '';

  const renderComposeAccountSelect = (context: RenderContext) => {
    if (getGmailAccounts().length <= 1 || context.currentScope === 'gmail') {
      return '';
    }
    return `
      <select class="ws-field ws-compose-account-select" data-role="compose-account">
        <option value="">Send from...</option>
        ${getGmailAccounts()
          .map(
            (account) =>
              `<option value="${escapeAttribute(account.id)}" ${state.compose.accountId === account.id ? 'selected' : ''}>${escapeHtml(account.label)} (${escapeHtml(account.email ?? 'Connected Gmail')})</option>`,
          )
          .join('')}
      </select>
    `;
  };

  const formatComposeAddress = (value: string) => {
    const parsed = parseAddressField(value);
    return parsed.length > 0 ? parsed.join(', ') : '—';
  };

  const renderComposePreview = () => {
    const composeAccount = getAccountById(state.compose.accountId);
    const fromLabel = composeAccount?.label ?? 'Gmail';
    const fromEmail = composeAccount?.email ?? '';
    const fromCopy = fromEmail ? `${fromLabel} <${fromEmail}>` : fromLabel;
    const subjectCopy = state.compose.subject || '(No subject)';
    const attachments = state.compose.attachments ?? [];
    const attachmentsMarkup =
      attachments.length > 0
        ? `<ul class="ws-compose-preview-attachments">${attachments
            .map(
              (attachment) =>
                `<li><span>${escapeHtml(attachment.name)}</span><small>${escapeHtml(
                  attachment.mimeType || 'attachment',
                )}</small></li>`,
            )
            .join('')}</ul>`
        : '<div class="ws-compose-preview-empty">No attachments</div>';
    const sending = state.busyAction === 'send';
    return `
      <div class="ws-compose-preview-head">
        <div>
          <div class="ws-compose-preview-title">Preview</div>
          <div class="ws-compose-preview-subtitle">Review before sending</div>
        </div>
        <div class="ws-compose-preview-actions">
          <button class="ws-secondary-button" type="button" data-action="toggle-preview">Edit</button>
          <button class="ws-primary-button" type="button" data-action="send-compose" ${sending ? 'disabled' : ''}>Send</button>
        </div>
      </div>
      <div class="ws-compose-preview-body">
        <div class="ws-compose-preview-row"><span>From</span><strong>${escapeHtml(fromCopy)}</strong></div>
        <div class="ws-compose-preview-row"><span>To</span><strong>${escapeHtml(formatComposeAddress(state.compose.to))}</strong></div>
        <div class="ws-compose-preview-row"><span>Cc</span><strong>${escapeHtml(formatComposeAddress(state.compose.cc))}</strong></div>
        <div class="ws-compose-preview-row"><span>Bcc</span><strong>${escapeHtml(formatComposeAddress(state.compose.bcc))}</strong></div>
        <div class="ws-compose-preview-row"><span>Subject</span><strong>${escapeHtml(subjectCopy)}</strong></div>
        <div class="ws-compose-preview-message">${formatComposeBodyHtml(state.compose.body || '')}</div>
        <div class="ws-compose-preview-attachments-block">
          <div class="ws-compose-preview-attachments-title">Attachments</div>
          ${attachmentsMarkup}
        </div>
      </div>
    `;
  };

  const renderComposeAttachments = () =>
    state.compose.attachments
      .map(
        (attachment, index) =>
          `<button class="ws-chip-button" type="button" data-remove-attachment="${index}">${escapeHtml(attachment.name)}</button>`,
      )
      .join('');

  const requireShellNode = <T extends Element>(selector: string) => {
    const element = container.querySelector<T>(selector);
    if (!element) {
      throw new Error(`Workspace shell node is missing: ${selector}`);
    }
    return element;
  };

  const ensureTheme = (theme: string) => {
    if (activeTheme === theme) {
      return;
    }
    document.documentElement.setAttribute('data-theme', theme);
    activeTheme = theme;
  };

  const getPreferredTheme = (settings: AppSettings | null = state.settings): WorkspaceTheme =>
    (settings?.theme as WorkspaceTheme) ?? DEFAULT_THEME;

  const applyThemeFromSettings = (settings: AppSettings | null = state.settings) => {
    ensureTheme(getPreferredTheme(settings));
  };

  const getThemeLabel = (theme: WorkspaceTheme) => WORKSPACE_THEME_LABELS.get(theme) ?? theme;

  const syncDocumentTitle = () => {
    document.title = `Mail Workspace ${state.runtime?.appVersion ?? ''}`.trim();
  };

  const ensureShellNodes = (): ShellNodes => {
    if (shellNodes) {
      return shellNodes;
    }

    applyThemeFromSettings();
    container.innerHTML = `
      <div class="ws-shell" data-testid="workspace-shell">
          <header class="ws-topbar" data-testid="workspace-topbar">
            <div class="ws-top-summary" data-region="top-summary"></div>
            <div class="ws-top-actions">
              <button class="ws-primary-button" data-testid="workspace-new-email" data-action="new-email">
                <span class="ws-button-icon">${renderIcon('compose', 'ws-svg-icon ws-button-svg')}</span>
                <span>New Email</span>
              </button>
              <div data-region="utility-menu-host"></div>
            </div>
        </header>

          <aside class="ws-sidebar" data-testid="workspace-sidebar">
            <div class="ws-sidebar-body" data-region="sidebar-body" data-scroll-region="sidebar"></div>
          </aside>

        <section class="ws-list-pane" data-testid="workspace-list-pane">
          <div class="ws-list-toolbar">
            <div class="ws-search-wrap">
              <span class="ws-search-icon">${renderIcon('search', 'ws-svg-icon ws-search-svg')}</span>
              <input class="ws-search" data-role="search" type="search" placeholder="Search" />
              <button class="ws-search-submit" type="button" data-action="apply-search">Search</button>
            </div>
          </div>
          <div class="ws-pane-head ws-list-pane-head">
              <div>
                <div class="ws-overline" data-testid="workspace-updated-copy"></div>
                <h2 data-region="folder-title"></h2>
              </div>
              <button class="ws-edit-link" type="button" data-testid="workspace-edit-button" data-action="multi-edit" aria-label="Edit" title="Edit">Edit</button>
          </div>
          <div class="ws-status" data-testid="workspace-status" data-tone="good" role="status" aria-live="polite" aria-atomic="true"></div>
          <div class="ws-alerts" data-region="list-alerts"></div>
          <div class="ws-thread-list" data-testid="workspace-thread-list" data-region="thread-list" data-scroll-region="list"></div>
          <div class="ws-fab-refresh" data-region="list-fab" data-refreshing="false"></div>
          <div class="ws-pane-foot" data-region="list-foot"></div>
        </section>

        <section class="ws-reader-pane" data-testid="workspace-reader-pane">
          <div class="ws-pane-head ws-reader-pane-head">
            <div>
              <h2 data-testid="workspace-reader-title"></h2>
            </div>
            <div class="ws-reader-action-row" data-region="reader-actions-top"></div>
          </div>
          <div class="ws-reader-body" data-testid="workspace-reader-body" data-region="reader-body" data-scroll-region="reader"></div>
          <button class="ws-compose-backdrop" type="button" data-region="compose-backdrop" data-open="false" data-action="close-compose" aria-label="Close compose"></button>
          <form class="ws-compose-panel" data-testid="workspace-compose-panel" data-open="false" data-preview="false">
            <div class="ws-compose-head">
              <div class="ws-compose-identity">
                <span class="ws-compose-avatar" data-region="compose-avatar"></span>
                <div class="ws-compose-identity-copy">
                  <div class="ws-compose-account" data-region="compose-account-label"></div>
                  <div class="ws-compose-email" data-region="compose-account-email"></div>
                </div>
              </div>
              <div class="ws-compose-controls">
                <button class="ws-compose-icon-button" type="button" aria-label="More options">
                  ${renderIcon('more', 'ws-svg-icon ws-compose-icon')}
                </button>
                <button class="ws-compose-icon-button" type="button" aria-label="Minimize">
                  ${renderIcon('minimize', 'ws-svg-icon ws-compose-icon')}
                </button>
                <button class="ws-compose-icon-button" type="button" data-action="close-compose" aria-label="Close">
                  ${renderIcon('close', 'ws-svg-icon ws-compose-icon')}
                </button>
              </div>
            </div>
            <div class="ws-compose-body">
              <div class="ws-compose-editor">
                <div class="ws-compose-mode" data-region="compose-mode"></div>
                <div class="ws-compose-select" data-region="compose-account-select"></div>
                <label class="ws-compose-row">
                  <span class="ws-compose-label">To:</span>
                  <input class="ws-field ws-compose-input" data-role="compose-to" placeholder="Recipient" />
                </label>
                <div class="ws-compose-row">
                  <span class="ws-compose-label">Cc/Bcc</span>
                  <div class="ws-compose-inline">
                    <input class="ws-field ws-compose-input" data-role="compose-cc" placeholder="Cc" />
                    <input class="ws-field ws-compose-input" data-role="compose-bcc" placeholder="Bcc" />
                  </div>
                </div>
                <label class="ws-compose-row">
                  <span class="ws-compose-label">Subject:</span>
                  <input class="ws-field ws-compose-input" data-role="compose-subject" placeholder="Subject" />
                </label>
                <textarea class="ws-textarea ws-compose-textarea" data-role="compose-body" placeholder="Write your message"></textarea>
                <input class="ws-file-input" data-role="file-input" type="file" multiple />
                <div class="ws-pill-row ws-attachments" data-region="compose-attachments"></div>
                  <div class="ws-compose-foot">
                    <div class="ws-compose-toolbar">
                      <button class="ws-compose-tool" type="button" data-action="attach" aria-label="Attach file">
                        ${renderIcon('paperclip', 'ws-svg-icon ws-compose-tool-icon')}
                      </button>
                    <button class="ws-compose-tool" type="button" data-action="toggle-preview" aria-label="Preview email">
                      ${renderIcon('preview', 'ws-svg-icon ws-compose-tool-icon')}
                    </button>
                  </div>
                  <div class="ws-compose-actions">
                    <button class="ws-compose-send" type="submit">
                      <span>Send</span>
                      <span class="ws-compose-send-icon">${renderIcon('outbox', 'ws-svg-icon ws-compose-send-svg')}</span>
                    </button>
                  </div>
                </div>
                <div class="ws-compose-meta" data-region="compose-meta"></div>
              </div>
              <aside class="ws-compose-preview" data-region="compose-preview"></aside>
            </div>
          </form>
          <input class="ws-file-input" data-role="custom-domain-icon-input" type="file" accept="image/*" />
        </section>

        <div data-region="context-menu-host"></div>
        <div data-region="manage-host"></div>
        <div data-region="picker-host"></div>
      </div>
    `;

      shellNodes = {
        topSummary: requireShellNode<HTMLElement>('[data-region="top-summary"]'),
        sidebarBody: requireShellNode<HTMLElement>('[data-region="sidebar-body"]'),
        searchInput: requireShellNode<HTMLInputElement>('[data-role="search"]'),
        updatedCopy: requireShellNode<HTMLElement>('[data-testid="workspace-updated-copy"]'),
        folderTitle: requireShellNode<HTMLElement>('[data-region="folder-title"]'),
        editButton: requireShellNode<HTMLButtonElement>('[data-testid="workspace-edit-button"]'),
      status: requireShellNode<HTMLElement>('[data-testid="workspace-status"]'),
      listAlerts: requireShellNode<HTMLElement>('[data-region="list-alerts"]'),
      threadList: requireShellNode<HTMLElement>('[data-region="thread-list"]'),
      listFab: requireShellNode<HTMLElement>('[data-region="list-fab"]'),
      listFoot: requireShellNode<HTMLElement>('[data-region="list-foot"]'),
      readerTitle: requireShellNode<HTMLElement>('[data-testid="workspace-reader-title"]'),
      readerActionsTop: requireShellNode<HTMLElement>('[data-region="reader-actions-top"]'),
      readerBody: requireShellNode<HTMLElement>('[data-region="reader-body"]'),
      contextMenuHost: requireShellNode<HTMLElement>('[data-region="context-menu-host"]'),
      composePanel: requireShellNode<HTMLFormElement>('[data-testid="workspace-compose-panel"]'),
      composeBackdrop: requireShellNode<HTMLElement>('[data-region="compose-backdrop"]'),
      composeAvatar: requireShellNode<HTMLElement>('[data-region="compose-avatar"]'),
      composeMode: requireShellNode<HTMLElement>('[data-region="compose-mode"]'),
      composeAccountLabel: requireShellNode<HTMLElement>('[data-region="compose-account-label"]'),
      composeAccountEmail: requireShellNode<HTMLElement>('[data-region="compose-account-email"]'),
      composeAccountSelect: requireShellNode<HTMLElement>('[data-region="compose-account-select"]'),
      composeTo: requireShellNode<HTMLInputElement>('[data-role="compose-to"]'),
      composeCc: requireShellNode<HTMLInputElement>('[data-role="compose-cc"]'),
      composeBcc: requireShellNode<HTMLInputElement>('[data-role="compose-bcc"]'),
      composeSubject: requireShellNode<HTMLInputElement>('[data-role="compose-subject"]'),
      composeBody: requireShellNode<HTMLTextAreaElement>('[data-role="compose-body"]'),
    composeAttachments: requireShellNode<HTMLElement>('[data-region="compose-attachments"]'),
    composeMeta: requireShellNode<HTMLElement>('[data-region="compose-meta"]'),
    composeSubmit: requireShellNode<HTMLButtonElement>('[data-testid="workspace-compose-panel"] button[type="submit"]'),
    composePreview: requireShellNode<HTMLElement>('[data-region="compose-preview"]'),
    manageHost: requireShellNode<HTMLElement>('[data-region="manage-host"]'),
      pickerHost: requireShellNode<HTMLElement>('[data-region="picker-host"]'),
      utilityMenuHost: requireShellNode<HTMLElement>('[data-region="utility-menu-host"]'),
    };

    return shellNodes;
  };

  const setCachedHtml = (key: string, node: Element, html: string) => {
    if (regionCache.get(key) === html) {
      return;
    }
    node.innerHTML = html;
    regionCache.set(key, html);
  };

  const setCachedText = (key: string, node: HTMLElement, text: string) => {
    if (regionCache.get(key) === text) {
      return;
    }
    node.textContent = text;
    regionCache.set(key, text);
  };

  const setCachedAttr = (key: string, node: HTMLElement, name: string, value: string) => {
    if (regionCache.get(key) === value) {
      return;
    }
    node.setAttribute(name, value);
    regionCache.set(key, value);
  };

  const setInputValue = (node: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    if (node.value !== value) {
      node.value = value;
    }
  };

  const parseAvatarSources = (image: HTMLImageElement) => {
    try {
      const value = JSON.parse(image.dataset.avatarSources ?? '[]');
      return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : [];
    } catch {
      return [];
    }
  };

  const advanceAvatarSource = (image: HTMLImageElement) => {
    const sources = parseAvatarSources(image);
    const currentIndex = Number.parseInt(image.dataset.avatarIndex ?? '0', 10);
    const nextIndex = Number.isFinite(currentIndex) ? currentIndex + 1 : 1;
    const nextSource = sources[nextIndex] ?? null;
    if (!nextSource) {
      return false;
    }
    image.dataset.avatarIndex = String(nextIndex);
    image.closest<HTMLElement>('.ws-thread-icon')?.setAttribute('data-image-state', 'loading');
    image.src = nextSource;
    return true;
  };

  const scheduleMessageFrameResize = (frame: HTMLIFrameElement) => {
    const state = messageFrameResizeQueues.get(frame) ?? { pending: false };
    if (state.pending) {
      return;
    }
    state.pending = true;
    messageFrameResizeQueues.set(frame, state);
    window.requestAnimationFrame(() => {
      state.pending = false;
      resizeMessageFrame(frame);
    });
  };

  const ensureMessageFrameAutoResize = (frame: HTMLIFrameElement, doc: Document) => {
    if (messageFrameResizeObservers.has(frame) || messageFrameMutationObservers.has(frame)) {
      return;
    }
    const schedule = () => scheduleMessageFrameResize(frame);
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(() => {
        schedule();
      });
      if (doc.body) {
        observer.observe(doc.body);
      }
      if (doc.documentElement) {
        observer.observe(doc.documentElement);
      }
      messageFrameResizeObservers.set(frame, observer);
    }
    const mutationTarget = doc.body ?? doc.documentElement;
    if (mutationTarget) {
      const mutationObserver = new MutationObserver(() => {
        schedule();
      });
      mutationObserver.observe(mutationTarget, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
      messageFrameMutationObservers.set(frame, mutationObserver);
    }
    doc.addEventListener(
      'load',
      () => {
        schedule();
      },
      { capture: true },
    );
    doc.addEventListener('readystatechange', schedule);
    doc.defaultView?.addEventListener('resize', schedule);
    if (doc.fonts && typeof doc.fonts.ready?.then === 'function') {
      doc.fonts.ready.then(schedule).catch(() => {
        // Ignore font loading failures; resizing should still happen via other hooks.
      });
    }
  };

  const primeMessageFrameResize = (frame: HTMLIFrameElement) => {
    if (messageFrameResizePrimed.has(frame)) {
      return;
    }
    messageFrameResizePrimed.add(frame);
    window.setTimeout(() => scheduleMessageFrameResize(frame), 120);
    window.setTimeout(() => scheduleMessageFrameResize(frame), 420);
  };

  const loadMoreUnifiedMessages = async () => {
    if (!state.workspace || state.workspace.scope !== 'unified' || !state.unifiedHasMore) {
      return;
    }
    const nextLimit = Math.min(UNIFIED_PAGE_LIMIT_MAX, state.unifiedPageLimit + 1);
    if (nextLimit === state.unifiedPageLimit) {
      state.unifiedHasMore = false;
      render();
      return;
    }
    await loadUnifiedMailbox({
      preserveThread: true,
      background: true,
      maxPages: nextLimit,
      notice: 'Loaded older emails',
    });
  };

  const bindMessageFrameInteractions = (frame: HTMLIFrameElement) => {
    try {
      const doc = frame.contentDocument;
      if (!doc) {
        return;
      }
      if (boundMessageFrameDocuments.get(frame) === doc) {
        return;
      }
      const body = doc.body;
      const rootElement = doc.documentElement;
      if (rootElement) {
        rootElement.style.margin = '0';
        rootElement.style.background = 'transparent';
        rootElement.tabIndex = -1;
      }
      if (body) {
        body.style.margin = '0';
        body.style.background = 'transparent';
        body.tabIndex = -1;
      }
      frame.tabIndex = -1;
      const focusWithoutScroll = (element: HTMLElement | HTMLIFrameElement | null) => {
        if (!element) {
          return false;
        }
        try {
          element.focus({ preventScroll: true });
          return true;
        } catch {
          try {
            element.focus();
            return true;
          } catch {
            return false;
          }
        }
      };
      const isLinkTarget = (event: Event) => {
        const target = event.target;
        const targetNode =
          target && typeof target === 'object' && 'nodeType' in (target as object) ? (target as Node) : null;
        const targetElement =
          targetNode && targetNode.nodeType === Node.ELEMENT_NODE
            ? (targetNode as Element)
            : targetNode?.parentElement ?? null;
        return Boolean(targetElement?.closest('a[href], area[href]'));
      };
      const focusFrameSurface = (event?: Event) => {
        if (event && isLinkTarget(event)) {
          return;
        }
        if (focusWithoutScroll(body)) {
          return;
        }
        if (focusWithoutScroll(rootElement)) {
          return;
        }
        focusWithoutScroll(frame);
      };
      doc.addEventListener(
        'selectionchange',
        () => {
          const selectedText = getSelectionText(doc.defaultView?.getSelection());
          if (selectedText) {
            lastReaderSelectionText = selectedText;
          }
        },
        { capture: true },
      );
      doc.addEventListener(
        'pointerdown',
        (event) => {
          focusFrameSurface(event);
        },
        { capture: true, passive: true },
      );
      doc.addEventListener(
        'mousedown',
        (event) => {
          focusFrameSurface(event);
        },
        { capture: true, passive: true },
      );
      doc.addEventListener(
        'wheel',
        (event) => {
          handleWorkspaceWheel(event, ensureShellNodes().readerBody);
        },
        { capture: true, passive: false },
      );
      doc.addEventListener(
        'keydown',
        (event) => {
          if (handleReaderCopyShortcut(event, doc)) {
            return;
          }
          handleWorkspaceKeydown(event);
        },
        { capture: true },
      );
      const handleMessageFrameLinkEvent = (event: MouseEvent) => {
        if (!isExternalLinkClickEvent(event)) {
          return;
        }
        const target = event.target;
        const targetNode =
          target && typeof target === 'object' && 'nodeType' in (target as object) ? (target as Node) : null;
        const targetElement =
          targetNode && targetNode.nodeType === Node.ELEMENT_NODE
            ? (targetNode as Element)
            : targetNode?.parentElement ?? null;
        if (!targetElement) {
          return;
        }
        const linkCandidate = targetElement.closest('a[href], area[href]');
        if (!linkCandidate) {
          return;
        }
        const tagName = linkCandidate.tagName.toLowerCase();
        if (tagName !== 'a' && tagName !== 'area') {
          return;
        }
        const link = linkCandidate as HTMLAnchorElement | HTMLAreaElement;
        if (!link) {
          return;
        }
        const href = resolveExternalLink(link, doc);
        if (!href) {
          event.preventDefault();
          event.stopPropagation();
          setStatus('Unable to open this link. The address is invalid or unsupported.', 'warn');
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        void openExternalFromReader(href);
      };
      doc.addEventListener('click', handleMessageFrameLinkEvent, { capture: true });
      doc.addEventListener('auxclick', handleMessageFrameLinkEvent, { capture: true });
      ensureMessageFrameAutoResize(frame, doc);
      boundMessageFrameDocuments.set(frame, doc);
    } catch {
      // Ignore frame binding issues; the reader can still render without forwarded input.
    }
  };

  const markMessageFrameLoaded = (frame: HTMLIFrameElement) => {
    const host = frame.closest<HTMLElement>('.ws-message-frame');
    if (host && host.dataset.frameLoading !== 'false') {
      host.dataset.frameLoading = 'false';
      host.removeAttribute('aria-busy');
    }
    frame.dataset.loaded = 'true';
  };

  const resizeMessageFrame = (frame: HTMLIFrameElement) => {
    try {
      const doc = frame.contentDocument;
      if (!doc) {
        return;
      }
      markMessageFrameLoaded(frame);
      bindMessageFrameInteractions(frame);
      const body = doc.body;
      const rootElement = doc.documentElement;
      const height = Math.max(
        body?.scrollHeight ?? 0,
        body?.offsetHeight ?? 0,
        body?.getBoundingClientRect().height ?? 0,
        rootElement?.scrollHeight ?? 0,
        rootElement?.offsetHeight ?? 0,
        rootElement?.getBoundingClientRect().height ?? 0,
        96,
      );
      const nextHeight = `${Math.ceil(height)}px`;
      if (frame.style.height !== nextHeight) {
        frame.style.height = nextHeight;
      }
    } catch {
      // Keep the iframe isolated; a failed resize should not break the reader.
    }
  };

  const syncEmbeddedMedia = () => {
    const nodes = ensureShellNodes();
    nodes.threadList.querySelectorAll<HTMLImageElement>('.ws-thread-avatar-image').forEach((image) => {
      const avatar = image.closest<HTMLElement>('.ws-thread-icon');
      if (!avatar) {
        return;
      }
      if (image.complete) {
        avatar.setAttribute('data-image-state', image.naturalWidth > 0 ? 'loaded' : 'failed');
      }
    });
    nodes.readerBody.querySelectorAll<HTMLIFrameElement>('.ws-message-html').forEach((frame) => {
      if (!messageFrameLoadHandlers.has(frame)) {
        messageFrameLoadHandlers.add(frame);
        frame.addEventListener(
          'load',
          () => {
            markMessageFrameLoaded(frame);
            scheduleMessageFrameResize(frame);
            primeMessageFrameResize(frame);
          },
          { passive: true },
        );
      }
      scheduleMessageFrameResize(frame);
      primeMessageFrameResize(frame);
    });
  };

  const syncStatusRegion = () => {
    const nodes = ensureShellNodes();
    trimLiveActivities();
    const syncingNow =
      state.mailboxRefreshing ||
      state.accounts.some((account) => account.provider === 'gmail' && account.syncState === 'syncing');
    const statusText = String(state.statusText ?? '').trim();
    const effectiveStatusText = statusText;
    const recentActivities = state.liveActivities.filter(
      (entry) => Date.now() - entry.occurredAt <= LIVE_ACTIVITY_RECENT_WINDOW_MS,
    );
    const fallbackActivity = effectiveStatusText ? null : recentActivities[0] ?? state.liveActivities[0] ?? null;
    const workspaceUpdatedAt = state.workspace?.lastUpdatedAt ? new Date(state.workspace.lastUpdatedAt).getTime() : Number.NaN;
    const passiveAgeLabel = Number.isFinite(workspaceUpdatedAt) ? formatActivityAge(workspaceUpdatedAt) : 'now';
    const summaryText = effectiveStatusText || 'Updated';
    const summaryTone = effectiveStatusText ? state.statusTone : 'good';
    const summarySource = effectiveStatusText ? state.statusSource : 'system';
    const shouldRotate = syncingNow || summarySource === 'background';
    const shouldShowAge = !effectiveStatusText || summaryText.toLowerCase() === 'updated';
    const ageLabel = shouldShowAge ? passiveAgeLabel : '';
    const metaLabel = ageLabel;
    const metaClass = 'ws-ticker-age';
    const pulseToken = `${statusRenderPulse}:${fallbackActivity?.id ?? 0}:${fallbackActivity?.count ?? 0}:${summarySource}`;
    const html = summaryText
      ? `
          <div class="ws-ticker-pill" data-tone="${summaryTone}" data-source="${summarySource}" data-rotating="${shouldRotate ? 'true' : 'false'}" data-tick="${pulseToken}" data-countdown="false">
            <span class="ws-ticker-icon-slot" aria-hidden="true">
              <span class="ws-ticker-icon-core"></span>
            </span>
            <span class="ws-ticker-text">${escapeHtml(summaryText)}</span>
            ${metaLabel ? `<span class="${metaClass}">${escapeHtml(metaLabel)}</span>` : ''}
            <span class="ws-ticker-sweep" aria-hidden="true"></span>
          </div>
        `
      : '';
    setCachedHtml('status:html', nodes.status, html);
    setCachedAttr('status:tone', nodes.status, 'data-tone', summaryTone);
    setCachedAttr('status:source', nodes.status, 'data-source', summarySource);
    setCachedAttr('status:visible', nodes.status, 'data-visible', summaryText ? 'true' : 'false');
  };

  const syncUpdatedCopyRegion = (value?: string) => {
    const nodes = ensureShellNodes();
    const updatedCopy = value ?? formatUpdatedCopy();
    const html = renderSyncCluster(updatedCopy);
    const shouldShow = html.trim().length > 0;
    setCachedHtml('list:updated-copy', nodes.updatedCopy, html);
    setCachedAttr('list:updated-copy-visible', nodes.updatedCopy, 'data-visible', shouldShow ? 'true' : 'false');
  };

  const syncComposePanel = (context: RenderContext) => {
    const nodes = ensureShellNodes();
    setCachedAttr('compose:open', nodes.composePanel, 'data-open', String(state.compose.open));
    setCachedAttr('compose:backdrop-open', nodes.composeBackdrop, 'data-open', String(state.compose.open));
    setCachedAttr('compose:preview', nodes.composePanel, 'data-preview', String(state.compose.previewOpen));
    const composeAccount = getAccountById(state.compose.accountId);
    setCachedText(
      'compose:mode',
      nodes.composeMode,
      state.compose.mode === 'new' ? 'Compose' : state.compose.mode === 'reply' ? 'Reply' : 'Reply all',
    );
      setCachedText(
        'compose:account-label',
        nodes.composeAccountLabel,
        composeAccount?.label ?? 'Choose Gmail account',
      );
      setCachedText('compose:account-email', nodes.composeAccountEmail, composeAccount?.email ?? '');
      setCachedText('compose:avatar', nodes.composeAvatar, getInitials(composeAccount?.label ?? 'Gmail'));
      const composeProvider = composeAccount?.provider ?? 'gmail';
      const composeSeed = getAvatarArtSeed(
        composeProvider,
        composeAccount?.label ?? 'Gmail',
        composeAccount?.email ?? null,
        composeAccount?.id ?? null,
      );
      nodes.composeAvatar.dataset.provider = composeProvider;
      nodes.composeAvatar.dataset.avatarArt = getAvatarArtIndex(composeSeed);
      setCachedHtml('compose:account-select', nodes.composeAccountSelect, renderComposeAccountSelect(context));
    setInputValue(nodes.composeTo, state.compose.to);
    setInputValue(nodes.composeCc, state.compose.cc);
    setInputValue(nodes.composeBcc, state.compose.bcc);
    setInputValue(nodes.composeSubject, state.compose.subject);
    setInputValue(nodes.composeBody, state.compose.body);
    setCachedHtml('compose:attachments', nodes.composeAttachments, renderComposeAttachments());
    setCachedHtml('compose:preview', nodes.composePreview, renderComposePreview());
    setCachedText(
      'compose:meta',
      nodes.composeMeta,
      state.compose.draftId ? `Draft ${state.compose.draftId} saved` : 'Drafts autosave while you type',
    );
    const sending = state.busyAction === 'send';
    if (nodes.composeSubmit.disabled !== sending) {
      nodes.composeSubmit.disabled = sending;
    }
  };

  const clampContextMenuPanelToViewport = () => {
    if (!state.contextMenu.open) {
      return;
    }
    const nodes = ensureShellNodes();
    const panel = nodes.contextMenuHost.querySelector<HTMLElement>('.ws-context-menu-panel');
    if (!panel) {
      return;
    }
    const padding = 12;
    const rect = panel.getBoundingClientRect();
    const maxLeft = Math.max(padding, window.innerWidth - rect.width - padding);
    const maxTop = Math.max(padding, window.innerHeight - rect.height - padding);
    const nextLeft = Math.min(Math.max(rect.left, padding), maxLeft);
    const nextTop = Math.min(Math.max(rect.top, padding), maxTop);
    panel.style.left = `${Math.round(nextLeft)}px`;
    panel.style.top = `${Math.round(nextTop)}px`;
  };

  const renderNow = () => {
    if (renderAnimationFrame !== null) {
      window.cancelAnimationFrame(renderAnimationFrame);
      renderAnimationFrame = null;
    }
    const snapshot = captureRenderSnapshot();
    const nodes = ensureShellNodes();
    const context = getRenderContext();
    const readerActions = renderReaderActions();
    const utilityMenu = renderUtilityMenu();
    const contextMenu = renderContextMenu();
    const customDomainIconModal = renderCustomDomainIconCropModal();

    applyThemeFromSettings();
    syncUnifiedAutoRefreshController();
    syncDocumentTitle();
    setCachedHtml('top-summary', nodes.topSummary, renderTopSummary(context));
    setCachedHtml('top:utility-menu', nodes.utilityMenuHost, utilityMenu);
    setInputValue(nodes.searchInput, state.searchQuery);
      syncUpdatedCopyRegion(context.updatedCopy);
      setCachedText('list:folder-title', nodes.folderTitle, context.folderLabel);
      const multiSelectAvailable = isMultiSelectAllowed();
      const multiSelectActive = state.multiSelect.enabled && multiSelectAvailable;
      const editLabel = multiSelectActive ? 'Done' : 'Edit';
      setCachedText('list:edit-label', nodes.editButton, editLabel);
      setCachedAttr('list:edit-action', nodes.editButton, 'data-action', multiSelectActive ? 'cancel-multi-edit' : 'multi-edit');
      setCachedAttr('list:edit-aria', nodes.editButton, 'aria-label', editLabel);
      setCachedAttr('list:edit-title', nodes.editButton, 'title', editLabel);
      syncStatusRegion();
      setCachedHtml('sidebar:body', nodes.sidebarBody, renderSidebarContent(context));
      setCachedHtml('list:alerts', nodes.listAlerts, renderListAlerts());
      setCachedHtml('list:threads', nodes.threadList, renderListRows());
    setCachedHtml('list:foot', nodes.listFoot, renderListFoot(context));
    setCachedHtml('list:fab', nodes.listFab, renderListFab());
    setCachedAttr('list:fab-refreshing', nodes.listFab, 'data-refreshing', String(state.mailboxRefreshing));
    setCachedText('reader:title', nodes.readerTitle, context.readerTitle);
    setCachedHtml('reader:actions:top', nodes.readerActionsTop, readerActions);
    setCachedHtml('reader:body', nodes.readerBody, renderReaderContent());
    syncComposePanel(context);
    setCachedHtml('overlay:context-menu', nodes.contextMenuHost, `${contextMenu}${customDomainIconModal}`);
    setCachedHtml('overlay:manage', nodes.manageHost, renderManagePanel());
    setCachedHtml('overlay:picker', nodes.pickerHost, renderPicker());
    syncCustomDomainIconCropPreview();
    clampContextMenuPanelToViewport();
    if (state.contextMenu.open) {
      window.requestAnimationFrame(() => {
        clampContextMenuPanelToViewport();
      });
    }
    getTrackedScrollRegion();
    restoreRenderSnapshot(snapshot);
    syncEmbeddedMedia();
  };

  const render = () => {
    if (renderAnimationFrame !== null) {
      return;
    }
    renderAnimationFrame = window.requestAnimationFrame(() => {
      renderAnimationFrame = null;
      renderNow();
    });
  };

  let lastAccountsRenderKey = getRenderableAccountsKey(state.accounts);
  const handleContainerLinkEvent = (event: MouseEvent) => {
    const anchor = getClosest<HTMLAnchorElement | HTMLAreaElement>(event.target, 'a[href], area[href]');
    if (!anchor || !isExternalLinkClickEvent(event)) {
      return false;
    }
    const href = resolveExternalLink(anchor, anchor.ownerDocument ?? document);
    if (href) {
      event.preventDefault();
      event.stopPropagation();
      void openExternalFromReader(href);
      return true;
    }
    event.preventDefault();
    event.stopPropagation();
    setStatus('Unable to open this link. The address is invalid or unsupported.', 'warn');
    return true;
  };

  container.addEventListener('click', (event) => {
    if (handleContainerLinkEvent(event)) {
      return;
    }

    const selectionActive = hasActiveReaderSelection();
    const rowClickTarget = getClosest(event.target, '[data-thread-id], [data-unified-id]');
    if (longPressActivated) {
      longPressActivated = false;
      if (rowClickTarget) {
        return;
      }
    }
    if (Date.now() < suppressClickUntil && rowClickTarget) {
      return;
    }
    const selectionBlocksRowClick = rowClickTarget ? selectionActive : false;
    const contextActionButton = getClosest<HTMLElement>(event.target, '[data-context-action]');
    if (contextActionButton?.dataset.contextAction) {
      handleContextAction(contextActionButton.dataset.contextAction);
      return;
    }

    const bulkActionButton = getClosest<HTMLElement>(event.target, '[data-bulk-action]');
    if (bulkActionButton?.dataset.bulkAction) {
      handleBulkAction(bulkActionButton.dataset.bulkAction);
      return;
    }

    if (state.contextMenu.open && !getClosest(event.target, '.ws-context-menu-panel')) {
      closeInlineMenus();
      render();
    }

    const unifiedButton = getClosest<HTMLElement>(event.target, '[data-unified-id]');
    if (unifiedButton) {
      if (selectionBlocksRowClick) {
        return;
      }
      const nextId = unifiedButton.dataset.unifiedId ?? null;
      if (state.multiSelect.enabled && isMultiSelectAllowed()) {
        if (nextId && getClosest(event.target, '.ws-thread-select')) {
          toggleMultiSelectThread(nextId);
          return;
        }
        // Exit multi-select when opening a conversation from the row body.
        clearMultiSelect();
      }
      selectUnifiedMessage(nextId, {
        notice: null,
        markAsReadOnView: true,
        explicit: true,
      });
      return;
    }

    const threadButton = getClosest<HTMLElement>(event.target, '[data-thread-id]');
    if (threadButton) {
      if (selectionBlocksRowClick) {
        return;
      }
      if (state.multiSelect.enabled && isMultiSelectAllowed()) {
        const threadId = threadButton.dataset.threadId ?? null;
        if (threadId && getClosest(event.target, '.ws-thread-select')) {
          toggleMultiSelectThread(threadId);
          return;
        }
        // Exit multi-select when opening a conversation from the row body.
        clearMultiSelect();
      }
      selectGmailThread(threadButton.dataset.threadId ?? null, {
        notice: null,
        markAsReadOnView: true,
        explicit: true,
      });
      return;
    }

    const folderButton = getClosest<HTMLElement>(event.target, '[data-folder-id]');
    if (folderButton) {
      const folderId = (folderButton.dataset.folderId as WorkspaceFolderId | undefined) ?? 'INBOX';
      state.selectedLabelId = folderId;
      state.selectedLabelName = getFolderDisplayName(folderId);
      void selectFolder(folderId);
      return;
    }

    const gmailListToggle = getClosest<HTMLElement>(event.target, '[data-gmail-list-toggle]');
    if (gmailListToggle) {
      state.gmailAccountsExpanded = !state.gmailAccountsExpanded;
      render();
      return;
    }

    const accountButton = getClosest<HTMLElement>(event.target, '[data-select-account]');
    if (accountButton) {
      const accountId = accountButton.dataset.selectAccount ?? '';
      if (accountId) {
        void selectAccountView(accountId);
      }
      return;
    }

    const viewButton = getClosest<HTMLElement>(event.target, '[data-view]');
    if (viewButton?.dataset.view === 'unified') {
      void selectUnifiedView();
      return;
    }

    const toggleSettingButton = getClosest<HTMLElement>(event.target, '[data-toggle-setting]');
    if (toggleSettingButton) {
      const key = toggleSettingButton.dataset.toggleSetting as keyof AppSettings;
      void toggleSetting(key);
      return;
    }

    const openAccountButton = getClosest<HTMLElement>(event.target, '[data-open-account]');
    if (openAccountButton) {
      const accountId = openAccountButton.dataset.openAccount ?? '';
      if (accountId) {
        void selectAccountView(accountId);
      }
      return;
    }

    const reconnectButton = getClosest<HTMLElement>(event.target, '[data-reconnect-account]');
    if (reconnectButton) {
      const accountId = reconnectButton.dataset.reconnectAccount ?? '';
      if (accountId) {
        void window.protonCompanion.accounts.reconnect(accountId).catch((error) => {
          setStatus(String(error || 'Failed to reconnect account.'), 'danger');
        });
      }
      return;
    }

    const removeButton = getClosest<HTMLElement>(event.target, '[data-remove-account]');
    if (removeButton) {
      const accountId = removeButton.dataset.removeAccount ?? '';
      if (accountId) {
        void window.protonCompanion.accounts.remove(accountId).catch((error) => {
          setStatus(String(error || 'Failed to remove account.'), 'danger');
        });
      }
      return;
    }

    const renameButton = getClosest<HTMLElement>(event.target, '[data-save-rename]');
    if (renameButton) {
      const accountId = renameButton.dataset.saveRename ?? '';
      if (accountId) {
        void saveRename(accountId);
      }
      return;
    }

    const removeAttachmentButton = getClosest<HTMLElement>(event.target, '[data-remove-attachment]');
    if (removeAttachmentButton) {
      const index = Number.parseInt(removeAttachmentButton.dataset.removeAttachment ?? '-1', 10);
      if (Number.isFinite(index) && index >= 0) {
        state.compose.attachments.splice(index, 1);
        render();
        queueDraftSave();
      }
      return;
    }

    const downloadButton = getClosest<HTMLElement>(event.target, '[data-download-attachment]');
    if (downloadButton) {
      if (!state.selectedThreadAccountId) {
        return;
      }
      const attachmentId = downloadButton.dataset.downloadAttachment ?? '';
      const messageId = downloadButton.dataset.messageId ?? '';
      const filename = downloadButton.dataset.filename ?? 'attachment';
      void window.protonCompanion.gmail
        .downloadAttachment(state.selectedThreadAccountId, messageId, attachmentId, filename)
        .then(() => {
          setStatus(`Saved ${filename}`);
        })
        .catch((error) => {
          setStatus(String(error || 'Failed to download attachment.'), 'danger');
        });
      return;
    }

    const messageToggle = getClosest<HTMLElement>(event.target, '[data-message-toggle]');
    if (messageToggle) {
      const messageId = messageToggle.dataset.messageToggle ?? '';
      if (messageId) {
        if (expandedBodyMessageIds.has(messageId)) {
          expandedBodyMessageIds.delete(messageId);
        } else {
          expandedBodyMessageIds.add(messageId);
        }
        render();
      }
      return;
    }

    const detailToggle = getClosest<HTMLElement>(event.target, '[data-detail-toggle]');
    if (detailToggle) {
      const messageId = detailToggle.dataset.detailToggle ?? '';
      if (messageId) {
        if (expandedMessageIds.has(messageId)) {
          expandedMessageIds.delete(messageId);
        } else {
          expandedMessageIds.add(messageId);
        }
        render();
      }
      return;
    }

    const actionButton = getClosest<HTMLElement>(event.target, '[data-action]');
    if (actionButton?.dataset.action) {
      handleAction(actionButton.dataset.action);
    }
  });

  container.addEventListener('auxclick', (event) => {
    if (handleContainerLinkEvent(event)) {
      return;
    }
  });

  container.addEventListener(
    'pointerdown',
    (event) => {
      if (!(event instanceof PointerEvent) || event.button !== 0) {
        clearLongPress();
        return;
      }
      // Keep desktop row clicks reliable; only use long-press on touch input.
      if (event.pointerType !== 'touch') {
        clearLongPress();
        return;
      }
      const row = getClosest<HTMLElement>(event.target, '[data-thread-id], [data-unified-id]');
      if (!row) {
        clearLongPress();
        return;
      }
      const threadId = row.dataset.threadId ?? null;
      const unifiedId = row.dataset.unifiedId ?? null;
      const targetId = unifiedId ?? threadId;
      if (!targetId || !isMultiSelectAllowed()) {
        clearLongPress();
        return;
      }
      if (longPressTargetId) {
        return;
      }
      const started = startLongPress(targetId, event);
      if (!started) {
        return;
      }
      try {
        container.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures.
      }
    },
    { capture: true },
  );

  container.addEventListener('pointerup', (event) => {
    commitLongPressIfElapsed();
    if (event instanceof PointerEvent && container.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId);
    }
    clearLongPress();
  });

  container.addEventListener('pointercancel', (event) => {
    if (event instanceof PointerEvent && container.hasPointerCapture(event.pointerId)) {
      container.releasePointerCapture(event.pointerId);
    }
    clearLongPress();
  });

  container.addEventListener(
    'mousedown',
    (event) => {
      if (typeof PointerEvent !== 'undefined') {
        return;
      }
      if (!(event instanceof MouseEvent) || event.button !== 0) {
        clearLongPress();
        return;
      }
      if (longPressTargetId) {
        return;
      }
      const row = getClosest<HTMLElement>(event.target, '[data-thread-id], [data-unified-id]');
      if (!row) {
        clearLongPress();
        return;
      }
      const targetId = row.dataset.unifiedId ?? row.dataset.threadId ?? null;
      if (!targetId || !isMultiSelectAllowed()) {
        clearLongPress();
        return;
      }
      startLongPress(targetId, event);
    },
    { capture: true },
  );

  container.addEventListener('mouseup', () => {
    commitLongPressIfElapsed();
    clearLongPress();
  });

  window.addEventListener('blur', () => {
    clearLongPress();
  });

  container.addEventListener('contextmenu', (event) => {
    clearLongPress();
    const row = getClosest<HTMLElement>(event.target, '[data-thread-id], [data-unified-id], [data-proton-id]');
    if (!row) {
      return;
    }
    const target = resolveContextMenuTarget(row);
    if (!target) {
      return;
    }
    event.preventDefault();
    state.contextMenu = {
      open: true,
      x: event.clientX,
      y: event.clientY,
      target,
    };
    state.utilityMenuOpen = false;
    state.readerMenuOpen = false;
    state.pickerOpen = false;
    render();
  });

  container.addEventListener('pointerdown', (event) => {
    if (!(event instanceof PointerEvent)) {
      return;
    }
    beginCustomDomainIconCropDrag(event);
  });

  container.addEventListener('pointermove', (event) => {
    if (!(event instanceof PointerEvent)) {
      return;
    }
    moveCustomDomainIconCropDrag(event);
  });

  container.addEventListener('pointerup', (event) => {
    if (!(event instanceof PointerEvent)) {
      return;
    }
    endCustomDomainIconCropDrag(event);
  });

  container.addEventListener('pointercancel', (event) => {
    if (!(event instanceof PointerEvent)) {
      return;
    }
    endCustomDomainIconCropDrag(event);
  });

  container.addEventListener('input', (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && state.customDomainIconCrop?.open) {
      if (target.dataset.role === 'custom-domain-icon-zoom') {
        const nextZoom = Number.parseFloat(target.value) / 100;
        state.customDomainIconCrop.zoom = Number.isFinite(nextZoom) ? Math.max(1, Math.min(4.5, nextZoom)) : 1;
        render();
        return;
      }
    }
    if (target instanceof HTMLInputElement && target.dataset.renameInput) {
      state.renameDrafts[target.dataset.renameInput] = target.value;
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'add-proton-input') {
      state.addProtonLabel = target.value;
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'gmail-oauth-client-id') {
      state.gmailOAuthDraft.clientId = target.value;
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'gmail-oauth-client-secret') {
      state.gmailOAuthDraft.clientSecret = target.value;
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'search') {
      state.searchQuery = target.value;
      return;
    }
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      return;
    }
    switch (target.dataset.role) {
      case 'compose-to':
        state.compose.to = target.value;
        queueDraftSave();
        return;
      case 'compose-cc':
        state.compose.cc = target.value;
        queueDraftSave();
        return;
      case 'compose-bcc':
        state.compose.bcc = target.value;
        queueDraftSave();
        return;
      case 'compose-subject':
        state.compose.subject = target.value;
        queueDraftSave();
        return;
      case 'compose-body':
        state.compose.body = target.value;
        queueDraftSave();
        return;
      default:
        return;
    }
  });

  container.addEventListener('change', (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.dataset.role === 'compose-account') {
      state.compose.accountId = target.value || null;
      queueDraftSave();
      return;
    }
    if (target instanceof HTMLSelectElement && target.dataset.role === 'theme-select') {
      void setTheme(target.value as WorkspaceTheme);
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'file-input') {
      void attachFiles(target.files).finally(() => {
        target.value = '';
      });
      return;
    }
    if (target instanceof HTMLInputElement && target.dataset.role === 'custom-domain-icon-input') {
      void handleCustomDomainIconFileSelection(target.files).finally(() => {
        target.value = '';
      });
    }
  });

  container.addEventListener(
    'wheel',
    (event) => {
      handleWorkspaceWheel(event);
    },
    { capture: true, passive: false },
  );
  container.addEventListener('pointerover', trackScrollRegion, { capture: true, passive: true });
  container.addEventListener('mousemove', trackScrollRegion, { capture: true, passive: true });
  container.addEventListener('focusin', trackScrollRegion, { capture: true });

  window.addEventListener('keydown', handleWorkspaceKeydown);

  container.addEventListener('submit', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLFormElement) || !target.classList.contains('ws-compose-panel')) {
      return;
    }
    event.preventDefault();
    void sendCompose();
  });

  container.addEventListener(
    'load',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLIFrameElement && target.classList.contains('ws-message-html')) {
        markMessageFrameLoaded(target);
        resizeMessageFrame(target);
        return;
      }
      if (target instanceof HTMLImageElement && target.classList.contains('ws-thread-avatar-image')) {
        target.closest<HTMLElement>('.ws-thread-icon')?.setAttribute('data-image-state', 'loaded');
      }
    },
    true,
  );

  container.addEventListener(
    'error',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.classList.contains('ws-thread-avatar-image')) {
        if (advanceAvatarSource(target)) {
          return;
        }
        target.closest<HTMLElement>('.ws-thread-icon')?.setAttribute('data-image-state', 'failed');
      }
    },
    true,
  );

  window.addEventListener('pointerdown', markInteraction, { capture: true, passive: true });
  window.addEventListener('pointerdown', trackScrollRegion, { capture: true, passive: true });
  window.addEventListener(
    'wheel',
    (event) => {
      handleWorkspaceWheel(event);
    },
    { capture: true, passive: false },
  );
  window.addEventListener('wheel', markInteraction, { capture: true, passive: true });
  window.addEventListener('scroll', markInteraction, { capture: true, passive: true });
  window.addEventListener('keydown', markInteraction, { capture: true });
  window.addEventListener('focusin', markInteraction, { capture: true });
  window.addEventListener('resize', () => {
    syncEmbeddedMedia();
    clampContextMenuPanelToViewport();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      clearLongPress();
      closeInlineMenus();
      render();
    }
  });

  window.protonCompanion.onAccountsChanged((accounts) => {
    const workspaceAccountId =
      state.workspace && state.workspace.scope !== 'unified' ? state.workspace.accountId : null;
    const previousWorkspaceAccountAvailable =
      workspaceAccountId !== null && Boolean(getAccountById(workspaceAccountId));
    const nextKey = getRenderableAccountsKey(accounts);
    state.accounts = accounts;
    prunePersistedMailboxSnapshot(accounts);
    syncLastKnownProtonAccount(accounts, state.settings);
    const nextWorkspaceAccountAvailable =
      workspaceAccountId !== null && Boolean(getAccountById(workspaceAccountId));
    if (nextKey === lastAccountsRenderKey) {
      if (!previousWorkspaceAccountAvailable && nextWorkspaceAccountAvailable) {
        void loadMailboxForCurrentView({
          resetSelection: true,
          preserveThread: false,
        });
      }
      return;
    }
    lastAccountsRenderKey = nextKey;
    render();
    if (!previousWorkspaceAccountAvailable && nextWorkspaceAccountAvailable) {
      void loadMailboxForCurrentView({
        resetSelection: true,
        preserveThread: false,
      });
    }
  });

  window.protonCompanion.onSettingsChanged((settings) => {
    state.settings = settings;
    syncLastKnownProtonAccount(state.accounts, settings);
    applyThemeFromSettings(settings);
    render();
  });

  window.protonCompanion.onRuntimeChanged((runtime) => {
    state.runtime = runtime;
    syncDocumentTitle();
    render();
  });

  window.protonCompanion.onWorkspaceChanged((workspace) => {
    const previousWorkspace = state.workspace;
    const previousKey = getWorkspaceLoadKey(previousWorkspace);
    const nextKey = getWorkspaceLoadKey(workspace);
    const mailboxTargetChanged = previousKey !== nextKey;

    state.workspace = workspace;
    state.selectedLabelId = workspace.folderId;
    state.selectedLabelName = getFolderDisplayName(workspace.folderId);
    syncUnifiedAutoRefreshController();
    render();
    if (suppressWorkspaceEventLoadKey === nextKey) {
      suppressWorkspaceEventLoadKey = null;
      return;
    }
    if (mailboxTargetChanged) {
      clearBufferedReaderUpdates();
      state.lastMailboxUpdateReason = null;
      state.lastManualRefreshAt = null;
      clearActiveSelection({ renderAfter: false, snapshot: false });
      clearExplicitGmailSelection();
      void loadMailboxForCurrentView({
        resetSelection: true,
        preserveThread: false,
      });
    }
  });

  window.protonCompanion.onWorkspaceMailboxUpdated((update) => {
    if (suppressManualMailboxUpdate && update.reason === 'manual') {
      suppressManualMailboxUpdate = false;
      return;
    }
    if (state.workspace) {
      state.workspace = {
        ...state.workspace,
        mailboxVersion: update.version,
        lastUpdatedAt: update.occurredAt,
      };
      state.lastMailboxUpdateReason = update.reason;
      if (shellNodes) {
        const context = getRenderContext();
        syncUpdatedCopyRegion(context.updatedCopy);
      }
    }
    scheduleSilentMailboxRefresh(update);
  });

  window.protonCompanion.onMailto((url) => {
    void applyMailto(url);
  });

  window.addEventListener('proton-companion:runtime-open-panel', () => {
    setManageOpen(true, 'runtime-open-panel');
    state.pickerOpen = false;
    render();
  });

  window.addEventListener('proton-companion:runtime-notice', (event) => {
    const detail = (event as CustomEvent<{ message?: string; tone?: string }>).detail ?? {};
    if (!detail.message) {
      return;
    }
    const tone = detail.tone === 'danger' ? 'danger' : detail.tone === 'warn' ? 'warn' : 'good';
    setStatus(detail.message, tone, {
      source: 'system',
      sticky: tone !== 'good',
    });
  });

  window.addEventListener('proton-companion:gmail-open-thread', (event) => {
    const detail = (event as CustomEvent<{ accountId?: string; threadId?: string }>).detail ?? {};
    if (!detail.accountId) {
      return;
    }
    void (async () => {
      clearExplicitGmailSelection();
      suppressWorkspaceEventLoadKey = createWorkspaceLoadKey('gmail', detail.accountId ?? null, 'INBOX');
      state.workspace = await window.protonCompanion.workspace.setMailbox({
        scope: 'gmail',
        accountId: detail.accountId ?? null,
        folderId: 'INBOX',
      });
      state.selectedLabelId = state.workspace.folderId;
      state.selectedLabelName = getFolderDisplayName(state.workspace.folderId);
      state.selectedThreadId = detail.threadId ?? null;
      await loadMailboxForCurrentView({
        preserveThread: false,
      });
    })();
  });

  const refreshUpdatedCopy = () => {
    if (!shellNodes) {
      return;
    }
    const updatedCopy = formatUpdatedCopy();
    syncUpdatedCopyRegion(updatedCopy);
    syncStatusRegion();
  };

  window.setInterval(refreshUpdatedCopy, 60_000);

  const restoredMailbox = restorePersistedMailboxSnapshot();
  if (restoredMailbox) {
    state.loadingMailbox = false;
    state.mailboxRefreshing = false;
  }
  renderNow();
  await loadMailboxForCurrentView({
    resetSelection: true,
    preserveThread: false,
    background: restoredMailbox,
  });
  clearActiveSelection();
}

function escapeHtml(value: string) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getHttpBaseUri(doc: Document) {
  const candidates = [doc.baseURI, doc.URL];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() && /^https?:/i.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

const DEFAULT_MESSAGE_LINK_BASE = 'https://mail.google.com/';

function normalizeHttpBaseCandidate(rawHref: string, fallbackBase: string | null = null) {
  const href = rawHref.trim();
  if (!href) {
    return null;
  }
  if (href.startsWith('//')) {
    return `https:${href}`;
  }
  if (/^https?:/i.test(href)) {
    return href;
  }
  if (!fallbackBase) {
    return null;
  }
  try {
    const resolved = new URL(href, fallbackBase).toString();
    return /^https?:/i.test(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function getMessageLinkFallbackBase(doc: Document) {
  const explicitBase = doc.querySelector<HTMLBaseElement>('base[href]');
  if (explicitBase) {
    const normalizedBase = normalizeHttpBaseCandidate(explicitBase.getAttribute('href') ?? '', DEFAULT_MESSAGE_LINK_BASE);
    if (normalizedBase) {
      return normalizedBase;
    }
  }

  const links = doc.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>('a[href], area[href]');
  for (const link of Array.from(links)) {
    const normalized = normalizeHttpBaseCandidate(link.getAttribute('href') ?? '');
    if (normalized) {
      return normalized;
    }
  }

  return DEFAULT_MESSAGE_LINK_BASE;
}

function normalizeExternalHref(rawHref: string, doc: Document, fallbackBaseUri: string | null = null) {
  const href = rawHref.trim();
  if (!href || href === '#') {
    return null;
  }
  if (/^(javascript|data):/i.test(href)) {
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return /^(https?:|mailto:|tel:)/i.test(href) ? href : null;
  }
  if (href.startsWith('//')) {
    return `https:${href}`;
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(href)) {
    return `mailto:${href}`;
  }
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/?#].*)?$/i.test(href)) {
    return `https://${href}`;
  }
  const baseUri = getHttpBaseUri(doc) ?? fallbackBaseUri;
  if (!baseUri) {
    return null;
  }
  try {
    const resolved = new URL(href, baseUri).toString();
    return /^(https?:|mailto:|tel:)/i.test(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function buildMessageSrcDoc(
  htmlBody: string,
  options: {
    mode?: 'light' | 'dark';
  } = {},
) {
  const source = htmlBody ?? '';
  const safeBody = normalizeMessageHtmlLinks(source);
  const mode = options.mode === 'dark' ? 'dark' : 'light';
  const baseTextColor = mode === 'dark' ? '#eaf2ff' : '#1f2e45';
  const linkColor = mode === 'dark' ? '#8fd6ff' : '#1b6dd8';
  const bodyBackground = 'transparent';
  const textShadow = mode === 'dark' ? '0 1px 2px rgba(2, 8, 20, 0.45)' : 'none';
  const tableBorderColor = mode === 'dark' ? 'rgba(197, 221, 255, 0.26)' : 'rgba(136, 164, 198, 0.34)';
  const selectionColor = mode === 'dark' ? '#ffffff' : '#0f2239';
  const darkGlassCss =
    mode === 'dark'
      ? `
      html, body {
        overflow: hidden !important;
        background: transparent !important;
      }
      body {
        border-radius: 12px;
        padding: 14px 16px;
        box-shadow: none !important;
        color: ${baseTextColor} !important;
        text-shadow: ${textShadow} !important;
      }
      body, p, div, span, li, td, th, h1, h2, h3, h4, h5, h6, strong, em, small, pre, code, blockquote, font {
        color: ${baseTextColor} !important;
        text-shadow: ${textShadow} !important;
      }
      [style*="color"], [style*="COLOR"], [color], font[color] {
        color: ${baseTextColor} !important;
      }
      a, a *, a:visited, a:active {
        color: ${linkColor} !important;
      }
      table, tbody, thead, tfoot, tr, td, th {
        background: transparent !important;
        border-color: ${tableBorderColor} !important;
      }
      body *, body[bgcolor], [bgcolor], [background], [style*="background"], [style*="BACKGROUND"] {
        background: transparent !important;
        background-color: transparent !important;
        background-image: none !important;
      }
      [style*="box-shadow"], [style*="BOX-SHADOW"] {
        box-shadow: none !important;
      }
    `
      : '';
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      *, *::before, *::after {
        box-sizing: border-box;
      }
      html, body {
        margin: 0;
        padding: 0;
        overflow: hidden;
      }
      body {
        font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
        font-size: 14px;
        line-height: 1.55;
        word-break: break-word;
        overflow-wrap: anywhere;
        background: ${bodyBackground};
        color: ${baseTextColor};
        user-select: text;
        -webkit-user-select: text;
      }
      body, p, div, span, li, td, th, h1, h2, h3, h4, h5, h6 {
        color: inherit;
      }
      a {
        color: ${linkColor} !important;
      }
      ::selection {
        background: rgba(76, 161, 255, 0.7);
        color: ${selectionColor};
      }
      pre {
        white-space: pre-wrap;
        word-break: break-word;
      }
      img, svg, video, canvas {
        max-width: 100%;
        height: auto;
      }
      table {
        max-width: 100%;
      }
      td, th {
        word-break: break-word;
      }
      ${darkGlassCss}
    </style>
  </head>
  <body>${safeBody}</body>
</html>`;
}

function normalizeMessageHtmlLinks(htmlBody: string) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlBody, 'text/html');
    const linkFallbackBase = getMessageLinkFallbackBase(doc);
    doc.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>('a[href], area[href]').forEach((link) => {
      link.setAttribute('target', '_blank');
      const existingRel = link.getAttribute('rel') ?? '';
      const relParts = new Set(
        existingRel
          .split(/\s+/)
          .map((part) => part.trim().toLowerCase())
          .filter(Boolean),
      );
      relParts.add('noopener');
      relParts.add('noreferrer');
      link.setAttribute('rel', Array.from(relParts).join(' '));
      const normalizedHref = normalizeExternalHref(link.getAttribute('href') ?? '', doc, linkFallbackBase);
      if (normalizedHref) {
        link.setAttribute('href', normalizedHref);
      }
    });
    return doc.body?.innerHTML ?? htmlBody;
  } catch {
    return htmlBody;
  }
}

function escapeAttribute(value: string) {
  return escapeHtml(value).replace(/\n/g, '&#10;');
}

