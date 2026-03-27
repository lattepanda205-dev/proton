import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { app } from 'electron';

import {
  ACCOUNT_PARTITION_PREFIX,
  DEFAULT_ACCOUNTS,
  DEFAULT_SETTINGS,
  SETTINGS_FILE_NAME,
  WINDOW_DEFAULT_BOUNDS,
} from '../shared/constants';
import type {
  AccountConfig,
  AccountStatus,
  AppSettings,
  GmailAccountConfig,
  ProtonAccountConfig,
  SettingKey,
  WindowBoundsState,
} from '../shared/contracts';

const SETTINGS_SCHEMA_VERSION = 12;

function sanitizeAccount(candidate: unknown, index: number): AccountConfig | null {
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }

  const raw = candidate as Record<string, unknown>;
  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
    return null;
  }

  const id = raw.id.trim();
  const label =
    typeof raw.label === 'string' && raw.label.trim().length > 0 ? raw.label.trim() : `Account ${index + 1}`;
  const provider = raw.provider === 'gmail' ? 'gmail' : 'proton';
  const email = typeof raw.email === 'string' && raw.email.trim().length > 0 ? raw.email.trim() : null;
  const status = sanitizeAccountStatus(raw.status);

  if (provider === 'gmail') {
    const tokenKey =
      typeof raw.tokenKey === 'string' && raw.tokenKey.trim().length > 0 ? raw.tokenKey.trim() : `gmail-${id}`;

    const gmailAccount: GmailAccountConfig = {
      id,
      provider,
      label,
      email,
      status,
      tokenKey,
    };
    return gmailAccount;
  }

  const partition =
    typeof raw.partition === 'string' && raw.partition.trim().length > 0
      ? raw.partition.trim()
      : `${ACCOUNT_PARTITION_PREFIX}${id}`;

  const protonAccount: ProtonAccountConfig = {
    id,
    provider: 'proton',
    label,
    email,
    status,
    partition,
  };
  return protonAccount;
}

function sanitizeAccountStatus(candidate: unknown): AccountStatus {
  switch (candidate) {
    case 'reauth_required':
    case 'error':
      return candidate;
    default:
      return 'connected';
  }
}

function sanitizeWorkspaceFolderId(candidate: unknown): AppSettings['workspaceFolderId'] {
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

function sanitizeWorkspaceScope(
  candidate: unknown,
  accounts: AccountConfig[],
  workspaceAccountId: string | null,
  legacyWorkspaceViewMode: 'unified' | 'account',
): AppSettings['workspaceScope'] {
  if (candidate === 'unified') {
    return 'unified';
  }
  if (candidate === 'gmail' && workspaceAccountId) {
    const account = accounts.find((entry) => entry.id === workspaceAccountId);
    if (account?.provider === candidate) {
      return candidate;
    }
  }
  if (legacyWorkspaceViewMode === 'account' && workspaceAccountId) {
    const account = accounts.find((entry) => entry.id === workspaceAccountId);
    if (account?.provider === 'gmail') {
      return account.provider;
    }
  }
  return DEFAULT_SETTINGS.workspaceScope;
}

function sanitizeTheme(candidate: unknown): AppSettings['theme'] {
  switch (candidate) {
    case 'volt':
    case 'crimson':
    case 'glacier':
    case 'aurora':
    case 'graphite':
    case 'flare':
      return candidate;
    case 'mint':
      return 'volt';
    case 'cloud':
      return 'glacier';
    case 'sand':
      return 'crimson';
    case 'bluemail':
    case 'jade':
    case 'lilac':
      return 'volt';
    case 'sunrise':
    case 'amber':
      return 'crimson';
    case 'midnight':
    case 'cobalt':
    case 'forest':
      return 'aurora';
    case 'neon':
    case 'merlot':
    case 'ember':
      return 'flare';
    default:
      return DEFAULT_SETTINGS.theme;
  }
}

function sanitizeLastActivePrimarySurface(
  candidate: unknown,
  accounts: AccountConfig[],
  activeAccountId: string | null,
): AppSettings['lastActivePrimarySurface'] {
  if (candidate && typeof candidate === 'object') {
    const raw = candidate as Record<string, unknown>;
    if (raw.kind === 'proton' && typeof raw.accountId === 'string' && raw.accountId.trim().length > 0) {
      const accountId = raw.accountId.trim();
      if (accounts.some((account) => account.id === accountId && account.provider === 'proton')) {
        return {
          kind: 'proton',
          accountId,
        };
      }
    }
    if (raw.kind === 'workspace') {
      return {
        kind: 'workspace',
        accountId: null,
      };
    }
  }

  if (
    activeAccountId &&
    accounts.some((account) => account.id === activeAccountId && account.provider === 'proton')
  ) {
    return {
      kind: 'proton',
      accountId: activeAccountId,
    };
  }

  return structuredClone(DEFAULT_SETTINGS.lastActivePrimarySurface);
}

function sanitizeAccounts(candidate: unknown) {
  if (!Array.isArray(candidate)) {
    return structuredClone(DEFAULT_ACCOUNTS);
  }

  const accounts = candidate
    .map((entry, index) => sanitizeAccount(entry, index))
    .filter((entry): entry is AccountConfig => entry !== null);

  return accounts.length > 0 ? accounts : structuredClone(DEFAULT_ACCOUNTS);
}

function sanitizeWindowBounds(candidate: unknown): WindowBoundsState | null {
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }

  const raw = candidate as Record<string, unknown>;
  const width = typeof raw.width === 'number' ? raw.width : WINDOW_DEFAULT_BOUNDS.width;
  const height = typeof raw.height === 'number' ? raw.height : WINDOW_DEFAULT_BOUNDS.height;
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }

  return {
    x: typeof raw.x === 'number' ? raw.x : undefined,
    y: typeof raw.y === 'number' ? raw.y : undefined,
    width,
    height,
    maximized: raw.maximized === true,
  };
}

