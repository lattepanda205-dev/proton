import { createHash } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vmc } from '@postalsys/vmc';

type LogoStatus = 'ok' | 'failed';
type LogoSource = 'legacy' | 'bimi' | 'favicon' | 'homepage' | 'external';
type CustomLogoChangeAction = 'set' | 'remove';

type TxtRecordResolver = (name: string) => Promise<string[][]>;

type LogoCacheEntry = {
  domain: string;
  fileName: string | null;
  fetchedAt: number;
  status: LogoStatus;
  source: LogoSource;
};

type LogoPersistedEvent = {
  domain: string;
  logoUrl: string;
};

type CustomLogoEntry = {
  domain: string;
  fileName: string;
  updatedAt: number;
  dataUrl?: string;
};

type CustomLogoChangedEvent = {
  domain: string;
  logoUrl: string | null;
  action: CustomLogoChangeAction;
};

type LogoCacheOptions = {
  getExternalLogoApiTemplate?: () => string | null;
  isExternalLogoEnrichmentEnabled?: () => boolean;
  onLogoPersisted?: (event: LogoPersistedEvent) => void;
  onCustomLogoChanged?: (event: CustomLogoChangedEvent) => void;
  resolveTxtRecords?: TxtRecordResolver;
  allowInsecureLocalhostHttp?: boolean;
  getVmcValidationDate?: () => Date;
};

const LOGO_CACHE_DIR = 'logo-cache';
const LOGO_INDEX_FILE = 'index.json';
const CUSTOM_LOGO_DIR = 'custom-domain-icons';
const CUSTOM_LOGO_INDEX_FILE = 'custom-index.json';
const LOGO_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGO_FAIL_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_LOGOS = 500;
const MAX_ICON_BYTES = 512 * 1024;
const MAX_CUSTOM_ICON_BYTES = 2 * 1024 * 1024;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_BIMI_SVG_BYTES = 100 * 1024;
const MAX_VMC_CERT_BYTES = 512 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
const DNS_TIMEOUT_MS = 2_500;
const DNS_CACHE_TTL_MS = 10 * 60 * 1000;
const LOGO_USER_AGENT = 'ProtonMailCompanion/1.1';
const PREFETCH_CONCURRENCY = 4;
const EXTERNAL_LOGO_DEFAULT_SIZE = '128';
const BIMI_SELECTOR = 'default';

