export function buildNotificationShimScript(appName: string) {
  const serializedAppName = JSON.stringify(appName);
  return `
    (() => {
      if (window.__protonCompanionNotificationShimInstalled) {
        return true;
      }

      if (!window.protonCompanion?.app?.showNotification) {
        return false;
      }

      Object.defineProperty(window, '__protonCompanionNotificationShimInstalled', {
        configurable: false,
        enumerable: false,
        value: true,
      });

      let notificationsEnabled = true;
      const applySettings = (settings) => {
        notificationsEnabled = settings?.notificationsEnabled !== false;
      };

      window.protonCompanion.settings.get().then(applySettings).catch(() => {});
      window.protonCompanion.onSettingsChanged(applySettings);

      class MutedNotification extends EventTarget {
        close() {}
      }

      class CompanionNotification extends EventTarget {
        constructor(title, options = {}) {
          super();
          this.title = String(title ?? ${serializedAppName});
          this.body = typeof options.body === 'string' ? options.body : '';
          this.data = options.data;
          this.silent = options.silent === true;
          this.tag = typeof options.tag === 'string' ? options.tag : '';
          this.onclick = null;
          this.onclose = null;
          this.onerror = null;
          this.onshow = null;

          queueMicrotask(() => {
            const event = new Event('show');
            this.dispatchEvent(event);
            this.onshow?.call(this, event);
          });

          void window.protonCompanion.app.showNotification({
            provider: 'proton',
            sender: this.title,
            subject: this.title,
            snippet: this.body,
            title: this.title,
            body: this.body,
            silent: this.silent,
            notificationKey: this.tag || [this.title, this.body].filter(Boolean).join(':'),
          });
        }

        close() {
          const event = new Event('close');
          this.dispatchEvent(event);
          this.onclose?.call(this, event);
        }
      }

      const NativeNotification = window.Notification;
      Object.defineProperty(CompanionNotification, 'permission', {
        configurable: true,
        get() {
          return notificationsEnabled ? NativeNotification.permission : 'denied';
        },
      });

      CompanionNotification.requestPermission = async () => {
        const result = await NativeNotification.requestPermission();
        return notificationsEnabled ? result : 'denied';
      };

      CompanionNotification.maxActions = NativeNotification.maxActions;
      Object.defineProperty(CompanionNotification, 'name', {
        configurable: true,
        value: 'Notification',
      });

      Object.defineProperty(window, 'Notification', {
        configurable: true,
        writable: false,
        value: class Notification extends CompanionNotification {
          constructor(title, options) {
            if (!notificationsEnabled) {
              return new MutedNotification();
            }
            super(title, options);
          }
        },
      });

      return true;
    })();
  `;
}