function sanitizeSettings(candidate: unknown) {
  if (!candidate || typeof candidate !== 'object') {
    return {
      schemaVersion: 0,
      settings: structuredClone(DEFAULT_SETTINGS),
    };
  }

  const raw = candidate as Record<string, unknown>;
  const schemaVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;
  const accounts = sanitizeAccounts(raw.accounts);
  const activeAccountId =
    typeof raw.activeAccountId === 'string' && raw.activeAccountId.trim().length > 0
      ? raw.activeAccountId.trim()
      : DEFAULT_SETTINGS.activeAccountId;
  const workspaceAccountId =
    typeof raw.workspaceAccountId === 'string' && raw.workspaceAccountId.trim().length > 0
      ? raw.workspaceAccountId.trim()
      : DEFAULT_SETTINGS.workspaceAccountId;
  const legacyWorkspaceViewMode = raw.workspaceViewMode === 'account' ? 'account' : 'unified';

  return {
    schemaVersion,
    settings: {
      notificationsEnabled:
        typeof raw.notificationsEnabled === 'boolean' ? raw.notificationsEnabled : DEFAULT_SETTINGS.notificationsEnabled,
      closeToTray:
        typeof raw.closeToTray === 'boolean' ? raw.closeToTray : DEFAULT_SETTINGS.closeToTray,
      launchOnLogin: typeof raw.launchOnLogin === 'boolean' ? raw.launchOnLogin : DEFAULT_SETTINGS.launchOnLogin,
      startMinimized: typeof raw.startMinimized === 'boolean' ? raw.startMinimized : DEFAULT_SETTINGS.startMinimized,
      defaultMailtoHandler:
        typeof raw.defaultMailtoHandler === 'boolean'
          ? raw.defaultMailtoHandler
          : DEFAULT_SETTINGS.defaultMailtoHandler,
      externalLogoEnrichmentEnabled:
        typeof raw.externalLogoEnrichmentEnabled === 'boolean'
          ? raw.externalLogoEnrichmentEnabled
          : DEFAULT_SETTINGS.externalLogoEnrichmentEnabled,
      theme: sanitizeTheme(raw.theme),
      lastWindowBounds: sanitizeWindowBounds(raw.lastWindowBounds),
      accounts,
      activeAccountId,
      lastActivePrimarySurface: sanitizeLastActivePrimarySurface(
        raw.lastActivePrimarySurface,
        accounts,
        activeAccountId,
      ),
      workspaceScope: sanitizeWorkspaceScope(raw.workspaceScope, accounts, workspaceAccountId, legacyWorkspaceViewMode),
      workspaceAccountId,
      workspaceFolderId: sanitizeWorkspaceFolderId(raw.workspaceFolderId),
    },
  };
}

