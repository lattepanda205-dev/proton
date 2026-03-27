import type { RuntimeStatus } from '../shared/contracts';

export function buildRuntimeStatus(options: {
  notificationsEnabled: boolean;
  notificationPermission?: RuntimeStatus['notificationPermission'];
  clipboardReady: boolean;
  fileAccessReady: boolean;
  backgroundMonitoring: boolean;
  notificationGrouping?: boolean;
  appVersion: string;
  chromeVersion: string;
  online?: boolean;
  providerHealth?: RuntimeStatus['providerHealth'];
}): RuntimeStatus {
  return {
    notificationsEnabled: options.notificationsEnabled,
    notificationPermission: options.notificationPermission ?? (options.notificationsEnabled ? 'granted' : 'denied'),
    clipboardReady: options.clipboardReady,
    fileAccessReady: options.fileAccessReady,
    online: options.online ?? true,
    backgroundMonitoring: options.backgroundMonitoring,
    notificationGrouping: options.notificationGrouping ?? false,
    appVersion: options.appVersion,
    chromeVersion: options.chromeVersion,
    providerHealth: options.providerHealth ?? {
      proton: {
        connectedAccounts: 0,
        errorAccounts: 0,
        lastSyncError: null,
        groupingActive: false,
      },
      gmail: {
        connectedAccounts: 0,
        errorAccounts: 0,
        lastSyncError: null,
        groupingActive: false,
        oauthConfigured: false,
        oauthSource: null,
      },
    },
  };
}
