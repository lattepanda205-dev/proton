import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { app, safeStorage } from 'electron';

import { GMAIL_TOKEN_FILE_NAME } from '../shared/constants';

export interface GmailStoredToken {
  clientId: string;
  clientSecret?: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  scope: string[];
}

type GmailTokenFile = Record<string, string>;

export class GmailTokenStore {
  private readonly filePath = join(app.getPath('userData'), GMAIL_TOKEN_FILE_NAME);

  private lastWriteErrorMessage: string | null = null;

  private readFile(): GmailTokenFile {
    if (!existsSync(this.filePath)) {
      return {};
    }

    try {
      const raw = readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as GmailTokenFile) : {};
    } catch {
      return {};
    }
  }

  private writeFile(payload: GmailTokenFile) {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true });
      writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      this.lastWriteErrorMessage = null;
      return true;
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error);
      if (this.lastWriteErrorMessage !== message) {
        console.error('[gmail-token-store] Failed to persist tokens:', error);
      }
      this.lastWriteErrorMessage = message;
      return false;
    }
  }

  ensureAvailable() {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Secure credential storage is unavailable on this system.');
    }
  }

  get(tokenKey: string): GmailStoredToken | null {
    this.ensureAvailable();
    const payload = this.readFile();
    const encrypted = payload[tokenKey];
    if (!encrypted) {
      return null;
    }

    try {
      const decrypted = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
      const parsed = JSON.parse(decrypted) as GmailStoredToken;
      if (!parsed || typeof parsed !== 'object') {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  set(tokenKey: string, value: GmailStoredToken) {
    this.ensureAvailable();
    const payload = this.readFile();
    payload[tokenKey] = safeStorage.encryptString(JSON.stringify(value)).toString('base64');
    this.writeFile(payload);
  }

  delete(tokenKey: string) {
    const payload = this.readFile();
    if (!(tokenKey in payload)) {
      return;
    }
    delete payload[tokenKey];
    this.writeFile(payload);
  }

  clearAll() {
    this.writeFile({});
  }
}
