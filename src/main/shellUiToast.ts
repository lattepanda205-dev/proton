export const SHELL_UI_TOAST_SOURCE = String.raw`
function createShellToastApi(options) {
  const showToast = (message, tone = 'info') => {
    if (!message) {
      return;
    }
    const toast = document.createElement('div');
    toast.className = 'pc-toast';
    toast.dataset.pc = 'toast';
    toast.dataset.tone = tone;
    toast.textContent = message;
    options.toastRack.appendChild(toast);
    window.setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(6px)';
      toast.style.transition = 'opacity 140ms ease, transform 140ms ease';
      window.setTimeout(() => toast.remove(), 160);
    }, 3200);
  };

  const updateCapabilityWarnings = () => {
    if (!options.state.runtime) {
      return;
    }
    if (options.state.runtime.clipboardReady === false && !options.state.capabilityWarnings.clipboardReady) {
      options.state.capabilityWarnings.clipboardReady = true;
      showToast('Clipboard access is currently unavailable.', 'warn');
    }
    if (options.state.runtime.fileAccessReady === false && !options.state.capabilityWarnings.fileAccessReady) {
      options.state.capabilityWarnings.fileAccessReady = true;
      showToast('File selection may be blocked for this page.', 'warn');
    }
  };

  return {
    showToast,
    updateCapabilityWarnings,
  };
}
`;
