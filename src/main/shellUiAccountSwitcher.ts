export const SHELL_UI_ACCOUNT_SWITCHER_SOURCE = String.raw`
function createShellAccountSwitcher(options) {
  const root = document.createElement('section');
  root.id = 'proton-companion-account-rail';
  root.dataset.mode = 'floating';
  root.dataset.open = 'false';
  root.dataset.panelOpen = 'false';

  const bar = document.createElement('div');
  bar.className = 'pc-bar';

  const accountTrigger = document.createElement('button');
  accountTrigger.type = 'button';
  accountTrigger.className = 'pc-trigger';
  accountTrigger.dataset.pc = 'account-trigger';
  accountTrigger.setAttribute('aria-haspopup', 'listbox');
  accountTrigger.setAttribute('aria-expanded', 'false');

  const triggerAvatar = document.createElement('span');
  triggerAvatar.className = 'pc-avatar';
  accountTrigger.appendChild(triggerAvatar);

  const triggerCopy = document.createElement('span');
  triggerCopy.className = 'pc-trigger-copy';
  const triggerEyebrow = document.createElement('span');
  triggerEyebrow.className = 'pc-eyebrow';
  triggerEyebrow.textContent = 'Accounts';
  const triggerName = document.createElement('span');
  triggerName.className = 'pc-name';
  triggerName.dataset.pc = 'active-account-name';
  const triggerSubline = document.createElement('span');
  triggerSubline.className = 'pc-subline';
  triggerSubline.dataset.pc = 'active-account-subline';
  triggerCopy.append(triggerEyebrow, triggerName, triggerSubline);
  accountTrigger.appendChild(triggerCopy);

  const triggerBadge = document.createElement('span');
  triggerBadge.className = 'pc-badge';
  triggerBadge.dataset.pc = 'account-unread-badge';

  const chevron = document.createElement('span');
  chevron.className = 'pc-chevron';
  chevron.setAttribute('aria-hidden', 'true');

  const triggerEnd = document.createElement('span');
  triggerEnd.className = 'pc-trigger-end';
  triggerEnd.append(triggerBadge, chevron);
  accountTrigger.appendChild(triggerEnd);

  const settingsTrigger = document.createElement('button');
  settingsTrigger.type = 'button';
  settingsTrigger.className = 'pc-icon-button';
  settingsTrigger.dataset.pc = 'settings-trigger';
  settingsTrigger.title = 'Open Proton Mail Companion settings';
  settingsTrigger.setAttribute('aria-label', 'Open Proton Mail Companion settings');
  const settingsIcon = document.createElement('span');
  settingsIcon.className = 'pc-icon';
  settingsTrigger.appendChild(settingsIcon);

  bar.append(accountTrigger, settingsTrigger);
  root.appendChild(bar);

  const popover = document.createElement('div');
  popover.className = 'pc-popover';
  popover.dataset.pc = 'account-popover';
  const popoverHead = document.createElement('div');
  popoverHead.className = 'pc-popover-head';
  const popoverTitle = document.createElement('span');
  popoverTitle.className = 'pc-popover-title';
  popoverTitle.textContent = 'Switch account';
  const popoverMeta = document.createElement('span');
  popoverMeta.className = 'pc-popover-meta';
  popoverMeta.dataset.pc = 'account-popover-meta';
  popoverHead.append(popoverTitle, popoverMeta);
  const popoverList = document.createElement('div');
  popoverList.className = 'pc-option-list';
  popoverList.dataset.pc = 'account-popover-list';
  popoverList.setAttribute('role', 'listbox');
  popover.append(popoverHead, popoverList);
  root.appendChild(popover);

  let popoverPointerActive = false;
  let pendingPopoverRows = null;
  const flushPendingPopoverRows = () => {
    if (popoverPointerActive || !pendingPopoverRows) {
      return;
    }
    popoverList.replaceChildren(...pendingPopoverRows);
    pendingPopoverRows = null;
  };

  popoverList.addEventListener(
    'pointerdown',
    () => {
      popoverPointerActive = true;
    },
    true,
  );
  const handlePointerEnd = () => {
    popoverPointerActive = false;
    flushPendingPopoverRows();
  };
  window.addEventListener('pointerup', handlePointerEnd, true);
  window.addEventListener('pointercancel', handlePointerEnd, true);

  const getGmailAccounts = () => options.state.accounts.filter((account) => account.provider === 'gmail');
  const getProtonAccounts = () => options.state.accounts.filter((account) => account.provider === 'proton');

  const createPopoverRow = (account) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pc-option';
    button.dataset.pc = 'account-row';
    button.dataset.accountId = account.id;
    button.dataset.active = account.active ? 'true' : 'false';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', account.active ? 'true' : 'false');

    const avatar = document.createElement('span');
    avatar.className = 'pc-avatar';
    avatar.dataset.provider = account.provider;
    avatar.textContent = options.helpers.getInitials(account.label);
    const avatarSeed = account.provider + ':' + String(account.email || account.label || account.id || account.provider).trim().toLowerCase();
    avatar.dataset.avatarArt = options.helpers.getAvatarArtIndex(avatarSeed);

    const copy = document.createElement('span');
    copy.className = 'pc-option-copy';
    const name = document.createElement('span');
    name.className = 'pc-option-name';
    name.textContent = account.label;
    const meta = document.createElement('span');
    meta.className = 'pc-option-meta';
    const providerCopy = account.email
      ? options.helpers.getProviderLabel(account.provider) + ' | ' + account.email
      : options.helpers.getProviderLabel(account.provider);
    if (account.active) {
      meta.textContent =
        account.unreadCount > 0
          ? providerCopy + ' | ' + options.helpers.formatUnreadCopy(account.unreadCount, 'in this inbox')
          : providerCopy + ' | Current account';
    } else if (account.unreadCount > 0) {
      meta.textContent = providerCopy + ' | ' + options.helpers.formatUnreadCopy(account.unreadCount, 'click to switch', 'click to switch');
    } else {
      meta.textContent = providerCopy + ' | Click to switch';
    }
    copy.append(name, meta);
    button.append(avatar, copy);

    if (account.unreadCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'pc-option-badge';
      badge.dataset.pc = 'account-row-unread';
      badge.textContent = options.helpers.clampBadge(account.unreadCount);
      button.appendChild(badge);
    } else {
      const mark = document.createElement('span');
      mark.className = 'pc-option-mark';
      button.appendChild(mark);
    }

    button.addEventListener('click', async () => {
      options.onToggleAccounts(false);
      options.requestRender();
      if (!account.active) {
        if (account.provider === 'gmail') {
          await options.queueAccountSwitchIntent({ kind: 'workspace', scope: 'gmail', accountId: account.id, folderId: 'INBOX' });
        } else {
          await options.queueAccountSwitchIntent({ kind: 'account', accountId: account.id });
        }
      }
    });
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      options.onOpenPanel();
    });
    return button;
  };

  const createUnifiedRow = (gmailAccounts) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pc-option';
    button.dataset.pc = 'account-row';
    button.dataset.accountId = 'unified';
    const isActive = gmailAccounts.some((account) => account.active);
    button.dataset.active = isActive ? 'true' : 'false';
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', isActive ? 'true' : 'false');

    const avatar = document.createElement('span');
    avatar.className = 'pc-avatar';
    avatar.dataset.provider = 'gmail';
    avatar.textContent = 'AG';
    avatar.dataset.avatarArt = options.helpers.getAvatarArtIndex('gmail:all');

    const copy = document.createElement('span');
    copy.className = 'pc-option-copy';
    const name = document.createElement('span');
    name.className = 'pc-option-name';
    name.textContent = 'All Gmail Accounts';
    const meta = document.createElement('span');
    meta.className = 'pc-option-meta';
    meta.textContent = 'View every Gmail account together';
    copy.append(name, meta);
    button.append(avatar, copy);

    const unifiedUnread = gmailAccounts.reduce((sum, account) => sum + Math.max(0, account.unreadCount || 0), 0);
    if (unifiedUnread > 0) {
      const badge = document.createElement('span');
      badge.className = 'pc-option-badge';
      badge.dataset.pc = 'account-row-unread';
      badge.textContent = options.helpers.clampBadge(unifiedUnread);
      button.appendChild(badge);
    } else {
      const mark = document.createElement('span');
      mark.className = 'pc-option-mark';
      button.appendChild(mark);
    }

    button.addEventListener('click', async () => {
      options.onToggleAccounts(false);
      options.requestRender();
      if (!isActive) {
        await options.queueAccountSwitchIntent({ kind: 'workspace', scope: 'unified', folderId: 'INBOX' });
      }
    });
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      options.onOpenPanel();
    });
    return button;
  };

  const renderTrigger = () => {
    const activeAccount = options.helpers.getActiveAccount();
    const totalUnread = options.helpers.getTotalUnread();
    const activeUnread = Math.max(0, activeAccount?.unreadCount || 0);
    const otherUnread = Math.max(0, totalUnread - activeUnread);
    const otherUnreadLabel =
      options.state.accounts.filter((account) => !account.active && Math.max(0, account.unreadCount || 0) > 0).length <= 1
        ? 'in another account'
        : 'in other accounts';

    triggerAvatar.textContent = options.helpers.getInitials(activeAccount?.label ?? '?');
    triggerAvatar.dataset.provider = activeAccount?.provider ?? 'proton';
    const triggerSeed = activeAccount
      ? activeAccount.provider + ':' + String(activeAccount.email || activeAccount.label || activeAccount.id || activeAccount.provider).trim().toLowerCase()
      : 'proton:default';
    triggerAvatar.dataset.avatarArt = options.helpers.getAvatarArtIndex(triggerSeed);
    triggerName.textContent = activeAccount?.label ?? options.appName;
    triggerSubline.textContent = options.helpers.summarizeTrigger();
    triggerBadge.hidden = totalUnread <= 0;
    triggerBadge.textContent = totalUnread > 0 ? options.helpers.clampBadge(totalUnread) : '';

    if (!activeAccount) {
      accountTrigger.title = options.appName;
      return;
    }
    if (activeUnread > 0 && otherUnread > 0) {
      accountTrigger.title =
        activeAccount.label +
        ' - ' +
        options.helpers.formatUnreadCopy(activeUnread, 'in this inbox') +
        ', ' +
        options.helpers.formatUnreadCopy(otherUnread, otherUnreadLabel);
    } else if (activeUnread > 0) {
      accountTrigger.title = activeAccount.label + ' - ' + options.helpers.formatUnreadCopy(activeUnread, 'in this inbox');
    } else if (otherUnread > 0) {
      accountTrigger.title = activeAccount.label + ' - ' + options.helpers.formatUnreadCopy(otherUnread, otherUnreadLabel);
    } else {
      accountTrigger.title = activeAccount.label;
    }
  };

  const renderPopover = () => {
    const sortAccounts = (accounts) =>
      [...accounts].sort((left, right) => {
        const activeDelta = Number(right.active) - Number(left.active);
        if (activeDelta !== 0) {
          return activeDelta;
        }
        const leftLabel = String(left.label || '').toLowerCase();
        const rightLabel = String(right.label || '').toLowerCase();
        if (leftLabel !== rightLabel) {
          return leftLabel.localeCompare(rightLabel);
        }
        const leftEmail = String(left.email || '').toLowerCase();
        const rightEmail = String(right.email || '').toLowerCase();
        return leftEmail.localeCompare(rightEmail);
      });

    const gmailAccounts = getGmailAccounts();
    const protonAccounts = sortAccounts(getProtonAccounts());
    const totalUnread = options.helpers.getTotalUnread();
    const totalAccounts = options.state.accounts.length;
    const accountSummary = totalAccounts === 1 ? '1 account' : String(totalAccounts) + ' accounts';
    popoverMeta.textContent =
      totalUnread > 0
        ? accountSummary + ', ' + (totalUnread === 1 ? '1 unread' : String(totalUnread) + ' unread')
        : accountSummary;
    const rows = [];
    if (gmailAccounts.length > 0) {
      rows.push(createUnifiedRow(gmailAccounts));
    }
    rows.push(...protonAccounts.map((account) => createPopoverRow(account)));
    if (popoverPointerActive) {
      pendingPopoverRows = rows;
    } else {
      popoverList.replaceChildren(...rows);
      pendingPopoverRows = null;
    }
  };

  accountTrigger.addEventListener('click', (event) => {
    event.stopPropagation();
    options.onToggleAccounts(!options.state.accountsOpen);
    options.requestRender();
  });

  settingsTrigger.addEventListener('click', (event) => {
    event.stopPropagation();
    options.onOpenPanel();
  });

  return {
    root,
    contains(target) {
      return root.contains(target);
    },
    syncState(accountsOpen, panelOpen) {
      root.dataset.open = accountsOpen ? 'true' : 'false';
      root.dataset.panelOpen = panelOpen ? 'true' : 'false';
      accountTrigger.setAttribute('aria-expanded', accountsOpen ? 'true' : 'false');
    },
    renderTrigger,
    renderPopover,
  };
}
`;
