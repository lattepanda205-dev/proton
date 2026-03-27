import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

import type {
  AddGmailAccountInput,
  GmailAccountConfig,
  GmailComposeInput,
  GmailLabel,
  GmailListThreadsResult,
  GmailThread,
  GmailThreadAction,
  GmailThreadMessage,
  GmailThreadMessageAttachment,
  GmailThreadSummary,
} from '../shared/contracts';
import { GMAIL_FULL_ACCESS_SCOPE, GMAIL_OAUTH_SCOPES } from '../shared/constants';
import { resolveGmailOAuthClientConfig } from './gmailOAuthConfig';
import { GmailTokenStore, type GmailStoredToken } from './gmailTokenStore';
import { mapWithConcurrency, readPositiveInteger } from './utils';

type GmailClientOptions = {
  tokenStore: GmailTokenStore;
  openExternal(url: string): Promise<void>;
};

type ResolvedOAuthInput = {
  clientId: string;
  clientSecret?: string;
  label?: string;
};

type OAuthResult = {
  email: string;
  token: GmailStoredToken;
};

type ListThreadsOptions = {
  bypassSummaryCache?: boolean;
};

type GmailUnreadSnapshot = {
  unreadCount: number;
  threads: GmailThreadSummary[];
};

type GmailApiThreadListResponse = {
  threads?: Array<{ id: string; snippet?: string; historyId?: string }>;
  nextPageToken?: string;
  resultSizeEstimate?: number;
};

type GmailApiHeader = {
  name?: string;
  value?: string;
};

type GmailApiMessagePart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailApiHeader[];
  body?: {
    attachmentId?: string;
    size?: number;
    data?: string;
  };
  parts?: GmailApiMessagePart[];
};

type GmailApiMessage = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: GmailApiMessagePart;
  internalDate?: string;
};

type GmailApiThreadResponse = {
  id?: string;
  snippet?: string;
  historyId?: string;
  messages?: GmailApiMessage[];
};

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

const GMAIL_RECONNECT_REQUIRED_MESSAGE =
  'Reconnect this Gmail account to continue. Your Google sign-in session needs to be renewed.';
const GMAIL_PERMANENT_DELETE_RECONNECT_MESSAGE =
  'Reconnect this Gmail account to permanently delete Trash or Spam conversations. Existing connections need updated Gmail permissions.';
const DEFAULT_SUMMARY_CACHE_TTL_MS = 30_000;
const DEFAULT_THREAD_METADATA_CONCURRENCY = 2;
const DEFAULT_UNREAD_SAMPLE_SIZE = 8;

const GMAIL_OAUTH_OPEN_URL = 'proton-mail-companion://open';

function buildGmailOAuthSuccessHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>OBSIDIAN - Terminal Access</title>
    <link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@400;700;900&family=Michroma&family=Share+Tech+Mono&display=swap" rel="stylesheet">
    <style>
        :root {
            --cyan: #00f2ff;
            --cyan-dim: #00a8b3;
            --cyan-glow: rgba(0, 242, 255, 0.6);
            --bg-deep: #00080d;
            --glass: rgba(0, 40, 60, 0.4);
            --border: 1px solid rgba(0, 242, 255, 0.3);
        }

        body, html {
            margin: 0; padding: 0; width: 100%; height: 100%;
            background: var(--bg-deep); color: var(--cyan);
            font-family: 'Orbitron', sans-serif; overflow: hidden;
        }

        /* --- BACKGROUND ATMOSPHERE --- */
        #starfield { position: absolute; width: 100%; height: 100%; z-index: 1; }
        .nebula {
            position: absolute; top: 0; left: 0; width: 100%; height: 100%;
            background: radial-gradient(circle at 50% 50%, #001f33 0%, transparent 70%);
            opacity: 0.5; z-index: 2; pointer-events: none;
        }

        /* Warp Tunnel Lines */
        .streaks-container {
            position: absolute; top: 50%; left: 50%; width: 200vw; height: 200vh;
            transform: translate(-50%, -50%); z-index: 3; pointer-events: none;
        }
        .streak {
            position: absolute; top: 50%; left: 50%; width: 1px; height: 200px;
            background: linear-gradient(to top, transparent, var(--cyan), white, transparent);
            transform-origin: bottom center; animation: warp 2s infinite linear; opacity: 0;
        }
        @keyframes warp {
            0% { transform: rotate(var(--r)) translateY(0) scaleY(0.1); opacity: 0; }
            30% { opacity: 0.4; }
            100% { transform: rotate(var(--r)) translateY(-1000px) scaleY(3); opacity: 0; }
        }

        /* --- SCREEN SCANLINES OVERLAY --- */
        .scanlines {
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: linear-gradient(rgba(18, 16, 16, 0) 50%, rgba(0, 0, 0, 0.25) 50%),
                        linear-gradient(90deg, rgba(255, 0, 0, 0.06), rgba(0, 255, 0, 0.02), rgba(0, 0, 255, 0.06));
            background-size: 100% 4px, 3px 100%; z-index: 100; pointer-events: none;
        }

        /* --- CORNER STATUS DATA --- */
        .corner {
            position: absolute; font-family: 'Share Tech Mono', monospace; font-size: 11px;
            color: var(--cyan-dim); z-index: 10; letter-spacing: 1.5px; opacity: 0.8;
        }
        .top-left { top: 30px; left: 30px; }
        .top-right { top: 30px; right: 30px; text-align: right; }
        .bottom-left { bottom: 30px; left: 30px; font-size: 10px; }
        .bottom-right { bottom: 30px; right: 30px; text-align: right; }

        /* --- HEX GRID FLOOR --- */
        .floor-wrap {
            position: absolute; bottom: -200px; left: -50%; width: 200%; height: 600px;
            perspective: 800px; z-index: 4; mask-image: linear-gradient(to top, black, transparent 80%);
        }
        .floor {
            width: 100%; height: 100%; transform: rotateX(75deg);
            background-image: 
                linear-gradient(30deg, rgba(0, 242, 255, 0.1) 12%, transparent 12.5%, transparent 87%, rgba(0, 242, 255, 0.1) 87.5%, rgba(0, 242, 255, 0.1)),
                linear-gradient(150deg, rgba(0, 242, 255, 0.1) 12%, transparent 12.5%, transparent 87%, rgba(0, 242, 255, 0.1) 87.5%, rgba(0, 242, 255, 0.1)),
                linear-gradient(60deg, rgba(0, 242, 255, 0.2) 25%, transparent 25.5%, transparent 75%, rgba(0, 242, 255, 0.2) 75%, rgba(0, 242, 255, 0.2));
            background-size: 80px 140px; animation: floorMove 20s linear infinite;
        }
        @keyframes floorMove { from { background-position: 0 0; } to { background-position: 0 1400px; } }

        /* --- MAIN UI --- */
        .main-container {
            position: relative; width: 100%; height: 100%; z-index: 50;
            display: flex; flex-direction: column; align-items: center; justify-content: center;
        }

        .title-obsidian {
            font-weight: 900; letter-spacing: 20px; font-size: 1.5rem;
            margin-bottom: 50px; text-shadow: 0 0 15px var(--cyan);
        }

        /* Central Shield & Orbital Rings */
        .hologram-center { position: relative; width: 300px; height: 300px; display: flex; align-items: center; justify-content: center; }
        
        .ring {
            position: absolute; border: 1.5px solid var(--cyan); border-radius: 50%;
            box-shadow: 0 0 15px var(--cyan), inset 0 0 15px var(--cyan); opacity: 0.6;
        }
        .ring-1 { width: 320px; height: 100px; transform: rotateX(75deg) rotateZ(0deg); animation: orb 10s linear infinite; }
        .ring-2 { width: 380px; height: 130px; transform: rotateX(75deg) rotateZ(45deg); animation: orb 15s linear infinite reverse; }
        
        @keyframes orb { from { transform: rotateX(75deg) rotateZ(0deg); } to { transform: rotateX(75deg) rotateZ(360deg); } }

        .shield-glass {
            width: 100px; height: 120px; background: rgba(0, 242, 255, 0.15);
            backdrop-filter: blur(10px); clip-path: polygon(50% 0%, 100% 20%, 100% 80%, 50% 100%, 0% 80%, 0% 20%);
            border: 2px solid var(--cyan); display: flex; align-items: center; justify-content: center;
            box-shadow: 0 0 30px var(--cyan-glow); z-index: 10; animation: hover 3s infinite ease-in-out;
        }
        .checkmark { font-size: 55px; color: white; filter: drop-shadow(0 0 10px var(--cyan)); font-weight: bold; }

        @keyframes hover { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }

        /* Floating Widgets around shield */
        .widget { position: absolute; border: var(--border); background: var(--glass); padding: 5px; font-size: 8px; font-family: 'Share Tech Mono'; }
        .w-top-left { top: 0; left: -100px; width: 80px; height: 60px; }
        .w-mid-right { top: 50px; right: -120px; width: 100px; height: 40px; }

        /* Text Block */
        .access-granted {
            font-family: 'Michroma', sans-serif; font-size: 4.8rem; font-weight: 900; margin: 20px 0 0;
            background: linear-gradient(to bottom, #fff 20%, var(--cyan)); -webkit-background-clip: text; -webkit-text-fill-color: transparent;
            text-shadow: 0 0 20px var(--cyan-glow); letter-spacing: -2px;
        }
        .welcome-msg { letter-spacing: 2px; opacity: 0.7; font-size: 1rem; margin-bottom: 16px; text-align: center; }
        .oauth-status { letter-spacing: 1.5px; opacity: 0.85; font-size: 0.85rem; margin-bottom: 28px; min-height: 20px; font-family: "Share Tech Mono", monospace; }

        /* Status Boxes */
        .panel-row { display: flex; gap: 30px; margin-bottom: 50px; }
        .status-box {
            background: var(--glass); backdrop-filter: blur(5px); border: 1px solid var(--cyan-dim);
            padding: 15px 35px; border-radius: 4px; text-align: left; min-width: 250px;
            clip-path: polygon(0 0, 95% 0, 100% 25%, 100% 100%, 5% 100%, 0 75%);
            transition: 0.3s;
        }
        .status-box:hover { border-color: var(--cyan); background: rgba(0, 242, 255, 0.1); }
        .box-label { font-size: 0.65rem; color: #888; font-family: sans-serif; font-weight: bold; margin-bottom: 5px; }
        .box-val { font-size: 1.1rem; font-weight: bold; color: var(--cyan); text-shadow: 0 0 5px var(--cyan); }

        /* Power On Button */
        .power-btn {
            background: transparent; border: 2.5px solid var(--cyan); border-radius: 50px;
            padding: 14px 70px; color: white; font-family: 'Orbitron'; font-size: 1.8rem;
            cursor: pointer; position: relative; display: flex; align-items: center; gap: 20px;
            transition: 0.4s; overflow: hidden; box-shadow: 0 0 20px var(--cyan-glow);
            text-decoration: none;
        }
        .power-btn::before {
            content: ''; position: absolute; left: -100%; width: 100%; height: 100%;
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent);
            transition: 0.5s;
        }
        .power-btn:hover { background: rgba(0, 242, 255, 0.2); box-shadow: 0 0 40px var(--cyan); }
        .power-btn:hover::before { left: 100%; }
        .p-arrow { font-size: 2.2rem; animation: arrow 1.5s infinite; }
        @keyframes arrow { 0%, 100% { transform: translateX(0); opacity: 0.5; } 50% { transform: translateX(10px); opacity: 1; } }

        .initiating { margin-top: 40px; font-size: 0.75rem; letter-spacing: 5px; opacity: 0.5; }

    </style>
</head>
<body>

    <div class="scanlines"></div>
    <canvas id="starfield"></canvas>
    <div class="nebula"></div>
    <div class="streaks-container" id="streaks"></div>
    
    <div class="floor-wrap"><div class="floor"></div></div>

    <!-- CORNER DATA READOUTS -->
    <div class="corner top-left">SYS_OR_STATUS: OK<br>COORDS: 45.9E.12</div>
    <div class="corner top-right">S1S_OP_STATUS: OK<br>GEOROC: 4L.SC.18<br>UPLINK_STABLE</div>
    <div class="corner bottom-left" id="sys-logs">SYSTEM STATUS OK...<br>SYSTEM STATUS OK...<br>SYSTEM STATUS OK...</div>
    <div class="corner bottom-right">SYS_OP_STATUS: OK<br>COORDS: 45.SQ.12<br>UPLINK_STABLE<br>UPLINK_STABLE</div>

    <div class="main-container">
        <div class="title-obsidian">OBSIDIAN</div>

        <div class="hologram-center">
            <div class="ring ring-1"></div>
            <div class="ring ring-2"></div>
            
            <div class="widget w-top-left"><canvas id="radar" width="70" height="50"></canvas></div>
            <div class="widget w-mid-right" style="padding:10px;">
                <div style="font-size:7px; margin-bottom:5px;">WAVEFORM_ANALYSIS</div>
                <div id="wave-container" style="height:15px; display:flex; align-items:flex-end; gap:2px;"></div>
            </div>

            <div class="shield-glass">
                <span class="checkmark">&#10003;</span>
            </div>
        </div>

        <h1 class="access-granted">Access Granted</h1>
        <p class="welcome-msg">Gmail connected successfully. Your secure workspace is ready.</p>
        <div class="oauth-status" data-open-status>Opening Proton Mail Companion...</div>

        <div class="panel-row">
            <div class="status-box">
                <div class="box-label">ENCRYPTION</div>
                <div class="box-val">AES-256 ACTIVE</div>
            </div>
            <div class="status-box">
                <div class="box-label">PROTOCOL</div>
                <div class="box-val">SECURE_LINK_04</div>
            </div>
        </div>

        <a class="power-btn" data-open-app href="${GMAIL_OAUTH_OPEN_URL}">
            Power-On <span class="p-arrow">&raquo;</span>
        </a>

        <div class="initiating">&bull; INITIATING NEURAL UPLINK &bull;</div>
    </div>

    <script>
        // 1. STARFIELD CANVAS
        const canvas = document.getElementById('starfield');
        const ctx = canvas.getContext('2d');
        let stars = [];

        function initStars() {
            canvas.width = window.innerWidth;
            canvas.height = window.innerHeight;
            stars = [];
            for (let i = 0; i < 200; i++) {
                stars.push({
                    x: Math.random() * canvas.width,
                    y: Math.random() * canvas.height,
                    size: Math.random() * 2,
                    opacity: Math.random(),
                    speed: Math.random() * 0.02
                });
            }
        }

        function drawStars() {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            stars.forEach(s => {
                ctx.fillStyle = 'rgba(255, 255, 255, ' + String(s.opacity) + ')';
                ctx.beginPath();
                ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
                ctx.fill();
                s.opacity += s.speed;
                if (s.opacity > 1 || s.opacity < 0) s.speed = -s.speed;
            });
            requestAnimationFrame(drawStars);
        }
        initStars(); drawStars();
        window.addEventListener('resize', initStars, { passive: true });

        // 2. WARP STREAKS
        const container = document.getElementById('streaks');
        for (let i = 0; i < 60; i++) {
            const streak = document.createElement('div');
            streak.className = 'streak';
            streak.style.setProperty('--r', \`\${Math.random() * 360}deg\`);
            streak.style.animationDelay = \`\${Math.random() * 2}s\`;
            container.appendChild(streak);
        }

        // 3. LOGS ANIMATION
        const logs = document.getElementById('sys-logs');
        setInterval(() => {
            const currentLines = logs.innerHTML.split('<br>');
            currentLines.shift();
            currentLines.push(\`SYSTEM STATUS OK... [\${Math.random().toString(16).substr(2,4).toUpperCase()}]\`);
            logs.innerHTML = currentLines.join('<br>');
        }, 2000);

        // 4. RADAR & WAVEFORM
        const radarCtx = document.getElementById('radar').getContext('2d');
        function drawRadar() {
            radarCtx.clearRect(0,0,70,50);
            radarCtx.strokeStyle = '#00f2ff'; radarCtx.lineWidth = 0.5;
            radarCtx.beginPath(); radarCtx.arc(35, 25, 20, 0, Math.PI*2); radarCtx.stroke();
            const angle = Date.now() / 400;
            radarCtx.beginPath(); radarCtx.moveTo(35, 25);
            radarCtx.lineTo(35 + 20*Math.cos(angle), 25 + 20*Math.sin(angle)); radarCtx.stroke();
            requestAnimationFrame(drawRadar);
        }
        drawRadar();

        const waveBox = document.getElementById('wave-container');
        for(let i=0; i<15; i++) {
            const bar = document.createElement('div');
            bar.style.width = '3px'; bar.style.background = 'var(--cyan)';
            waveBox.appendChild(bar);
        }
        function animateWave() {
            [...waveBox.children].forEach((b, i) => {
                const h = 5 + Math.sin(Date.now()/200 + i) * 10;
                b.style.height = String(h) + 'px';
            });
            requestAnimationFrame(animateWave);
        }
        animateWave();
        // 5. OPEN PROTON MAIL COMPANION
        const appUrl = ${JSON.stringify(GMAIL_OAUTH_OPEN_URL)};
        const status = document.querySelector('[data-open-status]');
        const button = document.querySelector('[data-open-app]');
        let opened = false;

        function setStatus(message) {
            if (status instanceof HTMLElement) {
                status.textContent = message;
            }
        }

        function tryOpen(source) {
            if (source === 'auto' && opened) {
                return;
            }
            opened = true;
            setStatus('Opening Proton Mail Companion...');
            window.location.href = appUrl;
            window.setTimeout(() => {
                setStatus('If the app stays closed, use the Power-On button to retry.');
            }, source === 'auto' ? 1700 : 1200);
        }

        if (button instanceof HTMLAnchorElement) {
            button.addEventListener('click', (event) => {
                event.preventDefault();
                tryOpen('manual');
            });
        }

        window.setTimeout(() => {
            tryOpen('auto');
        }, 980);
    </script>
</body>
</html>`;
}

function base64UrlEncode(value: Buffer | string) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return buffer
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(value: string) {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64');
}

function encodeQueryValue(value: string) {
  return value.replace(/\r?\n/g, ' ').trim();
}

function decodeHtmlEntities(value: string) {
  return value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#')) {
      const rawCodePoint = entity[1]?.toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(rawCodePoint) ? String.fromCodePoint(rawCodePoint) : match;
    }
    return HTML_ENTITY_MAP[entity.toLowerCase()] ?? match;
  });
}

