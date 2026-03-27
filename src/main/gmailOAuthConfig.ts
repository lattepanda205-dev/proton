import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { app } from 'electron';

import type { GmailOAuthSource } from '../shared/contracts';
import { GmailOAuthConfigStore } from './gmailOAuthConfigStore';

export type GmailOAuthClientConfig = {
  clientId: string;
  clientSecret?: string;
};

type ResolvedGmailOAuthClientConfig = GmailOAuthClientConfig & {
  source: GmailOAuthSource;
};

const GMAIL_OAUTH_RESOURCE_FILE_NAME = 'google-oauth.json';
const GMAIL_OAUTH_LOCAL_FILE_NAME = 'google-oauth.local.json';
const oauthConfigStore = new GmailOAuthConfigStore();

function sanitizeConfig(candidate: unknown): GmailOAuthClientConfig | null {
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }

  const raw = candidate as Record<string, unknown>;
  const web = (raw.web as Record<string, unknown>) || {};
  const installed = (raw.installed as Record<string, unknown>) || {};

  const clientId = (
    typeof raw.clientId === 'string' ? raw.clientId :
      typeof web.client_id === 'string' ? web.client_id :
        typeof installed.client_id === 'string' ? installed.client_id :
          ''
  ).trim();

  const clientSecret = (
    typeof raw.clientSecret === 'string' ? raw.clientSecret :
      typeof web.client_secret === 'string' ? web.client_secret :
        typeof installed.client_secret === 'string' ? installed.client_secret :
          ''
  ).trim();

  if (!clientId) {
    return null;
  }

  return {
    clientId,
    clientSecret: clientSecret || undefined,
  };
}

function readJsonFile(filePath: string) {
  if (!existsSync(filePath)) {
    return null;
  }

  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getBundledConfigPaths() {
  if (app.isPackaged) {
    return [join(process.resourcesPath, 'assets', GMAIL_OAUTH_RESOURCE_FILE_NAME)];
  }
  return [join(app.getAppPath(), 'build', GMAIL_OAUTH_LOCAL_FILE_NAME)];
}

function readBundledConfig() {
  for (const filePath of getBundledConfigPaths()) {
    const config = sanitizeConfig(readJsonFile(filePath));
    if (config) {
      return config;
    }
  }
  return null;
}

export function getUserGmailOAuthConfig() {
  return oauthConfigStore.get();
}

export function setUserGmailOAuthConfig(config: GmailOAuthClientConfig) {
  oauthConfigStore.set(config);
}

export function clearUserGmailOAuthConfig() {
  oauthConfigStore.clear();
}

function readUserConfig() {
  try {
    return oauthConfigStore.get();
  } catch {
    return null;
  }
}

function readEnvConfig() {
  const clientId =
    process.env.PROTON_COMPANION_GOOGLE_CLIENT_ID?.trim() ||
    process.env.PROTON_COMPANION_GMAIL_CLIENT_ID?.trim() ||
    '';
  const clientSecret =
    process.env.PROTON_COMPANION_GOOGLE_CLIENT_SECRET?.trim() ||
    process.env.PROTON_COMPANION_GMAIL_CLIENT_SECRET?.trim() ||
    '';

  return clientId
    ? {
      clientId,
      clientSecret: clientSecret || undefined,
    }
    : null;
}

export function getGmailOAuthStatus() {
  const user = readUserConfig();
  if (user) {
    return {
      configured: true,
      source: 'user' as const,
    };
  }

  const bundled = readBundledConfig();
  if (bundled) {
    return {
      configured: true,
      source: 'bundled' as const,
    };
  }

  const env = readEnvConfig();
  return {
    configured: Boolean(env?.clientId),
    source: env ? ('env' as const) : null,
  };
}

export function resolveGmailOAuthClientConfig(): ResolvedGmailOAuthClientConfig | null {
  const user = readUserConfig();
  if (user) {
    return {
      ...user,
      source: 'user',
    };
  }

  const bundled = readBundledConfig();
  if (bundled) {
    return {
      ...bundled,
      source: 'bundled',
    };
  }

  const env = readEnvConfig();
  return env
    ? {
      ...env,
      source: 'env',
    }
    : null;
}
