export function buildExternalLinkClickShimScript(baseUrl: string) {
  const serializedBaseUrl = JSON.stringify(baseUrl);
  return `
    (() => {
      if (window.__protonCompanionExternalLinkShimInstalled) {
        return true;
      }

      if (!window.protonCompanion?.app?.openExternal) {
        return false;
      }

      const BASE_URL = ${serializedBaseUrl};
      let trustedBaseHost = '';
      try {
        trustedBaseHost = new URL(BASE_URL).host.toLowerCase();
      } catch {}

      const normalizeExternalUrl = (raw) => {
        const value = String(raw ?? '').trim();
        if (!value) {
          return null;
        }
        try {
          const parsed = new URL(value, window.location.href);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
            return parsed.toString();
          }
        } catch {
          if (/^(mailto:|tel:)/i.test(value)) {
            return value;
          }
        }
        return null;
      };

      const isTrustedHttpUrl = (candidate) => {
        try {
          const parsed = new URL(candidate);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false;
          }
          const host = parsed.host.toLowerCase();
          return (
            host === trustedBaseHost ||
            host === 'account.proton.me' ||
            host === 'proton.me' ||
            host === 'protonvpn.com' ||
            host.endsWith('.proton.me') ||
            host.endsWith('.protonvpn.com')
          );
        } catch {
          return false;
        }
      };

      const shouldHandleMouseEvent = (event) => {
        if (!(event instanceof MouseEvent) || event.defaultPrevented) {
          return false;
        }
        return event.button === 0 || event.button === 1;
      };

      const handleExternalLinkEvent = (event) => {
        if (!shouldHandleMouseEvent(event)) {
          return;
        }
        if (!(event.target instanceof Element)) {
          return;
        }
        const link = event.target.closest('a[href], area[href]');
        if (!(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)) {
          return;
        }
        if (link.hasAttribute('download')) {
          return;
        }
        const normalized = normalizeExternalUrl(link.getAttribute('href') || link.href);
        if (!normalized || isTrustedHttpUrl(normalized)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        void window.protonCompanion.app.openExternal(normalized);
      };

      document.addEventListener('click', handleExternalLinkEvent, true);
      document.addEventListener('auxclick', handleExternalLinkEvent, true);

      Object.defineProperty(window, '__protonCompanionExternalLinkShimInstalled', {
        configurable: false,
        enumerable: false,
        value: true,
      });

      return true;
    })();
  `;
}
