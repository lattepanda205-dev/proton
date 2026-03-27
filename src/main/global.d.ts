declare global {
  var __PROTON_COMPANION_TEST_API__:
      | {
          getState(): unknown;
          closeMainWindow(): void;
          showMainWindow(): void;
          minimizeMainWindow(): void;
          maximizeMainWindow(): void;
          clearAppData(): Promise<void>;
          isPermissionAllowed(permission: string, url?: string): boolean;
          readClipboardText(): string;
        }
    | undefined;
}

export {};