function decodeMimeWord(charset: string, encoding: string, payload: string) {
  let bytes: Buffer;
  if (encoding.toUpperCase() === 'B') {
    bytes = Buffer.from(payload, 'base64');
  } else {
    const normalized = payload.replaceAll('_', ' ');
    const octets: number[] = [];
    for (let index = 0; index < normalized.length; index += 1) {
      const current = normalized[index];
      if (current === '=' && /^[0-9A-Fa-f]{2}$/.test(normalized.slice(index + 1, index + 3))) {
        octets.push(Number.parseInt(normalized.slice(index + 1, index + 3), 16));
        index += 2;
        continue;
      }
      octets.push(current.charCodeAt(0));
    }
    bytes = Buffer.from(octets);
  }

  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    try {
      return bytes.toString('utf8');
    } catch {
      return payload;
    }
  }
}

function decodeHeaderValue(value: string | null) {
  if (!value) {
    return null;
  }
  const joinedEncodedWords = value.replace(/(\?=)\s+(=\?)/g, '$1$2');
  const decoded = joinedEncodedWords.replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g, (_match, charset: string, encoding: string, payload: string) =>
    decodeMimeWord(charset, encoding, payload),
  );
  return decodeHtmlEntities(decoded);
}

function normalizeMailboxText(value: string | null) {
  const decoded = decodeHeaderValue(value);
  if (!decoded) {
    return null;
  }
  return decoded.replace(/\s+/g, ' ').trim() || null;
}

function pickHeader(message: GmailApiMessage, name: string) {
  const headers = message.payload?.headers ?? [];
  const target = name.toLowerCase();
  return normalizeMailboxText(headers.find((header) => String(header.name ?? '').toLowerCase() === target)?.value ?? null);
}

function parseAddressList(value: string | null) {
  if (!value) {
    return [];
  }
  return value
    .split(',')
    .map((entry) => normalizeMailboxText(entry) ?? '')
    .filter(Boolean);
}

