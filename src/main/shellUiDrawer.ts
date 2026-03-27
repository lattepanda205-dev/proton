import type { ShellAccountSwitchIntent, ShellDrawerApi, ShellSettings, ShellState, ShellUiHelpers, ShellUiTone } from './shellUiTypes';

type CreateShellDrawerOptions = {
  appName: string;
  primaryAccountId: string;
  state: ShellState;
  helpers: ShellUiHelpers;
  requestRender(): void;
  setPanelOpen(next: boolean): void;
  queueAccountSwitchIntent(intent: ShellAccountSwitchIntent): Promise<void>;
  showToast(message: string, tone?: ShellUiTone): void;
};

export function createShellDrawer(options: CreateShellDrawerOptions): ShellDrawerApi {
  const portal = document.createElement('div');
  portal.id = 'proton-companion-shell-portal';
  portal.dataset.panelOpen = 'false';

  const backdrop = document.createElement('button');
  backdrop.type = 'button';
  backdrop.className = 'pc-backdrop';
  backdrop.dataset.pc = 'settings-backdrop';
  backdrop.setAttribute('aria-label', 'Close Proton Mail Companion settings');

  const drawer = document.createElement('aside');
  drawer.className = 'pc-drawer';
  drawer.dataset.pc = 'settings-drawer';
  drawer.setAttribute('aria-hidden', 'true');

  const panelHead = document.createElement('div');
  panelHead.className = 'pc-panel-head';
  const panelHeading = document.createElement('div');
  const panelTitle = document.createElement('h2');
  panelTitle.className = 'pc-panel-title';
  panelTitle.textContent = 'Desktop controls';
  const panelCopy = document.createElement('div');
  panelCopy.className = 'pc-panel-copy';
  panelCopy.textContent = 'Accounts, settings, and runtime status for this wrapper.';
  panelHeading.append(panelTitle, panelCopy);
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'pc-pill-button';
  closeButton.dataset.pc = 'settings-close';
  closeButton.setAttribute('aria-label', 'Close settings');
  closeButton.title = 'Close settings';
  closeButton.textContent = 'Close';
  panelHead.append(panelHeading, closeButton);
  drawer.appendChild(panelHead);

  const settingsSection = document.createElement('section');
  settingsSection.className = 'pc-section';
  const settingsHead = document.createElement('div');
  settingsHead.className = 'pc-section-head';
  const settingsTitle = document.createElement('div');
  settingsTitle.className = 'pc-section-title';
  settingsTitle.textContent = 'Settings';
  settingsHead.appendChild(settingsTitle);
  const settingsList = document.createElement('div');
  settingsList.className = 'pc-grid';
  settingsSection.append(settingsHead, settingsList);
  drawer.appendChild(settingsSection);

  const statusSection = document.createElement('section');
  statusSection.className = 'pc-section';
  const statusHead = document.createElement('div');
  statusHead.className = 'pc-section-head';
  const statusTitle = document.createElement('div');
  statusTitle.className = 'pc-section-title';
  statusTitle.textContent = 'Runtime status';
  statusHead.appendChild(statusTitle);
  const statusGrid = document.createElement('div');
  statusGrid.className = 'pc-status-grid';
  statusSection.append(statusHead, statusGrid);
  drawer.appendChild(statusSection);

  const accountsSection = document.createElement('section');
  accountsSection.className = 'pc-section';
  const accountsHead = document.createElement('div');
  accountsHead.className = 'pc-section-head';
  const accountsTitle = document.createElement('div');
  accountsTitle.className = 'pc-section-title';
  accountsTitle.textContent = 'Accounts';
  const accountsMeta = document.createElement('span');
  accountsMeta.className = 'pc-panel-copy';
  accountsMeta.dataset.pc = 'accounts-meta';
  accountsHead.append(accountsTitle, accountsMeta);
  const accountsList = document.createElement('div');
  accountsList.className = 'pc-grid';
  accountsList.dataset.pc = 'drawer-accounts-list';
  accountsSection.append(accountsHead, accountsList);
  drawer.appendChild(accountsSection);

  const addSection = document.createElement('section');
  addSection.className = 'pc-section';
  const addHead = document.createElement('div');
  addHead.className = 'pc-section-head';
  const addTitle = document.createElement('div');
  addTitle.className = 'pc-section-title';
  addTitle.textContent = 'Connect account';
  addHead.appendChild(addTitle);
  const addField = document.createElement('div');
  addField.className = 'pc-field';
  const addFieldTitle = document.createElement('div');
  addFieldTitle.className = 'pc-row-name';
  addFieldTitle.textContent = 'Add Proton account';
  const addFieldRow = document.createElement('div');
  addFieldRow.className = 'pc-field-row';
  const addInput = document.createElement('input');
  addInput.type = 'text';
  addInput.className = 'pc-input';
  addInput.dataset.pc = 'account-add-input';
  addInput.placeholder = 'Account label';
  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'pc-action';
  addButton.dataset.pc = 'account-add-submit';
  addButton.dataset.tone = 'primary';
  addButton.textContent = 'Add';
  addFieldRow.append(addInput, addButton);
  const addHelp = document.createElement('div');
  addHelp.className = 'pc-field-help';
  addHelp.textContent = 'A new background account window will be created and kept alive for notifications.';
  addField.append(addFieldTitle, addFieldRow, addHelp);

  const gmailField = document.createElement('div');
  gmailField.className = 'pc-field';
  const gmailTitle = document.createElement('div');
  gmailTitle.className = 'pc-row-name';
  gmailTitle.textContent = 'Connect Gmail';
  const gmailCard = document.createElement('button');
  gmailCard.type = 'button';
  gmailCard.className = 'pc-google-button';
  gmailCard.dataset.pc = 'gmail-connect-submit';
  gmailCard.setAttribute('aria-label', 'Continue with Google');
  const gmailCardIcon = document.createElement('span');
  gmailCardIcon.className = 'pc-google-mark';
  gmailCardIcon.textContent = 'G';
  const gmailCardCopy = document.createElement('span');
  gmailCardCopy.className = 'pc-google-copy';
  gmailCardCopy.textContent = 'Continue with Google';
  const gmailFieldRow = document.createElement('div');
  gmailFieldRow.className = 'pc-field-row';
  gmailFieldRow.appendChild(gmailCard);
  gmailCard.append(gmailCardIcon, gmailCardCopy);
  const gmailHelp = document.createElement('div');
  gmailHelp.className = 'pc-field-help';
  gmailHelp.textContent =
    'This opens Google sign-in in your default browser. Pick an account there and the app will connect it automatically.';
  gmailHelp.dataset.pc = 'gmail-connect-help';
  const gmailOauthField = document.createElement('div');
  gmailOauthField.className = 'pc-field';
  const gmailOauthTitle = document.createElement('div');
  gmailOauthTitle.className = 'pc-row-name';
  gmailOauthTitle.textContent = 'Gmail OAuth client';
  const gmailOauthIdRow = document.createElement('div');
  gmailOauthIdRow.className = 'pc-field-row';
  const gmailOauthIdInput = document.createElement('input');
  gmailOauthIdInput.type = 'text';
  gmailOauthIdInput.className = 'pc-input';
  gmailOauthIdInput.placeholder = 'Client ID';
  gmailOauthIdInput.dataset.pc = 'gmail-oauth-client-id';
  gmailOauthIdRow.appendChild(gmailOauthIdInput);
  const gmailOauthSecretRow = document.createElement('div');
  gmailOauthSecretRow.className = 'pc-field-row';
  const gmailOauthSecretInput = document.createElement('input');
  gmailOauthSecretInput.type = 'password';
  gmailOauthSecretInput.className = 'pc-input';
  gmailOauthSecretInput.placeholder = 'Client secret (optional)';
  gmailOauthSecretInput.dataset.pc = 'gmail-oauth-client-secret';
  gmailOauthSecretRow.appendChild(gmailOauthSecretInput);
  const gmailOauthActionRow = document.createElement('div');
  gmailOauthActionRow.className = 'pc-field-row';
  const gmailOauthSaveButton = document.createElement('button');
  gmailOauthSaveButton.type = 'button';
  gmailOauthSaveButton.className = 'pc-action';
  gmailOauthSaveButton.dataset.tone = 'primary';
  gmailOauthSaveButton.textContent = 'Save OAuth';
  gmailOauthSaveButton.dataset.pc = 'gmail-oauth-save';
  const gmailOauthClearButton = document.createElement('button');
  gmailOauthClearButton.type = 'button';
  gmailOauthClearButton.className = 'pc-action';
  gmailOauthClearButton.textContent = 'Clear';
  gmailOauthClearButton.dataset.pc = 'gmail-oauth-clear';
  gmailOauthActionRow.append(gmailOauthSaveButton, gmailOauthClearButton);
  const gmailOauthHelp = document.createElement('div');
  gmailOauthHelp.className = 'pc-field-help';
  gmailOauthHelp.dataset.pc = 'gmail-oauth-help';
  gmailOauthHelp.textContent = 'Store your Gmail OAuth desktop client locally on this device.';
  gmailOauthField.append(gmailOauthTitle, gmailOauthIdRow, gmailOauthSecretRow, gmailOauthActionRow, gmailOauthHelp);
  gmailField.append(gmailTitle, gmailFieldRow, gmailHelp, gmailOauthField);
  addSection.append(addHead, addField);
  addSection.appendChild(gmailField);
  drawer.appendChild(addSection);

  const versionSection = document.createElement('section');
  versionSection.className = 'pc-section';
  const versionTitle = document.createElement('div');
  versionTitle.className = 'pc-section-title';
  versionTitle.textContent = 'Build';
  const versionInfo = document.createElement('div');
  versionInfo.className = 'pc-version';
  versionInfo.dataset.pc = 'version-info';
  versionSection.append(versionTitle, versionInfo);
  drawer.appendChild(versionSection);

  const toastRack = document.createElement('div');
  toastRack.className = 'pc-toast-rack';
  toastRack.dataset.pc = 'toast-rack';

  portal.append(backdrop, drawer, toastRack);

  const settingControls = new Map<keyof ShellSettings, HTMLInputElement>();
  const statusControls = new Map<string, HTMLSpanElement>();

  const saveRename = async (accountId: string) => {
    const label = String(options.state.renameDrafts[accountId] ?? '').trim();
    if (!label) {
      options.showToast('Account name cannot be empty.', 'warn');
      return;
    }
    try {
      await window.protonCompanion.accounts.rename(accountId, label);
      options.state.editingAccountId = null;
    } catch (error) {
      options.showToast(String(error || 'Failed to rename account.'), 'danger');
    }
  };

  const createSettingToggle = (key: keyof ShellSettings, title: string, detail: string) => {
    const row = document.createElement('label');
    row.className = 'pc-setting';
    row.dataset.pc = 'setting-row';
    row.dataset.settingKey = key;

    const copy = document.createElement('span');
    copy.className = 'pc-row-copy';
    const name = document.createElement('span');
    name.className = 'pc-row-name';
    name.textContent = title;
    const help = document.createElement('span');
    help.className = 'pc-field-help';
    help.textContent = detail;
    copy.append(name, help);

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'pc-setting-input';
    input.dataset.pc = 'setting-toggle';
    input.dataset.settingKey = key;
    input.setAttribute('role', 'switch');
    input.addEventListener('change', async () => {
      const previous = Boolean(options.state.settings?.[key]);
      input.disabled = true;
      try {
        await window.protonCompanion.settings.set(key, input.checked as never);
        options.showToast(title + (input.checked ? ' enabled.' : ' disabled.'), 'success');
      } catch (error) {
        input.checked = previous;
        options.showToast(String(error || 'Failed to update setting.'), 'danger');
      } finally {
        input.disabled = false;
      }
    });

    const control = document.createElement('span');
    control.className = 'pc-setting-control';
    const track = document.createElement('span');
    track.className = 'pc-switch-track';
    track.setAttribute('aria-hidden', 'true');
    control.append(input, track);

    row.append(copy, control);
    settingsList.appendChild(row);
    settingControls.set(key, input);
  };

  createSettingToggle('notificationsEnabled', 'Enable notifications', 'Use native Windows notifications for Proton activity.');
  createSettingToggle('closeToTray', 'Close to tray', 'Keep the app resident for background monitoring when the window closes.');
  createSettingToggle('launchOnLogin', 'Launch on login', 'Start Proton Mail Companion when Windows starts.');
  createSettingToggle('startMinimized', 'Start minimized', 'Open hidden or minimized on launch.');
  createSettingToggle('defaultMailtoHandler', 'Handle mailto links', 'Focus the running app and forward compose intents.');

  const clearDataRow = document.createElement('div');
  clearDataRow.className = 'pc-setting';
  const clearDataCopy = document.createElement('span');
  clearDataCopy.className = 'pc-row-copy';
  const clearDataName = document.createElement('span');
  clearDataName.className = 'pc-row-name';
  clearDataName.textContent = 'Clear app data';
  const clearDataHelp = document.createElement('span');
  clearDataHelp.className = 'pc-field-help';
  clearDataHelp.textContent = 'Reset local sessions, account windows, and desktop preferences.';
  clearDataCopy.append(clearDataName, clearDataHelp);
  const clearDataButton = document.createElement('button');
  clearDataButton.type = 'button';
  clearDataButton.className = 'pc-action';
  clearDataButton.dataset.pc = 'clear-data';
  clearDataButton.dataset.tone = 'danger';
  clearDataButton.textContent = 'Clear';
  clearDataButton.addEventListener('click', async () => {
    clearDataButton.disabled = true;
    try {
      await window.protonCompanion.app.clearData();
    } catch (error) {
      options.showToast(String(error || 'Failed to clear app data.'), 'danger');
    } finally {
      clearDataButton.disabled = false;
    }
  });
  clearDataRow.append(clearDataCopy, clearDataButton);
  settingsList.appendChild(clearDataRow);

  const createStatusCard = (key: string, title: string) => {
    const card = document.createElement('div');
    card.className = 'pc-card';
    card.dataset.pc = 'status-card';
    card.dataset.statusKey = key;
    const label = document.createElement('div');
    label.className = 'pc-status-label';
    label.textContent = title;
    const value = document.createElement('span');
    value.className = 'pc-status-value';
    value.dataset.pc = key;
    card.append(label, value);
    statusGrid.appendChild(card);
    statusControls.set(key, value);
  };

  const syncInputValue = (input: HTMLInputElement, value: string) => {
    if (input.value !== value) {
      input.value = value;
    }
  };

  const getOAuthSourceCopy = () => {
    const source = options.state.runtime?.providerHealth.gmail.oauthSource;
    switch (source) {
      case 'user':
        return 'saved OAuth client';
      case 'bundled':
        return 'bundled OAuth client';
      case 'env':
        return 'environment OAuth client';
      default:
        return 'OAuth client';
    }
  };

  createStatusCard('status-notificationPermission', 'Notification permission');
  createStatusCard('status-clipboardReady', 'Clipboard');
  createStatusCard('status-fileAccessReady', 'File access');
  createStatusCard('status-online', 'Network');
  createStatusCard('status-backgroundMonitoring', 'Background monitoring');
  createStatusCard('status-notificationGrouping', 'Notification grouping');
  createStatusCard('status-gmailHealth', 'Gmail sync');

  const createDrawerAccountRow = (account: {
    id: string;
    provider: 'proton' | 'gmail';
    label: string;
    email: string | null;
    status: 'connected' | 'reauth_required' | 'error';
    unreadCount: number;
    active: boolean;
    syncState: 'idle' | 'syncing' | 'error';
    lastSyncError: string | null;
  }) => {
    const row = document.createElement('div');
    row.className = 'pc-row';
    row.dataset.pc = 'drawer-account-row';
    row.dataset.accountId = account.id;

      const avatar = document.createElement('span');
      avatar.className = 'pc-avatar';
      avatar.dataset.provider = account.provider;
      avatar.textContent = options.helpers.getInitials(account.label);
      const avatarSeed = account.provider + ':' + String(account.email || account.label || account.id || account.provider).trim().toLowerCase();
      avatar.dataset.avatarArt = options.helpers.getAvatarArtIndex(avatarSeed);

    const copy = document.createElement('div');
    copy.className = 'pc-row-copy';
    if (options.state.editingAccountId === account.id) {
      const field = document.createElement('div');
      field.className = 'pc-field';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'pc-input';
      input.dataset.pc = 'account-name-input';
      input.value = options.state.renameDrafts[account.id] ?? account.label;
      input.addEventListener('input', () => {
        options.state.renameDrafts[account.id] = input.value;
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          void saveRename(account.id);
        } else if (event.key === 'Escape') {
          options.state.editingAccountId = null;
          options.requestRender();
        }
      });
      const help = document.createElement('div');
      help.className = 'pc-field-help';
      help.textContent = account.active ? 'Current account' : 'Rename and keep notifications on this session.';
      field.append(input, help);
      copy.appendChild(field);
      window.setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
    } else {
      const name = document.createElement('div');
      name.className = 'pc-row-name';
      name.textContent = account.label;
      const meta = document.createElement('div');
      meta.className = 'pc-row-meta';
      const providerMeta = account.email
        ? options.helpers.getProviderLabel(account.provider) + ' | ' + account.email
        : options.helpers.getProviderLabel(account.provider);
      if (account.active) {
        meta.textContent =
          account.unreadCount > 0
            ? providerMeta + ' | ' + options.helpers.formatUnreadCopy(account.unreadCount, 'in this inbox')
            : providerMeta + ' | Current account';
      } else if (account.unreadCount > 0) {
        meta.textContent = providerMeta + ' | ' + options.helpers.formatUnreadCopy(account.unreadCount, 'click to switch', 'click to switch');
      } else if (account.provider === 'gmail' && account.status !== 'connected') {
        meta.textContent = providerMeta + ' | ' + (account.lastSyncError ?? 'Reconnect required');
      } else {
        meta.textContent = providerMeta + ' | Background monitoring stays active while hidden.';
      }
      copy.append(name, meta);
    }

    const actions = document.createElement('div');
    actions.className = 'pc-row-actions';
    if (account.active) {
      const chip = document.createElement('span');
      chip.className = 'pc-chip';
      chip.textContent = 'Active';
      actions.appendChild(chip);
    } else {
      const switchButton = document.createElement('button');
      switchButton.type = 'button';
      switchButton.className = 'pc-pill-button';
      switchButton.dataset.pc = 'account-switch';
      switchButton.textContent = 'Switch';
      switchButton.addEventListener('click', async () => {
        await options.queueAccountSwitchIntent({
          kind: 'account',
          accountId: account.id,
        });
      });
      actions.appendChild(switchButton);
    }

    if (account.unreadCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'pc-badge';
      badge.dataset.pc = 'drawer-account-unread';
      badge.textContent = options.helpers.clampBadge(account.unreadCount);
      actions.appendChild(badge);
    }

    if (options.state.editingAccountId === account.id) {
      const saveButton = document.createElement('button');
      saveButton.type = 'button';
      saveButton.className = 'pc-pill-button';
      saveButton.dataset.pc = 'account-save';
      saveButton.textContent = 'Save';
      saveButton.addEventListener('click', () => void saveRename(account.id));
      const cancelButton = document.createElement('button');
      cancelButton.type = 'button';
      cancelButton.className = 'pc-pill-button';
      cancelButton.dataset.pc = 'account-cancel';
      cancelButton.textContent = 'Cancel';
      cancelButton.addEventListener('click', () => {
        options.state.editingAccountId = null;
        options.requestRender();
      });
      actions.append(saveButton, cancelButton);
    } else {
      const renameButton = document.createElement('button');
      renameButton.type = 'button';
      renameButton.className = 'pc-pill-button';
      renameButton.dataset.pc = 'account-rename';
      renameButton.textContent = 'Rename';
      renameButton.addEventListener('click', () => {
        options.state.editingAccountId = account.id;
        options.state.renameDrafts[account.id] = account.label;
        options.requestRender();
      });
      actions.appendChild(renameButton);
    }

    if (account.provider === 'gmail' && account.status !== 'connected') {
      const reconnectButton = document.createElement('button');
      reconnectButton.type = 'button';
      reconnectButton.className = 'pc-pill-button';
      reconnectButton.dataset.pc = 'account-reconnect';
      reconnectButton.textContent = 'Reconnect';
      reconnectButton.addEventListener('click', async () => {
        try {
          await window.protonCompanion.accounts.reconnect(account.id);
        } catch (error) {
          options.showToast(String(error || 'Failed to reconnect Gmail account.'), 'danger');
        }
      });
      actions.appendChild(reconnectButton);
    }

    if (account.id !== options.primaryAccountId) {
      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'pc-pill-button';
      removeButton.dataset.pc = 'account-remove';
      removeButton.textContent = 'Remove';
      removeButton.addEventListener('click', async () => {
        try {
          await window.protonCompanion.accounts.remove(account.id);
        } catch (error) {
          options.showToast(String(error || 'Failed to remove account.'), 'danger');
        }
      });
      actions.appendChild(removeButton);
    }

    row.append(avatar, copy, actions);
    return row;
  };

  const renderSettings = () => {
    if (!options.state.settings) {
      return;
    }
    for (const [key, input] of settingControls.entries()) {
      input.checked = Boolean(options.state.settings[key]);
    }
    addInput.value = options.state.addAccountLabel;
    const gmailConfigured = Boolean(options.state.runtime?.providerHealth.gmail.oauthConfigured);
    gmailCard.disabled = options.state.gmailConnectBusy || !gmailConfigured;
    if (!gmailConfigured) {
      gmailHelp.textContent =
        'Google sign-in is not configured yet. Add a Gmail OAuth client below to enable the connect flow.';
    } else {
      gmailHelp.textContent =
        `This opens Google sign-in in your default browser. Pick an account there and the app will connect it automatically. Using ${getOAuthSourceCopy()}.`;
    }

    syncInputValue(gmailOauthIdInput, options.state.gmailOAuthClientId);
    syncInputValue(gmailOauthSecretInput, options.state.gmailOAuthClientSecret);
    const oauthBusy = options.state.gmailOAuthBusy;
    const oauthClientId = options.state.gmailOAuthClientId.trim();
    gmailOauthIdInput.disabled = oauthBusy;
    gmailOauthSecretInput.disabled = oauthBusy;
    gmailOauthSaveButton.disabled = oauthBusy || !oauthClientId;
    gmailOauthClearButton.disabled = oauthBusy || (!options.state.gmailOAuthLoaded && !oauthClientId);
    if (!options.state.gmailOAuthLoaded && oauthBusy) {
      gmailOauthHelp.textContent = 'Loading saved OAuth client...';
    } else if (oauthClientId) {
      gmailOauthHelp.textContent = `Saved client ID loaded. ${options.state.gmailOAuthHasSecret ? 'Client secret stored.' : 'No client secret stored.'}`;
    } else {
      gmailOauthHelp.textContent = 'No saved OAuth client yet. Save a client ID to override the bundled or env configuration.';
    }
  };

  const renderStatus = () => {
    if (!options.state.runtime) {
      return;
    }

    const statusMap: Record<string, { value: string; tone: 'good' | 'warn' }> = {
      'status-notificationPermission': {
        value: options.state.runtime.notificationsEnabled ? String(options.state.runtime.notificationPermission) : 'disabled',
        tone:
          options.state.runtime.notificationsEnabled && options.state.runtime.notificationPermission === 'granted'
            ? 'good'
            : 'warn',
      },
      'status-clipboardReady': {
        value: options.state.runtime.clipboardReady ? 'Ready' : 'Blocked',
        tone: options.state.runtime.clipboardReady ? 'good' : 'warn',
      },
      'status-fileAccessReady': {
        value: options.state.runtime.fileAccessReady ? 'Ready' : 'Blocked',
        tone: options.state.runtime.fileAccessReady ? 'good' : 'warn',
      },
      'status-online': {
        value: options.state.runtime.online ? 'Online' : 'Offline',
        tone: options.state.runtime.online ? 'good' : 'warn',
      },
      'status-backgroundMonitoring': {
        value: options.state.runtime.backgroundMonitoring ? 'Active' : 'Inactive',
        tone: options.state.runtime.backgroundMonitoring ? 'good' : 'warn',
      },
      'status-notificationGrouping': {
        value: options.state.runtime.notificationGrouping ? 'Grouped' : 'Single',
        tone: options.state.runtime.notificationGrouping ? 'good' : 'warn',
      },
      'status-gmailHealth': {
        value:
          options.state.runtime.providerHealth.gmail.errorAccounts > 0
            ? `${options.state.runtime.providerHealth.gmail.errorAccounts} issues`
            : options.state.runtime.providerHealth.gmail.connectedAccounts > 0
              ? 'Healthy'
              : 'Not connected',
        tone:
          options.state.runtime.providerHealth.gmail.errorAccounts > 0
            ? 'warn'
            : options.state.runtime.providerHealth.gmail.connectedAccounts > 0
              ? 'good'
              : 'warn',
      },
    };

    for (const [key, payload] of Object.entries(statusMap)) {
      const value = statusControls.get(key);
      if (!value) {
        continue;
      }
      value.textContent = payload.value;
      value.className = 'pc-status-value pc-status-' + payload.tone;
    }

    versionInfo.textContent =
      options.appName + ' ' + String(options.state.runtime.appVersion) + ' | Chrome ' + String(options.state.runtime.chromeVersion);
  };

  const renderAccounts = () => {
    const orderedAccounts = [...options.state.accounts].sort((left, right) => Number(right.active) - Number(left.active));
    const totalUnread = options.helpers.getTotalUnread();
    accountsMeta.textContent =
      totalUnread > 0
        ? String(options.state.accounts.length) +
          ' connected, ' +
          (totalUnread === 1 ? '1 unread' : String(totalUnread) + ' unread')
        : String(options.state.accounts.length) + ' connected';
    accountsList.replaceChildren(...orderedAccounts.map((account) => createDrawerAccountRow(account)));
  };

  const loadGmailOAuthConfig = async () => {
    if (options.state.gmailOAuthBusy) {
      return;
    }
    options.state.gmailOAuthBusy = true;
    options.requestRender();
    try {
      const config = await window.protonCompanion.gmail.getOAuthConfig();
      options.state.gmailOAuthClientId = config?.clientId ?? '';
      options.state.gmailOAuthHasSecret = config?.hasClientSecret ?? false;
      options.state.gmailOAuthClientSecret = '';
      options.state.gmailOAuthLoaded = true;
    } catch (error) {
      options.showToast(String(error || 'Failed to load Gmail OAuth config.'), 'danger');
    } finally {
      options.state.gmailOAuthBusy = false;
      options.requestRender();
    }
  };

  closeButton.addEventListener('click', () => {
    options.setPanelOpen(false);
  });

  backdrop.addEventListener('click', () => {
    options.setPanelOpen(false);
  });

  addInput.addEventListener('input', () => {
    options.state.addAccountLabel = addInput.value;
  });
  addInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addButton.click();
    }
  });

  gmailOauthIdInput.addEventListener('input', () => {
    options.state.gmailOAuthClientId = gmailOauthIdInput.value;
  });

  gmailOauthSecretInput.addEventListener('input', () => {
    options.state.gmailOAuthClientSecret = gmailOauthSecretInput.value;
  });

  addButton.addEventListener('click', async () => {
    addButton.disabled = true;
    try {
      await window.protonCompanion.accounts.add(options.state.addAccountLabel.trim() || undefined);
      options.state.addAccountLabel = '';
      addInput.value = '';
    } catch (error) {
      options.showToast(String(error || 'Failed to add account.'), 'danger');
    } finally {
      addButton.disabled = false;
    }
  });

  gmailOauthSaveButton.addEventListener('click', async () => {
    if (options.state.gmailOAuthBusy) {
      return;
    }
    options.state.gmailOAuthBusy = true;
    options.requestRender();
    try {
      const clientId = options.state.gmailOAuthClientId.trim();
      const clientSecret = options.state.gmailOAuthClientSecret.trim();
      const config = await window.protonCompanion.gmail.setOAuthConfig({
        clientId,
        clientSecret: clientSecret || null,
      });
      options.state.gmailOAuthClientId = config.clientId;
      options.state.gmailOAuthHasSecret = config.hasClientSecret;
      options.state.gmailOAuthClientSecret = '';
      options.state.gmailOAuthLoaded = true;
      options.showToast('Saved Gmail OAuth client.', 'success');
    } catch (error) {
      options.showToast(String(error || 'Failed to save Gmail OAuth client.'), 'danger');
    } finally {
      options.state.gmailOAuthBusy = false;
      options.requestRender();
    }
  });

  gmailOauthClearButton.addEventListener('click', async () => {
    if (options.state.gmailOAuthBusy) {
      return;
    }
    options.state.gmailOAuthBusy = true;
    options.requestRender();
    try {
      await window.protonCompanion.gmail.clearOAuthConfig();
      options.state.gmailOAuthClientId = '';
      options.state.gmailOAuthClientSecret = '';
      options.state.gmailOAuthHasSecret = false;
      options.state.gmailOAuthLoaded = true;
      options.showToast('Cleared Gmail OAuth client.', 'success');
    } catch (error) {
      options.showToast(String(error || 'Failed to clear Gmail OAuth client.'), 'danger');
    } finally {
      options.state.gmailOAuthBusy = false;
      options.requestRender();
    }
  });

  gmailCard.addEventListener('click', async () => {
    if (!options.state.runtime?.providerHealth.gmail.oauthConfigured) {
      options.showToast('This build is missing its bundled Google sign-in configuration for Gmail.', 'warn');
      return;
    }
    options.state.gmailConnectBusy = true;
    options.requestRender();
    try {
      await window.protonCompanion.accounts.addGmail({});
    } catch (error) {
      options.showToast(String(error || 'Failed to open Google sign-in.'), 'danger');
    } finally {
      options.state.gmailConnectBusy = false;
      options.requestRender();
    }
  });

  return {
    portal,
    toastRack,
    syncState(panelOpen: boolean) {
      portal.dataset.panelOpen = panelOpen ? 'true' : 'false';
      drawer.setAttribute('aria-hidden', panelOpen ? 'false' : 'true');
    },
    focusCloseButton() {
      closeButton.focus();
    },
    renderSettings,
    renderStatus,
    renderAccounts,
    loadGmailOAuthConfig,
  };
}
