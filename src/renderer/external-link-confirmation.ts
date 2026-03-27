import './external-link-confirmation.css';

import type { ExternalLinkPromptDecision, ExternalLinkPromptState } from '../shared/contracts';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('External link confirmation root element is missing.');
}

const appRoot = app;
let activePrompt: ExternalLinkPromptState | null = null;
let busy = false;
let copyResetTimer: number | null = null;

function escapeHtml(value: string) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getDestinationHost(value: string) {
  try {
    return new URL(value).host;
  } catch {
    return 'external site';
  }
}

function renderPrompt(prompt: ExternalLinkPromptState) {
  const host = getDestinationHost(prompt.url);
  appRoot.innerHTML = `
    <main class="elc-shell" data-testid="external-link-confirmation">
      <section class="elc-card" aria-modal="true" role="dialog" aria-labelledby="external-link-title">
        <div class="elc-card-border"></div>
        <header class="elc-header">
          <div class="elc-copy">
            <h1 class="elc-title" id="external-link-title">Link confirmation</h1>
            <p class="elc-subtitle">You are about to open another browser tab and visit:</p>
            <div class="elc-host-badge">${escapeHtml(host)}</div>
          </div>
          <button class="elc-close" data-action="cancel" aria-label="Close confirmation">&times;</button>
        </header>

        <section class="elc-url-panel">
          <p class="elc-url" data-testid="external-link-url">${escapeHtml(prompt.url)}</p>
        </section>

        <footer class="elc-actions">
          <button class="elc-btn elc-btn-secondary" data-action="cancel" data-testid="external-link-cancel">Cancel</button>
          <div class="elc-actions-right">
            <button class="elc-btn elc-btn-ghost" data-action="copy" data-testid="external-link-copy">Copy link</button>
            <button class="elc-btn elc-btn-primary" data-action="confirm" data-testid="external-link-confirm">Confirm</button>
          </div>
        </footer>
      </section>
    </main>
  `;
}

function setBusy(next: boolean) {
  busy = next;
  const controls = appRoot.querySelectorAll<HTMLButtonElement>('button[data-action]');
  controls.forEach((button) => {
    button.disabled = busy;
  });
}

function setCopyButtonLabel(label: string) {
  const button = appRoot.querySelector<HTMLButtonElement>('[data-testid="external-link-copy"]');
  if (button) {
    button.textContent = label;
  }
}

async function respond(decision: ExternalLinkPromptDecision) {
  if (!activePrompt || busy) {
    return;
  }
  setBusy(true);
  try {
    await window.protonCompanion.externalLinkPrompt.respond(activePrompt.id, decision);
  } catch {
    setBusy(false);
  }
}

async function handleCopyLink() {
  if (!activePrompt || busy) {
    return;
  }
  try {
    const copied = await window.protonCompanion.externalLinkPrompt.copyCurrentUrl(activePrompt.id);
    setCopyButtonLabel(copied ? 'Copied' : 'Copy failed');
    if (copyResetTimer !== null) {
      window.clearTimeout(copyResetTimer);
    }
    copyResetTimer = window.setTimeout(() => {
      setCopyButtonLabel('Copy link');
      copyResetTimer = null;
    }, 1200);
  } catch {
    setCopyButtonLabel('Copy failed');
    if (copyResetTimer !== null) {
      window.clearTimeout(copyResetTimer);
    }
    copyResetTimer = window.setTimeout(() => {
      setCopyButtonLabel('Copy link');
      copyResetTimer = null;
    }, 1200);
  }
}

function bindEvents() {
  appRoot.addEventListener('click', (event) => {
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
    const action = actionTarget.dataset.action;
    if (action === 'confirm') {
      void respond('confirm');
      return;
    }
    if (action === 'cancel') {
      void respond('cancel');
      return;
    }
    if (action === 'copy') {
      void handleCopyLink();
    }
  });

  window.addEventListener('keydown', (event) => {
    if (busy) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      void respond('cancel');
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      void respond('confirm');
    }
  });
}

async function bootstrap() {
  const prompt = await window.protonCompanion.externalLinkPrompt.getCurrent();
  if (!prompt) {
    document.body.innerHTML = '';
    return;
  }
  activePrompt = prompt;
  document.title = 'Link confirmation';
  renderPrompt(prompt);
  bindEvents();
}

void bootstrap();
