import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { _electron as electron } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_ROOT = path.join(ROOT, 'tests', 'fixtures', 'fake-proton');
const GMAIL_OAUTH_CONFIG_PATH = path.join(ROOT, 'build', 'google-oauth.local.json');
const GMAIL_TOKEN_STORE_PATH = (userDataDir) => path.join(userDataDir, 'gmail-tokens.json');
const PACKAGE_JSON = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
const EXPECTED_APP_VERSION = String(process.env.PROTON_COMPANION_EXPECT_APP_VERSION ?? PACKAGE_JSON.version);
const ELECTRON_EXECUTABLE_PATH = process.env.PROTON_COMPANION_ELECTRON_EXECUTABLE_PATH
  ? path.resolve(process.env.PROTON_COMPANION_ELECTRON_EXECUTABLE_PATH)
  : null;
const USE_PROGRAMMATIC_GMAIL_CONNECT = Boolean(ELECTRON_EXECUTABLE_PATH);
const GMAIL_FULL_ACCESS_SCOPE = 'https://mail.google.com/';
const LEGACY_GMAIL_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.send',
];
const FULL_GMAIL_SCOPES = [...LEGACY_GMAIL_SCOPES, GMAIL_FULL_ACCESS_SCOPE];
const MOCK_LOGO_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9MbugAAAAASUVORK5CYII=',
  'base64',
);
const BIMI_VMC_VALIDATION_NOW = '2024-11-05T06:50:13.343Z';
const BIMI_PAYPAL_VMC_FIXTURE_PATH = path.join(ROOT, 'node_modules', '@postalsys', 'vmc', 'test', 'fixtures', 'paypal_vmc.pem');
const { vmc: parseVmcFixture } = await import('@postalsys/vmc');
if (typeof parseVmcFixture !== 'function') {
  throw new Error('Failed to load VMC parser from @postalsys/vmc.');
}
const VISUAL_TESTS_ENABLED = process.env.PROTON_COMPANION_VISUAL_TESTS !== '0';
const VISUAL_ONLY = process.env.PROTON_COMPANION_VISUAL_ONLY === '1';
const VISUAL_ARTIFACTS_DIR = path.join(ROOT, 'artifacts', 'visual-tests');
let cachedBimiFixture = null;

