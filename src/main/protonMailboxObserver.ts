export function buildProtonMailboxObserverScript() {
  return `
    (() => {
      if (window.__protonCompanionMailboxObserverInstalled) {
        return true;
      }

      if (!window.protonCompanion?.workspace?.syncProtonMailbox) {
        return false;
      }

      Object.defineProperty(window, '__protonCompanionMailboxObserverInstalled', {
        configurable: false,
        enumerable: false,
        value: true,
      });

      const MAX_ITEMS = 40;
      const MUTATION_SYNC_DELAY_MS = 120;
      const PERIODIC_SYNC_INTERVAL_MS = 10_000;
      let syncTimer = null;
      let periodicSyncTimer = null;

      const toLines = (value) =>
        String(value || '')
          .split(/\\n+/)
          .map((line) => line.replace(/\\s+/g, ' ').trim())
          .filter(Boolean);

      const safeDate = (value) => {
        const parsed = new Date(String(value || '').trim());
        return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
      };

      const extractText = (root, selectors) => {
        for (const selector of selectors) {
          const element = root.querySelector(selector);
          const text = element?.textContent?.replace(/\\s+/g, ' ').trim();
          if (text) {
            return text;
          }
        }
        return '';
      };

      const extractHref = (root) => {
        const link = root instanceof HTMLAnchorElement ? root : root.querySelector('a[href]');
        return link?.href || null;
      };

      const inferUnread = (root) => {
        const text = [
          root.getAttribute('aria-label') || '',
          root.getAttribute('data-testid') || '',
          root.className?.toString() || '',
          root.textContent || '',
        ]
          .join(' ')
          .toLowerCase();

        if (/\\bunread\\b/.test(text)) {
          return true;
        }

        const boldish = Array.from(root.querySelectorAll('*')).some((element) => {
          if (!(element instanceof HTMLElement)) {
            return false;
          }
          const style = window.getComputedStyle(element);
          return Number.parseInt(style.fontWeight || '400', 10) >= 600;
        });

        return boldish;
      };

      const toSummary = (row, index) => {
        const sender =
          extractText(row, [
            '[data-proton-sender]',
            '[data-testid*="sender" i]',
            '[class*="sender" i]',
            'strong',
            'b',
          ]) || 'Unknown sender';

        const subject =
          extractText(row, [
            '[data-proton-subject]',
            '[data-testid*="subject" i]',
            '[class*="subject" i]',
          ]) || '(No subject)';

        const snippet = extractText(row, [
          '[data-proton-snippet]',
          '[data-testid*="snippet" i]',
          '[class*="snippet" i]',
          '[class*="preview" i]',
        ]);

        const dateText = extractText(row, [
          'time[datetime]',
          '[data-proton-date]',
          '[data-testid*="date" i]',
          '[class*="date" i]',
          '[class*="time" i]',
        ]);

        const timeElement = row.querySelector('time[datetime]');
        const date = safeDate(timeElement?.getAttribute('datetime') || dateText) || null;
        const href = extractHref(row);
        const lines = toLines(row.textContent);

        return {
          id: row.getAttribute('data-proton-thread') || href || 'proton-row-' + String(index),
          accountId: '',
          accountLabel: '',
          accountEmail: null,
          sender,
          subject,
          snippet: snippet || lines.slice(2).join(' ').slice(0, 220),
          unread: inferUnread(row),
          date,
          sourceUrl: href,
        };
      };

      const isLikelyMailboxRow = (candidate) => {
        if (!(candidate instanceof HTMLElement) || candidate.offsetParent === null) {
          return false;
        }

        if (candidate.matches('[data-proton-companion-thread], [data-proton-thread]')) {
          return true;
        }

        const text = [
          candidate.getAttribute('data-testid') || '',
          candidate.className?.toString() || '',
          candidate.getAttribute('aria-label') || '',
        ]
          .join(' ')
          .toLowerCase();

        if (/message-row|conversation-row|thread-row|mailbox-row|message-item|conversation/.test(text)) {
          return true;
        }

        const href = extractHref(candidate);
        if (!href) {
          return false;
        }

        const lines = toLines(candidate.textContent);
        return lines.length >= 2 && /\\/mail|\\/inbox|message/i.test(href);
      };

      const collectRows = () => {
        const explicit = Array.from(
          document.querySelectorAll(
            '[data-proton-companion-thread], [data-proton-thread], [data-testid*="message-row" i], [data-testid*="conversation-row" i], [class*="conversation-row" i], [class*="message-row" i]',
          ),
        );
        if (explicit.length > 0) {
          return explicit.filter(isLikelyMailboxRow).slice(0, MAX_ITEMS);
        }

        const generic = Array.from(document.querySelectorAll('main a[href], main button, [role="main"] a[href], [role="main"] button'));
        return generic.filter(isLikelyMailboxRow).slice(0, MAX_ITEMS);
      };

      const syncMailbox = () => {
        syncTimer = null;
        const items = collectRows().map((row, index) => toSummary(row, index));
        void window.protonCompanion.workspace.syncProtonMailbox(items).catch(() => {});
      };

      Object.defineProperty(window, '__protonCompanionMailboxSyncNow', {
        configurable: false,
        enumerable: false,
        value: syncMailbox,
      });

      const scheduleSync = () => {
        if (syncTimer !== null) {
          window.clearTimeout(syncTimer);
        }
        syncTimer = window.setTimeout(syncMailbox, MUTATION_SYNC_DELAY_MS);
      };

      scheduleSync();
      periodicSyncTimer = window.setInterval(scheduleSync, PERIODIC_SYNC_INTERVAL_MS);
      new MutationObserver(() => scheduleSync()).observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });

      window.addEventListener('focus', scheduleSync);
      window.addEventListener('load', scheduleSync);
      window.addEventListener(
        'beforeunload',
        () => {
          if (syncTimer !== null) {
            window.clearTimeout(syncTimer);
            syncTimer = null;
          }
          if (periodicSyncTimer !== null) {
            window.clearInterval(periodicSyncTimer);
            periodicSyncTimer = null;
          }
        },
        { once: true },
      );
      return true;
    })();
  `;
}
