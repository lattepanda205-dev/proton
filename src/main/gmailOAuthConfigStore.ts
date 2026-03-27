import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { app, safeStorage } from 'electron';

import { GMAIL_OAUTH_CONFIG_FILE_NAME } from '../shared/constants';

export type GmailOAuthStoredConfig = {
  clientId: string;
  clientSecret?: string;
};

type GmailOAuthConfigFile = {
  payload?: string;
};

export class GmailOAuthConfigStore {
  private readonly filePath = join(app.getPath('userData'), GMAIL_OAUTH_CONFIG_FILE_NAME);

  private lastWriteErrorMessage: string | null = null;

  private ensureAvailable() {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Secure credential storage is unavailable on this system.');
    }
  }

  private readFile(): GmailOAuthConfigFile {
    if (!existsSync(this.filePath)) {
      return {};
    }
    try {
      const raw = readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as GmailOAuthConfigFile) : {};
    } catch {
      return {};
    }
  }

  private writeFile(payload: GmailOAuthConfigFile) {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true });
      writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      this.lastWriteErrorMessage = null;
      return true;
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error);
      if (this.lastWriteErrorMessage !== message) {
        console.error('[gmail-oauth-store] Failed to persist OAuth config:', error);
      }
      this.lastWriteErrorMessage = message;
      return false;
    }
  }

  get(): GmailOAuthStoredConfig | null {
    this.ensureAvailable();
    const payload = this.readFile();
    if (!payload.payload) {
      return null;
    }
    try {
      const decrypted = safeStorage.decryptString(Buffer.from(payload.payload, 'base64'));
      const parsed = JSON.parse(decrypted) as GmailOAuthStoredConfig;
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }
      const clientId = typeof parsed.clientId === 'string' ? parsed.clientId.trim() : '';
      if (!clientId) {
        return null;
      }
      return {
        clientId,
        clientSecret: typeof parsed.clientSecret === 'string' && parsed.clientSecret.trim()
          ? parsed.clientSecret.trim()
          : undefined,
      };
    } catch {
      return null;
    }
  }

  set(config: GmailOAuthStoredConfig) {
    this.ensureAvailable();
    const clientId = config.clientId.trim();
    if (!clientId) {
      throw new Error('Google OAuth client ID is required.');
    }
    const clientSecret = config.clientSecret?.trim() || undefined;
    const payload = {
      clientId,
      clientSecret,
    };
    const encrypted = safeStorage.encryptString(JSON.stringify(payload)).toString('base64');
    if (!this.writeFile({ payload: encrypted })) {
      throw new Error('Failed to persist Google OAuth config. Free up disk space and try again.');
    }
  }

  clear() {
    this.ensureAvailable();
    if (!this.writeFile({})) {
      throw new Error('Failed to clear Google OAuth config. Free up disk space and try again.');
    }
  }
}
