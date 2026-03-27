import type { AppSettings, ProtonCompanionApi, RuntimeStatus } from '../shared/contracts';

declare global {
  interface Window {
    protonCompanion: ProtonCompanionApi;
  }

  interface WindowEventMap {
    'proton-companion:mailto': CustomEvent<{ url: string }>;
    'proton-companion:settings-changed': CustomEvent<AppSettings>;
    'proton-companion:accounts-changed': CustomEvent<import('../shared/contracts').AccountSummary[]>;
    'proton-companion:runtime-changed': CustomEvent<RuntimeStatus>;
    'proton-companion:workspace-changed': CustomEvent<import('../shared/contracts').WorkspaceMailboxState>;
    'proton-companion:runtime-open-panel': Event;
    'proton-companion:runtime-notice': CustomEvent<{ message: string; tone: string }>;
    'proton-companion:gmail-open-thread': CustomEvent<{ accountId: string; threadId: string }>;
  }
}

export {};