function parseDateValue(value: string | null, fallbackInternalDate?: string) {
  const candidates = [value, fallbackInternalDate];
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const parsed = Number.isFinite(Number(candidate)) ? new Date(Number(candidate)) : new Date(candidate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return null;
}

function collectBodyParts(part: GmailApiMessagePart | undefined, bucket: GmailApiMessagePart[] = []) {
  if (!part) {
    return bucket;
  }
  bucket.push(part);
  for (const child of part.parts ?? []) {
    collectBodyParts(child, bucket);
  }
  return bucket;
}

type BodyCandidate = {
  mimeType: 'text/html' | 'text/plain';
  body: string;
  depth: number;
  order: number;
};

function decodePartBody(part: GmailApiMessagePart) {
  if (!part.body?.data) {
    return null;
  }
  try {
    return base64UrlDecode(part.body.data).toString('utf8');
  } catch {
    return null;
  }
}

function pickPartHeader(part: GmailApiMessagePart, name: string) {
  const target = name.toLowerCase();
  return String(part.headers?.find((header) => String(header.name ?? '').toLowerCase() === target)?.value ?? '').trim();
}

function isAttachmentOnlyPart(part: GmailApiMessagePart) {
  const disposition = pickPartHeader(part, 'Content-Disposition');
  if (/\battachment\b/i.test(disposition)) {
    return true;
  }
  return Boolean(part.filename?.trim());
}

function collectBodyCandidates(
  part: GmailApiMessagePart | undefined,
  state: { candidates: BodyCandidate[]; order: number } = { candidates: [], order: 0 },
  depth = 0,
) {
  if (!part) {
    return state.candidates;
  }

  const mimeType = String(part.mimeType ?? '').toLowerCase();
  if (mimeType.startsWith('multipart/')) {
    for (const child of part.parts ?? []) {
      collectBodyCandidates(child, state, depth + 1);
    }
    return state.candidates;
  }

  if (mimeType === 'message/rfc822') {
    if ((part.parts?.length ?? 0) > 0) {
      for (const child of part.parts ?? []) {
        collectBodyCandidates(child, state, depth + 1);
      }
      return state.candidates;
    }

    const embeddedBody = decodePartBody(part)?.trim();
    if (embeddedBody) {
      state.candidates.push({
        mimeType: /<html[\s>]/i.test(embeddedBody) ? 'text/html' : 'text/plain',
        body: embeddedBody,
        depth: depth + 1,
        order: state.order++,
      });
    }
    return state.candidates;
  }

  if ((mimeType === 'text/html' || mimeType === 'text/plain') && !isAttachmentOnlyPart(part)) {
    const body = decodePartBody(part)?.trim();
    if (body) {
      state.candidates.push({
        mimeType,
        body,
        depth,
        order: state.order++,
      });
    }
  }

  if ((part.parts?.length ?? 0) > 0) {
    for (const child of part.parts ?? []) {
      collectBodyCandidates(child, state, depth + 1);
    }
  }

  return state.candidates;
}

function getBodyTypeRank(mimeType: BodyCandidate['mimeType']) {
  return mimeType === 'text/html' ? 1 : 0;
}

function pickBestBody(candidates: BodyCandidate[], mimeType: BodyCandidate['mimeType'], depth?: number) {
  return candidates
    .filter((candidate) => candidate.mimeType === mimeType && (typeof depth !== 'number' || candidate.depth === depth))
    .sort((left, right) => right.order - left.order)[0]?.body ?? null;
}

function pickBestBodyDepth(candidates: BodyCandidate[]) {
  return [...candidates].sort(
    (left, right) =>
      right.depth - left.depth ||
      getBodyTypeRank(right.mimeType) - getBodyTypeRank(left.mimeType) ||
      right.order - left.order,
  )[0]?.depth;
}

function extractBestBodies(message: GmailApiMessage) {
  const candidates = collectBodyCandidates(message.payload);
  const bestDepth = pickBestBodyDepth(candidates);
  return {
    htmlBody: typeof bestDepth === 'number' ? pickBestBody(candidates, 'text/html', bestDepth) : null,
    textBody: typeof bestDepth === 'number' ? pickBestBody(candidates, 'text/plain', bestDepth) : null,
  };
}

function normalizeSnippet(value: string | null | undefined) {
  return normalizeMailboxText(value ?? null) ?? '';
}

function extractAttachments(message: GmailApiMessage): GmailThreadMessageAttachment[] {
  return collectBodyParts(message.payload)
    .filter((part) => Boolean(part.body?.attachmentId) && Boolean(part.filename))
    .map((part) => ({
      attachmentId: part.body?.attachmentId ?? '',
      filename: part.filename ?? 'attachment',
      mimeType: part.mimeType ?? 'application/octet-stream',
      size: Number(part.body?.size ?? 0),
    }));
}

function toThreadMessage(message: GmailApiMessage): GmailThreadMessage {
  const { htmlBody, textBody } = extractBestBodies(message);
  return {
    id: message.id ?? '',
    threadId: message.threadId ?? '',
    from: pickHeader(message, 'From') ?? '',
    to: parseAddressList(pickHeader(message, 'To')),
    cc: parseAddressList(pickHeader(message, 'Cc')),
    bcc: parseAddressList(pickHeader(message, 'Bcc')),
    subject: pickHeader(message, 'Subject') ?? '(No subject)',
    date: parseDateValue(pickHeader(message, 'Date'), message.internalDate),
    snippet: normalizeSnippet(message.snippet),
    htmlBody,
    textBody,
    attachments: extractAttachments(message),
    unread: (message.labelIds ?? []).includes('UNREAD'),
    starred: (message.labelIds ?? []).includes('STARRED'),
    messageIdHeader: pickHeader(message, 'Message-Id'),
    references: parseAddressList(pickHeader(message, 'References')),
  };
}

function toThreadSummary(thread: GmailApiThreadResponse): GmailThreadSummary {
  const normalizedMessages = (thread.messages ?? []).map(toThreadMessage);
  let newestByDate: GmailThreadMessage | null = null;
  let newestTime = 0;
  for (const message of normalizedMessages) {
    if (!message.date) {
      continue;
    }
    const time = new Date(message.date).getTime();
    if (Number.isNaN(time)) {
      continue;
    }
    if (!newestByDate || time >= newestTime) {
      newestByDate = message;
      newestTime = time;
    }
  }
  const fallbackMessage = normalizedMessages[normalizedMessages.length - 1] ?? null;
  const summaryMessage = newestByDate ?? fallbackMessage;
  const labelIds = [...new Set((thread.messages ?? []).flatMap((message) => message.labelIds ?? []))];
  return {
    id: thread.id ?? '',
    subject: summaryMessage?.subject ?? '(No subject)',
    sender: summaryMessage?.from ?? 'Unknown sender',
    snippet: normalizeSnippet(thread.snippet) || summaryMessage?.snippet || '',
    unread: labelIds.includes('UNREAD'),
    starred: labelIds.includes('STARRED'),
    date: summaryMessage?.date ?? null,
    labelIds,
    messageCount: normalizedMessages.length,
  };
}

function toThread(thread: GmailApiThreadResponse): GmailThread {
  const messages = (thread.messages ?? []).map(toThreadMessage);
  const lastMessage = messages[messages.length - 1] ?? null;
  const labelIds = [...new Set((thread.messages ?? []).flatMap((message) => message.labelIds ?? []))];
  return {
    id: thread.id ?? '',
    subject: lastMessage?.subject ?? '(No subject)',
    snippet: normalizeSnippet(thread.snippet) || lastMessage?.snippet || '',
    unread: labelIds.includes('UNREAD'),
    starred: labelIds.includes('STARRED'),
    labelIds,
    messages,
  };
}

export class GmailReconnectRequiredError extends Error {
  readonly code = 'gmail_reconnect_required';

  constructor(message: string) {
    super(message);
    this.name = 'GmailReconnectRequiredError';
  }
}

function buildMimeMessage(input: GmailComposeInput) {
  const headers: string[] = [
    'MIME-Version: 1.0',
    `To: ${input.to.join(', ')}`,
    `Subject: ${encodeQueryValue(input.subject || '(No subject)')}`,
  ];

  if (input.cc?.length) {
    headers.push(`Cc: ${input.cc.join(', ')}`);
  }
  if (input.bcc?.length) {
    headers.push(`Bcc: ${input.bcc.join(', ')}`);
  }
  if (input.inReplyTo) {
    headers.push(`In-Reply-To: ${input.inReplyTo}`);
  }
  if (input.references?.length) {
    headers.push(`References: ${input.references.join(' ')}`);
  }

  const textBody = input.textBody ?? '';
  const htmlBody = input.htmlBody ?? '';
  const attachments = input.attachments ?? [];

  if (attachments.length === 0 && !htmlBody) {
    return `${headers.join('\r\n')}\r\nContent-Type: text/plain; charset="UTF-8"\r\n\r\n${textBody}`;
  }

  const alternativeBoundary = `alt-${randomUUID()}`;
  const alternativeParts = [
    `--${alternativeBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    textBody,
  ];
  if (htmlBody) {
    alternativeParts.push(
      `--${alternativeBoundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      '',
      htmlBody,
    );
  }
  alternativeParts.push(`--${alternativeBoundary}--`, '');

  if (attachments.length === 0) {
    return [
      headers.join('\r\n'),
      `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
      '',
      alternativeParts.join('\r\n'),
    ].join('\r\n');
  }

  const mixedBoundary = `mix-${randomUUID()}`;
  const attachmentParts = attachments.flatMap((attachment) => [
    `--${mixedBoundary}`,
    `Content-Type: ${attachment.mimeType}; name="${attachment.name}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${attachment.name}"`,
    '',
    attachment.dataBase64.replace(/(.{76})/g, '$1\r\n'),
    '',
  ]);

  return [
    headers.join('\r\n'),
    `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
    '',
    `--${mixedBoundary}`,
    `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
    '',
    alternativeParts.join('\r\n'),
    ...attachmentParts,
    `--${mixedBoundary}--`,
    '',
  ].join('\r\n');
}

export class GmailClient {
  private readonly tokenStore: GmailTokenStore;

  private readonly openExternal: GmailClientOptions['openExternal'];

  private readonly mockBaseUrl = process.env.PROTON_COMPANION_GMAIL_MOCK_BASE_URL?.trim() || null;

  private readonly authBaseUrl = process.env.PROTON_COMPANION_GMAIL_AUTH_BASE_URL?.trim() || 'https://accounts.google.com/o/oauth2/v2/auth';

  private readonly tokenUrl = process.env.PROTON_COMPANION_GMAIL_TOKEN_URL?.trim() || 'https://oauth2.googleapis.com/token';

  private readonly apiBaseUrl =
    process.env.PROTON_COMPANION_GMAIL_API_BASE_URL?.trim() ||
    (this.mockBaseUrl ? `${this.mockBaseUrl}/gmail/v1` : 'https://gmail.googleapis.com/gmail/v1');

  private readonly summaryCacheTtlMs = readPositiveInteger(
    process.env.PROTON_COMPANION_GMAIL_SUMMARY_CACHE_TTL_MS,
    DEFAULT_SUMMARY_CACHE_TTL_MS,
  );

  private readonly threadMetadataConcurrency = readPositiveInteger(
    process.env.PROTON_COMPANION_GMAIL_THREAD_METADATA_CONCURRENCY,
    DEFAULT_THREAD_METADATA_CONCURRENCY,
  );

  private readonly unreadSampleSize = readPositiveInteger(
    process.env.PROTON_COMPANION_GMAIL_UNREAD_SAMPLE_SIZE,
    DEFAULT_UNREAD_SAMPLE_SIZE,
  );

  private readonly threadSummaryCache = new Map<
    string,
    Map<string, { summary: GmailThreadSummary; cachedAt: number }>
  >();

  constructor(options: GmailClientOptions) {
    this.tokenStore = options.tokenStore;
    this.openExternal = options.openExternal;
  }

  resolveOAuthInput(input: AddGmailAccountInput): ResolvedOAuthInput {
    const resolvedConfig = resolveGmailOAuthClientConfig();
    if (!resolvedConfig) {
      throw new Error('Google sign-in is not configured for this app build. The installer needs a bundled Google OAuth desktop client.');
    }

    return {
      clientId: resolvedConfig.clientId,
      clientSecret: resolvedConfig.clientSecret,
      label: input.label?.trim() || undefined,
    };
  }

  async authorize(input: AddGmailAccountInput): Promise<OAuthResult> {
    this.tokenStore.ensureAvailable();
    const resolved = this.resolveOAuthInput(input);
    if (this.mockBaseUrl) {
      const response = await fetch(`${this.mockBaseUrl}/oauth/mock-link`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify(resolved),
      });
      if (!response.ok) {
        throw new Error(`Mock Gmail OAuth failed (${response.status}).`);
      }
      const payload = (await response.json()) as {
        email: string;
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        scope?: string[];
      };
      return {
        email: payload.email,
        token: {
          clientId: resolved.clientId,
          clientSecret: resolved.clientSecret,
          accessToken: payload.accessToken,
          refreshToken: payload.refreshToken,
          expiresAt: Date.now() + Math.max(300, Number(payload.expiresIn ?? 3600)) * 1000,
          email: payload.email,
          scope: payload.scope ?? [...GMAIL_OAUTH_SCOPES],
        },
      };
    }

    const codeVerifier = base64UrlEncode(randomBytes(48));
    const codeChallenge = base64UrlEncode(createHash('sha256').update(codeVerifier).digest());
    const state = randomUUID();
    const redirect = await this.waitForAuthorizationCode(resolved, codeVerifier, codeChallenge, state);
    return redirect;
  }

  private async waitForAuthorizationCode(
    input: ResolvedOAuthInput,
    codeVerifier: string,
    codeChallenge: string,
    state: string,
  ): Promise<OAuthResult> {
    const timeoutMs = 180_000;

    return new Promise<OAuthResult>((resolve, reject) => {
      const server = createServer(async (request, response) => {
        const requestUrl = new URL(request.url ?? '/', 'http://127.0.0.1');
        if (requestUrl.pathname !== '/oauth/callback') {
          response.writeHead(404).end('Not found');
          return;
        }

        const returnedState = requestUrl.searchParams.get('state');
        const error = requestUrl.searchParams.get('error');
        const code = requestUrl.searchParams.get('code');

        if (error || returnedState !== state || !code) {
          response.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
          response.end('<h1>Gmail connection failed</h1><p>You can close this window.</p>');
          cleanup();
          reject(new Error(error ? `Google authorization failed: ${error}` : 'Invalid Gmail OAuth callback.'));
          return;
        }

        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(buildGmailOAuthSuccessHtml());

        try {
          const tokenResponse = await this.exchangeAuthorizationCode({
            clientId: input.clientId,
            clientSecret: input.clientSecret,
            code,
            codeVerifier,
            redirectUri: `http://127.0.0.1:${String(address.port)}/oauth/callback`,
          });
          const profile = await this.fetchJson<{ emailAddress: string }>(
            'GET',
            '/users/me/profile',
            undefined,
            tokenResponse.accessToken,
          );
          cleanup();
          resolve({
            email: profile.emailAddress,
            token: {
              clientId: input.clientId,
              clientSecret: input.clientSecret,
              accessToken: tokenResponse.accessToken,
              refreshToken: tokenResponse.refreshToken,
              expiresAt: Date.now() + tokenResponse.expiresIn * 1000,
              email: profile.emailAddress,
              scope: tokenResponse.scope,
            },
          });
        } catch (error) {
          cleanup();
          reject(error);
        }
      });

      const cleanup = () => {
        clearTimeout(timer);
        server.close();
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Timed out waiting for Gmail authorization in the browser.'));
      }, timeoutMs);

      server.listen(0, '127.0.0.1', async () => {
        try {
          const bound = server.address();
          if (!bound || typeof bound === 'string') {
            throw new Error('Failed to start the Gmail OAuth callback listener.');
          }

          Object.assign(address, bound);
          const redirectUri = `http://127.0.0.1:${String(bound.port)}/oauth/callback`;
          const authUrl = new URL(this.authBaseUrl);
          authUrl.searchParams.set('client_id', input.clientId);
          authUrl.searchParams.set('redirect_uri', redirectUri);
          authUrl.searchParams.set('response_type', 'code');
          authUrl.searchParams.set('scope', GMAIL_OAUTH_SCOPES.join(' '));
          authUrl.searchParams.set('access_type', 'offline');
          authUrl.searchParams.set('prompt', 'select_account consent');
          authUrl.searchParams.set('state', state);
          authUrl.searchParams.set('code_challenge', codeChallenge);
          authUrl.searchParams.set('code_challenge_method', 'S256');
          try {
            await this.openExternal(authUrl.toString());
          } catch {
            throw new Error('Failed to open Google sign-in in the default browser.');
          }
        } catch (error) {
          cleanup();
          reject(error);
        }
      });

      const address = { port: 0 };
    });
  }

  private async exchangeAuthorizationCode(input: {
    clientId: string;
    clientSecret?: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }) {
    const body = new URLSearchParams({
      client_id: input.clientId,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: input.redirectUri,
    });
    if (input.clientSecret) {
      body.set('client_secret', input.clientSecret);
    }

    const response = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!response.ok) {
      throw new Error(`Google token exchange failed (${response.status}). Check the configured OAuth client and try again.`);
    }

    const payload = (await response.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    if (!payload.access_token || !payload.refresh_token) {
      throw new Error('Google token exchange did not return a refresh token.');
    }

    return {
      accessToken: payload.access_token,
      refreshToken: payload.refresh_token,
      expiresIn: Number(payload.expires_in ?? 3600),
      scope: String(payload.scope ?? '').split(/\s+/).filter(Boolean),
    };
  }

  private async refreshAccessToken(account: GmailAccountConfig) {
    const token = this.tokenStore.get(account.tokenKey);
    if (!token) {
      throw new GmailReconnectRequiredError(GMAIL_RECONNECT_REQUIRED_MESSAGE);
    }

    if (Date.now() < token.expiresAt - 60_000) {
      return token;
    }

    const body = new URLSearchParams({
      client_id: token.clientId,
      refresh_token: token.refreshToken,
      grant_type: 'refresh_token',
    });
    if (token.clientSecret) {
      body.set('client_secret', token.clientSecret);
    }

    const response = await fetch(this.tokenUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!response.ok) {
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new GmailReconnectRequiredError(GMAIL_RECONNECT_REQUIRED_MESSAGE);
      }
      throw new Error(`Google token refresh failed (${response.status}).`);
    }

    const payload = (await response.json()) as {
      access_token: string;
      expires_in?: number;
      scope?: string;
    };
    token.accessToken = payload.access_token;
    token.expiresAt = Date.now() + Number(payload.expires_in ?? 3600) * 1000;
    token.scope = String(payload.scope ?? token.scope.join(' ')).split(/\s+/).filter(Boolean);
    this.tokenStore.set(account.tokenKey, token);
    return token;
  }

  saveToken(account: GmailAccountConfig, token: GmailStoredToken) {
    this.tokenStore.set(account.tokenKey, token);
  }

  deleteToken(account: GmailAccountConfig) {
    this.tokenStore.delete(account.tokenKey);
  }

  getStoredEmail(account: GmailAccountConfig) {
    return this.tokenStore.get(account.tokenKey)?.email ?? account.email;
  }

  requiresReconnectForPermanentDelete(account: GmailAccountConfig) {
    return !this.hasPermanentDeleteScope(account);
  }

  private getStoredToken(account: GmailAccountConfig) {
    return this.tokenStore.get(account.tokenKey);
  }

  private hasPermanentDeleteScope(account: GmailAccountConfig) {
    const token = this.getStoredToken(account);
    return Boolean(token?.scope?.includes(GMAIL_FULL_ACCESS_SCOPE));
  }

  private isInsufficientScopeError(error: unknown) {
    const message = String(error ?? '');
    return /ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes|insufficient permission/i.test(message);
  }

  private async withAccessToken(account: GmailAccountConfig) {
    const token = await this.refreshAccessToken(account);
    return token.accessToken;
  }

  private async fetchJson<T>(
    method: string,
    path: string,
    body: unknown | undefined,
    accessToken: string,
    params?: Record<string, string | null | undefined>,
  ): Promise<T> {
    const url = new URL(`${this.apiBaseUrl}${path}`);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (typeof value === 'string' && value.length > 0) {
        url.searchParams.set(key, value);
      }
    }

    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`Gmail API request failed (${response.status}): ${errorText || response.statusText}`);
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  private isRateLimitError(error: unknown) {
    const message = String(error ?? '');
    const hasStatus = /Gmail API request failed \((429|403)\)/i.test(message);
    const hasReason =
      /rateLimitExceeded|userRateLimitExceeded|RESOURCE_EXHAUSTED|Too many concurrent requests/i.test(message);
    return (hasStatus && hasReason) || /RESOURCE_EXHAUSTED|rateLimitExceeded|Too many concurrent requests/i.test(message);
  }

  private async delay(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async retryWithBackoff<T>(
    action: () => Promise<T>,
    options: { retries?: number; baseDelayMs?: number; maxDelayMs?: number } = {},
  ): Promise<T> {
    const retries = options.retries ?? 4;
    const baseDelayMs = options.baseDelayMs ?? 450;
    const maxDelayMs = options.maxDelayMs ?? 5_000;
    let attempt = 0;
    while (true) {
      try {
        return await action();
      } catch (error) {
        if (!this.isRateLimitError(error) || attempt >= retries) {
          throw error;
        }
        const jitter = Math.floor(Math.random() * 120);
        const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt) + jitter;
        attempt += 1;
        await this.delay(delayMs);
      }
    }
  }

  private getAccountSummaryCache(accountId: string, create = false) {
    const existing = this.threadSummaryCache.get(accountId);
    if (existing || !create) {
      return existing ?? null;
    }
    const next = new Map<string, { summary: GmailThreadSummary; cachedAt: number }>();
    this.threadSummaryCache.set(accountId, next);
    return next;
  }

  private pruneAccountSummaryCache(accountId: string) {
    const cache = this.getAccountSummaryCache(accountId);
    if (!cache) {
      return;
    }
    const now = Date.now();
    for (const [threadId, entry] of cache.entries()) {
      if (now - entry.cachedAt >= this.summaryCacheTtlMs) {
        cache.delete(threadId);
      }
    }
    if (cache.size === 0) {
      this.threadSummaryCache.delete(accountId);
    }
  }

  private getCachedThreadSummary(accountId: string, threadId: string) {
    this.pruneAccountSummaryCache(accountId);
    const cache = this.getAccountSummaryCache(accountId);
    if (!cache) {
      return null;
    }
    const entry = cache.get(threadId);
    if (!entry) {
      return null;
    }
    return entry.summary;
  }

  private cacheThreadSummary(accountId: string, summary: GmailThreadSummary) {
    const cache = this.getAccountSummaryCache(accountId, true);
    if (!cache) {
      return;
    }
    cache.set(summary.id, {
      summary,
      cachedAt: Date.now(),
    });
  }

  invalidateThreadSummaryCache(accountId?: string) {
    if (accountId) {
      this.threadSummaryCache.delete(accountId);
      return;
    }
    this.threadSummaryCache.clear();
  }

  async listLabels(account: GmailAccountConfig): Promise<GmailLabel[]> {
    const accessToken = await this.withAccessToken(account);
    const response = await this.retryWithBackoff(() =>
      this.fetchJson<{ labels?: Array<Record<string, unknown>> }>('GET', '/users/me/labels', undefined, accessToken),
    );
    return (response.labels ?? []).map((label) => ({
      id: String(label.id ?? ''),
      name: String(label.name ?? ''),
      system: String(label.type ?? '') === 'system',
      unreadThreads: Number(label.threadsUnread ?? 0),
      totalThreads: Number(label.threadsTotal ?? 0),
    }));
  }

  private async getThreadMetadata(account: GmailAccountConfig, threadId: string) {
    const accessToken = await this.withAccessToken(account);
    return this.getThreadMetadataWithToken(accessToken, threadId);
  }

  private async getThreadMetadataWithToken(accessToken: string, threadId: string) {
    return this.fetchJson<GmailApiThreadResponse>(
      'GET',
      `/users/me/threads/${encodeURIComponent(threadId)}`,
      undefined,
      accessToken,
      {
        format: 'metadata',
        fields: 'id,snippet,messages(id,labelIds,internalDate,snippet,payload/headers)',
      },
    );
  }

  async listThreads(
    account: GmailAccountConfig,
    query?: string,
    pageToken?: string | null,
    maxResults = 100,
    options: ListThreadsOptions = {},
  ): Promise<GmailListThreadsResult> {
    const accessToken = await this.withAccessToken(account);
    const response = await this.retryWithBackoff(() =>
      this.fetchJson<GmailApiThreadListResponse>('GET', '/users/me/threads', undefined, accessToken, {
        maxResults: String(Math.max(1, Math.min(500, Math.floor(maxResults)))),
        q: query ?? 'label:inbox',
        pageToken: pageToken ?? null,
      }),
    );

    const threadRefs = (response.threads ?? []).filter((thread) => Boolean(thread.id));
    const cachedThreads: Array<GmailThreadSummary | null> = new Array(threadRefs.length).fill(null);
    const cacheBypass = options.bypassSummaryCache === true;
    const threadsToFetch: Array<{ id: string; index: number }> = [];

    for (let index = 0; index < threadRefs.length; index += 1) {
      const threadRef = threadRefs[index];
      if (!cacheBypass) {
        const cached = this.getCachedThreadSummary(account.id, threadRef.id);
        if (cached) {
          cachedThreads[index] = cached;
          continue;
        }
      }
      threadsToFetch.push({ id: threadRef.id, index });
    }

    if (threadsToFetch.length > 0) {
      const fetched = await mapWithConcurrency(
        threadsToFetch,
        Math.max(1, Math.min(this.threadMetadataConcurrency, threadsToFetch.length)),
        async (thread) => {
          const metadata = await this.retryWithBackoff(() => this.getThreadMetadataWithToken(accessToken, thread.id));
          const summary = toThreadSummary(metadata);
          return {
            index: thread.index,
            summary,
          };
        },
      );
      for (const result of fetched) {
        cachedThreads[result.index] = result.summary;
        this.cacheThreadSummary(account.id, result.summary);
      }
    }

    const threads = cachedThreads.filter((thread): thread is GmailThreadSummary => Boolean(thread));
    return {
      threads,
      nextPageToken: response.nextPageToken ?? null,
    };
  }

  private async listThreadIds(account: GmailAccountConfig, query: string, pageToken?: string | null) {
    const accessToken = await this.withAccessToken(account);
    const response = await this.retryWithBackoff(() =>
      this.fetchJson<GmailApiThreadListResponse>('GET', '/users/me/threads', undefined, accessToken, {
        maxResults: '500',
        q: query,
        pageToken: pageToken ?? null,
      }),
    );
    return {
      threadIds: (response.threads ?? []).map((thread) => thread.id).filter(Boolean),
      nextPageToken: response.nextPageToken ?? null,
    };
  }

  private async emptyFolder(account: GmailAccountConfig, query: string) {
    if (!this.hasPermanentDeleteScope(account)) {
      throw new GmailReconnectRequiredError(GMAIL_PERMANENT_DELETE_RECONNECT_MESSAGE);
    }
    let pageToken: string | null = null;
    let deleted = 0;
    do {
      const page = await this.listThreadIds(account, query, pageToken);
      pageToken = page.nextPageToken;
      for (const threadId of page.threadIds) {
        try {
          await this.fetchJson('DELETE', `/users/me/threads/${encodeURIComponent(threadId)}`, undefined, await this.withAccessToken(account));
          this.getAccountSummaryCache(account.id)?.delete(threadId);
          deleted += 1;
        } catch (error) {
          if (this.isInsufficientScopeError(error)) {
            throw new GmailReconnectRequiredError(GMAIL_PERMANENT_DELETE_RECONNECT_MESSAGE);
          }
          throw error;
        }
      }
    } while (pageToken);
    return deleted;
  }

  async emptyTrash(account: GmailAccountConfig) {
    return this.emptyFolder(account, 'label:trash');
  }

  async emptySpam(account: GmailAccountConfig) {
    return this.emptyFolder(account, 'label:spam');
  }

  async getThread(account: GmailAccountConfig, threadId: string): Promise<GmailThread> {
    const accessToken = await this.withAccessToken(account);
    const response = await this.fetchJson<GmailApiThreadResponse>(
      'GET',
      `/users/me/threads/${encodeURIComponent(threadId)}`,
      undefined,
      accessToken,
      {
        format: 'full',
      },
    );
    const summary = toThreadSummary(response);
    this.cacheThreadSummary(account.id, summary);
    return toThread(response);
  }

  async modifyThread(account: GmailAccountConfig, threadId: string, action: GmailThreadAction) {
    const accessToken = await this.withAccessToken(account);
    if (action === 'trash') {
      await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/trash`, {}, accessToken);
      return this.getThread(account, threadId);
    }
    if (action === 'untrash') {
      await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/untrash`, {}, accessToken);
      return this.getThread(account, threadId);
    }
    if (action === 'spam') {
      const payload = { addLabelIds: ['SPAM'], removeLabelIds: ['INBOX'] };
      await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/modify`, payload, accessToken);
      return this.getThread(account, threadId);
    }
    if (action === 'move-inbox') {
      try {
        await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/untrash`, {}, accessToken);
      } catch {
        // Ignore untrash failures for threads not in Trash.
      }
      const payload = { addLabelIds: ['INBOX'], removeLabelIds: ['SPAM'] };
      await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/modify`, payload, accessToken);
      return this.getThread(account, threadId);
    }
    if (action === 'delete') {
      if (!this.hasPermanentDeleteScope(account)) {
        throw new GmailReconnectRequiredError(GMAIL_PERMANENT_DELETE_RECONNECT_MESSAGE);
      }
      const snapshot = await this.getThread(account, threadId);
      try {
        await this.fetchJson('DELETE', `/users/me/threads/${encodeURIComponent(threadId)}`, undefined, accessToken);
        this.getAccountSummaryCache(account.id)?.delete(threadId);
      } catch (error) {
        if (this.isInsufficientScopeError(error)) {
          throw new GmailReconnectRequiredError(GMAIL_PERMANENT_DELETE_RECONNECT_MESSAGE);
        }
        throw error;
      }
      return snapshot;
    }

    const payload =
      action === 'read'
        ? { addLabelIds: [], removeLabelIds: ['UNREAD'] }
        : action === 'unread'
          ? { addLabelIds: ['UNREAD'], removeLabelIds: [] }
          : action === 'star'
            ? { addLabelIds: ['STARRED'], removeLabelIds: [] }
            : action === 'unstar'
              ? { addLabelIds: [], removeLabelIds: ['STARRED'] }
              : { addLabelIds: [], removeLabelIds: ['INBOX'] };

    await this.fetchJson('POST', `/users/me/threads/${encodeURIComponent(threadId)}/modify`, payload, accessToken);
    return this.getThread(account, threadId);
  }

  private async saveRawDraft(account: GmailAccountConfig, raw: string, threadId?: string, draftId?: string) {
    const accessToken = await this.withAccessToken(account);
    const payload = {
      message: {
        raw: base64UrlEncode(raw),
        ...(threadId ? { threadId } : {}),
      },
    };
    if (draftId) {
      const response = await this.fetchJson<{ id?: string; message?: { threadId?: string } }>(
        'PUT',
        `/users/me/drafts/${encodeURIComponent(draftId)}`,
        payload,
        accessToken,
      );
      return {
        draftId: response.id ?? null,
        threadId: response.message?.threadId ?? threadId ?? null,
      };
    }

    const response = await this.fetchJson<{ id?: string; message?: { threadId?: string } }>(
      'POST',
      '/users/me/drafts',
      payload,
      accessToken,
    );
    return {
      draftId: response.id ?? null,
      threadId: response.message?.threadId ?? threadId ?? null,
    };
  }

  async saveDraft(account: GmailAccountConfig, input: GmailComposeInput) {
    return this.saveRawDraft(account, buildMimeMessage(input), input.threadId, input.draftId);
  }

  async sendMessage(account: GmailAccountConfig, input: GmailComposeInput) {
    const accessToken = await this.withAccessToken(account);
    const response = await this.fetchJson<{ id?: string; threadId?: string }>(
      'POST',
      '/users/me/messages/send',
      {
        raw: base64UrlEncode(buildMimeMessage(input)),
        ...(input.threadId ? { threadId: input.threadId } : {}),
      },
      accessToken,
    );
    return {
      messageId: response.id ?? null,
      threadId: response.threadId ?? input.threadId ?? null,
    };
  }

  async getAttachmentContent(account: GmailAccountConfig, messageId: string, attachmentId: string) {
    const accessToken = await this.withAccessToken(account);
    const response = await this.fetchJson<{ data?: string }>(
      'GET',
      `/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
      undefined,
      accessToken,
    );
    return base64UrlDecode(response.data ?? '');
  }

  async getUnreadSnapshot(account: GmailAccountConfig): Promise<GmailUnreadSnapshot> {
    const sampleSize = Math.max(1, Math.min(this.unreadSampleSize, 25));
    const [labels, unreadSample] = await Promise.all([
      this.listLabels(account),
      this.listThreads(account, 'label:inbox is:unread', undefined, sampleSize, {
        bypassSummaryCache: true,
      }),
    ]);
    const inboxLabel =
      labels.find((label) => label.id.toUpperCase() === 'INBOX') ??
      labels.find((label) => label.name.trim().toUpperCase() === 'INBOX') ??
      null;
    const sampleUnread = unreadSample.threads.filter((thread) => thread.unread).length;
    const labelUnread = Number.isFinite(inboxLabel?.unreadThreads)
      ? Number(inboxLabel?.unreadThreads)
      : -1;
    const computedUnread = Math.max(labelUnread, sampleUnread);
    return {
      unreadCount: Math.max(0, computedUnread),
      threads: unreadSample.threads.filter((thread) => thread.unread),
    };
  }

  async getUnreadSummaries(account: GmailAccountConfig) {
    const snapshot = await this.getUnreadSnapshot(account);
    return {
      threads: snapshot.threads,
      nextPageToken: null,
    };
  }
}
