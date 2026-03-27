import './notification.css';

import type { NotificationPopupState } from '../shared/contracts';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('Notification root element is missing.');
}
const appRoot = app;

function escapeHtml(value: string) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getProviderLabel(provider: NotificationPopupState['provider']) {
  switch (provider) {
    case 'gmail':
      return 'Gmail';
    case 'proton':
      return 'Proton Mail';
    default:
      return 'Mail';
  }
}

function getSenderLabel(value: string) {
  const trimmed = value.trim();
  const mailboxMatch = /^(?:"?([^"<]+?)"?\s*)?<([^>]+)>$/.exec(trimmed);
  if (mailboxMatch) {
    return mailboxMatch[1]?.trim() || mailboxMatch[2].trim();
  }
  return trimmed || 'Mail';
}

function renderActionButton(action: NotificationPopupState['actions'][number]) {
  const toneClass =
    action.tone === 'primary'
      ? 'nt-btn-primary'
      : action.tone === 'danger'
        ? 'nt-btn-danger'
        : 'nt-btn-default';
  return `<button class="nt-btn ${toneClass}" data-action="${escapeHtml(action.id)}">${escapeHtml(action.title)}</button>`;
}

function getActionLayout(payload: NotificationPopupState) {
  const [primaryAction] = payload.actions;
  const secondaryAction =
    payload.actions.find((action) => action.id !== primaryAction?.id) ??
    ({
      id: 'dismiss',
      title: payload.itemCount > 1 ? 'Dismiss All' : 'Dismiss',
      tone: 'default',
    } satisfies NotificationPopupState['actions'][number]);

  return {
    primaryAction:
      primaryAction ??
      ({
        id: 'open',
        title: 'Open',
        tone: 'primary',
      } satisfies NotificationPopupState['actions'][number]),
    secondaryAction,
  };
}

function formatPopupTime() {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date());
  } catch {
    return 'Now';
  }
}

function renderNotification(payload: NotificationPopupState) {
  const providerLabel = getProviderLabel(payload.provider);
  const { primaryAction, secondaryAction } = getActionLayout(payload);
  const popupTime = formatPopupTime();
  const headerMeta =
    payload.moreCount > 0
      ? `${payload.itemCount} new messages`
      : payload.footer || `${providerLabel} inbox update`;
  const detailPrimary = payload.sender || payload.footer || `${providerLabel} message`;
  const detailSecondary = payload.footer || `${providerLabel} inbox update`;

  appRoot.innerHTML = `
    <section class="nt-card" data-testid="notification-popup" data-provider="${escapeHtml(payload.provider)}">
      <div class="nt-ring" aria-hidden="true"></div>
      <div class="nt-glow nt-glow-a" aria-hidden="true"></div>
      <div class="nt-glow nt-glow-b" aria-hidden="true"></div>

      <header class="nt-head">
        <div class="nt-icon">
          <img src="${escapeHtml(payload.iconUrl)}" alt="${escapeHtml(providerLabel)}" />
        </div>
        <div class="nt-head-copy">
          <div class="nt-lockup">
            <span class="nt-sender">${escapeHtml(getSenderLabel(payload.sender))}</span>
            <span class="nt-time">${escapeHtml(popupTime)}</span>
            <span class="nt-provider-badge">
              <span class="nt-provider-dot"></span>
              <span>${escapeHtml(providerLabel)}</span>
            </span>
          </div>
          <div class="nt-meta">${escapeHtml(headerMeta)}</div>
        </div>
        <button class="nt-close" data-action="dismiss" aria-label="Dismiss notification">&times;</button>
      </header>

      <div class="nt-content" data-action="open" data-role="surface">
        <h1 class="nt-subject">${escapeHtml(payload.title)}</h1>
        <p class="nt-snippet">${escapeHtml(payload.snippet || payload.subject)}</p>
        <div class="nt-content-details">
          <p class="nt-content-detail nt-content-detail-primary">${escapeHtml(detailPrimary)}</p>
          <p class="nt-content-detail">${escapeHtml(detailSecondary)}</p>
        </div>
      </div>

      <div class="nt-actions">
        ${renderActionButton(primaryAction)}
        ${renderActionButton(secondaryAction)}
      </div>
    </section>
  `;
}

async function dismissNotification() {
  await window.protonCompanion.notification.dismiss();
}

let activeNotificationAudio: HTMLAudioElement | null = null;

async function playNotificationSound(soundUrl: string) {
  try {
    if (!soundUrl) {
      return;
    }
    if (activeNotificationAudio) {
      activeNotificationAudio.pause();
      activeNotificationAudio.currentTime = 0;
    }
    const audio = new Audio(soundUrl);
    audio.preload = 'auto';
    audio.volume = 1;
    activeNotificationAudio = audio;
    audio.addEventListener(
      'ended',
      () => {
        if (activeNotificationAudio === audio) {
          activeNotificationAudio = null;
        }
      },
      { once: true },
    );
    audio.addEventListener(
      'error',
      () => {
        if (activeNotificationAudio === audio) {
          activeNotificationAudio = null;
        }
      },
      { once: true },
    );
    await audio.play();
  } catch {
    activeNotificationAudio = null;
  }
}

async function handleAction(actionId: string) {
  if (!actionId) {
    return;
  }
  if (actionId === 'dismiss') {
    await dismissNotification();
    return;
  }
  await window.protonCompanion.notification.act(actionId);
}

async function applyThemeFromSettings() {
  try {
    const settings = await window.protonCompanion.settings.get();
    const theme = settings?.theme ?? 'aurora';
    document.documentElement.setAttribute('data-theme', theme);
  } catch {
    document.documentElement.setAttribute('data-theme', 'aurora');
  }
}

async function bootstrap() {
  await applyThemeFromSettings();
  const payload = await window.protonCompanion.notification.getCurrent();
  if (!payload) {
    document.body.innerHTML = '';
    return;
  }

  document.title = payload.title;
  renderNotification(payload);

  if (!payload.silent) {
    void playNotificationSound(payload.soundUrl);
  }

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const actionTarget = target.closest<HTMLElement>('[data-action]');
    if (!actionTarget) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void handleAction(actionTarget.dataset.action ?? '');
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      void dismissNotification();
    }
  });
}

void bootstrap();