const EMAIL_REGEX = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const ANGLE_EMAIL_REGEX = /<\s*([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})\s*>/i;
const DOMAIN_REGEX = /(?:^|[\s(<["'])@?([a-z0-9.-]+\.[a-z]{2,})(?=$|[\s)>,"';:!?])/i;

const normalizeDomain = (value: string) => value.trim().toLowerCase().replace(/^\.+|\.+$/g, '');

const isValidDomain = (value: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);

const getDomainLookupCandidates = (value: string) => {
  const normalized = normalizeDomain(value);
  if (!normalized || !isValidDomain(normalized)) {
    return [];
  }
  const parts = normalized.split('.');
  const candidates = [normalized];
  while (parts.length > 2) {
    parts.shift();
    candidates.push(parts.join('.'));
  }
  return [...new Set(candidates)];
};

const isDomainRelated = (left: string, right: string) =>
  left === right || left.endsWith(`.${right}`) || right.endsWith(`.${left}`);

const getDomainFromEmail = (email: string) => {
  const normalizedEmail = email.trim().toLowerCase();
  const domain = normalizedEmail.split('@')[1] ?? null;
  if (!domain) {
    return null;
  }
  const normalizedDomain = normalizeDomain(domain);
  return isValidDomain(normalizedDomain) ? normalizedDomain : null;
};

const getDomainFromSender = (sender: string) => {
  const normalizedSender = String(sender ?? '').trim();
  if (!normalizedSender) {
    return null;
  }

  const angleMatch = normalizedSender.match(ANGLE_EMAIL_REGEX);
  if (angleMatch?.[1]) {
    const angleDomain = getDomainFromEmail(angleMatch[1]);
    if (angleDomain) {
      return angleDomain;
    }
  }

  const match = normalizedSender.match(EMAIL_REGEX);
  if (!match) {
    const directDomainMatch = normalizedSender.match(DOMAIN_REGEX);
    if (!directDomainMatch?.[1]) {
      return null;
    }
    const normalizedDomain = normalizeDomain(directDomainMatch[1]);
    return isValidDomain(normalizedDomain) ? normalizedDomain : null;
  }
  return getDomainFromEmail(match[0]);
};

const iconPriority = (rel: string) => {
  const normalized = rel.toLowerCase();
  if (normalized.includes('apple-touch-icon')) {
    return 3;
  }
  if (normalized.includes('shortcut icon')) {
    return 2;
  }
  if (normalized.includes('icon')) {
    return 1;
  }
  return 0;
};

const getAttr = (tag: string, name: string) => {
  const pattern = new RegExp(`${name}\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = pattern.exec(tag);
  return match?.[2] ?? match?.[3] ?? match?.[4] ?? null;
};

const extractIconHref = (html: string, baseUrl: string) => {
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  const candidates = linkTags
    .map((tag) => {
      const rel = getAttr(tag, 'rel');
      const href = getAttr(tag, 'href');
      if (!rel || !href || !/icon/i.test(rel)) {
        return null;
      }
      const priority = iconPriority(rel);
      if (!priority) {
        return null;
      }
      return { href, priority };
    })
    .filter((entry): entry is { href: string; priority: number } => Boolean(entry))
    .sort((a, b) => b.priority - a.priority);

  for (const candidate of candidates) {
    if (candidate.href.startsWith('data:')) {
      continue;
    }
    try {
      const resolved = new URL(candidate.href, baseUrl);
      if (resolved.protocol !== 'https:') {
        continue;
      }
      return resolved.toString();
    } catch {
      continue;
    }
  }
  return null;
};

const extensionFromContentType = (contentType: string | null, fallbackUrl: string) => {
  const normalized = contentType?.toLowerCase() ?? '';
  if (normalized.includes('image/svg')) {
    return 'svg';
  }
  if (normalized.includes('image/png')) {
    return 'png';
  }
  if (normalized.includes('image/webp')) {
    return 'webp';
  }
  if (normalized.includes('image/jpeg') || normalized.includes('image/jpg')) {
    return 'jpg';
  }
  if (normalized.includes('image/x-icon') || normalized.includes('image/vnd.microsoft.icon')) {
    return 'ico';
  }
  const urlExt = extname(new URL(fallbackUrl).pathname).replace('.', '');
  return urlExt || 'ico';
};

const getCustomImageMimeType = (contentType: string | null) => {
  const normalized = String(contentType ?? '').trim().toLowerCase();
  if (normalized.startsWith('image/')) {
    return normalized;
  }
  return 'image/png';
};

const encodeImageDataUrl = (buffer: Buffer, contentType: string | null) =>
  `data:${getCustomImageMimeType(contentType)};base64,${buffer.toString('base64')}`;

const isImageDataUrl = (value: string | null | undefined): value is string =>
  typeof value === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(value.trim());

const isLocalhostHostname = (hostname: string) => {
  const normalized = hostname.trim().toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1' || normalized === '[::1]';
};

const hasSafeSvgRootProfile = (svgText: string) => {
  const rootTagMatch = svgText.match(/<svg\b[^>]*>/i);
  if (!rootTagMatch?.[0]) {
    return false;
  }
  const profileMatch = /baseProfile\s*=\s*["']([^"']+)["']/i.exec(rootTagMatch[0]);
  return profileMatch?.[1]?.trim().toLowerCase() === 'tiny-ps';
};

const hasUnsafeSvgContent = (svgText: string) => {
  if (/<script\b/i.test(svgText)) {
    return true;
  }
  if (/<foreignObject\b/i.test(svgText)) {
    return true;
  }
  if (/\son[a-z]+\s*=/i.test(svgText)) {
    return true;
  }
  if (/<(?:iframe|object|embed|audio|video)\b/i.test(svgText)) {
    return true;
  }
  if (/\b(?:href|xlink:href)\s*=\s*["']\s*(?!#)[^"']+/i.test(svgText)) {
    return true;
  }
  return false;
};

const parseBimiKv = (value: string) => {
  const result: Record<string, string> = {};
  for (const segment of value.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) {
      continue;
    }
    const equalsPos = trimmed.indexOf('=');
    if (equalsPos <= 0) {
      continue;
    }
    const key = trimmed.slice(0, equalsPos).trim().toLowerCase();
    const candidateValue = trimmed.slice(equalsPos + 1).trim();
    if (!key || !candidateValue) {
      continue;
    }
    result[key] = candidateValue;
  }
  return result;
};

const getDmarcPolicy = (txtRecords: string[][]) => {
  for (const entry of txtRecords) {
    const joined = entry.join('').trim();
    if (!joined || !/^\s*v\s*=\s*dmarc1\b/i.test(joined)) {
      continue;
    }
    const parsed = parseBimiKv(joined);
    const policy = parsed.p?.trim().toLowerCase() ?? '';
    if (policy === 'quarantine' || policy === 'reject') {
      return policy;
    }
    return null;
  }
  return null;
};

const parseBimiRecord = (txtRecords: string[][]) => {
  for (const entry of txtRecords) {
    const joined = entry.join('').trim();
    if (!joined || !/^\s*v\s*=\s*bimi1\b/i.test(joined)) {
      continue;
    }
    const parsed = parseBimiKv(joined);
    const version = parsed.v?.trim().toUpperCase() ?? '';
    if (version !== 'BIMI1') {
      continue;
    }
    return {
      logoUrl: parsed.l?.trim() ?? '',
      vmcUrl: parsed.a?.trim() ?? '',
    };
  }
  return null;
};

const isAllowedNetworkUrl = (url: string, allowInsecureLocalhostHttp: boolean) => {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (allowInsecureLocalhostHttp && parsed.protocol === 'http:' && isLocalhostHostname(parsed.hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

const domainMatchesSan = (domain: string, san: string) => {
  const normalizedDomain = normalizeDomain(domain);
  const normalizedSan = normalizeDomain(san);
  if (!normalizedSan) {
    return false;
  }
  if (normalizedSan === normalizedDomain) {
    return true;
  }
  if (!normalizedSan.startsWith('*.')) {
    return false;
  }
  const wildcardSuffix = normalizedSan.slice(1);
  if (!normalizedDomain.endsWith(wildcardSuffix)) {
    return false;
  }
  return normalizedDomain.length > wildcardSuffix.length;
};

const buildExternalLogoUrl = (template: string, domain: string) => {
  const normalizedTemplate = template.trim();
  if (!normalizedTemplate || !normalizedTemplate.includes('{domain}')) {
    return null;
  }
  const interpolated = normalizedTemplate
    .replaceAll('{domain}', encodeURIComponent(domain))
    .replaceAll('{size}', EXTERNAL_LOGO_DEFAULT_SIZE);
  try {
    const parsed = new URL(interpolated);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (parsed.protocol === 'http:' && isLocalhostHostname(parsed.hostname)) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
};

const fetchWithLimit = async (
  url: string,
  options: {
    maxBytes: number;
    accept: string;
  },
) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        Accept: options.accept,
        'User-Agent': LOGO_USER_AGENT,
      },
    });
    if (!response.ok) {
      return null;
    }
    const contentLength = Number.parseInt(response.headers.get('content-length') ?? '0', 10);
    if (Number.isFinite(contentLength) && contentLength > options.maxBytes) {
      return null;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > options.maxBytes) {
      return null;
    }
    return {
      buffer,
      contentType: response.headers.get('content-type'),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
};

export class LogoCache {
  private readonly getUserDataPath: () => string;
  private readonly getExternalLogoApiTemplate: () => string | null;
  private readonly isExternalLogoEnrichmentEnabled: () => boolean;
  private readonly onLogoPersisted: ((event: LogoPersistedEvent) => void) | null;
  private readonly onCustomLogoChanged: ((event: CustomLogoChangedEvent) => void) | null;
  private readonly resolveTxtRecords: TxtRecordResolver;
  private readonly allowInsecureLocalhostHttp: boolean;
  private readonly getVmcValidationDate: () => Date;
  private cacheDir = '';
  private indexPath = '';
  private customCacheDir = '';
  private customIndexPath = '';
  private entries = new Map<string, LogoCacheEntry>();
  private customEntries = new Map<string, CustomLogoEntry>();
  private initialized = false;
  private inFlight = new Map<string, Promise<string | null>>();
  private dnsCache = new Map<string, { fetchedAt: number; records: string[][] | null }>();
  private dnsInFlight = new Map<string, Promise<string[][] | null>>();
  private queue = new Map<string, { force: boolean; forGmail: boolean }>();
  private queueTimer: NodeJS.Timeout | null = null;

  constructor(getUserDataPath: () => string, options: LogoCacheOptions = {}) {
    this.getUserDataPath = getUserDataPath;
    this.getExternalLogoApiTemplate = options.getExternalLogoApiTemplate ?? (() => null);
    this.isExternalLogoEnrichmentEnabled = options.isExternalLogoEnrichmentEnabled ?? (() => false);
    this.onLogoPersisted = options.onLogoPersisted ?? null;
    this.onCustomLogoChanged = options.onCustomLogoChanged ?? null;
    this.resolveTxtRecords = options.resolveTxtRecords ?? ((name) => resolveTxt(name));
    this.allowInsecureLocalhostHttp = options.allowInsecureLocalhostHttp === true;
    this.getVmcValidationDate = options.getVmcValidationDate ?? (() => new Date());
  }

  async init() {
    if (this.initialized) {
      return;
    }
    this.cacheDir = join(this.getUserDataPath(), LOGO_CACHE_DIR);
    this.indexPath = join(this.cacheDir, LOGO_INDEX_FILE);
    this.customCacheDir = join(this.cacheDir, CUSTOM_LOGO_DIR);
    this.customIndexPath = join(this.customCacheDir, CUSTOM_LOGO_INDEX_FILE);
    await mkdir(this.cacheDir, { recursive: true });
    await mkdir(this.customCacheDir, { recursive: true });
    await this.loadIndex();
    await this.loadCustomIndex();
    await this.prune();
    await this.pruneCustom();
    this.initialized = true;
    setInterval(() => {
      void this.prune();
      void this.pruneCustom();
    }, 6 * 60 * 60 * 1000);
  }

  getCachedLogoUrl(sender: string) {
    if (!this.initialized) {
      return null;
    }
    const domain = getDomainFromSender(sender);
    if (!domain) {
      return null;
    }
    return this.getCachedLogoUrlForDomain(domain);
  }

  getCustomLogoUrl(sender: string) {
    if (!this.initialized) {
      return null;
    }
    const domain = getDomainFromSender(sender);
    if (!domain) {
      return null;
    }
    return this.getCustomLogoUrlForDomain(domain);
  }

  getPreferredGmailLogoUrl(sender: string) {
    return this.getCustomLogoUrl(sender) ?? this.getCachedLogoUrl(sender);
  }

  async setCustomLogoForDomain(domain: string, buffer: Buffer, contentType: string | null = null) {
    if (!this.initialized) {
      throw new Error('Logo cache is not initialized.');
    }
    const normalized = normalizeDomain(domain);
    if (!isValidDomain(normalized)) {
      throw new Error('A valid sender domain is required.');
    }
    if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
      throw new Error('Custom icon payload is empty.');
    }
    if (buffer.byteLength > MAX_CUSTOM_ICON_BYTES) {
      throw new Error('Custom icon must be 2 MB or less.');
    }
    const normalizedContentType = String(contentType ?? '').trim().toLowerCase();
    if (normalizedContentType && !normalizedContentType.startsWith('image/')) {
      throw new Error('Custom icon must be an image.');
    }

    const previous = this.customEntries.get(normalized);
    const previousFilePath = previous ? join(this.customCacheDir, previous.fileName) : null;
    const hash = createHash('sha1').update(`custom:${normalized}`).digest('hex');
    const version = Date.now();
    const fileName = `${hash}-${version}.png`;
    const filePath = join(this.customCacheDir, fileName);
    await writeFile(filePath, buffer);
    const entry: CustomLogoEntry = {
      domain: normalized,
      fileName,
      updatedAt: Date.now(),
      dataUrl: encodeImageDataUrl(buffer, normalizedContentType || 'image/png'),
    };
    this.customEntries.set(normalized, entry);
    if (previousFilePath && previousFilePath !== filePath) {
      await rm(previousFilePath, { force: true });
    }
    await this.saveCustomIndex();
    const logoUrl = entry.dataUrl ?? pathToFileURL(filePath).toString();
    this.notifyCustomLogoChanged({
      domain: normalized,
      logoUrl,
      action: 'set',
    });
    return {
      domain: normalized,
      logoUrl,
    };
  }

  async removeCustomLogoForDomain(domain: string) {
    if (!this.initialized) {
      throw new Error('Logo cache is not initialized.');
    }
    const normalized = normalizeDomain(domain);
    if (!isValidDomain(normalized)) {
      throw new Error('A valid sender domain is required.');
    }
    const entry = this.customEntries.get(normalized);
    if (!entry) {
      return {
        domain: normalized,
        removed: false,
      };
    }
    await rm(join(this.customCacheDir, entry.fileName), { force: true });
    this.customEntries.delete(normalized);
    await this.saveCustomIndex();
    this.notifyCustomLogoChanged({
      domain: normalized,
      logoUrl: null,
      action: 'remove',
    });
    return {
      domain: normalized,
      removed: true,
    };
  }

  prefetchFromSender(sender: string, options: { forGmail?: boolean } = {}) {
    if (!this.initialized || !this.isExternalLogoEnrichmentEnabled()) {
      return;
    }
    const domain = getDomainFromSender(sender);
    if (!domain) {
      return;
    }
    if (this.getCustomLogoUrlForDomain(domain)) {
      return;
    }
    this.queueDomain(domain, { forGmail: options.forGmail === true });
  }

  prefetchFromSenders(senders: string[], options: { forGmail?: boolean } = {}) {
    if (!this.initialized || !this.isExternalLogoEnrichmentEnabled()) {
      return;
    }
    for (const sender of senders) {
      const domain = getDomainFromSender(sender);
      if (domain) {
        if (this.getCustomLogoUrlForDomain(domain)) {
          continue;
        }
        this.queueDomain(domain, { forGmail: options.forGmail === true });
      }
    }
  }

  retryFailedDomains() {
    if (!this.initialized) {
      return;
    }
    for (const entry of this.entries.values()) {
      if (entry.status === 'failed') {
        if (this.getCustomLogoUrlForDomain(entry.domain)) {
          continue;
        }
        this.queueDomain(entry.domain, { force: true, forGmail: true });
      }
    }
  }

  private getCachedLogoUrlForDomain(domain: string) {
    const normalized = normalizeDomain(domain);
    const entry = this.entries.get(normalized);
    if (!entry || entry.status !== 'ok' || !entry.fileName) {
      return null;
    }
    if (this.isExpired(entry)) {
      return null;
    }
    const filePath = join(this.cacheDir, entry.fileName);
    if (!existsSync(filePath)) {
      return null;
    }
    return pathToFileURL(filePath).toString();
  }

  private getCustomLogoUrlForDomain(domain: string) {
    const candidates = getDomainLookupCandidates(domain);
    for (const candidate of candidates) {
      const entry = this.customEntries.get(candidate);
      if (!entry) {
        continue;
      }
      if (isImageDataUrl(entry.dataUrl)) {
        return entry.dataUrl.trim();
      }
      const filePath = join(this.customCacheDir, entry.fileName);
      if (!existsSync(filePath)) {
        continue;
      }
      return pathToFileURL(filePath).toString();
    }
    const normalized = normalizeDomain(domain);
    if (!isValidDomain(normalized)) {
      return null;
    }
    let relatedEntry: CustomLogoEntry | null = null;
    for (const entry of this.customEntries.values()) {
      if (!isDomainRelated(entry.domain, normalized)) {
        continue;
      }
      if (!relatedEntry || entry.updatedAt > relatedEntry.updatedAt) {
        relatedEntry = entry;
      }
    }
    if (relatedEntry) {
      if (isImageDataUrl(relatedEntry.dataUrl)) {
        return relatedEntry.dataUrl.trim();
      }
      const filePath = join(this.customCacheDir, relatedEntry.fileName);
      if (existsSync(filePath)) {
        return pathToFileURL(filePath).toString();
      }
    }
    return null;
  }

  private queueDomain(domain: string, options: { force?: boolean; forGmail?: boolean } = {}) {
    const normalized = normalizeDomain(domain);
    if (!isValidDomain(normalized)) {
      return;
    }
    if (this.getCustomLogoUrlForDomain(normalized)) {
      return;
    }
    if (this.inFlight.has(normalized)) {
      return;
    }
    const entry = this.entries.get(normalized);
    if (entry && !this.isExpired(entry) && options.force !== true) {
      if (entry.status === 'failed') {
        return;
      }
      const filePath = entry.fileName ? join(this.cacheDir, entry.fileName) : null;
      if (filePath && existsSync(filePath)) {
        return;
      }
    }
    const existingOptions = this.queue.get(normalized);
    this.queue.set(normalized, {
      force: options.force === true || existingOptions?.force === true,
      forGmail: options.forGmail === true || existingOptions?.forGmail === true,
    });
    if (!this.queueTimer) {
      this.queueTimer = setTimeout(() => {
        this.queueTimer = null;
        void this.drainQueue();
      }, 0);
    }
  }

  private async drainQueue() {
    const queued = Array.from(this.queue.entries());
    this.queue.clear();
    if (queued.length === 0) {
      return;
    }
    const pending = [...queued];
    const workers = Array.from({ length: PREFETCH_CONCURRENCY }, async () => {
      while (pending.length > 0) {
        const next = pending.shift();
        if (!next) {
          continue;
        }
        const [domain, options] = next;
        await this.ensureLogo(domain, options);
      }
    });
    await Promise.all(workers);
  }

  private async ensureLogo(domain: string, options: { forGmail: boolean }) {
    const normalized = normalizeDomain(domain);
    if (this.inFlight.has(normalized)) {
      return this.inFlight.get(normalized) ?? null;
    }
    const task = this.fetchAndStore(normalized, options).finally(() => {
      this.inFlight.delete(normalized);
    });
    this.inFlight.set(normalized, task);
    return task;
  }

  private async fetchAndStore(domain: string, options: { forGmail: boolean }) {
    const customLogoUrl = this.getCustomLogoUrlForDomain(domain);
    if (customLogoUrl) {
      return customLogoUrl;
    }
    const existing = this.entries.get(domain);
    if (existing && existing.status === 'ok' && !this.isExpired(existing)) {
      const cachedUrl = this.getCachedLogoUrlForDomain(domain);
      if (cachedUrl) {
        return cachedUrl;
      }
      // Recover from stale index entries that reference missing files.
      this.entries.delete(domain);
    }
    if (!this.isExternalLogoEnrichmentEnabled()) {
      return null;
    }

    if (options.forGmail) {
      const bimiLogo = await this.tryFetchBimiLogo(domain);
      if (bimiLogo) {
        return this.saveEntry(domain, bimiLogo.sourceUrl, bimiLogo.buffer, bimiLogo.contentType, 'bimi');
      }
    }

    const faviconUrl = `https://${domain}/favicon.ico`;
    const favicon = await this.fetchIcon(faviconUrl);
    if (favicon) {
      return this.saveEntry(domain, faviconUrl, favicon.buffer, favicon.contentType, 'favicon');
    }

    const html = await this.fetchHtml(`https://${domain}/`);
    if (html) {
      const iconUrl = extractIconHref(html, `https://${domain}/`);
      if (iconUrl) {
        const icon = await this.fetchIcon(iconUrl);
        if (icon) {
          return this.saveEntry(domain, iconUrl, icon.buffer, icon.contentType, 'homepage');
        }
      }
    }

    const externalLogoUrl = this.resolveExternalLogoUrl(domain);
    if (externalLogoUrl) {
      const externalLogo = await this.fetchIcon(externalLogoUrl);
      if (externalLogo) {
        return this.saveEntry(domain, externalLogoUrl, externalLogo.buffer, externalLogo.contentType, 'external');
      }
    }

    await this.markFailed(domain);
    return null;
  }

  private async tryFetchBimiLogo(domain: string) {
    const dmarcPolicy = await this.resolveDmarcPolicy(domain);
    if (!dmarcPolicy) {
      return null;
    }
    const bimiRecord = await this.resolveBimiRecord(domain, BIMI_SELECTOR);
    if (!bimiRecord?.logoUrl || !bimiRecord.vmcUrl) {
      return null;
    }

    if (!isAllowedNetworkUrl(bimiRecord.logoUrl, this.allowInsecureLocalhostHttp)) {
      return null;
    }
    if (!isAllowedNetworkUrl(bimiRecord.vmcUrl, this.allowInsecureLocalhostHttp)) {
      return null;
    }

    const svg = await this.fetchBimiSvg(bimiRecord.logoUrl);
    if (!svg) {
      return null;
    }

    const vmcPem = await this.fetchText(bimiRecord.vmcUrl, {
      maxBytes: MAX_VMC_CERT_BYTES,
      accept: 'application/pem-certificate-chain,text/plain,*/*;q=0.8',
    });
    if (!vmcPem) {
      return null;
    }

    const isValidVmc = await this.validateStrictVmc({
      domain,
      vmcPem,
      logoBuffer: svg.buffer,
    });
    if (!isValidVmc) {
      return null;
    }

    return {
      sourceUrl: bimiRecord.logoUrl,
      buffer: svg.buffer,
      contentType: svg.contentType,
    };
  }

  private async resolveBimiRecord(domain: string, selector: string) {
    const hostname = `${selector}._bimi.${domain}`;
    const txtRecords = await this.resolveTxtWithCache(hostname);
    if (!txtRecords || txtRecords.length === 0) {
      return null;
    }
    return parseBimiRecord(txtRecords);
  }

  private async resolveDmarcPolicy(domain: string) {
    const hostname = `_dmarc.${domain}`;
    const txtRecords = await this.resolveTxtWithCache(hostname);
    if (!txtRecords || txtRecords.length === 0) {
      return null;
    }
    return getDmarcPolicy(txtRecords);
  }

  private async resolveTxtWithCache(name: string) {
    const normalized = name.trim().toLowerCase();
    if (!normalized) {
      return null;
    }
    const cached = this.dnsCache.get(normalized);
    if (cached && Date.now() - cached.fetchedAt <= DNS_CACHE_TTL_MS) {
      return cached.records;
    }
    const existing = this.dnsInFlight.get(normalized);
    if (existing) {
      return existing;
    }
    const task = this.resolveTxtWithTimeout(normalized)
      .then((records) => {
        this.dnsCache.set(normalized, {
          fetchedAt: Date.now(),
          records,
        });
        return records;
      })
      .finally(() => {
        this.dnsInFlight.delete(normalized);
      });
    this.dnsInFlight.set(normalized, task);
    return task;
  }

  private async resolveTxtWithTimeout(name: string) {
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), DNS_TIMEOUT_MS);
    });
    const recordsPromise = this.resolveTxtRecords(name)
      .then((records) => (Array.isArray(records) ? records : null))
      .catch(() => null);
    return Promise.race([recordsPromise, timeoutPromise]);
  }

  private async fetchBimiSvg(url: string) {
    const result = await fetchWithLimit(url, {
      maxBytes: MAX_BIMI_SVG_BYTES,
      accept: 'image/svg+xml,text/plain;q=0.5',
    });
    if (!result) {
      return null;
    }
    const contentType = result.contentType?.toLowerCase() ?? '';
    if (!contentType.includes('image/svg+xml') && !url.toLowerCase().endsWith('.svg')) {
      return null;
    }
    const svgText = new TextDecoder('utf-8').decode(result.buffer);
    if (!svgText || !hasSafeSvgRootProfile(svgText) || hasUnsafeSvgContent(svgText)) {
      return null;
    }
    return {
      buffer: result.buffer,
      contentType: 'image/svg+xml',
    };
  }

  private async fetchText(
    url: string,
    options: {
      maxBytes: number;
      accept: string;
    },
  ) {
    const result = await fetchWithLimit(url, options);
    if (!result) {
      return null;
    }
    return new TextDecoder('utf-8').decode(result.buffer);
  }

  private async validateStrictVmc(input: { domain: string; vmcPem: string; logoBuffer: Buffer }) {
    try {
      const parsed = await vmc(input.vmcPem, {
        now: this.getVmcValidationDate(),
      });
      if (String(parsed.type ?? '').toUpperCase() !== 'VMC') {
        return false;
      }
      if (String(parsed.mediaType ?? '').toLowerCase() !== 'image/svg+xml') {
        return false;
      }
      if (parsed.validHash !== true) {
        return false;
      }
      const organization = String(parsed.certificate?.subject?.organizationName ?? '').trim();
      if (!organization) {
        return false;
      }
      const sans = parsed.certificate?.subjectAltName ?? [];
      if (!Array.isArray(sans) || !sans.some((san) => domainMatchesSan(input.domain, String(san ?? '')))) {
        return false;
      }
      const hashAlgo = String(parsed.hashAlgo ?? '').trim().toLowerCase();
      const hashValue = String(parsed.hashValue ?? '').trim().toLowerCase();
      if (!hashAlgo || !hashValue) {
        return false;
      }
      const calculatedHash = createHash(hashAlgo).update(input.logoBuffer).digest('hex').toLowerCase();
      if (calculatedHash !== hashValue) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private resolveExternalLogoUrl(domain: string) {
    if (!this.isExternalLogoEnrichmentEnabled()) {
      return null;
    }
    const template = this.getExternalLogoApiTemplate();
    if (!template) {
      return null;
    }
    return buildExternalLogoUrl(template, domain);
  }

  private async fetchIcon(url: string) {
    const result = await fetchWithLimit(url, {
      maxBytes: MAX_ICON_BYTES,
      accept: 'image/*,*/*;q=0.8',
    });
    if (!result) {
      return null;
    }
    const contentType = result.contentType?.toLowerCase() ?? '';
    if (!contentType.startsWith('image/') && !url.toLowerCase().endsWith('.ico')) {
      return null;
    }
    return result;
  }

  private async fetchHtml(url: string) {
    const result = await fetchWithLimit(url, {
      maxBytes: MAX_HTML_BYTES,
      accept: 'text/html,application/xhtml+xml',
    });
    if (!result) {
      return null;
    }
    return new TextDecoder('utf-8').decode(result.buffer);
  }

  private async saveEntry(
    domain: string,
    sourceUrl: string,
    buffer: Buffer,
    contentType: string | null,
    source: LogoSource,
  ) {
    const previous = this.entries.get(domain);
    const extension = extensionFromContentType(contentType, sourceUrl);
    const hash = createHash('sha1').update(domain).digest('hex');
    const fileName = `${hash}.${extension}`;
    const filePath = join(this.cacheDir, fileName);
    await writeFile(filePath, buffer);
    const entry: LogoCacheEntry = {
      domain,
      fileName,
      fetchedAt: Date.now(),
      status: 'ok',
      source,
    };
    this.entries.set(domain, entry);
    await this.saveIndex();
    await this.prune();
    const logoUrl = pathToFileURL(filePath).toString();
    const previousFileExists = previous?.fileName ? existsSync(join(this.cacheDir, previous.fileName)) : false;
    if (
      this.onLogoPersisted &&
      (!previous || previous.status !== 'ok' || previous.fileName !== fileName || !previousFileExists)
    ) {
      try {
        this.onLogoPersisted({
          domain,
          logoUrl,
        });
      } catch {
        // ignore callback failures
      }
    }
    return logoUrl;
  }

  private async markFailed(domain: string) {
    const entry: LogoCacheEntry = {
      domain,
      fileName: null,
      fetchedAt: Date.now(),
      status: 'failed',
      source: 'legacy',
    };
    this.entries.set(domain, entry);
    await this.saveIndex();
  }

  private isExpired(entry: LogoCacheEntry) {
    const now = Date.now();
    const ttl = entry.status === 'failed' ? LOGO_FAIL_TTL_MS : LOGO_TTL_MS;
    return now - entry.fetchedAt > ttl;
  }

  private async loadIndex() {
    try {
      const raw = await readFile(this.indexPath, 'utf8');
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) {
        return;
      }
      data.forEach((entry) => {
        if (!entry || typeof entry !== 'object') {
          return;
        }
        const domain = typeof entry.domain === 'string' ? normalizeDomain(entry.domain) : '';
        const status = entry.status === 'ok' || entry.status === 'failed' ? entry.status : null;
        const fetchedAt = typeof entry.fetchedAt === 'number' ? entry.fetchedAt : null;
        const fileName = typeof entry.fileName === 'string' ? entry.fileName : null;
        const source: LogoSource =
          entry.source === 'bimi' || entry.source === 'favicon' || entry.source === 'homepage' || entry.source === 'external'
            ? entry.source
            : 'legacy';
        if (!domain || !status || !fetchedAt) {
          return;
        }
        this.entries.set(domain, { domain, status, fetchedAt, fileName, source });
      });
    } catch {
      // ignore cache load errors
    }
  }

  private async saveIndex() {
    const payload = Array.from(this.entries.values());
    await writeFile(this.indexPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  private async loadCustomIndex() {
    try {
      const raw = await readFile(this.customIndexPath, 'utf8');
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) {
        return;
      }
      data.forEach((entry) => {
        if (!entry || typeof entry !== 'object') {
          return;
        }
        const domain = typeof entry.domain === 'string' ? normalizeDomain(entry.domain) : '';
        const fileName = typeof entry.fileName === 'string' ? entry.fileName.trim() : '';
        const updatedAt = typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now();
        const dataUrl = typeof entry.dataUrl === 'string' && isImageDataUrl(entry.dataUrl) ? entry.dataUrl : undefined;
        if (!domain || !isValidDomain(domain) || !fileName) {
          return;
        }
        this.customEntries.set(domain, {
          domain,
          fileName,
          updatedAt,
          dataUrl,
        });
      });
    } catch {
      // ignore custom logo index load errors
    }
  }

  private async saveCustomIndex() {
    const payload = Array.from(this.customEntries.values());
    await writeFile(this.customIndexPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  private async pruneCustom() {
    if (!this.customEntries.size) {
      return;
    }
    let didPrune = false;
    for (const entry of this.customEntries.values()) {
      const filePath = join(this.customCacheDir, entry.fileName);
      if (existsSync(filePath)) {
        continue;
      }
      this.customEntries.delete(entry.domain);
      didPrune = true;
    }
    if (didPrune) {
      await this.saveCustomIndex();
    }
  }

  private notifyCustomLogoChanged(event: CustomLogoChangedEvent) {
    if (!this.onCustomLogoChanged) {
      return;
    }
    try {
      this.onCustomLogoChanged(event);
    } catch {
      // ignore callback failures
    }
  }

  private async prune() {
    const entries = Array.from(this.entries.values());
    const validEntries = entries.filter((entry) => !this.isExpired(entry));
    const expiredEntries = entries.filter((entry) => this.isExpired(entry));
    let didPrune = false;
    for (const entry of expiredEntries) {
      if (entry.fileName) {
        await rm(join(this.cacheDir, entry.fileName), { force: true });
      }
      this.entries.delete(entry.domain);
      didPrune = true;
    }
    if (validEntries.length > MAX_LOGOS) {
      const sorted = validEntries.sort((a, b) => a.fetchedAt - b.fetchedAt);
      const overflow = sorted.slice(0, sorted.length - MAX_LOGOS);
      for (const entry of overflow) {
        if (entry.fileName) {
          await rm(join(this.cacheDir, entry.fileName), { force: true });
        }
        this.entries.delete(entry.domain);
        didPrune = true;
      }
    }
    if (didPrune) {
      await this.saveIndex();
    }
  }
}