function base64UrlEncode(value) {
  return Buffer.from(value)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

function createGmailIdentity({ email, label, accessToken, refreshToken, threads, authorizationScopes = [FULL_GMAIL_SCOPES] }) {
  const initialScopes = [...authorizationScopes[0]];
  return {
    email,
    label,
    accessToken,
    refreshToken,
    threads,
    authorizationScopes: authorizationScopes.map((scopeSet) => [...scopeSet]),
    authorizationCount: 0,
    scopes: initialScopes,
    allowPermanentDelete: initialScopes.includes(GMAIL_FULL_ACCESS_SCOPE),
    drafts: new Map(),
    draftCounter: 1,
    messageCounter: 1,
  };
}

function createInjectedGmailThread({
  id,
  subject,
  date,
  toEmail = 'fixture@gmail.com',
  sender = 'Live Workspace <live@example.com>',
  unread = true,
  starred = false,
  inInbox = true,
  inTrash = false,
}) {
  const bodyText = `${subject}\nFresh Gmail polling fixture.`;
  return {
    id,
    unread,
    starred,
    inInbox,
    inTrash,
    sender,
    to: [toEmail],
    cc: [],
    bcc: [],
    subject,
    snippet: 'Fresh Gmail polling fixture.',
    bodyText,
    bodyHtml: [
      '<div style="padding:24px;font-family:Arial,sans-serif;background:#ffffff;color:#1b2c42;">',
      `<h1 style="margin:0 0 12px;font-size:26px;line-height:1.2;">${subject}</h1>`,
      '<p style="margin:0;font-size:15px;line-height:1.6;">Fresh Gmail polling fixture.</p>',
      '</div>',
    ].join(''),
    date,
    attachment: null,
  };
}

async function getBimiFixture() {
  if (cachedBimiFixture) {
    return cachedBimiFixture;
  }
  const pem = await readFile(BIMI_PAYPAL_VMC_FIXTURE_PATH, 'utf8');
  const parsed = await parseVmcFixture(pem, {
    now: new Date(BIMI_VMC_VALIDATION_NOW),
  });
  if (!parsed?.logoFile) {
    throw new Error('Failed to load BIMI fixture logo from VMC certificate.');
  }
  cachedBimiFixture = {
    paypalPem: pem,
    paypalSvg: Buffer.from(parsed.logoFile, 'base64'),
  };
  return cachedBimiFixture;
}

function createGmailMockState() {
  const attachmentData = base64UrlEncode('Mock Gmail attachment');
  return {
    clientId: 'mock-google-client-id',
    identities: {
      primary: createGmailIdentity({
        email: 'fixture@gmail.com',
        label: 'Fixture Gmail',
        accessToken: 'mock-access-token-primary',
        refreshToken: 'mock-refresh-token-primary',
        threads: [
          {
            id: 'gmail-thread-1',
            unread: true,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'Gmail Fixture <fixture-sender@gmail.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'Welcome to Gmail mock',
            snippet: 'This is a Gmail mock thread.',
            bodyText: 'This is a Gmail mock thread.\nIt powers the workspace smoke test.',
            bodyHtml: [
              '<div style="padding:24px;font-family:Arial,sans-serif;background:#ffffff;color:#1b2c42;">',
              '<div style="font-size:14px;color:#5f728d;margin-bottom:12px;">Fixture HTML message</div>',
              '<h1 style="margin:0 0 16px;font-size:30px;line-height:1.2;">Welcome to Gmail mock</h1>',
              '<p style="margin:0 0 18px;font-size:16px;line-height:1.7;">This is a large HTML thread body used to verify full-height rendering in the workspace reader.</p>',
              '<div style="height:860px;border-radius:18px;background:linear-gradient(180deg,#eef5ff 0%,#ffffff 100%);border:1px solid #d8e4f5;margin:0 0 18px;"></div>',
              '<p style="margin:0 0 12px;font-size:15px;line-height:1.7;"><a href="https://example.com/proton-companion-link?source=gmail-fixture">Absolute link test</a></p>',
              '<p style="margin:0 0 12px;font-size:15px;line-height:1.7;"><a href="/mail/u/0/#inbox?compose=new">Relative link test</a></p>',
              '<p style="margin:0;font-size:15px;line-height:1.7;">It powers the workspace smoke test.</p>',
              '</div>',
            ].join(''),
            date: '2026-03-08T04:30:00.000Z',
            attachment: {
              id: 'gmail-attachment-1',
              filename: 'mock.txt',
              mimeType: 'text/plain',
              data: attachmentData,
            },
          },
          {
            id: 'gmail-thread-2',
            unread: false,
            starred: true,
            inInbox: true,
            inTrash: false,
            sender: 'Build Bot <ci@hackerone.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'Nightly report',
            snippet: 'Second Gmail thread for the primary inbox.',
            bodyText: 'Second Gmail thread for the primary inbox.',
            date: '2026-03-07T11:15:00.000Z',
            attachment: null,
            messages: [
              {
            sender: 'Build Bot <ci@hackerone.com>',
                to: ['fixture@gmail.com'],
                cc: [],
                bcc: [],
                subject: 'Nightly report',
                snippet: 'Second Gmail thread for the primary inbox.',
                bodyText: 'Second Gmail thread for the primary inbox.',
                date: '2026-03-07T11:15:00.000Z',
                attachment: null,
              },
              {
            sender: 'Build Bot <ci@hackerone.com>',
                to: ['fixture@gmail.com'],
                cc: [],
                bcc: [],
                subject: 'Nightly report',
                snippet: 'Latest CI summary now includes deployment status.',
                bodyText: 'Latest CI summary now includes deployment status.',
                date: '2026-03-08T12:20:00.000Z',
                attachment: null,
              },
            ],
          },
          {
            id: 'gmail-thread-9',
            unread: false,
            starred: true,
            inInbox: true,
            inTrash: false,
            sender: 'The Bugcrowd Team <support@bugcrowd.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: '[zendesk] Client-Side Modal Bypass Allows Unauthorized Feature Access',
            snippet: 'Ticket timeline with nested multipart content.',
            bodyText: 'Ticket timeline with nested multipart content.',
            date: '2026-03-06T14:15:00.000Z',
            attachment: null,
            messages: [
              {
                sender: 'The Bugcrowd Team <support@bugcrowd.com>',
                to: ['fixture@gmail.com'],
                cc: [],
                bcc: [],
                subject: '[zendesk] Client-Side Modal Bypass Allows Unauthorized Feature Access',
                snippet: 'Fatlum_bugcrowd commented on the submission and asked for more reproduction detail.',
                bodyText:
                  'Fatlum_bugcrowd commented on the submission and asked for more reproduction detail.',
                date: '2026-03-06T14:15:00.000Z',
                attachment: null,
                payload: {
                  mimeType: 'multipart/mixed',
                  parts: [
                    {
                      mimeType: 'multipart/alternative',
                      parts: [
                        {
                          mimeType: 'text/plain',
                          filename: '',
                          body: {
                            data: base64UrlEncode(
                              'Fatlum_bugcrowd commented on the submission and asked for more reproduction detail.',
                            ),
                          },
                        },
                        {
                          mimeType: 'text/html',
                          filename: '',
                          body: {
                            data: base64UrlEncode(
                              '<div><p><strong>Fatlum_bugcrowd</strong> commented on the submission and asked for more reproduction detail.</p></div>',
                            ),
                          },
                        },
                      ],
                    },
                  ],
                },
              },
              {
                sender: 'The Bugcrowd Team <support@bugcrowd.com>',
                to: ['fixture@gmail.com'],
                cc: [],
                bcc: [],
                subject: '[zendesk] Client-Side Modal Bypass Allows Unauthorized Feature Access',
                snippet: 'Flo_Bugcrowd marked the issue as triaged and provided the next review update.',
                bodyText:
                  'Flo_Bugcrowd marked the issue as triaged and provided the next review update.',
                date: '2026-03-07T16:42:00.000Z',
                attachment: null,
                payload: {
                  mimeType: 'multipart/mixed',
                  parts: [
                    {
                      mimeType: 'multipart/related',
                      parts: [
                        {
                          mimeType: 'multipart/alternative',
                          parts: [
                            {
                              mimeType: 'text/plain',
                              filename: '',
                              body: {
                                data: base64UrlEncode(
                                  'Flo_Bugcrowd marked the issue as triaged and provided the next review update.',
                                ),
                              },
                            },
                            {
                              mimeType: 'text/html',
                              filename: '',
                              body: {
                                data: base64UrlEncode(
                                  '<div><p>Flo_Bugcrowd marked the issue as <strong>triaged</strong> and provided the next review update.</p></div>',
                                ),
                              },
                            },
                          ],
                        },
                        {
                          mimeType: 'image/png',
                          filename: 'inline.png',
                          body: {
                            attachmentId: 'gmail-inline-ignored',
                            size: 4,
                          },
                        },
                      ],
                    },
                  ],
                },
              },
              {
                sender: 'The Bugcrowd Team <support@bugcrowd.com>',
                to: ['fixture@gmail.com'],
                cc: [],
                bcc: [],
                subject: '[zendesk] Client-Side Modal Bypass Allows Unauthorized Feature Access',
                snippet: 'blackpanther73 updated the priority and the plain text body should still render.',
                bodyText:
                  'blackpanther73 updated the priority and the plain text body should still render.',
                date: '2026-03-08T09:10:00.000Z',
                attachment: null,
                payload: {
                  mimeType: 'message/rfc822',
                  filename: '',
                  body: {
                    data: base64UrlEncode(
                      'blackpanther73 updated the priority and the plain text body should still render.',
                    ),
                  },
                },
              },
            ],
          },
          {
            id: 'gmail-thread-5',
            unread: false,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'Medium <hello@medium.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: '(No subject)',
            snippet: 'Hi byteskn, Soon, your Medium profile will get a fresh update.',
            bodyText: 'Hi byteskn, Soon, your Medium profile will get a fresh update.',
            date: '2026-03-05T07:45:00.000Z',
            attachment: null,
          },
          {
            id: 'gmail-thread-6',
            unread: false,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: '=?UTF-8?Q?Encoded_=26_Co?= <encoded@github.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: '=?UTF-8?Q?What=27s_New_at_nsave?=',
            snippet: 'Here&#39;s what&#39;s new in your encoded preview.',
            bodyText: 'Encoded headers should decode cleanly in the workspace.',
            date: '2026-03-04T08:20:00.000Z',
            attachment: null,
          },
          {
            id: 'gmail-thread-7',
            unread: false,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'PayPal Security <alerts@paypal.com>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'BIMI verified sender sample',
            snippet: 'This thread validates BIMI logo hydration.',
            bodyText: 'This thread validates BIMI logo hydration.',
            date: '2026-03-03T09:35:00.000Z',
            attachment: null,
          },
          {
            id: 'gmail-thread-8',
            unread: false,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'Notify Ops <alerts@invalidvmc.test>',
            to: ['fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'Invalid BIMI fallback sample',
            snippet: 'This sender has invalid VMC and should fall back.',
            bodyText: 'This sender has invalid VMC and should fall back.',
            date: '2026-03-02T11:15:00.000Z',
            attachment: null,
          },
        ],
        authorizationScopes: [FULL_GMAIL_SCOPES],
      }),
      secondary: createGmailIdentity({
        email: 'second.fixture@gmail.com',
        label: 'Second Gmail',
        accessToken: 'mock-access-token-secondary',
        refreshToken: 'mock-refresh-token-secondary',
        threads: [
          {
            id: 'gmail-thread-3',
            unread: true,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'Workspace QA <qa@github.com>',
            to: ['second.fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'Second Gmail launch summary',
            snippet: 'Secondary Gmail account data for the workspace smoke test.',
            bodyText: 'Secondary Gmail account data for the workspace smoke test.',
            date: '2026-03-08T06:10:00.000Z',
            attachment: null,
          },
          {
            id: 'gmail-thread-4',
            unread: false,
            starred: false,
            inInbox: true,
            inTrash: false,
            sender: 'Review Bot <review@hackerone.com>',
            to: ['second.fixture@gmail.com'],
            cc: [],
            bcc: [],
            subject: 'Second Gmail archive note',
            snippet: 'Secondary account archive note.',
            bodyText: 'Secondary account archive note.',
            date: '2026-03-06T09:20:00.000Z',
            attachment: null,
          },
        ],
        authorizationScopes: [LEGACY_GMAIL_SCOPES, LEGACY_GMAIL_SCOPES, FULL_GMAIL_SCOPES],
      }),
    },
  };
}

function authorizeIdentity(identity) {
  const index = Math.min(identity.authorizationCount, identity.authorizationScopes.length - 1);
  const scopes = [...identity.authorizationScopes[index]];
  identity.authorizationCount += 1;
  identity.scopes = scopes;
  identity.allowPermanentDelete = scopes.includes(GMAIL_FULL_ACCESS_SCOPE);
  return scopes;
}

function getIdentityForAuthorize(state, label) {
  return /second/i.test(String(label ?? '')) ? state.identities.secondary : state.identities.primary;
}

function getIdentityForRequest(state, request) {
  const authorization = String(request.headers.authorization ?? '');
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  return (
    Object.values(state.identities).find((identity) => identity.accessToken === token) ?? state.identities.primary
  );
}

function findThread(identity, threadId) {
  return identity.threads.find((thread) => thread.id === threadId) ?? null;
}

function computeGmailLabelStats(identity) {
  const inboxThreads = identity.threads.filter((thread) => thread.inInbox);
  const starredThreads = identity.threads.filter((thread) => thread.starred);
  const trashThreads = identity.threads.filter((thread) => thread.inTrash);
  return [
    {
      id: 'INBOX',
      name: 'Inbox',
      type: 'system',
      threadsUnread: inboxThreads.filter((thread) => thread.unread).length,
      threadsTotal: inboxThreads.length,
    },
    {
      id: 'STARRED',
      name: 'Starred',
      type: 'system',
      threadsUnread: starredThreads.filter((thread) => thread.unread).length,
      threadsTotal: starredThreads.length,
    },
    {
      id: 'TRASH',
      name: 'Trash',
      type: 'system',
      threadsUnread: trashThreads.filter((thread) => thread.unread).length,
      threadsTotal: trashThreads.length,
    },
    {
      id: 'SENT',
      name: 'Sent',
      type: 'system',
      threadsUnread: 0,
      threadsTotal: 0,
    },
  ];
}

function matchesGmailQuery(thread, query) {
  const normalized = String(query ?? '').trim().toLowerCase();
  if (!normalized) {
    return thread.inInbox;
  }

  const requiresUnread = normalized.includes('is:unread');
  const labelInbox = normalized.includes('label:inbox');
  const labelStarred = normalized.includes('label:starred');
  const labelTrash = normalized.includes('label:trash');
  const excludeInbox = normalized.includes('-label:inbox');
  const freeText = normalized.replace(/label:[^\s]+/g, '').replace(/\bis:unread\b/g, '').trim();

  if (requiresUnread && !thread.unread) {
    return false;
  }
  if (labelInbox && !thread.inInbox) {
    return false;
  }
  if (labelStarred && !thread.starred) {
    return false;
  }
  if (labelTrash && !thread.inTrash) {
    return false;
  }
  if (excludeInbox && (thread.inInbox || thread.inTrash)) {
    return false;
  }
  if (!labelInbox && !labelStarred && !labelTrash && !excludeInbox && !requiresUnread && !thread.inInbox) {
    return false;
  }
  if (!freeText) {
    return true;
  }
  const haystack = `${thread.sender} ${thread.subject} ${thread.snippet} ${thread.bodyText}`.toLowerCase();
  return haystack.includes(freeText);
}

function buildGmailThreadResponse(thread) {
  const labelIds = [];
  if (thread.inInbox) {
    labelIds.push('INBOX');
  }
  if (thread.inTrash) {
    labelIds.push('TRASH');
  }
  if (thread.unread) {
    labelIds.push('UNREAD');
  }
  if (thread.starred) {
    labelIds.push('STARRED');
  }

  const messageEntries =
    Array.isArray(thread.messages) && thread.messages.length > 0
      ? thread.messages
      : [
          {
            sender: thread.sender,
            to: thread.to,
            cc: thread.cc,
            bcc: thread.bcc,
            subject: thread.subject,
            snippet: thread.snippet,
            bodyText: thread.bodyText,
            bodyHtml: thread.bodyHtml,
            date: thread.date,
            attachment: thread.attachment,
          },
        ];

  const buildMessageHeaders = (message, index) => [
    { name: 'From', value: message.sender },
    { name: 'To', value: message.to.join(', ') },
    { name: 'Cc', value: message.cc.join(', ') },
    { name: 'Bcc', value: message.bcc.join(', ') },
    { name: 'Subject', value: message.subject },
    { name: 'Date', value: new Date(message.date).toUTCString() },
    { name: 'Message-Id', value: `<${thread.id}-${index + 1}@gmail.mock>` },
    { name: 'References', value: `<${thread.id}@gmail.mock>` },
  ];

  const buildDefaultPayload = (message) => ({
    mimeType: 'multipart/mixed',
    headers: [],
    parts: [
      ...(message.bodyHtml
        ? [
            {
              mimeType: 'text/html',
              filename: '',
              body: {
                size: message.bodyHtml.length,
                data: base64UrlEncode(message.bodyHtml),
              },
            },
          ]
        : []),
      {
        mimeType: 'text/plain',
        filename: '',
        body: {
          size: message.bodyText.length,
          data: base64UrlEncode(message.bodyText),
        },
      },
      ...(message.attachment
        ? [
            {
              mimeType: message.attachment.mimeType,
              filename: message.attachment.filename,
              body: {
                attachmentId: message.attachment.id,
                size: Buffer.from(message.attachment.data, 'base64').length,
              },
            },
          ]
        : []),
    ],
  });

  return {
    id: thread.id,
    snippet: thread.snippet,
    messages: messageEntries.map((message, index) => ({
      id: `${thread.id}-message-${index + 1}`,
      threadId: thread.id,
      labelIds,
      snippet: message.snippet,
      internalDate: String(new Date(message.date).getTime()),
      payload: {
        ...buildDefaultPayload(message),
        ...(message.payload ?? {}),
        headers: message.payload?.headers ?? buildMessageHeaders(message, index),
      },
    })),
  };
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function startFixtureServer() {
  const bimiFixture = await getBimiFixture();
  const gmailState = createGmailMockState();
  let logoRequestCount = 0;
  const logoRequestCountByDomain = new Map();
  const dnsRequestCountByName = new Map();
  const bimiLogoRequestCountByDomain = new Map();
  const bimiVmcRequestCountByDomain = new Map();
  let fixtureOrigin = 'http://127.0.0.1';

  const bumpDomainCounter = (map, key) => {
    const normalized = String(key ?? '').trim().toLowerCase();
    if (!normalized) {
      return;
    }
    map.set(normalized, (map.get(normalized) ?? 0) + 1);
  };

  const dnsResponseForName = (name) => {
    const normalized = String(name ?? '').trim().toLowerCase();
    if (!normalized) {
      return [];
    }
    if (normalized === '_dmarc.paypal.com') {
      return [['v=DMARC1; p=reject; rua=mailto:dmarc@paypal.com']];
    }
    if (normalized === 'default._bimi.paypal.com') {
      return [[`v=BIMI1; l=${fixtureOrigin}/bimi/paypal.svg; a=${fixtureOrigin}/bimi/paypal.pem`]];
    }
    if (normalized === '_dmarc.invalidvmc.test') {
      return [['v=DMARC1; p=reject']];
    }
    if (normalized === 'default._bimi.invalidvmc.test') {
      return [[`v=BIMI1; l=${fixtureOrigin}/bimi/invalidvmc.svg; a=${fixtureOrigin}/bimi/invalidvmc.pem`]];
    }
    return [];
  };

  return new Promise((resolve, reject) => {
    const server = createServer(async (request, response) => {
      try {
        const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (requestUrl.pathname.startsWith('/logo/') && request.method === 'GET') {
          const domain = decodeURIComponent(requestUrl.pathname.slice('/logo/'.length)).trim().toLowerCase();
          logoRequestCount += 1;
          if (domain) {
            logoRequestCountByDomain.set(domain, (logoRequestCountByDomain.get(domain) ?? 0) + 1);
          }
          response.writeHead(200, {
            'content-type': 'image/png',
            'cache-control': 'no-store',
          });
          response.end(MOCK_LOGO_PNG_BUFFER);
          return;
        }

        if (requestUrl.pathname === '/dns-txt' && request.method === 'GET') {
          const name = requestUrl.searchParams.get('name') ?? '';
          const normalized = String(name).trim().toLowerCase();
          if (normalized) {
            dnsRequestCountByName.set(normalized, (dnsRequestCountByName.get(normalized) ?? 0) + 1);
          }
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ records: dnsResponseForName(normalized) }));
          return;
        }

        if (requestUrl.pathname === '/bimi/paypal.svg' && request.method === 'GET') {
          bumpDomainCounter(bimiLogoRequestCountByDomain, 'paypal.com');
          response.writeHead(200, {
            'content-type': 'image/svg+xml; charset=utf-8',
            'cache-control': 'no-store',
          });
          response.end(bimiFixture.paypalSvg);
          return;
        }

        if (requestUrl.pathname === '/bimi/paypal.pem' && request.method === 'GET') {
          bumpDomainCounter(bimiVmcRequestCountByDomain, 'paypal.com');
          response.writeHead(200, {
            'content-type': 'application/pem-certificate-chain; charset=utf-8',
            'cache-control': 'no-store',
          });
          response.end(bimiFixture.paypalPem);
          return;
        }

        if (requestUrl.pathname === '/bimi/invalidvmc.svg' && request.method === 'GET') {
          bumpDomainCounter(bimiLogoRequestCountByDomain, 'invalidvmc.test');
          response.writeHead(200, {
            'content-type': 'image/svg+xml; charset=utf-8',
            'cache-control': 'no-store',
          });
          response.end(
            Buffer.from(
              '<svg xmlns="http://www.w3.org/2000/svg" baseProfile="tiny-ps" viewBox="0 0 100 100"><rect width="100" height="100" fill="#112233"/></svg>',
              'utf8',
            ),
          );
          return;
        }

        if (requestUrl.pathname === '/bimi/invalidvmc.pem' && request.method === 'GET') {
          bumpDomainCounter(bimiVmcRequestCountByDomain, 'invalidvmc.test');
          response.writeHead(200, {
            'content-type': 'application/pem-certificate-chain; charset=utf-8',
            'cache-control': 'no-store',
          });
          response.end('-----BEGIN CERTIFICATE-----\nINVALID\n-----END CERTIFICATE-----\n');
          return;
        }

        if (requestUrl.pathname === '/oauth/mock-link' && request.method === 'POST') {
          const body = await readJson(request);
          if (body.clientId !== gmailState.clientId) {
            response.writeHead(400, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'invalid_client' }));
            return;
          }

          const identity = getIdentityForAuthorize(gmailState, body.label);
          const scopes = authorizeIdentity(identity);
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(
            JSON.stringify({
              email: identity.email,
              accessToken: identity.accessToken,
              refreshToken: identity.refreshToken,
              expiresIn: 3600,
              scope: scopes,
            }),
          );
          return;
        }

        const identity = getIdentityForRequest(gmailState, request);

        if (requestUrl.pathname === '/gmail/v1/users/me/labels') {
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ labels: computeGmailLabelStats(identity) }));
          return;
        }

        if (requestUrl.pathname === '/gmail/v1/users/me/threads') {
          const query = requestUrl.searchParams.get('q') ?? 'label:inbox';
          const threads = identity.threads.filter((thread) => matchesGmailQuery(thread, query));
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(
            JSON.stringify({
              threads: threads.map((thread) => ({ id: thread.id })),
              resultSizeEstimate: threads.length,
            }),
          );
          return;
        }

        const threadMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/);
        if (threadMatch && request.method === 'GET') {
          const thread = findThread(identity, decodeURIComponent(threadMatch[1]));
          if (!thread) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify(buildGmailThreadResponse(thread)));
          return;
        }

        const modifyMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)\/modify$/);
        if (modifyMatch && request.method === 'POST') {
          const thread = findThread(identity, decodeURIComponent(modifyMatch[1]));
          if (!thread) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          const body = await readJson(request);
          const add = new Set(body.addLabelIds ?? []);
          const remove = new Set(body.removeLabelIds ?? []);
          if (add.has('UNREAD')) {
            thread.unread = true;
          }
          if (remove.has('UNREAD')) {
            thread.unread = false;
          }
          if (add.has('STARRED')) {
            thread.starred = true;
          }
          if (remove.has('STARRED')) {
            thread.starred = false;
          }
          if (remove.has('INBOX')) {
            thread.inInbox = false;
            thread.inTrash = false;
          }
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify(buildGmailThreadResponse(thread)));
          return;
        }

        const trashMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)\/trash$/);
        if (trashMatch && request.method === 'POST') {
          const thread = findThread(identity, decodeURIComponent(trashMatch[1]));
          if (!thread) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          thread.inInbox = false;
          thread.inTrash = true;
          thread.unread = false;
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify(buildGmailThreadResponse(thread)));
          return;
        }

        const untrashMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)\/untrash$/);
        if (untrashMatch && request.method === 'POST') {
          const thread = findThread(identity, decodeURIComponent(untrashMatch[1]));
          if (!thread) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          thread.inTrash = false;
          thread.inInbox = true;
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify(buildGmailThreadResponse(thread)));
          return;
        }

        const deleteMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/threads\/([^/]+)$/);
        if (deleteMatch && request.method === 'DELETE') {
          if (!identity.allowPermanentDelete) {
            response.writeHead(403, { 'content-type': 'application/json; charset=utf-8' });
            response.end(
              JSON.stringify({
                error: {
                  code: 403,
                  message: 'Request had insufficient authentication scopes.',
                  status: 'PERMISSION_DENIED',
                  details: [
                    {
                      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
                      reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
                      domain: 'googleapis.com',
                      metadata: {
                        service: 'gmail.googleapis.com',
                        method: 'caribou.api.proto.MailboxService.DeleteThread',
                      },
                    },
                  ],
                },
              }),
            );
            return;
          }
          const threadId = decodeURIComponent(deleteMatch[1]);
          const index = identity.threads.findIndex((thread) => thread.id === threadId);
          if (index === -1) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          identity.threads.splice(index, 1);
          response.writeHead(204);
          response.end();
          return;
        }

        if (requestUrl.pathname === '/gmail/v1/users/me/drafts' && request.method === 'POST') {
          const body = await readJson(request);
          const id = `draft-${identity.email}-${identity.draftCounter++}`;
          identity.drafts.set(id, body);
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ id, message: { threadId: body.message?.threadId ?? null } }));
          return;
        }

        const draftMatch = requestUrl.pathname.match(/^\/gmail\/v1\/users\/me\/drafts\/([^/]+)$/);
        if (draftMatch && request.method === 'PUT') {
          const body = await readJson(request);
          const id = decodeURIComponent(draftMatch[1]);
          identity.drafts.set(id, body);
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ id, message: { threadId: body.message?.threadId ?? null } }));
          return;
        }

        if (requestUrl.pathname === '/gmail/v1/users/me/messages/send' && request.method === 'POST') {
          const body = await readJson(request);
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(
            JSON.stringify({
              id: `sent-${identity.email}-${identity.messageCounter++}`,
              threadId: body.threadId ?? `sent-thread-${identity.email}-${identity.messageCounter}`,
            }),
          );
          return;
        }

        const attachmentMatch = requestUrl.pathname.match(
          /^\/gmail\/v1\/users\/me\/messages\/([^/]+)\/attachments\/([^/]+)$/,
        );
        if (attachmentMatch && request.method === 'GET') {
          const attachmentId = decodeURIComponent(attachmentMatch[2]);
          const thread = identity.threads.find((entry) => entry.attachment?.id === attachmentId);
          if (!thread?.attachment) {
            response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'not_found' }));
            return;
          }
          response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ data: thread.attachment.data }));
          return;
        }

        const target = requestUrl.pathname === '/' ? 'index.html' : requestUrl.pathname.slice(1);
        const filePath = path.join(FIXTURE_ROOT, target);
        const body = await readFile(filePath);
        const type = filePath.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
        response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
        response.end(body);
      } catch (error) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(String(error));
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Failed to resolve fixture server address.'));
        return;
      }
      fixtureOrigin = `http://127.0.0.1:${address.port}`;
      resolve({
        server,
        url: `${fixtureOrigin}/`,
        gmailState,
        getLogoRequestCount: () => logoRequestCount,
        getLogoRequestCountForDomain: (domain) =>
          logoRequestCountByDomain.get(String(domain ?? '').trim().toLowerCase()) ?? 0,
        getDnsRequestCountForName: (name) => dnsRequestCountByName.get(String(name ?? '').trim().toLowerCase()) ?? 0,
        getBimiLogoRequestCountForDomain: (domain) =>
          bimiLogoRequestCountByDomain.get(String(domain ?? '').trim().toLowerCase()) ?? 0,
        getBimiVmcRequestCountForDomain: (domain) =>
          bimiVmcRequestCountByDomain.get(String(domain ?? '').trim().toLowerCase()) ?? 0,
      });
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCondition(check, label, timeoutMs = 12_000) {
  const timeoutAt = Date.now() + timeoutMs;
  while (Date.now() < timeoutAt) {
    if (check()) {
      return;
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function waitForClipboardMatch(electronApp, pattern, label, timeoutMs = 8_000) {
  const timeoutAt = Date.now() + timeoutMs;
  let lastClipboardText = '';
  while (Date.now() < timeoutAt) {
    lastClipboardText = await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.readClipboardText());
    if (pattern.test(lastClipboardText)) {
      return lastClipboardText;
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label}. Last clipboard text: ${JSON.stringify(lastClipboardText)}`);
}

async function waitForState(electronApp, predicate, label, timeoutMs = 20_000) {
  const timeoutAt = Date.now() + timeoutMs;
  let lastState = null;
  let lastError = null;
  while (Date.now() < timeoutAt) {
    let state;
    try {
      state = await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.getState());
      lastError = null;
    } catch (error) {
      lastError = String(error);
      await sleep(200);
      continue;
    }
    lastState = state;
    if (predicate(state)) {
      return state;
    }
    await sleep(200);
  }
  const detail = lastState
    ? `Last state: ${JSON.stringify(lastState)}`
    : lastError
      ? `Last error: ${lastError}`
      : 'No state captured.';
  throw new Error(`Timed out waiting for ${label}. ${detail}`);
}

async function pageHasSelector(page, selector) {
  try {
    return await page.evaluate((candidate) => Boolean(document.querySelector(candidate)), selector);
  } catch {
    return false;
  }
}

async function pageContainsText(page, text) {
  try {
    return await page.evaluate((needle) => document.body.textContent?.includes(needle) ?? false, text);
  } catch {
    return false;
  }
}

async function waitForPage(electronApp, predicate, label, timeoutMs = 20_000) {
  const timeoutAt = Date.now() + timeoutMs;
  while (Date.now() < timeoutAt) {
    for (const page of electronApp.windows()) {
      if (await predicate(page)) {
        return page;
      }
    }
    await sleep(200);
  }
  for (const [index, page] of electronApp.windows().entries()) {
    try {
      const info = await page.evaluate(() => ({
        href: location.href,
        title: document.title,
        hasWorkspaceShell: Boolean(document.querySelector('[data-testid="workspace-shell"]')),
        bodyPreview: document.body?.textContent?.slice(0, 200) ?? '',
      }));
      console.error('waitForPage snapshot', index, info);
    } catch (error) {
      console.error('waitForPage snapshot failed', index, String(error));
    }
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function waitForWorkspacePage(electronApp) {
  return waitForPage(electronApp, (page) => pageHasSelector(page, '[data-testid="workspace-shell"]'), 'workspace page');
}

async function assertWorkspaceNeonVisuals(page) {
  const visualProbe = await page.evaluate(() => {
    const parseAlpha = (value) => {
      const normalized = String(value ?? '').trim();
      if (!normalized) {
        return null;
      }
      const colorFunctionAlphaMatch = /\/\s*([0-9]*\.?[0-9]+)\s*\)$/i.exec(normalized);
      if (normalized.startsWith('color(') && colorFunctionAlphaMatch) {
        const alpha = Number(colorFunctionAlphaMatch[1]);
        return Number.isFinite(alpha) ? alpha : null;
      }
      const match = /rgba?\(([^)]+)\)/i.exec(normalized);
      if (!match) {
        return null;
      }
      const channels = match[1].split(',').map((channel) => channel.trim());
      if (channels.length < 4) {
        return 1;
      }
      const alpha = Number(channels[3]);
      return Number.isFinite(alpha) ? alpha : null;
    };
    const shell = document.querySelector('[data-testid="workspace-shell"]');
    const topbar = document.querySelector('[data-testid="workspace-topbar"]');
    const listPane = document.querySelector('[data-testid="workspace-list-pane"]');
    const readerPane = document.querySelector('[data-testid="workspace-reader-pane"]');
    if (!(shell instanceof HTMLElement)) {
      return { ok: false, reason: 'workspace shell missing' };
    }
    if (!(topbar instanceof HTMLElement)) {
      return { ok: false, reason: 'workspace topbar missing' };
    }
    if (!(listPane instanceof HTMLElement)) {
      return { ok: false, reason: 'workspace list pane missing' };
    }
    if (!(readerPane instanceof HTMLElement)) {
      return { ok: false, reason: 'workspace reader pane missing' };
    }
    const shellStyles = getComputedStyle(shell);
    const listStyles = getComputedStyle(listPane);
    const bodyOverlayStyles = getComputedStyle(document.body, '::before');
    return {
      ok: true,
      bodyBackgroundImage: bodyOverlayStyles.backgroundImage ?? '',
      shellBackground: shellStyles.background,
      listBackground: listStyles.background,
      shellAlpha: parseAlpha(shellStyles.backgroundColor),
      listAlpha: parseAlpha(listStyles.backgroundColor),
      panelBlur: listStyles.backdropFilter || listStyles.webkitBackdropFilter || '',
      topbarBorder: getComputedStyle(topbar).borderTopColor || '',
    };
  });

  assert.equal(visualProbe.ok, true, String(visualProbe.reason ?? 'visual probe failed'));
  const bodyBackgroundImage = String(visualProbe.bodyBackgroundImage ?? '');
  const hasExpectedBackgroundAsset =
    /background-(neon-flow|chrome-orange|chrome-violet)/i.test(bodyBackgroundImage) ||
    /data:image\/svg\+xml/i.test(bodyBackgroundImage);
  assert.ok(
    hasExpectedBackgroundAsset,
    `Expected cinematic background image in body overlay, got "${visualProbe.bodyBackgroundImage}".`,
  );
  assert.ok(
    (Number.isFinite(visualProbe.shellAlpha) && visualProbe.shellAlpha < 1) ||
      /linear-gradient/i.test(String(visualProbe.shellBackground ?? '')),
    `Expected translucent shell background, got alpha "${visualProbe.shellAlpha}" (${visualProbe.shellBackground}).`,
  );
  assert.ok(
    (Number.isFinite(visualProbe.listAlpha) && visualProbe.listAlpha < 1) ||
      /linear-gradient/i.test(String(visualProbe.listBackground ?? '')),
    `Expected translucent list background, got alpha "${visualProbe.listAlpha}" (${visualProbe.listBackground}).`,
  );
  assert.match(
    String(visualProbe.panelBlur ?? ''),
    /blur/i,
    `Expected blurred glass panel backdrop, got "${visualProbe.panelBlur}".`,
  );
  assert.notEqual(
    String(visualProbe.topbarBorder ?? '').toLowerCase(),
    'rgba(0, 0, 0, 0)',
    `Expected visible topbar border, got "${visualProbe.topbarBorder}".`,
  );
}

async function captureVisualSnapshot(page, label) {
  if (!VISUAL_TESTS_ENABLED) {
    return null;
  }
  const safeLabel = String(label).replace(/[^a-z0-9-_.]/gi, '-');
  await mkdir(VISUAL_ARTIFACTS_DIR, { recursive: true });
  const outputPath = path.join(VISUAL_ARTIFACTS_DIR, `${safeLabel}.png`);
  await page.screenshot({ path: outputPath, fullPage: true });
  console.log(`visual snapshot saved: ${outputPath}`);
  return outputPath;
}

async function waitForNotificationPage(electronApp, text = null) {
  return waitForPage(
    electronApp,
    async (page) =>
      (await pageHasSelector(page, '[data-testid="notification-popup"]')) &&
      (text ? await pageContainsText(page, text) : true),
    text ? `${text} notification popup` : 'notification popup',
  );
}

async function waitForExternalLinkPromptPage(electronApp, expectedUrl = null) {
  return waitForPage(
    electronApp,
    async (page) =>
      (await pageHasSelector(page, '[data-testid="external-link-confirmation"]')) &&
      (expectedUrl
        ? await page.evaluate(
            (url) => document.querySelector('[data-testid="external-link-url"]')?.textContent?.trim() === url,
            expectedUrl,
          )
        : true),
    expectedUrl ? `external link confirmation for ${expectedUrl}` : 'external link confirmation',
  );
}

async function waitForMailPage(electronApp) {
  return waitForPage(electronApp, (page) => pageContainsText(page, 'Fixture Inbox'), 'proton mail page');
}

async function waitForCompanionPage(electronApp, marker) {
  return waitForPage(electronApp, (page) => pageContainsText(page, marker), `${marker} companion page`);
}

async function ensureManageOpen(page) {
  const isOpen = await page.evaluate(() => document.querySelector('.ws-overlay')?.getAttribute('data-open') === 'true');
  if (!isOpen) {
    await page.click('[data-testid="workspace-manage-trigger"]');
    await page.waitForFunction(
      () =>
        document.querySelector('.ws-inline-menu-utility')?.getAttribute('data-open') === 'true' &&
        document.querySelector('[data-testid="workspace-utility-manage"]') instanceof HTMLButtonElement,
    );
    await page.click('[data-testid="workspace-utility-manage"]');
  }
  await page.waitForFunction(() => document.querySelector('.ws-overlay')?.getAttribute('data-open') === 'true');
}

async function closeManage(page) {
  const isOpen = await page.evaluate(() => document.querySelector('.ws-overlay')?.getAttribute('data-open') === 'true');
  if (!isOpen) {
    return;
  }
  await page.evaluate(() => {
    const closeButton = document.querySelector('.ws-overlay[data-open="true"] .ws-overlay-panel [aria-label="Close panel"]');
    if (closeButton instanceof HTMLElement) {
      closeButton.click();
      return;
    }
    const backdrop = document.querySelector('.ws-overlay[data-open="true"] .ws-overlay-backdrop');
    if (backdrop instanceof HTMLElement) {
      backdrop.click();
    }
  });
  await page.waitForFunction(() => document.querySelector('.ws-overlay')?.getAttribute('data-open') === 'false');
}

async function switchToUnifiedSidebar(page) {
  await page.click('.ws-sidebar-account-card[data-view="unified"]');
}

async function switchToGmailView(page, accountId, folderId = 'INBOX') {
  await page.evaluate(
    ({ accountId, folderId }) => window.protonCompanion.workspace.setMailbox({ scope: 'gmail', accountId, folderId }),
    { accountId, folderId },
  );
}

async function ensureReaderOverflowOpen(page) {
  const isOpen = await page.evaluate(
    () => document.querySelector('.ws-inline-menu-reader')?.getAttribute('data-open') === 'true',
  );
  if (!isOpen) {
    await page.click('[data-testid="workspace-reader-overflow"]');
  }
  await page.waitForFunction(
    () =>
      document.querySelector('.ws-inline-menu-reader')?.getAttribute('data-open') === 'true' &&
      document.querySelector('[data-testid="workspace-reader-overflow-menu"]') instanceof HTMLElement,
  );
}

async function waitForMailboxTitle(page, title) {
  await page.waitForFunction(
    (expected) => {
      const titleElement = document.querySelector('[data-testid="workspace-mailbox-title"]');
      if (!(titleElement instanceof HTMLElement)) {
        return false;
      }
      const text = titleElement.textContent ?? '';
      const tooltip = titleElement.getAttribute('title') ?? '';
      return text.includes(expected) || tooltip === expected;
    },
    title,
  );
}

async function waitForThreadListText(page, text) {
  await page.waitForFunction(
    (needle) => document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes(needle) ?? false,
    text,
  );
}

async function installUnifiedAutoRefreshProbe(page) {
  await page.waitForFunction(() => Boolean(window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__));
}

async function clearUnifiedAutoRefreshProbe(page) {
  return page.evaluate(() => {
    const probe = window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__;
    const resetAt = probe?.reset?.();
    return Number.isFinite(resetAt) ? Number(resetAt) : Date.now();
  });
}

async function getUnifiedAutoRefreshProbeCalls(page) {
  return page.evaluate(() => {
    const calls = window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__?.calls ?? [];
    return calls.map((entry) => ({ ...entry }));
  });
}

async function captureInboxAndNotificationFirstSeenTimes(electronApp, page, subject, timeoutMs = 20_000) {
  const timeoutAt = Date.now() + timeoutMs;
  let inboxSeenAt = null;
  let notificationSeenAt = null;
  let lastNotificationTitle = '';

  while (Date.now() < timeoutAt) {
    const [inboxHasSubject, state] = await Promise.all([
      page.evaluate(
        (needle) =>
          document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes(needle) ?? false,
        subject,
      ),
      electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.getState()),
    ]);

    const now = Date.now();
    if (inboxHasSubject && inboxSeenAt === null) {
      inboxSeenAt = now;
    }

    const lastNotification = state?.lastNotification ?? null;
    const title = String(lastNotification?.title ?? '');
    const popupSubject = String(lastNotification?.popup?.subject ?? '');
    if ((title.includes(subject) || popupSubject.includes(subject)) && notificationSeenAt === null) {
      notificationSeenAt = now;
      lastNotificationTitle = title || popupSubject;
    }

    if (inboxSeenAt !== null && notificationSeenAt !== null) {
      return {
        inboxSeenAt,
        notificationSeenAt,
        lastNotificationTitle,
      };
    }

    await sleep(120);
  }

  throw new Error(
    `Timed out waiting for inbox + notification for ${JSON.stringify(subject)}. inboxSeenAt=${String(inboxSeenAt)} notificationSeenAt=${String(notificationSeenAt)} lastNotificationTitle=${JSON.stringify(lastNotificationTitle)}`,
  );
}

async function waitForStatusText(page, text) {
  const needles = Array.isArray(text) ? text : [text];
  await page.waitForFunction(
    (expectedNeedles) => {
      const statusText = document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '';
      const statusLower = statusText.toLowerCase();
      const aliasesFor = (needle) => {
        if (typeof needle !== 'string') {
          return [];
        }
        const trimmed = needle.trim();
        if (!trimmed) {
          return [];
        }
        const aliases = [trimmed];
        const lower = trimmed.toLowerCase();
        const addAlias = (value) => {
          if (typeof value !== 'string') {
            return;
          }
          const compact = value.trim();
          if (!compact) {
            return;
          }
          if (!aliases.some((entry) => entry.toLowerCase() === compact.toLowerCase())) {
            aliases.push(compact);
          }
        };

        if (lower.startsWith('thread updated: ')) {
          const action = trimmed.replace(/^Thread updated:\s*/i, '');
          addAlias(action);
          if (/^read$/i.test(action)) addAlias('Read');
          if (/^unread$/i.test(action)) addAlias('Unread');
          if (/^star$/i.test(action)) addAlias('Starred');
          if (/^unstar$/i.test(action)) addAlias('Unstarred');
          if (/^archive$/i.test(action)) addAlias('Archived');
          if (/^trash$/i.test(action)) addAlias('Trashed');
          if (/^delete$/i.test(action)) addAlias('Deleted');
          if (/^move-inbox$/i.test(action)) addAlias('In Inbox');
          if (/^spam$/i.test(action)) addAlias('Spammed');
        }
        if (lower.includes('thread restored from trash')) addAlias('Restored');
        if (lower.includes('thread permanently deleted')) addAlias('Deleted');
        if (lower.includes('thread moved to trash')) addAlias('Trashed');
        if (lower.includes('thread archived')) addAlias('Archived');
        if (lower.includes('marked conversations as read')) addAlias('Read');
        if (lower.includes('marked conversations as unread')) addAlias('Unread');
        if (lower.includes('marked conversations as spam')) addAlias('Spammed');
        if (lower.includes('marked conversations as done') || lower.includes('marked as done')) addAlias('Done');
        if (lower.includes('message sent')) addAlias('Sent');
        if (lower.includes('loaded more gmail conversations') || lower.includes('loaded older emails')) addAlias('Loaded');
        if (lower.includes('mailbox refreshed') || lower.includes('mailbox updated')) addAlias('Updated');
        if (lower.includes('checked for new mail')) addAlias('Checked');
        if (lower.includes('connected gmail account')) addAlias('Connected');
        if (lower.includes('reconnect this gmail account')) addAlias('Reconnect');
        if (lower.includes('failed') || lower.includes('error invoking remote method')) addAlias('Failed');

        return aliases;
      };
      return expectedNeedles.some((needle) => {
        const aliases = aliasesFor(needle);
        if (aliases.length === 0) {
          return false;
        }
        return aliases.some((alias) => statusLower.includes(alias.toLowerCase()));
      });
    },
    needles,
  );
}

async function installStatusHistoryProbe(page) {
  await page.evaluate(() => {
    const historyKey = '__PROTON_COMPANION_STATUS_HISTORY__';
    const observerKey = '__PROTON_COMPANION_STATUS_HISTORY_OBSERVER__';
    const targetKey = '__PROTON_COMPANION_STATUS_HISTORY_TARGET__';
    const MAX_HISTORY = 256;
    const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
    const readStatus = () => normalize(document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '');
    const push = (value) => {
      const text = normalize(value);
      if (!text) {
        return;
      }
      const history = Array.isArray(window[historyKey]) ? window[historyKey] : [];
      const last = history[history.length - 1];
      if (last === text) {
        window[historyKey] = history;
        return;
      }
      history.push(text);
      if (history.length > MAX_HISTORY) {
        history.splice(0, history.length - MAX_HISTORY);
      }
      window[historyKey] = history;
    };

    const status = document.querySelector('[data-testid="workspace-status"]');
    if (!(status instanceof HTMLElement)) {
      return;
    }
    push(readStatus());
    const existingObserver = window[observerKey];
    if (existingObserver instanceof MutationObserver && window[targetKey] === status) {
      return;
    }
    if (existingObserver instanceof MutationObserver) {
      existingObserver.disconnect();
    }
    const observer = new MutationObserver(() => {
      push(readStatus());
    });
    observer.observe(status, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    window[observerKey] = observer;
    window[targetKey] = status;
  });
}

async function resetStatusHistoryProbe(page) {
  await page.evaluate(() => {
    const historyKey = '__PROTON_COMPANION_STATUS_HISTORY__';
    const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
    const current = normalize(document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '');
    window[historyKey] = current ? [current] : [];
  });
}

async function waitForStatusHistoryText(page, text, timeoutMs = 18_000) {
  const needles = (Array.isArray(text) ? text : [text])
    .map((entry) => String(entry ?? '').trim().toLowerCase())
    .filter(Boolean);
  if (needles.length === 0) {
    throw new Error('waitForStatusHistoryText requires at least one non-empty needle.');
  }
  await installStatusHistoryProbe(page);
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const snapshot = await page.evaluate((expectedNeedles) => {
      const historyRaw = Array.isArray(window.__PROTON_COMPANION_STATUS_HISTORY__)
        ? window.__PROTON_COMPANION_STATUS_HISTORY__
        : [];
      const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
      const current = normalize(document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '');
      const history = historyRaw.map((entry) => normalize(entry)).filter(Boolean);
      const candidates = current ? [current, ...history] : [...history];
      const matched = expectedNeedles.some((needle) => candidates.some((entry) => entry.includes(needle)));
      return {
        matched,
        current,
        historyTail: history.slice(-12),
      };
    }, needles);
    if (snapshot.matched) {
      return;
    }
    await sleep(120);
  }
  const diagnostics = await page.evaluate(() => {
    const historyRaw = Array.isArray(window.__PROTON_COMPANION_STATUS_HISTORY__)
      ? window.__PROTON_COMPANION_STATUS_HISTORY__
      : [];
    return {
      current: (document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      historyTail: historyRaw.slice(-16),
    };
  });
  throw new Error(
    `Timed out waiting for status history text ${JSON.stringify(needles)}. diagnostics=${JSON.stringify(diagnostics)}`,
  );
}

async function waitForUpdatedTickerWithAge(page, timeoutMs = 18_000) {
  const waitForTicker = async (timeout) =>
    page.waitForFunction(
      () => {
        const pill = document.querySelector('[data-testid="workspace-status"] .ws-ticker-pill');
        const text = pill?.querySelector('.ws-ticker-text')?.textContent?.trim() ?? '';
        const age = pill?.querySelector('.ws-ticker-age')?.textContent?.trim() ?? '';
        return pill instanceof HTMLElement && text.toLowerCase() === 'updated' && age.length > 0;
      },
      null,
      { timeout },
    );
  try {
    await waitForTicker(timeoutMs);
    return;
  } catch {
    await page.click('[data-testid="workspace-refresh"]');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="workspace-status"] .ws-ticker-pill') instanceof HTMLElement,
      null,
      { timeout: 12_000 },
    );
    await waitForTicker(timeoutMs);
  }
}

async function waitForSyncClusterText(page, text) {
  await page.waitForFunction(
    (needle) =>
      (document.querySelector('[data-testid="workspace-sync-cluster"]')?.textContent?.includes(needle) ?? false) ||
      (document.querySelector('[data-testid="workspace-status"]')?.textContent?.includes(needle) ?? false),
    text,
  );
}

async function waitForSyncClusterState(page, expectedState) {
  await page.waitForFunction(
    (tone) => document.querySelector('[data-testid="workspace-sync-cluster"]')?.getAttribute('data-state') === tone,
    expectedState,
  );
}

async function rememberWorkspaceShell(page) {
  await page.evaluate(() => {
    window.__workspaceShellRef = document.querySelector('[data-testid="workspace-shell"]');
  });
}

async function assertWorkspaceShellStable(page, label = 'workspace shell stability') {
  await page.waitForFunction(
    (reason) => {
      const shell = document.querySelector('[data-testid="workspace-shell"]');
      if (typeof reason === 'string' && reason.length > 0) {
        document.documentElement.dataset.lastShellCheck = reason;
      }
      return shell instanceof HTMLElement && shell === window.__workspaceShellRef;
    },
    label,
    { timeout: 20_000 },
  );
}

async function waitForReaderThreadSwap(
  page,
  { threadId, titleText, minCards = 1, expectHtmlFrame = true, timeoutMs = 20_000 },
) {
  await page.waitForFunction(
    ({ threadId, titleText, minCards, expectHtmlFrame }) => {
      const activeThread = document.querySelector('[data-thread-id][data-active="true"]');
      if (!(activeThread instanceof HTMLElement)) {
        return false;
      }
      if (threadId) {
        document.documentElement.dataset.lastThreadSwapTarget = threadId;
        if (activeThread.getAttribute('data-thread-id') !== threadId) {
          return false;
        }
      }
      const title = document.querySelector('[data-testid="workspace-reader-title"]');
      if (!title?.textContent?.includes(titleText)) {
        return false;
      }
      const cards = Array.from(document.querySelectorAll('.ws-message-card'));
      if (cards.length < minCards) {
        return false;
      }
      const hasReadableCard = cards.some((card) => ((card.textContent ?? '').replace(/\s+/g, ' ').trim().length > 0));
      if (!hasReadableCard) {
        return false;
      }
      if (!expectHtmlFrame) {
        return true;
      }
      return document.querySelectorAll('.ws-message-html').length > 0;
    },
    { threadId, titleText, minCards, expectHtmlFrame },
    { timeout: timeoutMs },
  );
}

async function captureReaderSnapshot(page, { activeSelector, activeAttribute }) {
  return page.evaluate(
    ({ activeSelector, activeAttribute }) => {
      const active = document.querySelector(activeSelector);
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      return {
        activeId: active?.getAttribute(activeAttribute) ?? null,
        readerTitle: readerTitle?.textContent?.trim() ?? '',
        expandedDetailCount: document.querySelectorAll('.ws-message-detail-grid').length,
        readerScrollTop: readerBody instanceof HTMLElement ? readerBody.scrollTop : null,
      };
    },
    { activeSelector, activeAttribute },
  );
}

async function waitForReaderSnapshot(page, expected, { activeSelector, activeAttribute }) {
  await page.waitForFunction(
    ({ activeSelector, activeAttribute, expected }) => {
      const active = document.querySelector(activeSelector);
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      const currentTitle = readerTitle?.textContent?.trim() ?? '';
      const currentScrollTop = readerBody instanceof HTMLElement ? readerBody.scrollTop : null;
      const detailsNow = document.querySelectorAll('.ws-message-detail-grid').length;
      const detailStateMatch =
        expected.expandedDetailCount > 0 ? detailsNow > 0 : detailsNow === expected.expandedDetailCount;
      const scrollStateMatch = (() => {
        if (!(readerBody instanceof HTMLElement)) {
          return false;
        }
        if (typeof currentScrollTop !== 'number' || typeof expected.readerScrollTop !== 'number') {
          return false;
        }
        if (readerBody.scrollHeight <= readerBody.clientHeight + 8) {
          return true;
        }
        return Math.abs(currentScrollTop - expected.readerScrollTop) <= 120;
      })();
      return (
        active?.getAttribute(activeAttribute) === expected.activeId &&
        currentTitle === expected.readerTitle &&
        detailStateMatch &&
        scrollStateMatch
      );
    },
    { activeSelector, activeAttribute, expected },
  );
}

function getLinkClickTrigger(mode = 'left') {
  switch (mode) {
    case 'ctrl':
      return { type: 'click', init: { button: 0, buttons: 1, ctrlKey: true } };
    case 'meta':
      return { type: 'click', init: { button: 0, buttons: 1, metaKey: true } };
    case 'middle':
      return { type: 'auxclick', init: { button: 1, buttons: 4 } };
    case 'left':
    default:
      return { type: 'click', init: { button: 0, buttons: 1 } };
  }
}

async function primeExternalUrl(page, electronApp, label) {
  const sentinelUrl = `https://pc-reset.invalid/${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await page.evaluate((url) => {
    void window.protonCompanion.app.openExternal(url);
  }, sentinelUrl);
  const promptPage = await waitForExternalLinkPromptPage(electronApp, sentinelUrl);
  try {
    await promptPage.click('[data-testid="external-link-confirm"]');
  } catch (error) {
    if (!promptPage.isClosed()) {
      throw error;
    }
  }
  await waitForState(
    electronApp,
    (state) => state.pendingExternalUrl === null && state.lastExternalUrl === sentinelUrl,
    `${label} (prime external state)`,
  );
}

async function resolvePendingExternalOpen(
  electronApp,
  expectedUrl,
  label,
  options = { decision: 'confirm', copyBeforeDecision: false },
) {
  const promptPage = await waitForExternalLinkPromptPage(electronApp, expectedUrl);
  if (options.copyBeforeDecision) {
    await promptPage.click('[data-testid="external-link-copy"]');
    const copiedLink = await waitForClipboardMatch(
      electronApp,
      new RegExp(expectedUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
      `${label} copy link`,
    );
    assert.equal(copiedLink, expectedUrl, `${label} should copy exact link text.`);
  }
  try {
    await promptPage.click(
      options.decision === 'confirm' ? '[data-testid="external-link-confirm"]' : '[data-testid="external-link-cancel"]',
    );
  } catch (error) {
    if (!promptPage.isClosed()) {
      throw error;
    }
  }
  if (options.decision === 'confirm') {
    return await waitForState(
      electronApp,
      (state) => state.pendingExternalUrl === null && state.lastExternalUrl === expectedUrl,
      label,
    );
  }
  return await waitForState(electronApp, (state) => state.pendingExternalUrl === null, label);
}

async function clickReaderLinkAndWaitForExternal(
  workspacePage,
  electronApp,
  linkText,
  expectedUrl,
  label,
  mode = 'left',
  resolutionOptions = { decision: 'confirm', copyBeforeDecision: false },
) {
  const trigger = getLinkClickTrigger(mode);
  await primeExternalUrl(workspacePage, electronApp, label);
  const timeoutAt = Date.now() + 8_000;
  let clickResult = { clicked: false, href: '' };
  while (Date.now() < timeoutAt) {
    clickResult = await workspacePage.evaluate(({ targetText, clickTrigger }) => {
      const frames = Array.from(document.querySelectorAll('.ws-message-html'));
      const debug = {
        frameCount: frames.length,
        linkCount: 0,
        textSample: '',
      };
      const isAnchorLike = (candidate) => {
        const tag = String(candidate?.tagName ?? '').toLowerCase();
        return tag === 'a' || tag === 'area';
      };
      const normalize = (value) =>
        String(value ?? '')
          .replace(/\u00a0/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      const targetTextNormalized = normalize(targetText);
      for (const frame of frames) {
        if (!(frame instanceof HTMLIFrameElement)) {
          continue;
        }
        const doc = frame.contentDocument;
        if (!doc) {
          continue;
        }
        const links = Array.from(doc.querySelectorAll('a[href], area[href]'));
        debug.linkCount += links.length;
        if (!debug.textSample) {
          debug.textSample = (doc.body?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
        }
        let link =
          links.find((entry) => normalize(entry.textContent).includes(targetTextNormalized)) ??
          links.find((entry) => normalize(entry.getAttribute('aria-label')).includes(targetTextNormalized)) ??
          null;
        if (!link) {
          const root = doc.body ?? doc.documentElement;
          if (root) {
            const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              const node = walker.currentNode;
              if (!(node instanceof Text) || !normalize(node.textContent).includes(targetTextNormalized)) {
                continue;
              }
              const parentLink = node.parentElement?.closest('a[href], area[href]');
              if (isAnchorLike(parentLink)) {
                link = parentLink;
                break;
              }
            }
          }
        }
        if (!link && links.length === 1) {
          [link] = links;
        }
        if (isAnchorLike(link)) {
          const href = String(link.href ?? '').trim();
          const view = doc.defaultView ?? window;
          const clickEvent = new MouseEvent(clickTrigger.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            ...clickTrigger.init,
            view,
          });
          link.dispatchEvent(clickEvent);
          return {
            clicked: true,
            href,
          };
        }
      }
      return {
        clicked: false,
        href: '',
        debug,
      };
    }, { targetText: linkText, clickTrigger: trigger });
    if (clickResult.clicked) {
      break;
    }
    await sleep(120);
  }
  assert.equal(
    clickResult?.clicked,
    true,
    `Failed to dispatch ${mode} link click for ${label}. Debug: ${JSON.stringify(clickResult?.debug ?? {})}`,
  );
  assert.equal(clickResult?.href, expectedUrl, `Unexpected normalized href for ${label}.`);
  return await resolvePendingExternalOpen(electronApp, expectedUrl, label, resolutionOptions);
}

async function clickProtonPageLinkAndWaitForExternal(
  protonMailPage,
  electronApp,
  selector,
  expectedUrl,
  label,
  mode = 'left',
  resolutionOptions = { decision: 'confirm', copyBeforeDecision: false },
) {
  const trigger = getLinkClickTrigger(mode);
  await primeExternalUrl(protonMailPage, electronApp, label);
  const timeoutAt = Date.now() + 8_000;
  let clickResult = { clicked: false, href: '' };
  while (Date.now() < timeoutAt) {
    clickResult = await protonMailPage.evaluate(
      ({ targetSelector, clickTrigger }) => {
        const link = document.querySelector(targetSelector);
        const tag = String(link?.tagName ?? '').toLowerCase();
        if (tag !== 'a' && tag !== 'area') {
          return { clicked: false, href: '' };
        }
        const clickEvent = new MouseEvent(clickTrigger.type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          ...clickTrigger.init,
          view: window,
        });
        link.dispatchEvent(clickEvent);
        return {
          clicked: true,
          href: String(link.href ?? '').trim(),
        };
      },
      { targetSelector: selector, clickTrigger: trigger },
    );
    if (clickResult.clicked) {
      break;
    }
    await sleep(120);
  }
  assert.equal(clickResult?.clicked, true, `Failed to dispatch ${mode} link click for ${label}.`);
  assert.equal(clickResult?.href, expectedUrl, `Unexpected normalized href for ${label}.`);
  return await resolvePendingExternalOpen(electronApp, expectedUrl, label, resolutionOptions);
}

async function assertWheelScroll(page, selector, label, options = {}) {
  const hoverSelector = options.hoverSelector ?? selector;
  const deltaY = options.deltaY ?? 320;
  const forcedHeight = options.forcedHeight ?? null;
  const allowDispatchFallback = options.allowDispatchFallback ?? false;
  const before = await page.evaluate((nextSelector) => {
    const element = document.querySelector(nextSelector);
    if (!(element instanceof HTMLElement)) {
      return null;
    }
    element.scrollTop = 0;
    return {
      scrollTop: element.scrollTop,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
    };
  }, selector);
  assert.ok(before, `${label} should exist`);
  if (forcedHeight !== null) {
    await page.evaluate(
      ({ nextSelector, nextHeight }) => {
        const element = document.querySelector(nextSelector);
        if (!(element instanceof HTMLElement)) {
          return;
        }
        element.dataset.testPreviousHeight = element.style.height;
        element.dataset.testPreviousMaxHeight = element.style.maxHeight;
        element.style.height = `${nextHeight}px`;
        element.style.maxHeight = `${nextHeight}px`;
      },
      {
        nextSelector: selector,
        nextHeight: forcedHeight,
      },
    );
  }
  const overflowState = await page.evaluate((nextSelector) => {
    const element = document.querySelector(nextSelector);
    return element instanceof HTMLElement
      ? {
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
        }
      : null;
  }, selector);
  assert.ok(overflowState, `${label} should remain readable`);
  assert.ok(overflowState.scrollHeight > overflowState.clientHeight, `${label} should overflow`);
  const hoverTarget = page.locator(hoverSelector).first();
  await hoverTarget.hover();
  const hoverState = await page.evaluate((nextSelector) => {
    const element = document.querySelector(nextSelector);
    return {
      overlayOpen: document.querySelector('.ws-overlay')?.getAttribute('data-open') ?? null,
      clientHeight: element instanceof HTMLElement ? element.clientHeight : null,
      scrollHeight: element instanceof HTMLElement ? element.scrollHeight : null,
    };
  }, selector);
  await page.mouse.wheel(0, deltaY);
  await page.waitForTimeout(150);
  let after = await page.evaluate((nextSelector) => {
    const element = document.querySelector(nextSelector);
    return element instanceof HTMLElement ? element.scrollTop : null;
  }, selector);
  let dispatchCancelled = null;
  if ((typeof after !== 'number' || after <= before.scrollTop) && allowDispatchFallback) {
    dispatchCancelled = await page.evaluate(
      ({ nextSelector, nextHoverSelector, nextDeltaY }) => {
        const target = document.querySelector(nextHoverSelector) ?? document.querySelector(nextSelector);
        if (target instanceof Element) {
          return !target.dispatchEvent(
            new WheelEvent('wheel', {
              deltaY: nextDeltaY,
              bubbles: true,
              cancelable: true,
            }),
          );
        }
        return null;
      },
      {
        nextSelector: selector,
        nextHoverSelector: hoverSelector,
        nextDeltaY: deltaY,
      },
    );
    await page.waitForTimeout(100);
    after = await page.evaluate((nextSelector) => {
      const element = document.querySelector(nextSelector);
      return element instanceof HTMLElement ? element.scrollTop : null;
    }, selector);
  }
  if (forcedHeight !== null) {
    await page.evaluate((nextSelector) => {
      const element = document.querySelector(nextSelector);
      if (!(element instanceof HTMLElement)) {
        return;
      }
      element.style.height = element.dataset.testPreviousHeight ?? '';
      element.style.maxHeight = element.dataset.testPreviousMaxHeight ?? '';
      delete element.dataset.testPreviousHeight;
      delete element.dataset.testPreviousMaxHeight;
    }, selector);
  }
  assert.ok(typeof after === 'number', `${label} should report scrollTop`);
  const failureDebug =
    typeof after === 'number' && after > before.scrollTop
      ? null
      : await page.evaluate(
          ({ nextSelector, nextHoverSelector, nextDeltaY }) => {
            const element = document.querySelector(nextSelector);
            const target = document.querySelector(nextHoverSelector) ?? element;
            const closestRegion = target instanceof Element ? target.closest('[data-scroll-region]') : null;
            let manualScrollTop = null;
            if (element instanceof HTMLElement) {
              const previousTop = element.scrollTop;
              element.scrollTop += nextDeltaY;
              manualScrollTop = element.scrollTop;
              element.scrollTop = previousTop;
            }
            return {
              overlayOpen: document.querySelector('.ws-overlay')?.getAttribute('data-open') ?? null,
              panelCount: document.querySelectorAll('[data-testid="workspace-manage-panel"]').length,
              targetTag: target instanceof Element ? target.tagName : null,
              closestMatchesSelector:
                closestRegion instanceof HTMLElement && element instanceof HTMLElement ? closestRegion === element : null,
              closestRegionTag: closestRegion instanceof HTMLElement ? closestRegion.tagName : null,
              panelRect:
                element instanceof HTMLElement
                  ? {
                      width: element.getBoundingClientRect().width,
                      height: element.getBoundingClientRect().height,
                    }
                  : null,
              manualScrollTop,
              clientHeight: element instanceof HTMLElement ? element.clientHeight : null,
              scrollHeight: element instanceof HTMLElement ? element.scrollHeight : null,
            };
          },
          {
            nextSelector: selector,
            nextHoverSelector: hoverSelector,
            nextDeltaY: deltaY,
          },
        );
  assert.ok(
    after > before.scrollTop,
    `${label} should respond to mouse wheel input (before=${before.scrollTop}, hover=${JSON.stringify(hoverState)}, after=${after}, dispatchCancelled=${dispatchCancelled}, debug=${JSON.stringify(failureDebug)})`,
  );
}

async function assertWheelScrollWithRetry(page, selector, label, options = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await assertWheelScroll(page, selector, label, options);
      return;
    } catch (error) {
      lastError = error;
      await page.waitForTimeout(200);
    }
  }
  throw lastError;
}

