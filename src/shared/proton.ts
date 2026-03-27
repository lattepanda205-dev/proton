import { DEFAULT_BASE_URL } from './constants';

export type ProtonProductKey = 'mail' | 'calendar' | 'drive' | 'docs' | 'pass' | 'wallet' | 'lumo' | 'vpn' | 'site';

const PRODUCT_HOSTS = new Map<string, ProtonProductKey>([
  ['mail.proton.me', 'mail'],
  ['calendar.proton.me', 'calendar'],
  ['drive.proton.me', 'drive'],
  ['docs.proton.me', 'docs'],
  ['pass.proton.me', 'pass'],
  ['wallet.proton.me', 'wallet'],
  ['lumo.proton.me', 'lumo'],
  ['protonvpn.com', 'vpn'],
  ['account.protonvpn.com', 'vpn'],
  ['proton.me', 'site'],
]);

const PRODUCT_PATHS = new Map<string, ProtonProductKey>([
  ['mail', 'mail'],
  ['calendar', 'calendar'],
  ['drive', 'drive'],
  ['docs', 'docs'],
  ['pass', 'pass'],
  ['wallet', 'wallet'],
  ['lumo', 'lumo'],
  ['vpn', 'vpn'],
]);

export function sanitizeBaseUrl(candidate = DEFAULT_BASE_URL): string {
  const parsed = new URL(candidate);
  if (parsed.pathname === '/') {
    parsed.pathname = '';
  }
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}

export function getBaseUrl(): string {
  return sanitizeBaseUrl(process.env.PROTON_COMPANION_BASE_URL ?? DEFAULT_BASE_URL);
}

function isKnownProtonHost(host: string) {
  return (
    PRODUCT_HOSTS.has(host) ||
    host === 'account.proton.me' ||
    host.endsWith('.proton.me') ||
    host.endsWith('.protonvpn.com')
  );
}

function getProductFromPathname(pathname: string) {
  const segments = pathname.split('/').filter(Boolean);

  if (segments.length === 0) {
    return null;
  }

  const normalizedSegments = segments.map((segment) => segment.toLowerCase().replace(/\..*$/, ''));

  for (const segment of normalizedSegments) {
    const product = PRODUCT_PATHS.get(segment);
    if (product) {
      return product;
    }
  }

  return null;
}

export function getTrustedProductKey(candidate: string, baseUrl: string): ProtonProductKey | null {
  try {
    const parsed = new URL(candidate);
    const base = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return null;
    }

    const host = parsed.host.toLowerCase();
    if (host === base.host || host === 'account.proton.me') {
      return getProductFromPathname(parsed.pathname) ?? 'mail';
    }

    return PRODUCT_HOSTS.get(host) ?? (isKnownProtonHost(host) ? 'site' : null);
  } catch {
    return null;
  }
}

export function isTrustedUrl(candidate: string, baseUrl: string): boolean {
  return getTrustedProductKey(candidate, baseUrl) !== null;
}

export function parseUnreadCount(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }

  const match = value.match(/\((\d{1,4})\)/);
  if (!match) {
    return 0;
  }

  return Math.max(0, Number.parseInt(match[1] ?? '0', 10));
}

export function parseNumericText(value: string | null | undefined): number {
  if (!value) {
    return 0;
  }

  const match = value.match(/(\d{1,3})(\+)?/);
  if (!match) {
    return 0;
  }

  const amount = Number.parseInt(match[1] ?? '0', 10);
  return match[2] ? Math.max(amount, 99) : amount;
}