export class SettingsStore {
  private readonly filePath: string;

  private state: AppSettings;

  private lastWriteErrorMessage: string | null = null;

  constructor() {
    this.filePath = join(app.getPath('userData'), SETTINGS_FILE_NAME);
    const loaded = this.read();
    this.state = loaded.settings;
    if (loaded.needsMigration) {
      this.write();
    }
  }

  getPath() {
    return this.filePath;
  }

  getAll() {
    return structuredClone(this.state);
  }

  set<K extends SettingKey>(key: K, value: AppSettings[K]) {
    this.state = {
      ...this.state,
      [key]: value,
    };
    this.write();
    return this.getAll();
  }

  reset() {
    this.state = structuredClone(DEFAULT_SETTINGS);
    this.write();
    return this.getAll();
  }

  consumeLastWriteError() {
    const message = this.lastWriteErrorMessage;
    this.lastWriteErrorMessage = null;
    return message;
  }

  hasWriteError() {
    return Boolean(this.lastWriteErrorMessage);
  }

  private read() {
    try {
      if (!existsSync(this.filePath)) {
        return {
          settings: structuredClone(DEFAULT_SETTINGS),
          needsMigration: false,
        };
      }
      const content = readFileSync(this.filePath, 'utf8');
      const sanitized = sanitizeSettings(JSON.parse(content));
      if (sanitized.schemaVersion < 12) {
        sanitized.settings.externalLogoEnrichmentEnabled = true;
      }
      const hasActiveAccount = sanitized.settings.accounts.some((account) => account.id === sanitized.settings.activeAccountId);
      if (!hasActiveAccount) {
        sanitized.settings.activeAccountId = sanitized.settings.accounts[0]?.id ?? DEFAULT_SETTINGS.activeAccountId;
      }
      if (
        sanitized.settings.lastActivePrimarySurface.kind === 'proton' &&
        (!sanitized.settings.lastActivePrimarySurface.accountId ||
          !sanitized.settings.accounts.some(
            (account) =>
              account.id === sanitized.settings.lastActivePrimarySurface.accountId && account.provider === 'proton',
          ))
      ) {
        sanitized.settings.lastActivePrimarySurface = structuredClone(DEFAULT_SETTINGS.lastActivePrimarySurface);
      }
      const hasWorkspaceAccount = sanitized.settings.accounts.some((account) => account.id === sanitized.settings.workspaceAccountId);
      if (!hasWorkspaceAccount) {
        sanitized.settings.workspaceAccountId = DEFAULT_SETTINGS.workspaceAccountId;
      }
      if (
        sanitized.settings.workspaceScope !== 'unified' &&
        (!sanitized.settings.workspaceAccountId ||
          !sanitized.settings.accounts.some(
            (account) =>
              account.id === sanitized.settings.workspaceAccountId &&
              account.provider === sanitized.settings.workspaceScope,
          ))
      ) {
        sanitized.settings.workspaceScope = DEFAULT_SETTINGS.workspaceScope;
        sanitized.settings.workspaceAccountId = DEFAULT_SETTINGS.workspaceAccountId;
      }
      return {
        settings: sanitized.settings,
        needsMigration: sanitized.schemaVersion < SETTINGS_SCHEMA_VERSION,
      };
    } catch {
      return {
        settings: structuredClone(DEFAULT_SETTINGS),
        needsMigration: false,
      };
    }
  }

  private write() {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true });
      const payload = {
        schemaVersion: SETTINGS_SCHEMA_VERSION,
        ...this.state,
      };
      writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      this.lastWriteErrorMessage = null;
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error);
      if (this.lastWriteErrorMessage !== message) {
        console.error('[settings] Failed to persist settings:', error);
      }
      this.lastWriteErrorMessage = message;
    }
  }
}