async function readBundledGmailOAuthConfig() {
  try {
    return await readFile(GMAIL_OAUTH_CONFIG_PATH, 'utf8');
  } catch {
    return null;
  }
}

async function writeBundledGmailOAuthConfig(payload) {
  await writeFile(GMAIL_OAUTH_CONFIG_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function createLaunchEnv(url, userDataDir, overrides = {}) {
  return {
    ...process.env,
    NODE_ENV: 'test',
    PROTON_COMPANION_BASE_URL: url,
    PROTON_COMPANION_ENABLE_TEST_API: '1',
    PROTON_COMPANION_SUPPRESS_EXTERNAL_OPEN: '1',
    PROTON_COMPANION_USER_DATA_DIR: userDataDir,
    PROTON_COMPANION_IDLE_REFRESH_MS: '250',
    PROTON_COMPANION_IDLE_THRESHOLD_MS: '1000',
    PROTON_COMPANION_GMAIL_POLL_INTERVAL_MS: '1200',
    PROTON_COMPANION_GMAIL_HIDDEN_POLL_INTERVAL_MS: '1200',
    PROTON_COMPANION_LOGO_API_URL_TEMPLATE: `${url}logo/{domain}?size={size}`,
    PROTON_COMPANION_BIMI_VMC_NOW: BIMI_VMC_VALIDATION_NOW,
    ...overrides,
  };
}

async function launchApp(url, userDataDir, overrides = {}) {
  return electron.launch({
    executablePath: ELECTRON_EXECUTABLE_PATH ?? undefined,
    cwd: ELECTRON_EXECUTABLE_PATH ? path.dirname(ELECTRON_EXECUTABLE_PATH) : ROOT,
    args: ELECTRON_EXECUTABLE_PATH ? [] : ['.'],
    env: createLaunchEnv(url, userDataDir, overrides),
  });
}

async function dropStoredGmailToken(userDataDir, tokenKey) {
  const tokenStorePath = GMAIL_TOKEN_STORE_PATH(userDataDir);
  const payload = JSON.parse(await readFile(tokenStorePath, 'utf8'));
  delete payload[tokenKey];
  await writeFile(tokenStorePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

async function main() {
  const userDataDir = await mkdtemp(path.join(tmpdir(), 'proton-companion-'));
  const {
    server,
    url,
    gmailState,
    getLogoRequestCount,
    getLogoRequestCountForDomain,
    getDnsRequestCountForName,
    getBimiLogoRequestCountForDomain,
    getBimiVmcRequestCountForDomain,
  } = await startFixtureServer();
  const originalBundledGmailOAuthConfig = await readBundledGmailOAuthConfig();
  await writeBundledGmailOAuthConfig({ clientId: 'mock-google-client-id' });

  let electronApp;
  try {
    electronApp = await launchApp(url, userDataDir, {
      PROTON_COMPANION_GMAIL_MOCK_BASE_URL: url.slice(0, -1),
    });

    let workspacePage = await waitForWorkspacePage(electronApp);
    let protonMailPage = null;

    let state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return (
          value.hasTray === true &&
          value.workspace?.viewMode === 'unified' &&
          value.workspaceWindowVisible === true &&
          value.accountWindowCount === protonCount &&
          value.visibleManagedWindowCount === 1 &&
          value.visibleAccountWindowCount === 0 &&
          value.visibleCompanionWindowCount === 0
        );
      },
      'workspace boot',
    );
    assert.equal(state.baseUrl, url.slice(0, -1));
    assert.equal(state.settings?.externalLogoEnrichmentEnabled, true);
    const primaryAccount = state.accounts.find((account) => account.provider === 'proton');
    assert.ok(primaryAccount);

    await workspacePage.waitForFunction(
      (expectedVersion) => document.title.includes(expectedVersion),
      EXPECTED_APP_VERSION,
    );
    await workspacePage.waitForFunction(() => {
      const shell = document.querySelector('[data-testid="workspace-shell"]');
      const unifiedCard = document.querySelector('.ws-sidebar-account-card[data-view="unified"]');
      const quickProtonCard = document.querySelector('[data-testid="workspace-quick-proton"]');
      const mailboxTitle = document.querySelector('[data-testid="workspace-mailbox-title"]');
      const mailboxSubtitle = document.querySelector('.ws-sidebar-subtitle');
      const threadList = document.querySelector('[data-testid="workspace-thread-list"]');
      const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
      const unreadButton = document.querySelector('[data-folder-id="UNREAD"]');
      const unreadCountText = unreadCount?.textContent?.trim() ?? '';
      const unreadBadgeOk = !unreadCount || /^\d+\+?$/.test(unreadCountText);
      const unreadAria = unreadButton?.getAttribute('aria-label') ?? '';
      return (
        shell instanceof HTMLElement &&
        unifiedCard instanceof HTMLButtonElement &&
        (unifiedCard.textContent ?? '').includes('All Gmail Accounts') &&
        quickProtonCard instanceof HTMLButtonElement &&
        mailboxTitle?.textContent?.includes('Unified Inbox') &&
        mailboxSubtitle instanceof HTMLElement &&
        threadList?.textContent?.includes('No conversations found') &&
        unreadBadgeOk &&
        unreadButton instanceof HTMLButtonElement &&
        (unreadAria.includes('pending unread emails') || /unread/i.test(unreadAria)) &&
        !document.body.textContent?.includes('Open in Proton Mail') &&
        !document.body.textContent?.includes('Proton preview') &&
        !document.body.textContent?.includes('Proton summary')
      );
    });

    await workspacePage.waitForFunction(async () => {
      const button = document.querySelector('[data-testid="workspace-quick-proton"]');
      if (!(button instanceof HTMLButtonElement)) {
        return false;
      }
      const accounts = await window.protonCompanion.accounts.list();
      const protonCount = accounts.filter((account) => account.provider === 'proton').length;
      const aria = button.getAttribute('aria-label') ?? '';
      const title = button.getAttribute('title') ?? '';
      if (!aria || !title) {
        return false;
      }
      if (protonCount === 0) {
        return button.disabled && /no proton accounts/i.test(aria) && /no proton accounts/i.test(title);
      }
      return !button.disabled && /quick proton/i.test(aria) && /quick proton/i.test(title);
    });

    const windowsBeforeFirstGmail = electronApp.windows().length;
    await ensureManageOpen(workspacePage);
    await workspacePage.waitForFunction(
      (expectedVersion) =>
        document.querySelector('[data-testid="workspace-build-label"]')?.textContent?.includes(expectedVersion) ?? false,
      EXPECTED_APP_VERSION,
    );
    await closeManage(workspacePage);
    await ensureManageOpen(workspacePage);
    await installStatusHistoryProbe(workspacePage);
    await resetStatusHistoryProbe(workspacePage);
    if (USE_PROGRAMMATIC_GMAIL_CONNECT) {
      await workspacePage.evaluate(() => window.protonCompanion.accounts.addGmail({}));
    } else {
      await workspacePage.click('[data-testid="workspace-connect-gmail"]', { noWaitAfter: true });
    }
    state = await waitForState(
      electronApp,
      (value) =>
        value.accounts.filter((account) => account.provider === 'gmail').length === 1 &&
        value.activeAccountId === primaryAccount.id &&
        value.visibleManagedWindowCount === 1 &&
        value.workspaceWindowVisible === true &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'first gmail connection',
      25_000,
    );
    const firstGmail = state.accounts.find((account) => account.provider === 'gmail');
    assert.ok(firstGmail);
    let firstGmailLabel = firstGmail.label;
    assert.equal(electronApp.windows().length, windowsBeforeFirstGmail);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await switchToGmailView(workspacePage, firstGmail.id);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await workspacePage.waitForFunction((expectedCount) => {
      const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
      const unreadButton = document.querySelector('[data-folder-id="UNREAD"]');
      const unreadText = unreadCount?.textContent?.trim() ?? '';
      const expectedText = expectedCount > 99 ? '99+' : String(expectedCount);
      const unreadAria = unreadButton?.getAttribute('aria-label') ?? '';
      return (
        unreadCount instanceof HTMLElement &&
        unreadText === expectedText &&
        unreadButton instanceof HTMLButtonElement &&
        unreadAria.includes(`${expectedCount} pending unread emails`)
      );
    }, firstGmail.unreadCount);
    await waitForStatusHistoryText(workspacePage, [
      'Connected Gmail account fixture@gmail.com',
      'Connected Gmail account',
      'Connected',
    ]);
    await workspacePage.waitForFunction(
      () => document.querySelectorAll('[data-testid="workspace-gmail-thread"]').length >= 2,
    );
    await workspacePage.waitForFunction(() => {
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      if (!(readerBody instanceof HTMLElement)) {
        return false;
      }
      const hasHtmlBody = readerBody.querySelector('.ws-message-html') instanceof HTMLIFrameElement;
      const hasTextBody = readerBody.querySelector('.ws-message-body') instanceof HTMLElement;
      const readerBodyText = readerBody.textContent ?? '';
      return hasHtmlBody || hasTextBody || /select a conversation/i.test(readerBodyText);
    });
    await workspacePage.waitForFunction(() => {
      const icon = document.querySelector('[data-thread-id="gmail-thread-2"] .ws-thread-icon');
      const fallback = icon?.querySelector('.ws-thread-avatar-fallback');
      return (
        icon instanceof HTMLElement && fallback instanceof HTMLElement
      );
    });

    await workspacePage.evaluate(async () => {
      await window.protonCompanion.settings.set('theme', 'graphite');
    });
    await workspacePage.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'graphite');
    await assertWorkspaceNeonVisuals(workspacePage);
    await captureVisualSnapshot(workspacePage, `workspace-boot-${EXPECTED_APP_VERSION}`);
    await workspacePage.waitForFunction(() => {
      const mediumThread = Array.from(document.querySelectorAll('[data-testid="workspace-gmail-thread"]')).find((element) =>
        element.textContent?.includes('Medium'),
      );
      if (!(mediumThread instanceof HTMLElement)) {
        return false;
      }
      const text = mediumThread.textContent ?? '';
      return text.includes('Medium') && text.includes('Hi byteskn') && !text.includes('<hello@medium.com>') && !/no subject/i.test(text);
    });
    await workspacePage.waitForFunction(() => {
      const truncatedRow = document.querySelector('[data-thread-id="gmail-thread-9"]');
      if (!(truncatedRow instanceof HTMLElement)) {
        return false;
      }
      const subject = truncatedRow.querySelector('.ws-thread-subject')?.textContent?.trim() ?? '';
      const snippet = truncatedRow.querySelector('.ws-thread-snippet')?.textContent?.trim() ?? '';
      const sender = truncatedRow.querySelector('.ws-thread-sender')?.textContent?.trim() ?? '';
      return (
        subject.endsWith('...') &&
        snippet.endsWith('...') &&
        !sender.endsWith('...')
      );
    });
    await workspacePage.waitForFunction(() => {
      const encodedThread = Array.from(document.querySelectorAll('[data-testid="workspace-gmail-thread"]')).find((element) =>
        element.textContent?.includes("What's New at nsave"),
      );
      if (!(encodedThread instanceof HTMLElement)) {
        return false;
      }
      const text = encodedThread.textContent ?? '';
      return text.includes('Encoded & Co') && text.includes("What's New at nsave") && text.includes("Here's what's new");
    });
    await closeManage(workspacePage);
    await workspacePage.click('[data-thread-id="gmail-thread-1"]', { button: 'right' });
    await workspacePage.waitForFunction(() => {
      const panel = document.querySelector('.ws-context-menu-panel');
      const markRead = panel?.querySelector('[data-context-action="mark-read"], [data-context-action="mark-unread"]');
      const archive = panel?.querySelector('[data-context-action="archive"]');
      return panel instanceof HTMLElement && markRead instanceof HTMLButtonElement && archive instanceof HTMLButtonElement;
    });
    await workspacePage.click('.ws-context-menu-backdrop');
    await workspacePage.waitForFunction(() => !document.querySelector('.ws-context-menu-panel'));
    await workspacePage.click('[data-thread-id="gmail-thread-2"]', { button: 'right' });
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-context-action="set-custom-domain-icon"]') instanceof HTMLButtonElement &&
        document.querySelector('[data-context-action="remove-custom-domain-icon"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-context-action="set-custom-domain-icon"]');
    await workspacePage.setInputFiles('[data-role="custom-domain-icon-input"]', {
      name: 'not-an-image.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('invalid icon payload', 'utf8'),
    });
    await workspacePage.waitForFunction(() => !document.querySelector('[data-role="custom-domain-icon-crop-canvas"]'));
    await workspacePage.click('[data-thread-id="gmail-thread-2"]', { button: 'right' });
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-context-action="set-custom-domain-icon"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-context-action="set-custom-domain-icon"]');
    await workspacePage.setInputFiles('[data-role="custom-domain-icon-input"]', {
      name: 'custom-domain-icon.png',
      mimeType: 'image/png',
      buffer: MOCK_LOGO_PNG_BUFFER,
    });
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-role="custom-domain-icon-crop-canvas"]') instanceof HTMLCanvasElement,
    );
    await workspacePage.evaluate(() => {
      const setRange = (selector, value) => {
        const input = document.querySelector(selector);
        if (!(input instanceof HTMLInputElement)) {
          throw new Error(`Range input missing: ${selector}`);
        }
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setRange('[data-role="custom-domain-icon-zoom"]', '180');
    });
    const cropCanvas = workspacePage.locator('[data-role="custom-domain-icon-crop-canvas"]');
    const cropBox = await cropCanvas.boundingBox();
    if (cropBox) {
      const startX = cropBox.x + cropBox.width / 2;
      const startY = cropBox.y + cropBox.height / 2;
      await workspacePage.mouse.move(startX, startY);
      await workspacePage.mouse.down();
      await workspacePage.mouse.move(startX + 18, startY - 16, { steps: 4 });
      await workspacePage.mouse.up();
    }
    await workspacePage.click('[data-action="save-custom-domain-icon-crop"]');
    await workspacePage.waitForFunction(() => !document.querySelector('[data-role="custom-domain-icon-crop-canvas"]'));
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(() => {
      const image = document.querySelector('[data-thread-id="gmail-thread-2"] .ws-thread-avatar-image');
      if (!(image instanceof HTMLImageElement)) {
        return false;
      }
      const src = image.getAttribute('src') ?? '';
      return src.includes('custom-domain-icons') || src.startsWith('data:image/');
    });
    await workspacePage.locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Nightly report' }).first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Nightly report'),
    );
    await workspacePage.waitForFunction(() => {
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      if (!(readerBody instanceof HTMLElement)) {
        return false;
      }
      const hasMessageCard = readerBody.querySelector('.ws-message-card');
      if (!(hasMessageCard instanceof HTMLElement)) {
        return false;
      }
      const images = Array.from(readerBody.querySelectorAll('.ws-message-avatar .ws-thread-avatar-image'));
      return images.some(
        (image) => {
          if (!(image instanceof HTMLImageElement)) {
            return false;
          }
          const src = image.getAttribute('src') ?? '';
          return src.includes('custom-domain-icons') || src.startsWith('data:image/');
        },
      );
    });
    await switchToUnifiedSidebar(workspacePage);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await workspacePage.waitForFunction(() => {
      const row = Array.from(document.querySelectorAll('[data-testid="workspace-unified-item"]')).find((element) =>
        element.textContent?.includes('Nightly report'),
      );
      if (!(row instanceof HTMLElement)) {
        return false;
      }
      const image = row.querySelector('.ws-thread-avatar-image');
      if (!(image instanceof HTMLImageElement)) {
        return false;
      }
      const src = image.getAttribute('src') ?? '';
      return src.includes('custom-domain-icons') || src.startsWith('data:image/');
    });
    await workspacePage
      .locator('[data-testid="workspace-unified-item"]', { hasText: 'Nightly report' })
      .first()
      .click({ button: 'right' });
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-context-action="remove-custom-domain-icon"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-context-action="remove-custom-domain-icon"]');
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(() => {
      const row = Array.from(document.querySelectorAll('[data-testid="workspace-unified-item"]')).find((element) =>
        element.textContent?.includes('Nightly report'),
      );
      if (!(row instanceof HTMLElement)) {
        return false;
      }
      const image = row.querySelector('.ws-thread-avatar-image');
      if (!(image instanceof HTMLImageElement)) {
        return true;
      }
      const src = image.getAttribute('src') ?? '';
      return src.length === 0 || !src.includes('custom-domain-icons');
    });
    await switchToGmailView(workspacePage, firstGmail.id);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await workspacePage.locator('[data-testid="workspace-gmail-thread"]', { hasText: "What's New at nsave" }).first().click();
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes("What's New at nsave") &&
        document.querySelector('[data-testid="workspace-reader-body"]')?.textContent?.includes('Encoded & Co'),
    );
    await workspacePage.locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Welcome to Gmail mock' }).first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Welcome to Gmail mock'),
    );
    await workspacePage.waitForFunction(() => {
      const frame = document.querySelector('.ws-message-html');
      return (
        frame instanceof HTMLIFrameElement &&
        frame.contentDocument?.body?.textContent?.includes('Absolute link test')
      );
    });
    const copiedReaderText = await workspacePage.evaluate(() => {
      const frame = document.querySelector('.ws-message-html');
      if (!(frame instanceof HTMLIFrameElement)) {
        return '';
      }
      const doc = frame.contentDocument;
      if (!doc || !doc.body) {
        return '';
      }
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
      let selectedNode = null;
      while (walker.nextNode()) {
        const candidate = walker.currentNode;
        if ((candidate.textContent ?? '').includes('Absolute link test')) {
          selectedNode = candidate;
          break;
        }
      }
      if (!selectedNode || !selectedNode.textContent) {
        return '';
      }
      const text = selectedNode.textContent;
      const selectedText = 'Absolute link test';
      const start = Math.max(0, text.indexOf(selectedText));
      const end = Math.min(text.length, start + selectedText.length);
      const selection = doc.defaultView?.getSelection();
      if (!selection) {
        return '';
      }
      const range = doc.createRange();
      range.setStart(selectedNode, start);
      range.setEnd(selectedNode, end);
      selection.removeAllRanges();
      selection.addRange(range);
      doc.body.focus();
      return selection.toString();
    });
    assert.equal(copiedReaderText, 'Absolute link test');
    await workspacePage.keyboard.press('Control+C');
    const gmailClipboardText = await waitForClipboardMatch(
      electronApp,
      /absolute link test/i,
      'gmail reader clipboard copy',
    );
    assert.match(gmailClipboardText, /absolute link test/i);
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Absolute link test',
      'https://example.com/proton-companion-link?source=gmail-fixture',
      'gmail reader absolute link left click',
      'left',
    );
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Absolute link test',
      'https://example.com/proton-companion-link?source=gmail-fixture',
      'gmail reader absolute link copy action',
      'left',
      { decision: 'confirm', copyBeforeDecision: true },
    );
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Relative link test',
      'https://example.com/mail/u/0/#inbox?compose=new',
      'gmail reader relative link left click',
      'left',
    );
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Absolute link test',
      'https://example.com/proton-companion-link?source=gmail-fixture',
      'gmail reader absolute link ctrl click',
      'ctrl',
    );
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Relative link test',
      'https://example.com/mail/u/0/#inbox?compose=new',
      'gmail reader relative link middle click',
      'middle',
    );
    state = await clickReaderLinkAndWaitForExternal(
      workspacePage,
      electronApp,
      'Relative link test',
      'https://example.com/mail/u/0/#inbox?compose=new',
      'gmail reader external cancel',
      'left',
      { decision: 'cancel', copyBeforeDecision: false },
    );
    assert.notEqual(state.lastExternalUrl, 'https://example.com/mail/u/0/#inbox?compose=new');
    await workspacePage.evaluate(() => {
      window.getSelection()?.removeAllRanges();
      const frames = Array.from(document.querySelectorAll('.ws-message-html'));
      for (const frame of frames) {
        if (!(frame instanceof HTMLIFrameElement)) {
          continue;
        }
        try {
          frame.contentWindow?.getSelection()?.removeAllRanges();
        } catch {
          // Ignore iframe selection cleanup failures.
        }
      }
    });
    const originalViewport = workspacePage.viewportSize();
    if (originalViewport) {
      await workspacePage.setViewportSize({
        width: originalViewport.width,
        height: Math.min(originalViewport.height, 720),
      });
    }
    const bodyLock = await workspacePage.evaluate(() => {
      window.scrollTo(0, 240);
      return {
        scrollY: window.scrollY,
        overflowY: getComputedStyle(document.body).overflowY,
      };
    });
    assert.equal(bodyLock.scrollY, 0);
    assert.match(bodyLock.overflowY, /hidden|clip/);
    await assertWheelScroll(workspacePage, '[data-region="sidebar-body"]', 'sidebar body', {
      forcedHeight: 180,
    });
    await assertWheelScroll(workspacePage, '[data-testid="workspace-thread-list"]', 'thread list', {
      forcedHeight: 72,
    });
    await assertWheelScroll(workspacePage, '[data-testid="workspace-reader-body"]', 'reader body', {
      hoverSelector: '.ws-message-html',
      deltaY: 420,
    });
    assert.equal(await workspacePage.evaluate(() => window.scrollY), 0);
    if (originalViewport) {
      await workspacePage.setViewportSize(originalViewport);
    }
    await rememberWorkspaceShell(workspacePage);
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(() => {
      const shell = document.querySelector('[data-testid="workspace-shell"]');
      const activeThread = document.querySelector('[data-thread-id][data-active="true"]');
      return shell === window.__workspaceShellRef && activeThread?.getAttribute('data-thread-id') === 'gmail-thread-1';
    });
    await assertWorkspaceShellStable(workspacePage, 'shell identity after first refresh');
    await workspacePage.locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Nightly report' }).first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Nightly report'),
    );
    await assertWorkspaceShellStable(workspacePage, 'shell identity after thread select');
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(() => {
      const shell = document.querySelector('[data-testid="workspace-shell"]');
      const activeThread = document.querySelector('[data-thread-id][data-active="true"]');
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      return (
        shell === window.__workspaceShellRef &&
        activeThread?.getAttribute('data-thread-id') === 'gmail-thread-2' &&
        readerTitle?.textContent?.includes('Nightly report') &&
        !readerTitle?.textContent?.includes('Welcome to Gmail mock')
      );
    });
    await assertWorkspaceShellStable(workspacePage, 'shell identity after second refresh');
    await workspacePage.waitForFunction(() => {
      const cards = Array.from(document.querySelectorAll('.ws-message-card'));
      const cardTexts = cards.map((card) => (card.textContent ?? '').replace(/\s+/g, ' ').trim());
      return (
        cards.length >= 2 &&
        cardTexts.some((text) => text.includes('Build Bot')) &&
        cardTexts.some((text) => text.includes('Latest CI summary now includes deployment status.'))
      );
    });
    await workspacePage
      .locator('[data-testid="workspace-gmail-thread"]', {
        hasText: 'Client-Side Modal',
      })
      .first()
      .click();
    await waitForReaderThreadSwap(workspacePage, {
      threadId: 'gmail-thread-9',
      titleText: 'Client-Side Modal',
      minCards: 1,
      expectHtmlFrame: false,
      timeoutMs: 60_000,
    });
    await assertWorkspaceShellStable(workspacePage, 'shell identity after reader thread swap');
    await captureVisualSnapshot(workspacePage, `workspace-reader-gmail-thread-${EXPECTED_APP_VERSION}`);
    if (VISUAL_ONLY) {
      console.log('Visual-only mode complete. Skipping extended functional e2e checks.');
      return;
    }
    await workspacePage.locator('[data-detail-toggle]').first().click();
    await workspacePage.waitForFunction(() => document.querySelectorAll('.ws-message-detail-grid').length > 0);
    await workspacePage.evaluate(() => {
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      if (readerBody instanceof HTMLElement) {
        readerBody.scrollTop = 420;
      }
    });
    await workspacePage.waitForFunction(() => {
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      if (!(readerBody instanceof HTMLElement)) {
        return false;
      }
      if (readerBody.scrollHeight <= readerBody.clientHeight + 8) {
        return true;
      }
      return readerBody.scrollTop >= Math.min(400, Math.max(0, readerBody.scrollHeight - readerBody.clientHeight - 2));
    });
    const gmailReaderSnapshot = await captureReaderSnapshot(workspacePage, {
      activeSelector: '[data-thread-id][data-active="true"]',
      activeAttribute: 'data-thread-id',
    });
    assert.equal(gmailReaderSnapshot.activeId, 'gmail-thread-9');
    assert.equal(
      gmailReaderSnapshot.readerTitle,
      '[zendesk] Client-Side Modal Bypass Allows Unauthorized Feature Access',
    );
    assert.ok(gmailReaderSnapshot.expandedDetailCount > 0);
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await waitForSyncClusterState(workspacePage, 'syncing');
    await waitForReaderSnapshot(workspacePage, gmailReaderSnapshot, {
      activeSelector: '[data-thread-id][data-active="true"]',
      activeAttribute: 'data-thread-id',
    });
    await assertWorkspaceShellStable(workspacePage, 'shell identity after reader refresh cycle');
    await waitForSyncClusterText(workspacePage, 'Refresh complete');
    const bugcrowdHtmlBodies = await workspacePage.locator('.ws-message-html').evaluateAll((frames) =>
      frames.map((frame) =>
        frame instanceof HTMLIFrameElement ? (frame.contentDocument?.body?.textContent ?? '').replace(/\s+/g, ' ').trim() : '',
      ),
    );
    if (bugcrowdHtmlBodies.length > 0) {
      assert.ok(bugcrowdHtmlBodies.every((text) => text.length > 0));
    }
    await workspacePage.waitForFunction(() => {
      const plainBody = Array.from(document.querySelectorAll('.ws-message-card'))
        .find((card) => (card.textContent ?? '').includes('blackpanther73 updated the priority'))
        ?.querySelector('.ws-message-body');
      return plainBody instanceof HTMLElement && plainBody.textContent?.includes('plain text body should still render');
    });
    await workspacePage.locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Welcome to Gmail mock' }).first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Welcome to Gmail mock'),
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-1"]').click();
    await workspacePage.frameLocator('.ws-message-html').locator('body').click();
    await workspacePage.keyboard.press('ArrowDown');
    await workspacePage.waitForFunction(() => {
      const activeThread = document.querySelector('[data-thread-id][data-active="true"]');
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      return (
        activeThread?.getAttribute('data-thread-id') === 'gmail-thread-2' &&
        readerTitle?.textContent?.includes('Nightly report')
      );
    });
    await workspacePage.keyboard.press('ArrowUp');
    await workspacePage.waitForFunction(() => {
      const activeThread = document.querySelector('[data-thread-id][data-active="true"]');
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      return (
        activeThread?.getAttribute('data-thread-id') === 'gmail-thread-1' &&
        readerTitle?.textContent?.includes('Welcome to Gmail mock')
      );
    });
    await ensureReaderOverflowOpen(workspacePage);
    const firstReadToggleStatus = await workspacePage.evaluate(() => {
      const activeThread = document.querySelector('.ws-thread-item[data-active="true"]');
      const unread = activeThread?.getAttribute('data-unread') === 'true';
      return unread ? 'Thread updated: read' : 'Thread updated: unread';
    });
    const unreadCountBeforeToggle = await workspacePage.evaluate(() => {
      const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
      const value = Number.parseInt((unreadCount?.textContent ?? '0').replace(/[^\d]/g, ''), 10);
      return Number.isFinite(value) ? value : 0;
    });
    const secondReadToggleStatus =
      firstReadToggleStatus === 'Thread updated: read' ? 'Thread updated: unread' : 'Thread updated: read';
    await workspacePage.locator('[data-testid="workspace-reader-toggle-read"]').click();
    await waitForStatusText(workspacePage, firstReadToggleStatus);
    await workspacePage.waitForFunction(
      ({ expected, status }) => {
        const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
        const value = Number.parseInt((unreadCount?.textContent ?? '0').replace(/[^\d]/g, ''), 10);
        const normalized = Number.isFinite(value) ? value : 0;
        return status === 'Thread updated: read' ? normalized === Math.max(0, expected - 1) : normalized === expected + 1;
      },
      { expected: unreadCountBeforeToggle, status: firstReadToggleStatus },
    );
    await ensureReaderOverflowOpen(workspacePage);
    await workspacePage.locator('[data-testid="workspace-reader-toggle-read"]').click();
    await waitForStatusText(workspacePage, secondReadToggleStatus);
    await workspacePage.waitForFunction(
      (expected) => {
        const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
        const value = Number.parseInt((unreadCount?.textContent ?? '0').replace(/[^\d]/g, ''), 10);
        const normalized = Number.isFinite(value) ? value : 0;
        return normalized === expected;
      },
      unreadCountBeforeToggle,
    );
    await ensureReaderOverflowOpen(workspacePage);
    await workspacePage.locator('[data-testid="workspace-reader-toggle-star"]').click();
    await waitForStatusText(workspacePage, 'Thread updated: star');
    await ensureReaderOverflowOpen(workspacePage);
    await workspacePage.locator('[data-testid="workspace-reader-toggle-star"]').click();
    await waitForStatusText(workspacePage, 'Thread updated: unstar');
    await workspacePage
      .locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Nightly report' })
      .first()
      .click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Nightly report'),
    );
    await waitForState(
      electronApp,
      (value) =>
        value.lastNotification?.provider === 'gmail' &&
        value.lastNotification?.title === 'Welcome to Gmail mock' &&
        String(value.lastNotification?.iconPath ?? '').includes('gmail-notification.png') &&
        String(value.lastNotification?.popup?.soundUrl ?? '').includes('sound.mp3') &&
        value.lastNotification?.popup?.actions?.some((action) => action.id === 'mark-read' && action.title === 'Mark read'),
      'gmail unread notification',
    );
    const gmailNotificationPage = await waitForNotificationPage(electronApp, 'Welcome to Gmail mock').catch(() => null);
    if (gmailNotificationPage && !gmailNotificationPage.isClosed()) {
      await gmailNotificationPage.waitForFunction(() => {
        const popup = document.querySelector('[data-testid="notification-popup"]');
        return (
          popup?.getAttribute('data-provider') === 'gmail' &&
          document.body.textContent?.includes('Welcome to Gmail mock') &&
          document.body.textContent?.includes('Mark read')
        );
      });
      try {
        const notificationClosed = gmailNotificationPage.waitForEvent('close');
        await gmailNotificationPage.click('[data-action="open"]', { timeout: 5_000 });
        await notificationClosed;
      } catch (error) {
        if (!gmailNotificationPage.isClosed()) {
          throw error;
        }
      }
    }
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Nightly report'),
    );
    await workspacePage.evaluate(() => {
      void window.protonCompanion.app.showNotification({
        provider: 'gmail',
        sender: 'Release Bot',
        subject: 'Grouped alpha',
        body: 'Preview alpha',
      });
      void window.protonCompanion.app.showNotification({
        provider: 'gmail',
        sender: 'Release Bot',
        subject: 'Grouped beta',
        body: 'Preview beta',
      });
    });
    state = await waitForState(
      electronApp,
      (value) =>
        value.lastNotification?.provider === 'gmail' &&
        value.lastNotification?.accountId === null &&
        value.lastNotification?.popup?.itemCount === 2 &&
        value.lastNotification?.popup?.moreCount === 1 &&
        value.lastNotification?.popup?.previews?.length === 2 &&
        String(value.lastNotification?.popup?.soundUrl ?? '').includes('sound.mp3') &&
        value.lastNotification?.title === 'Grouped beta' &&
        value.lastNotification?.popup?.subject === 'Grouped beta' &&
        String(value.lastNotification?.popup?.snippet ?? '').includes('Preview beta'),
      'latest-only gmail notification',
    );
    const groupedNotificationPage = await waitForNotificationPage(electronApp, 'Grouped beta');
    if (!groupedNotificationPage.isClosed()) {
      try {
        await groupedNotificationPage.waitForFunction(() => {
          const popup = document.querySelector('[data-testid="notification-popup"]');
          const actions = Array.from(document.querySelectorAll('.nt-btn')).map((element) => element.textContent?.trim() ?? '');
          return (
            popup?.getAttribute('data-provider') === 'gmail' &&
            document.body.textContent?.includes('Grouped beta') &&
            !document.body.textContent?.includes('Grouped alpha') &&
            !(document.querySelector('.nt-preview-list') instanceof HTMLElement) &&
            actions.some((text) => /Open Gmail/i.test(text)) &&
            actions.some((text) => /Dismiss/i.test(text))
          );
        });
      } catch (error) {
        if (!groupedNotificationPage.isClosed()) {
          throw error;
        }
      }
    }
    if (!groupedNotificationPage.isClosed()) {
      const groupedNotificationClosed = groupedNotificationPage.waitForEvent('close');
      await groupedNotificationPage.click('[data-action="open"]');
      await groupedNotificationClosed;
    }
    state = await waitForState(
      electronApp,
      (value) =>
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'grouped notification open action',
    );

    await workspacePage.click('[data-testid="workspace-new-email"]');
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-compose-panel"]')?.getAttribute('data-open') === 'true',
    );
    await workspacePage.fill('[data-role="compose-to"]', 'friend@example.com');
    await workspacePage.fill('[data-role="compose-subject"]', 'Workspace smoke test');
    await workspacePage.fill('[data-role="compose-body"]', 'Sent from the workspace compose panel.');
    await workspacePage.waitForTimeout(1800);
    await workspacePage.waitForFunction(() => {
      const compose = document.querySelector('[data-testid="workspace-compose-panel"]');
      const subject = document.querySelector('[data-role="compose-subject"]');
      const body = document.querySelector('[data-role="compose-body"]');
      return (
        compose?.getAttribute('data-open') === 'true' &&
        subject instanceof HTMLInputElement &&
        subject.value === 'Workspace smoke test' &&
        body instanceof HTMLTextAreaElement &&
        body.value.includes('Sent from the workspace compose panel.')
      );
    });
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-compose-panel"] [data-action="attach"]') instanceof
        HTMLButtonElement,
    );
    const composeToolbarState = await workspacePage.evaluate(() => {
      const compose = document.querySelector('[data-testid="workspace-compose-panel"]');
      if (!(compose instanceof HTMLElement)) {
        return null;
      }
      const tools = compose.querySelectorAll('.ws-compose-toolbar .ws-compose-tool');
      return {
        toolCount: tools.length,
        hasAttach: Boolean(compose.querySelector('.ws-compose-toolbar [data-action="attach"]')),
        hasPreview: Boolean(compose.querySelector('.ws-compose-toolbar [data-action="toggle-preview"]')),
        hasAdd: Boolean(compose.querySelector('.ws-compose-toolbar button[aria-label="Add"]')),
        hasFormatting: Boolean(compose.querySelector('.ws-compose-toolbar button[aria-label="Formatting"]')),
        hasRecord: Boolean(compose.querySelector('.ws-compose-toolbar button[aria-label="Record"]')),
      };
    });
    assert.ok(composeToolbarState);
    assert.equal(composeToolbarState.toolCount, 2);
    assert.equal(composeToolbarState.hasAttach, true);
    assert.equal(composeToolbarState.hasPreview, true);
    assert.equal(composeToolbarState.hasAdd, false);
    assert.equal(composeToolbarState.hasFormatting, false);
    assert.equal(composeToolbarState.hasRecord, false);
    await workspacePage.locator('[data-testid="workspace-compose-panel"] button[type="submit"]').click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-compose-panel"]')?.getAttribute('data-open') === 'false',
    );
    await waitForStatusText(workspacePage, 'Message sent');
    await workspacePage.waitForFunction(() => {
      const image = document.querySelector('[data-thread-id="gmail-thread-2"] .ws-thread-avatar-image');
      return !(image instanceof HTMLImageElement);
    });
    await workspacePage.waitForFunction(() => {
      const image = document.querySelector('[data-thread-id="gmail-thread-7"] .ws-thread-avatar-image');
      return !(image instanceof HTMLImageElement);
    });
    await workspacePage.waitForFunction(() => {
      const image = document.querySelector('[data-thread-id="gmail-thread-8"] .ws-thread-avatar-image');
      return !(image instanceof HTMLImageElement);
    });
    await waitForCondition(
      () => getLogoRequestCountForDomain('invalidvmc.test') > 0,
      'invalid VMC fallback to external logo',
    );
    assert.ok(getLogoRequestCount() > 0);
    const invalidVmcLogoRequestsBeforeUnified = getLogoRequestCountForDomain('invalidvmc.test');
    assert.ok(invalidVmcLogoRequestsBeforeUnified > 0);

    await switchToUnifiedSidebar(workspacePage);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await waitForThreadListText(workspacePage, 'Welcome to Gmail mock');
    await workspacePage.waitForFunction(() => {
      const row = Array.from(document.querySelectorAll('[data-testid="workspace-unified-item"]')).find((element) =>
        element.textContent?.includes('Nightly report'),
      );
      if (!(row instanceof HTMLElement)) {
        return false;
      }
      const image = row.querySelector('.ws-thread-avatar-image');
      return !(image instanceof HTMLImageElement);
    });
    assert.equal(getLogoRequestCountForDomain('invalidvmc.test'), invalidVmcLogoRequestsBeforeUnified);
    await workspacePage.waitForFunction(() => {
      const unifiedCard = document.querySelector('.ws-sidebar-account-card[data-view="unified"]');
      const mailboxTitle = document.querySelector('[data-testid="workspace-mailbox-title"]');
      const mailboxSubtitle = document.querySelector('.ws-sidebar-subtitle');
      const threadList = document.querySelector('[data-testid="workspace-thread-list"]');
      return (
        unifiedCard?.getAttribute('data-active') === 'true' &&
        mailboxTitle?.textContent?.includes('Unified Inbox') &&
        mailboxSubtitle instanceof HTMLElement &&
        !(threadList?.textContent?.includes('Welcome from Proton fixture') ?? false) &&
        !document.body.textContent?.includes('Open in Proton Mail')
      );
    });
    await workspacePage
      .locator('[data-testid="workspace-unified-item"]', { hasText: 'Welcome to Gmail mock' })
      .first()
      .click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-reader-title"]')?.textContent?.includes('Welcome to Gmail mock'),
    );
    await workspacePage.waitForFunction(
      () =>
        !document.body.textContent?.includes('Open account view') &&
        Boolean(document.querySelector('.ws-message-html, .ws-message-body')),
    );
    await workspacePage.locator('[data-detail-toggle]').first().click();
    await workspacePage.waitForFunction(() => document.querySelectorAll('.ws-message-detail-grid').length > 0);
    await workspacePage.evaluate(() => {
      const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
      if (readerBody instanceof HTMLElement) {
        readerBody.scrollTop = 360;
      }
    });
    await workspacePage.waitForFunction(
      () => {
        const readerBody = document.querySelector('[data-testid="workspace-reader-body"]');
        if (!(readerBody instanceof HTMLElement)) {
          return false;
        }
        if (readerBody.scrollHeight <= readerBody.clientHeight + 8) {
          return true;
        }
        const target = Math.min(340, Math.max(0, readerBody.scrollHeight - readerBody.clientHeight - 2));
        if (readerBody.scrollTop < target) {
          readerBody.scrollTop = target;
        }
        return readerBody.scrollTop >= Math.max(20, target - 24);
      },
      null,
      { timeout: 45_000 },
    );
    const unreadCountBeforeUnifiedPoll = await workspacePage.evaluate(() => {
      const unreadCount = document.querySelector('[data-testid="workspace-folder-unread-count"]');
      const value = Number.parseInt((unreadCount?.textContent ?? '0').replace(/[^\d]/g, ''), 10);
      return Number.isFinite(value) ? value : 0;
    });
    const unifiedReaderSnapshot = await captureReaderSnapshot(workspacePage, {
      activeSelector: '[data-unified-id][data-active="true"]',
      activeAttribute: 'data-unified-id',
    });
    assert.ok(unifiedReaderSnapshot.activeId);
    assert.equal(unifiedReaderSnapshot.readerTitle, 'Welcome to Gmail mock');
    assert.ok(unifiedReaderSnapshot.expandedDetailCount > 0);
    const pollOrderingToken = Date.now();
    const pollOrderingSubject = `Poll-${String(pollOrderingToken).slice(-6)}`;
    gmailState.identities.primary.threads.unshift(
      createInjectedGmailThread({
        id: `gmail-thread-poll-unified-${pollOrderingToken}`,
        subject: pollOrderingSubject,
        date: '2026-03-08T13:15:00.000Z',
      }),
    );
    const pollOrderingTimes = await captureInboxAndNotificationFirstSeenTimes(
      electronApp,
      workspacePage,
      pollOrderingSubject,
      30_000,
    );
    assert.ok(
      pollOrderingTimes.inboxSeenAt <= pollOrderingTimes.notificationSeenAt,
      `Inbox row should render before popup. inboxSeenAt=${pollOrderingTimes.inboxSeenAt} notificationSeenAt=${pollOrderingTimes.notificationSeenAt}`,
    );
    await waitForThreadListText(workspacePage, pollOrderingSubject);
    await workspacePage.waitForTimeout(350);
    await workspacePage.waitForFunction(
      (activeId) =>
        document.querySelector('[data-unified-id][data-active="true"]')?.getAttribute('data-unified-id') === activeId,
      unifiedReaderSnapshot.activeId,
      { timeout: 45_000 },
    );
    await waitForReaderSnapshot(workspacePage, unifiedReaderSnapshot, {
      activeSelector: '[data-unified-id][data-active="true"]',
      activeAttribute: 'data-unified-id',
    });
    const pollOrderingNotificationPage = await waitForPage(
      electronApp,
      async (page) =>
        (await pageHasSelector(page, '[data-testid="notification-popup"]')) &&
        (await pageContainsText(page, pollOrderingSubject)),
      `optional popup ${pollOrderingSubject}`,
      4_000,
    ).catch(() => null);
    if (pollOrderingNotificationPage && !pollOrderingNotificationPage.isClosed()) {
      try {
        await pollOrderingNotificationPage.click('[data-action="dismiss"]');
      } catch (error) {
        if (!pollOrderingNotificationPage.isClosed()) {
          throw error;
        }
      }
    }

    await workspacePage.evaluate(() => {
      window.__PROTON_COMPANION_DISABLE_MAILBOX_RENDER_ACK__ = true;
    });
    const fallbackToken = Date.now();
    const fallbackSubject = `Fb-${String(fallbackToken).slice(-6)}`;
    gmailState.identities.primary.threads.unshift(
      createInjectedGmailThread({
        id: `gmail-thread-poll-fallback-${fallbackToken}`,
        subject: fallbackSubject,
        date: '2026-03-08T13:16:00.000Z',
      }),
    );
    const fallbackTimes = await captureInboxAndNotificationFirstSeenTimes(electronApp, workspacePage, fallbackSubject, 32_000);
    const fallbackDelayMs = fallbackTimes.notificationSeenAt - fallbackTimes.inboxSeenAt;
    assert.ok(
      fallbackDelayMs >= 900,
      `Expected notification fallback delay to be >= 900ms without renderer ack; received ${fallbackDelayMs}ms`,
    );
    await workspacePage.evaluate(() => {
      window.__PROTON_COMPANION_DISABLE_MAILBOX_RENDER_ACK__ = false;
    });
    const fallbackNotificationPage = await waitForPage(
      electronApp,
      async (page) =>
        (await pageHasSelector(page, '[data-testid="notification-popup"]')) &&
        (await pageContainsText(page, fallbackSubject)),
      `optional popup ${fallbackSubject}`,
      4_000,
    ).catch(() => null);
    if (fallbackNotificationPage && !fallbackNotificationPage.isClosed()) {
      try {
        await fallbackNotificationPage.click('[data-action="dismiss"]');
      } catch (error) {
        if (!fallbackNotificationPage.isClosed()) {
          throw error;
        }
      }
    }

    await workspacePage.waitForFunction(() => {
      const status = document.querySelector('[data-testid="workspace-status"]');
      if (!(status instanceof HTMLElement)) {
        return false;
      }
      const pill = status.querySelector('.ws-ticker-pill');
      return (
        pill instanceof HTMLElement &&
        pill.querySelector('.ws-ticker-icon-slot') instanceof HTMLElement &&
        pill.querySelector('.ws-ticker-text') instanceof HTMLElement &&
        pill.querySelector('.ws-ticker-sweep') instanceof HTMLElement &&
        !(status.querySelector('.ws-activity-line') instanceof HTMLElement) &&
        !(status.querySelector('.ws-activity-dot') instanceof HTMLElement)
      );
    });
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-status"] .ws-ticker-pill') instanceof HTMLElement,
    );

    await switchToGmailView(workspacePage, firstGmail.id);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await switchToUnifiedSidebar(workspacePage);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await installUnifiedAutoRefreshProbe(workspacePage);
    const autoRefreshOtherFolders = ['UNREAD', 'STARRED', 'DRAFTS', 'SENT', 'TRASH', 'SPAM', 'ARCHIVE'];
    const autoRefreshStartAt = await clearUnifiedAutoRefreshProbe(workspacePage);
    await workspacePage.waitForFunction(
      () => !(document.querySelector('[data-testid="workspace-status"] .ws-ticker-countdown') instanceof HTMLElement),
    );
    await waitForUpdatedTickerWithAge(workspacePage, 14_000);
    const nonInboxAutoRefreshToken = Date.now();
    const nonInboxAutoRefreshSubject = `Star-${String(nonInboxAutoRefreshToken).slice(-6)}`;
    gmailState.identities.primary.threads.unshift(
      createInjectedGmailThread({
        id: `gmail-thread-poll-starred-${nonInboxAutoRefreshToken}`,
        subject: nonInboxAutoRefreshSubject,
        date: '2026-03-08T13:17:00.000Z',
        unread: false,
        starred: true,
        inInbox: false,
        inTrash: false,
      }),
    );
    await workspacePage.waitForFunction(
      () => {
        const calls = window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__?.calls ?? [];
        return calls.some((entry) => entry.folderId === 'INBOX');
      },
      null,
      { timeout: 16_000 },
    );
    const earlyAutoRefreshCalls = await getUnifiedAutoRefreshProbeCalls(workspacePage);
    const earlyInboxRefreshCalls = earlyAutoRefreshCalls.filter((entry) => entry.folderId === 'INBOX');
    const earlyOtherRefreshCalls = earlyAutoRefreshCalls.filter((entry) =>
      autoRefreshOtherFolders.includes(entry.folderId),
    );
    assert.ok(
      earlyInboxRefreshCalls.length > 0,
      `Expected Inbox auto-refresh call within 10s cadence window. calls=${JSON.stringify(earlyAutoRefreshCalls)}`,
    );
    assert.ok(
      earlyOtherRefreshCalls.length > 0,
      `Expected non-inbox auto-refresh call within 10s cadence window. calls=${JSON.stringify(earlyAutoRefreshCalls)}`,
    );
    await workspacePage.waitForFunction(
      (folderIds) => {
        const calls = window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__?.calls ?? [];
        return calls.some((entry) => folderIds.includes(entry.folderId));
      },
      autoRefreshOtherFolders,
      { timeout: 16_000 },
    );
    const allAutoRefreshCalls = await getUnifiedAutoRefreshProbeCalls(workspacePage);
    const firstOtherRefreshCall = allAutoRefreshCalls.find((entry) => autoRefreshOtherFolders.includes(entry.folderId));
    assert.ok(firstOtherRefreshCall, 'Expected non-inbox auto-refresh call on 10s cadence.');
    const firstOtherRefreshDelayMs = firstOtherRefreshCall.at - autoRefreshStartAt;
    assert.ok(
      firstOtherRefreshDelayMs <= 16_000,
      `Non-inbox auto-refresh ran too late. delay=${firstOtherRefreshDelayMs}ms`,
    );
    assert.ok(
      allAutoRefreshCalls.some((entry) => entry.folderId === 'STARRED'),
      'Expected STARRED folder to be refreshed on 10s cadence.',
    );
    await workspacePage.click('[data-folder-id="STARRED"]');
    await waitForMailboxTitle(workspacePage, 'Unified Starred');
    await waitForThreadListText(workspacePage, nonInboxAutoRefreshSubject);
    await workspacePage.click('[data-folder-id="INBOX"]');
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');

    await switchToGmailView(workspacePage, firstGmail.id);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await switchToUnifiedSidebar(workspacePage);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await workspacePage.click('[data-testid="workspace-new-email"]');
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-compose-panel"]')?.getAttribute('data-open') === 'true',
    );
    await clearUnifiedAutoRefreshProbe(workspacePage);
    await workspacePage.waitForTimeout(1500);
    const busyProbeStartAt = await clearUnifiedAutoRefreshProbe(workspacePage);
    await workspacePage.waitForTimeout(10_500);
    const busyPeriodCalls = await getUnifiedAutoRefreshProbeCalls(workspacePage);
    const busyPeriodInboxRefreshes = busyPeriodCalls.filter((entry) => entry.folderId === 'INBOX');
    if (busyPeriodInboxRefreshes.length > 0) {
      const firstBusyDelayMs = busyPeriodInboxRefreshes[0].at - busyProbeStartAt;
      const allowSingleTrailingCall = busyPeriodInboxRefreshes.length === 1 && firstBusyDelayMs <= 4_000;
      assert.ok(
        allowSingleTrailingCall,
        `Expected inbox auto-refresh to defer while compose is open. calls=${JSON.stringify(busyPeriodInboxRefreshes)}`,
      );
      console.warn(
        `Observed one trailing inbox auto-refresh during compose-open defer window (delay=${firstBusyDelayMs}ms).`,
      );
    }
    const idleReleaseStartAt = await workspacePage.evaluate(() => Date.now());
    await workspacePage.click('.ws-compose-icon-button[data-action="close-compose"]');
    await workspacePage.waitForFunction(
      () => {
        const calls = window.__PROTON_COMPANION_UNIFIED_AUTO_REFRESH_DEBUG__?.calls ?? [];
        return calls.some((entry) => entry.folderId === 'INBOX');
      },
      null,
      { timeout: 4_000 },
    );
    const idleReleaseCalls = await getUnifiedAutoRefreshProbeCalls(workspacePage);
    const firstIdleReleaseCall = idleReleaseCalls.find((entry) => entry.folderId === 'INBOX');
    assert.ok(firstIdleReleaseCall, 'Expected deferred inbox auto-refresh to run after UI becomes idle.');
    const idleReleaseDelayMs = firstIdleReleaseCall.at - idleReleaseStartAt;
    assert.ok(
      idleReleaseDelayMs <= 4_000,
      `Expected deferred inbox refresh to run immediately after idle. delay=${idleReleaseDelayMs}ms`,
    );

    await workspacePage.click('[data-testid="workspace-edit-button"]');
    await workspacePage.waitForFunction(() => {
      const editButton = document.querySelector('[data-testid="workspace-edit-button"]');
      const selectedCount = document.querySelector('[data-testid="workspace-bulk-selected-count"]');
      const actionIds = ['read', 'unread', 'star', 'unstar', 'archive', 'trash', 'move-inbox', 'spam', 'cancel'];
      return (
        editButton?.getAttribute('data-action') === 'cancel-multi-edit' &&
        selectedCount?.textContent?.includes('0 selected') &&
        actionIds.every((actionId) => {
          const button = document.querySelector(`[data-testid="workspace-bulk-action-${actionId}"]`);
          return (
            button instanceof HTMLButtonElement &&
            (button.getAttribute('aria-label') ?? '').length > 0 &&
            (button.getAttribute('title') ?? '').length > 0
          );
        })
      );
    });
    await workspacePage.locator('[data-testid="workspace-unified-item"]').first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-edit-button"]')?.getAttribute('data-action') === 'multi-edit',
    );
    await workspacePage.click('[data-testid="workspace-edit-button"]');
    await workspacePage.locator('[data-testid="workspace-unified-item"] .ws-thread-select').first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-bulk-selected-count"]')?.textContent?.includes('1 selected') ?? false,
    );
    await workspacePage.click('[data-testid="workspace-bulk-action-read"]');
    await waitForStatusText(workspacePage, 'Marked conversations as read');
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-edit-button"]')?.getAttribute('data-action') === 'multi-edit',
    );
    await workspacePage.click('[data-testid="workspace-edit-button"]');
    await workspacePage.locator('[data-testid="workspace-unified-item"] .ws-thread-select').first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-bulk-selected-count"]')?.textContent?.includes('1 selected') ?? false,
    );
    await workspacePage.click('[data-testid="workspace-bulk-action-unread"]');
    await waitForStatusText(workspacePage, 'Marked conversations as unread');
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-edit-button"]')?.getAttribute('data-action') === 'multi-edit',
    );
    await workspacePage.click('[data-folder-id="UNREAD"]');
    await waitForMailboxTitle(workspacePage, 'Unified Unread');
    await workspacePage.waitForFunction(
      () => document.querySelectorAll('[data-testid="workspace-unified-item"]').length > 0,
    );
    await workspacePage.click('[data-testid="workspace-edit-button"]');
    await workspacePage.locator('[data-testid="workspace-unified-item"] .ws-thread-select').first().click();
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-bulk-selected-count"]')?.textContent?.includes('1 selected') ?? false,
    );
    await workspacePage.click('[data-testid="workspace-bulk-action-cancel"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-edit-button"]')?.getAttribute('data-action') === 'multi-edit' &&
        !document.querySelector('[data-testid="workspace-bulk-selected-count"]'),
    );
    await workspacePage.click('[data-folder-id="INBOX"]');
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    let activeUnifiedBeforeKeyboard = await workspacePage.evaluate(
      () => document.querySelector('[data-unified-id][data-active="true"]')?.getAttribute('data-unified-id') ?? null,
    );
    if (!activeUnifiedBeforeKeyboard) {
      await workspacePage.locator('[data-testid="workspace-unified-item"]').first().click();
      await workspacePage.waitForFunction(
        () => document.querySelector('[data-unified-id][data-active="true"]') instanceof HTMLElement,
      );
      activeUnifiedBeforeKeyboard = await workspacePage.evaluate(
        () => document.querySelector('[data-unified-id][data-active="true"]')?.getAttribute('data-unified-id') ?? null,
      );
    }
    assert.ok(activeUnifiedBeforeKeyboard);
    await workspacePage.locator('[data-unified-id][data-active="true"]').click();
    await workspacePage.keyboard.press('ArrowDown');
    await workspacePage.waitForFunction(
      (previousId) => {
        const active = document.querySelector('[data-unified-id][data-active="true"]');
        return active?.getAttribute('data-unified-id') !== previousId;
      },
      activeUnifiedBeforeKeyboard,
    );
    await workspacePage.keyboard.press('ArrowUp');
    await workspacePage.waitForFunction(
      (expectedId) => {
        const active = document.querySelector('[data-unified-id][data-active="true"]');
        return active?.getAttribute('data-unified-id') === expectedId;
      },
      activeUnifiedBeforeKeyboard,
    );
    await workspacePage.click('[data-testid="workspace-refresh"]');
    await workspacePage.waitForFunction(() => {
      const activeUnified = document.querySelector('[data-unified-id][data-active="true"]');
      const readerTitle = document.querySelector('[data-testid="workspace-reader-title"]');
      return (
        activeUnified instanceof HTMLElement &&
        (readerTitle?.textContent?.trim().length ?? 0) > 0 &&
        Boolean(document.querySelector('.ws-message-html, .ws-message-body'))
      );
    });

    const windowsBeforeSecondGmail = electronApp.windows().length;
    await workspacePage.evaluate(() => window.protonCompanion.accounts.addGmail({ label: 'Second Gmail' }));
    state = await waitForState(
      electronApp,
      (value) =>
        value.accounts.filter((account) => account.provider === 'gmail').length === 2 &&
        value.accounts.some((account) => account.provider === 'gmail' && account.label === 'Second Gmail'),
      'second gmail connection',
      25_000,
    );
    const secondGmail = state.accounts.find(
      (account) => account.provider === 'gmail' && account.label === 'Second Gmail',
    );
    assert.ok(secondGmail);
    assert.equal(electronApp.windows().length, windowsBeforeSecondGmail);

    await workspacePage.waitForFunction(() => {
      const pickerRows = Array.from(document.querySelectorAll('[data-testid="workspace-picker-account"]'));
      return pickerRows.length > 0 && pickerRows.every((row) => row.getAttribute('data-provider'));
    });
    await switchToGmailView(workspacePage, secondGmail.id);
    await waitForMailboxTitle(workspacePage, secondGmail.label);
    await waitForThreadListText(workspacePage, 'Second Gmail launch summary');

    await switchToGmailView(workspacePage, firstGmail.id);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);

    const accountCountBeforeDedupe = state.accounts.length;
    await ensureManageOpen(workspacePage);
    if (USE_PROGRAMMATIC_GMAIL_CONNECT) {
      await workspacePage.evaluate(() => window.protonCompanion.accounts.addGmail({}));
    } else {
      await workspacePage.click('[data-testid="workspace-connect-gmail"]', { noWaitAfter: true });
    }
    state = await waitForState(
      electronApp,
      (value) =>
        value.accounts.length === accountCountBeforeDedupe &&
        value.accounts.filter((account) => account.provider === 'gmail').length === 2 &&
        value.activeAccountId === firstGmail.id,
      'duplicate gmail dedupe',
      25_000,
    );
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await closeManage(workspacePage);

    const secondGmailTokenKey = state.settings.accounts.find((account) => account.id === secondGmail.id)?.tokenKey;
    assert.ok(secondGmailTokenKey);
    await dropStoredGmailToken(userDataDir, secondGmailTokenKey);
    await switchToGmailView(workspacePage, secondGmail.id);
    await waitForMailboxTitle(workspacePage, secondGmail.label);
    await workspacePage.click('[data-testid="workspace-refresh"]');
    state = await waitForState(
      electronApp,
      (value) =>
        value.accounts.some(
          (account) =>
            account.id === secondGmail.id && (account.status === 'error' || account.status === 'reauth_required'),
        ),
      'second gmail error state after token removal',
    );
    await workspacePage.waitForFunction(() => {
      const text = document.querySelector('[data-testid="workspace-sync-cluster"]')?.textContent ?? '';
      return text.includes('Sync needs attention') || text.includes('Reconnect Gmail');
    });

    await ensureManageOpen(workspacePage);
    await workspacePage.waitForFunction(
      (accountId) => document.querySelector(`[data-reconnect-account="${accountId}"]`) instanceof HTMLButtonElement,
      secondGmail.id,
    );
    await workspacePage.evaluate((accountId) => {
      const reconnectButton = document.querySelector(`[data-reconnect-account="${accountId}"]`);
      if (reconnectButton instanceof HTMLButtonElement) {
        reconnectButton.click();
      }
    }, secondGmail.id);
    state = await waitForState(
      electronApp,
      (value) => value.accounts.some((account) => account.id === secondGmail.id && account.status === 'connected'),
      'second gmail reconnect',
      25_000,
    );
    await closeManage(workspacePage);
    await waitForMailboxTitle(workspacePage, secondGmail.label);
    await workspacePage.waitForFunction(
      () => {
        const listText = document.querySelector('[data-testid="workspace-thread-list"]')?.textContent ?? '';
        if (listText.includes('Second Gmail archive note') || listText.includes('Second Gmail launch summary')) {
          return true;
        }
        return (
          !(document.querySelector('.ws-message-html') instanceof HTMLIFrameElement) &&
          !(document.querySelector('.ws-message-body') instanceof HTMLElement)
        );
      },
    );
    await workspacePage
      .locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Second Gmail archive note' })
      .first()
      .click();
    await workspacePage.locator('[data-thread-id="gmail-thread-4"]').click();
    await workspacePage.locator('[data-action="archive"]').first().click();
    await workspacePage.waitForFunction(() => {
      const statusText = document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '';
      return statusText.includes('Thread updated: archive') || document.querySelector('[data-thread-id="gmail-thread-4"]') === null;
    });
    await workspacePage
      .locator('[data-testid="workspace-gmail-thread"]', { hasText: 'Second Gmail launch summary' })
      .first()
      .click();
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    await workspacePage.locator('[data-action="trash"]').first().click();
    await workspacePage.waitForFunction(() => {
      const statusText = document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '';
      return statusText.includes('Thread updated: trash') || document.querySelector('[data-thread-id="gmail-thread-3"]') === null;
    });
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-thread-id="gmail-thread-3"]') === null,
    );
    await workspacePage.click('[data-folder-id="TRASH"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-thread-id="gmail-thread-3"]') instanceof HTMLElement,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-action="untrash"]') instanceof HTMLButtonElement &&
        document.querySelector('[data-action="delete"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-action="untrash"]');
    await waitForStatusText(workspacePage, 'Thread restored from Trash');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('No Gmail conversations') ?? false,
    );
    await workspacePage.click('[data-folder-id="INBOX"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    await workspacePage.locator('[data-action="trash"]').first().click();
    await workspacePage.waitForFunction(() => {
      const statusText = document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '';
      return statusText.includes('Thread updated: trash') || document.querySelector('[data-thread-id="gmail-thread-3"]') === null;
    });
    await workspacePage.click('[data-folder-id="TRASH"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    workspacePage.once('dialog', (dialog) => dialog.accept());
    await workspacePage.click('[data-action="delete"]');
    await waitForStatusText(
      workspacePage,
      'Reconnect this Gmail account to permanently delete Trash or Spam conversations. Existing connections need updated Gmail permissions.',
    );
    state = await waitForState(
      electronApp,
      (value) => value.accounts.some((account) => account.id === secondGmail.id && account.status === 'reauth_required'),
      'second gmail trash scope reconnect required',
    );
    await waitForSyncClusterText(workspacePage, 'Reconnect Gmail');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-action="reconnect-current-gmail"]') instanceof HTMLButtonElement &&
        document.querySelector('[data-action="untrash"]') instanceof HTMLButtonElement &&
        !document.body.textContent?.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT'),
    );
    await workspacePage.click('[data-action="untrash"]');
    await waitForStatusText(workspacePage, 'Thread restored from Trash');
    await workspacePage.click('[data-folder-id="INBOX"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    await workspacePage.locator('[data-action="trash"]').first().click();
    await workspacePage.waitForFunction(() => {
      const statusText = document.querySelector('[data-testid="workspace-status"]')?.textContent ?? '';
      return statusText.includes('Thread updated: trash') || document.querySelector('[data-thread-id="gmail-thread-3"]') === null;
    });
    await workspacePage.click('[data-folder-id="TRASH"]');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    const hasReaderReconnectAction = await workspacePage.evaluate(
      () => document.querySelector('[data-action="reconnect-current-gmail"]') instanceof HTMLButtonElement,
    );
    if (hasReaderReconnectAction) {
      await workspacePage.click('[data-action="reconnect-current-gmail"]');
    } else {
      await workspacePage.evaluate((accountId) => window.protonCompanion.accounts.reconnect(accountId), secondGmail.id);
    }
    state = await waitForState(
      electronApp,
      (value) => value.accounts.some((account) => account.id === secondGmail.id && account.status === 'connected'),
      'second gmail reconnect for trash scope',
      25_000,
    );
    await waitForMailboxTitle(workspacePage, secondGmail.label);
    await workspacePage.waitForFunction(
      () => document.querySelector('[data-folder-id="TRASH"]')?.getAttribute('data-active') === 'true',
    );
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('Second Gmail launch summary') ?? false,
    );
    await workspacePage.locator('[data-thread-id="gmail-thread-3"]').click();
    await workspacePage.waitForFunction(
      () => {
        const deleteButton = document.querySelector('[data-action="delete"]');
        return deleteButton instanceof HTMLButtonElement && !deleteButton.disabled;
      },
    );
    workspacePage.once('dialog', (dialog) => dialog.accept());
    await workspacePage.click('[data-action="delete"]');
    await waitForStatusText(workspacePage, 'Thread permanently deleted');
    await workspacePage.waitForFunction(
      () =>
        document.querySelector('[data-testid="workspace-thread-list"]')?.textContent?.includes('No Gmail conversations') ?? false,
    );

    await ensureManageOpen(workspacePage);
    await workspacePage.fill('[data-role="add-proton-input"]', 'Work Proton');
    await workspacePage.click('[data-action="add-proton"]');
    state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return (
          value.accounts.some((account) => account.provider === 'proton' && account.label === 'Work Proton') &&
          value.accountWindowCount === protonCount
        );
      },
      'proton account add',
    );
    const workProton = state.accounts.find((account) => account.provider === 'proton' && account.label === 'Work Proton');
    assert.ok(workProton);

    await workspacePage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), workProton.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === workProton.id &&
        value.workspaceWindowVisible === false &&
        value.visibleAccountWindowCount === 1,
      'work proton switch',
    );
    protonMailPage = await waitForMailPage(electronApp);
    await protonMailPage.waitForFunction(() => {
      const rail = document.querySelector('#proton-companion-account-rail');
      const trigger = rail?.querySelector('[data-pc="account-trigger"]');
      return (
        rail instanceof HTMLElement &&
        trigger instanceof HTMLButtonElement &&
        rail.querySelector('.pc-avatar') instanceof HTMLElement &&
        rail.querySelector('.pc-avatar-stack') === null &&
        rail.querySelector('.pc-ghost-avatar') === null &&
        rail.querySelector('.pc-meta-pill') === null
      );
    });

    await protonMailPage.evaluate((accountId) => {
      const trigger = document.querySelector('[data-pc="account-trigger"]');
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const row = document.querySelector(`[data-pc="account-row"][data-account-id="${accountId}"]`);
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, primaryAccount.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === primaryAccount.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'single-click floating switcher switch',
    );
    protonMailPage = await waitForMailPage(electronApp);

    await protonMailPage.evaluate((accountId) => {
      const trigger = document.querySelector('[data-pc="account-trigger"]');
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const row = document.querySelector(`[data-pc="account-row"][data-account-id="${accountId}"]`);
      row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, workProton.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === workProton.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'single-click floating switcher return',
    );
    protonMailPage = await waitForMailPage(electronApp);

    await protonMailPage.evaluate((targetAccountId) => {
      const trigger = document.querySelector('[data-pc="account-trigger"]');
      trigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const unifiedRow = document.querySelector('[data-pc="account-row"][data-account-id="unified"]');
      const protonRow = document.querySelector(`[data-pc="account-row"][data-account-id="${targetAccountId}"]`);
      unifiedRow?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      protonRow?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, primaryAccount.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === primaryAccount.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'floating switcher rapid last-click wins',
    );
    protonMailPage = await waitForMailPage(electronApp);

    await protonMailPage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), workProton.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === workProton.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'prepare drawer rapid switch test',
    );
    protonMailPage = await waitForMailPage(electronApp);

    await protonMailPage.click('[data-pc="settings-trigger"]');
    await protonMailPage.waitForFunction(
      ({ gmailId, protonId }) => {
        const gmailSwitch = document.querySelector(
          `[data-pc="drawer-account-row"][data-account-id="${gmailId}"] [data-pc="account-switch"]`,
        );
        const protonSwitch = document.querySelector(
          `[data-pc="drawer-account-row"][data-account-id="${protonId}"] [data-pc="account-switch"]`,
        );
        return gmailSwitch instanceof HTMLButtonElement && protonSwitch instanceof HTMLButtonElement;
      },
      { gmailId: firstGmail.id, protonId: primaryAccount.id },
    );
    await protonMailPage.evaluate(({ gmailId, protonId }) => {
      const gmailSwitch = document.querySelector(
        `[data-pc="drawer-account-row"][data-account-id="${gmailId}"] [data-pc="account-switch"]`,
      );
      const protonSwitch = document.querySelector(
        `[data-pc="drawer-account-row"][data-account-id="${protonId}"] [data-pc="account-switch"]`,
      );
      gmailSwitch?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      protonSwitch?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, { gmailId: firstGmail.id, protonId: primaryAccount.id });
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === primaryAccount.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'drawer switch rapid last-click wins',
    );
    protonMailPage = await waitForMailPage(electronApp);

    await protonMailPage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), firstGmail.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === firstGmail.id &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'return to workspace after proton add',
    );
    workspacePage = await waitForWorkspacePage(electronApp);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);
    await workspacePage.waitForFunction((accountLabel) => {
      const mailboxTitle = document.querySelector('[data-testid="workspace-mailbox-title"]');
      const mailboxSubtitle = document.querySelector('.ws-sidebar-subtitle');
      const subtitleText = mailboxSubtitle?.textContent ?? '';
      return (
        mailboxTitle?.textContent?.includes(accountLabel) &&
        /accounts connected/i.test(subtitleText) &&
        !document.body.textContent?.includes('Open in Proton Mail')
      );
    }, firstGmailLabel);

    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-quick-proton"]') instanceof HTMLButtonElement,
    );
    const protonAccountsForQuickSwitch = state.accounts.filter((account) => account.provider === 'proton');
    const quickProtonTargetAccountId =
      (state.settings.lastActivePrimarySurface?.kind === 'proton' &&
      protonAccountsForQuickSwitch.some(
        (account) => account.id === state.settings.lastActivePrimarySurface.accountId,
      )
        ? state.settings.lastActivePrimarySurface.accountId
        : state.accounts.find((account) => account.provider === 'proton' && account.active)?.id) ??
      protonAccountsForQuickSwitch[0]?.id ??
      null;
    assert.ok(quickProtonTargetAccountId);
    await workspacePage.click('[data-testid="workspace-quick-proton"]');
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === quickProtonTargetAccountId &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1,
      'quick proton switch',
    );
    protonMailPage = await waitForMailPage(electronApp);
    await protonMailPage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), firstGmail.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === firstGmail.id &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'return to workspace after quick proton',
    );
    workspacePage = await waitForWorkspacePage(electronApp);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);

    await ensureManageOpen(workspacePage);
    await workspacePage.waitForFunction(() => {
      const panel = document.querySelector('[data-testid="workspace-manage-panel"]');
      if (!(panel instanceof HTMLElement)) {
        return false;
      }
      const panelRect = panel.getBoundingClientRect();
      return Array.from(panel.querySelectorAll('[data-testid="workspace-account-row"]')).every((row) => {
        if (!(row instanceof HTMLElement)) {
          return false;
        }
        const rowRect = row.getBoundingClientRect();
        const controls = row.querySelectorAll('button, input');
        return (
          rowRect.right <= panelRect.right + 1 &&
          Array.from(controls).every((control) => {
            if (!(control instanceof HTMLElement)) {
              return false;
            }
            return control.getBoundingClientRect().right <= rowRect.right + 1;
          })
        );
      });
    });
    await assertWheelScrollWithRetry(workspacePage, '[data-testid="workspace-manage-panel"]', 'manage panel', {
      forcedHeight: 260,
      hoverSelector: '[data-testid="workspace-account-row"]',
      allowDispatchFallback: true,
    });
    const startMinimizedBefore = await workspacePage.evaluate(
      () => document.querySelector('[data-toggle-setting="startMinimized"] .ws-toggle')?.getAttribute('data-on') ?? null,
    );
    assert.ok(startMinimizedBefore !== null);
    await workspacePage.click('[data-toggle-setting="startMinimized"]');
    await workspacePage.waitForFunction(
      (previousValue) =>
        document.querySelector('[data-toggle-setting="startMinimized"] .ws-toggle')?.getAttribute('data-on') !== previousValue,
      startMinimizedBefore,
    );
    await assertWheelScrollWithRetry(workspacePage, '[data-testid="workspace-manage-panel"]', 'manage panel after rerender', {
      forcedHeight: 260,
      hoverSelector: '[data-testid="workspace-account-row"]',
      allowDispatchFallback: true,
    });
    await workspacePage.click('[data-toggle-setting="startMinimized"]');
    await workspacePage.waitForFunction(
      (expectedValue) =>
        document.querySelector('[data-toggle-setting="startMinimized"] .ws-toggle')?.getAttribute('data-on') === expectedValue,
      startMinimizedBefore,
    );
    await workspacePage.evaluate(
      ({ accountId, label }) => window.protonCompanion.accounts.rename(accountId, label),
      { accountId: workProton.id, label: 'Work Proton Renamed' },
    );
    state = await waitForState(
      electronApp,
      (value) => value.accounts.some((account) => account.id === workProton.id && account.label === 'Work Proton Renamed'),
      'proton rename',
    );
    await ensureManageOpen(workspacePage);
    await workspacePage.evaluate((accountId) => window.protonCompanion.accounts.remove(accountId), workProton.id);
    state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return !value.accounts.some((account) => account.id === workProton.id) && value.accountWindowCount === protonCount;
      },
      'proton remove',
    );
    await closeManage(workspacePage);

    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-quick-proton"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-testid="workspace-quick-proton"]');
    state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return (
          value.activeAccountId === primaryAccount.id &&
          value.workspaceWindowVisible === false &&
          value.visibleAccountWindowCount === 1 &&
          value.accountWindowCount === protonCount
        );
      },
      'switch to primary proton',
    );
    protonMailPage = await waitForMailPage(electronApp);
    await protonMailPage.waitForFunction(() => {
      const rail = document.querySelector('#proton-companion-account-rail');
      return (
        rail instanceof HTMLElement &&
        rail.querySelector('[data-pc="account-trigger"]') instanceof HTMLButtonElement &&
        rail.querySelector('.pc-avatar-stack') === null &&
        rail.querySelector('.pc-ghost-avatar') === null &&
        rail.querySelector('.pc-meta-pill') === null
      );
    });
    await protonMailPage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), firstGmail.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === firstGmail.id &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'return to workspace from primary proton',
    );
    workspacePage = await waitForWorkspacePage(electronApp);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);

    await workspacePage.evaluate(() =>
      window.protonCompanion.app.handleMailto('mailto:alice@example.com?subject=Hello&body=Desktop%20workspace'),
    );
    await workspacePage.waitForFunction(() => {
      const compose = document.querySelector('[data-testid="workspace-compose-panel"]');
      const to = document.querySelector('[data-role="compose-to"]');
      return (
        compose?.getAttribute('data-open') === 'true' &&
        to instanceof HTMLInputElement &&
        to.value.includes('alice@example.com')
      );
    });
    assert.equal(await workspacePage.inputValue('[data-role="compose-subject"]'), 'Hello');
    await workspacePage.click('.ws-compose-icon-button[data-action="close-compose"]');
    const longGmailLabel = 'Fixture Gmail Workspace Account Identity 2026 Enterprise';
    await workspacePage.evaluate(
      ({ accountId, label }) => window.protonCompanion.accounts.rename(accountId, label),
      { accountId: firstGmail.id, label: longGmailLabel },
    );
    firstGmailLabel = longGmailLabel;
    state = await waitForState(
      electronApp,
      (value) => value.accounts.some((account) => account.id === firstGmail.id && account.label === longGmailLabel),
      'long gmail label rename',
    );
    await workspacePage.waitForFunction((fullLabel) => {
      const mailboxTitle = document.querySelector('[data-testid="workspace-mailbox-title"]');
      if (!(mailboxTitle instanceof HTMLElement)) {
        return false;
      }
      const displayTitle = mailboxTitle.textContent?.trim() ?? '';
      const tooltip = mailboxTitle.getAttribute('title') ?? '';
      const style = getComputedStyle(mailboxTitle);
      return (
        displayTitle.endsWith('...') &&
        displayTitle.length < fullLabel.length &&
        tooltip === fullLabel &&
        style.whiteSpace === 'nowrap'
      );
    }, longGmailLabel);

    await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.closeMainWindow());
    state = await waitForState(
      electronApp,
      (value) => value.mainWindowVisible === false && value.isQuitting === false,
      'close-to-tray hide',
    );
    assert.equal(state.mainWindowVisible, false);

    await protonMailPage.evaluate(() => {
      document.title = '(12) Inbox - Proton Mail';
      const badge = document.querySelector('#badge');
      if (badge) {
        badge.textContent = '12';
      }
      new Notification('Background Proton Alert', { body: 'Still monitoring' });
    });
    state = await waitForState(
      electronApp,
      (value) => value.lastNotification?.title === 'Background Proton Alert',
      'background notification after tray hide',
    );
    assert.equal(state.lastNotification.accountId, primaryAccount.id);
    assert.equal(state.lastNotification.provider, 'proton');
    assert.match(String(state.lastNotification.iconPath ?? ''), /icon\.png/i);
    assert.equal(state.lastNotification.toastXml, null);
    assert.match(String(state.lastNotification.popup?.soundUrl ?? ''), /sound\.mp3/i);
    assert.ok(
      state.lastNotification.popup?.actions?.some((action) => action.id === 'open' && /Open Proton Mail/i.test(action.title)),
    );
    const protonNotificationPage = await waitForNotificationPage(electronApp, 'Background Proton Alert');
    await protonNotificationPage.waitForFunction(() => {
      const popup = document.querySelector('[data-testid="notification-popup"]');
      return (
        popup?.getAttribute('data-provider') === 'proton' &&
        document.body.textContent?.includes('Background Proton Alert') &&
        document.body.textContent?.includes('Open Proton Mail')
      );
    });
    if (!protonNotificationPage.isClosed()) {
      try {
        await protonNotificationPage.click('[data-action="dismiss"]');
      } catch (error) {
        if (!protonNotificationPage.isClosed()) {
          throw error;
        }
      }
    }

    state = await waitForState(
      electronApp,
      (value) =>
        value.accounts.some((account) => account.id === primaryAccount.id && account.unreadCount === 12) &&
        value.unreadCount === value.accounts.reduce((total, account) => total + account.unreadCount, 0),
      'aggregated unread counts',
    );
    assert.match(state.trayTooltip, new RegExp(`${state.unreadCount} unread`, 'i'));

    await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.showMainWindow());
    state = await waitForState(
      electronApp,
      (value) =>
        value.mainWindowVisible === true &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'workspace restore after tray hide',
    );
    assert.equal(state.workspace.viewMode, 'account');

    await workspacePage.waitForFunction(
      () => document.querySelector('[data-testid="workspace-quick-proton"]') instanceof HTMLButtonElement,
    );
    await workspacePage.click('[data-testid="workspace-quick-proton"]');
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === primaryAccount.id &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 1 &&
        value.visibleCompanionWindowCount === 0,
      'switch to proton before restart',
    );
    protonMailPage = await waitForMailPage(electronApp);
    const protonContextAllowed = await protonMailPage.evaluate(() => {
      const row = document.querySelector('[data-testid="message-row"]');
      if (!(row instanceof HTMLElement)) {
        return false;
      }
      return row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    });
    assert.equal(protonContextAllowed, true);
    const selectedProtonText = await protonMailPage.evaluate(() => {
      const snippet = document.querySelector('[data-proton-snippet]');
      if (!(snippet instanceof HTMLElement)) {
        return '';
      }
      const textNode = Array.from(snippet.childNodes).find((node) => node.nodeType === Node.TEXT_NODE);
      if (!(textNode instanceof Text) || !textNode.textContent) {
        return '';
      }
      const text = textNode.textContent.replace(/\s+/g, ' ').trim();
      const probe = 'Hidden Proton account windows feed this summary into the unified workspace.';
      const start = Math.max(0, textNode.textContent.indexOf('Hidden Proton'));
      const end = Math.min(textNode.textContent.length, start + probe.length);
      const selection = window.getSelection();
      if (!selection) {
        return '';
      }
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      selection.removeAllRanges();
      selection.addRange(range);
      snippet.focus?.();
      return text;
    });
    assert.match(selectedProtonText, /hidden proton account windows feed this summary/i);
    await protonMailPage.keyboard.press('Control+C');
    const protonClipboardText = await waitForClipboardMatch(
      electronApp,
      /hidden proton account windows feed this summary/i,
      'proton surface clipboard copy',
    );
    assert.match(protonClipboardText, /hidden proton account windows feed this summary/i);
    state = await clickProtonPageLinkAndWaitForExternal(
      protonMailPage,
      electronApp,
      '#external-link',
      'https://example.com/',
      'proton page external link left click',
      'left',
    );
    state = await clickProtonPageLinkAndWaitForExternal(
      protonMailPage,
      electronApp,
      '#external-link',
      'https://example.com/',
      'proton page external link ctrl click',
      'ctrl',
    );
    state = await clickProtonPageLinkAndWaitForExternal(
      protonMailPage,
      electronApp,
      '#external-link',
      'https://example.com/',
      'proton page external link middle click',
      'middle',
    );
    await protonMailPage.evaluate(() => {
      const backdrop = document.querySelector('[data-pc="settings-backdrop"]');
      if (backdrop instanceof HTMLElement) {
        backdrop.click();
      }
      const openDrive = document.querySelector('#open-drive');
      if (openDrive instanceof HTMLAnchorElement) {
        openDrive.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      }
    });
    const protonDrivePage = await waitForCompanionPage(electronApp, 'Fixture Drive');
    await protonDrivePage.waitForFunction(() => document.body.textContent?.includes('Fixture Drive'));
    state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return (
          value.activeAccountId === primaryAccount.id &&
          value.accountWindowCount === protonCount &&
          value.visibleManagedWindowCount === 1 &&
          value.visibleAccountWindowCount === 0 &&
          value.visibleCompanionWindowCount === 1 &&
          value.companionWindowCount === 1
        );
      },
      'proton companion visible before restart',
    );

    await electronApp.close();
    electronApp = await launchApp(url, userDataDir, {
      PROTON_COMPANION_GMAIL_MOCK_BASE_URL: url.slice(0, -1),
    });

    protonMailPage = await waitForMailPage(electronApp);
    state = await waitForState(
      electronApp,
      (value) => {
        const protonCount = value.accounts.filter((account) => account.provider === 'proton').length;
        return (
          value.activeAccountId === primaryAccount.id &&
          value.workspaceWindowVisible === false &&
          value.visibleManagedWindowCount === 1 &&
          value.visibleAccountWindowCount === 1 &&
          value.visibleCompanionWindowCount === 0 &&
          value.accountWindowCount === protonCount &&
          value.companionWindowCount === 0
        );
      },
      'proton startup restore',
    );

    await protonMailPage.evaluate((accountId) => window.protonCompanion.accounts.switch(accountId), firstGmail.id);
    state = await waitForState(
      electronApp,
      (value) =>
        value.activeAccountId === firstGmail.id &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'workspace restore after proton startup',
    );
    workspacePage = await waitForWorkspacePage(electronApp);
    await waitForMailboxTitle(workspacePage, firstGmailLabel);

    await workspacePage.evaluate(() => window.protonCompanion.settings.set('startMinimized', true));
    state = await waitForState(
      electronApp,
      (value) => value.settings?.startMinimized === true,
      'enable start minimized for hidden startup',
    );

    await electronApp.close();
    electronApp = await launchApp(url, userDataDir, {
      PROTON_COMPANION_GMAIL_MOCK_BASE_URL: url.slice(0, -1),
    });

    state = await waitForState(
      electronApp,
      (value) =>
        value.settings?.startMinimized === true &&
        value.workspaceWindowVisible === false &&
        value.visibleManagedWindowCount === 0 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'hidden startup launch',
    );

    await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.showMainWindow());
    state = await waitForState(
      electronApp,
      (value) =>
        value.workspace?.scope === 'unified' &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'single show from hidden startup',
    );

    await electronApp.evaluate(() => globalThis.__PROTON_COMPANION_TEST_API__.showMainWindow());
    state = await waitForState(
      electronApp,
      (value) =>
        value.workspace?.scope === 'unified' &&
        value.workspaceWindowVisible === true &&
        value.visibleManagedWindowCount === 1 &&
        value.visibleAccountWindowCount === 0 &&
        value.visibleCompanionWindowCount === 0,
      'second show remains visible',
    );

    workspacePage = await waitForWorkspacePage(electronApp);
    await waitForMailboxTitle(workspacePage, 'Unified Inbox');
    await workspacePage.waitForFunction(
      () =>
        !(document.querySelector('.ws-message-html') instanceof HTMLIFrameElement) &&
        !(document.querySelector('.ws-message-body') instanceof HTMLElement),
    );
  } finally {
    if (electronApp) {
      await electronApp.close();
    }
    if (originalBundledGmailOAuthConfig === null) {
      await rm(GMAIL_OAUTH_CONFIG_PATH, { force: true });
    } else {
      await writeFile(GMAIL_OAUTH_CONFIG_PATH, originalBundledGmailOAuthConfig, 'utf8');
    }
    await new Promise((resolve) => server.close(resolve));
    await rm(userDataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
