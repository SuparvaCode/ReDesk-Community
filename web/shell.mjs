export function bindShell({ desk, navigate, hostBusy }) {
  const appMenu = document.querySelector('#app-menu');
  const menuToggle = document.querySelector('#menu-toggle');
  const commands = [...appMenu.querySelectorAll('button')];
  const group = appMenu.querySelector('.menu-actions');
  const nativePopover = typeof appMenu.showPopover === 'function';
  const nativeGroup = 'focusGroup' in HTMLElement.prototype;
  const settings = document.querySelector('#settings-dialog');
  const shell = document.querySelector('.shell');
  const panelToggle = document.querySelector('#panel-toggle');
  let enterMenu = false;

  if (nativePopover && !('commandForElement' in HTMLButtonElement.prototype)) {
    menuToggle.setAttribute('popovertarget', 'app-menu');
  }
  if (!nativeGroup) {
    group.setAttribute('role', 'menu');
    for (const command of commands) {
      command.setAttribute('role', 'menuitem');
      command.tabIndex = -1;
    }
  }

  const menuOpen = () => nativePopover ? appMenu.matches(':popover-open') : appMenu.hasAttribute('data-open');

  function menuState(open) {
    menuToggle.setAttribute('aria-expanded', String(open));
    if (open && enterMenu) commands[0].focus({ preventScroll: true });
    enterMenu = false;
  }

  function closeMenu(restoreFocus = false) {
    if (!menuOpen()) return;
    if (restoreFocus) menuToggle.focus({ preventScroll: true });
    if (nativePopover) appMenu.hidePopover();
    else {
      appMenu.removeAttribute('data-open');
      menuState(false);
    }
  }

  if (nativePopover) {
    appMenu.addEventListener('toggle', event => menuState(event.newState === 'open'));
  } else {
    document.addEventListener('pointerdown', event => {
      if (!appMenu.contains(event.target) && !menuToggle.contains(event.target)) closeMenu();
    });
  }
  menuToggle.addEventListener('click', event => {
    enterMenu = event.detail === 0;
    if (nativePopover) return;
    if (menuOpen()) closeMenu(true);
    else {
      appMenu.setAttribute('data-open', '');
      menuState(true);
    }
  });
  menuToggle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (menuOpen()) commands[0].focus({ preventScroll: true });
    else menuToggle.click();
  });
  appMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === 'Tab') {
      closeMenu(true);
      return;
    }
    const current = commands.indexOf(document.activeElement);
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = commands.length - 1;
    else if (!nativeGroup && ['ArrowDown', 'ArrowUp'].includes(event.key))
      next = (current + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length;
    else return;
    event.preventDefault();
    commands[next].focus({ preventScroll: true });
  });

  function openSettings() {
    if (settings.open) return;
    const busy = hostBusy();
    const availability = document.querySelector('#availability');
    availability.disabled = busy;
    document.querySelector('#availability-description').textContent = busy
      ? 'End the active session to change availability.'
      : 'Let others send a request to your address.';
    document.querySelector('#name-feedback').hidden = true;
    settings.showModal();
  }

  function changePage(page) {
    closeMenu(true);
    if (page === 'settings') return openSettings();
    navigate(page);
  }

  for (const control of document.querySelectorAll('[data-page]:is(button, a)')) {
    control.addEventListener('click', event => {
      event.preventDefault();
      changePage(control.dataset.page);
    });
  }

  function sidebarCollapsed(collapsed) {
    shell.toggleAttribute('data-collapsed', collapsed);
    panelToggle.setAttribute('aria-expanded', String(!collapsed));
    const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    panelToggle.setAttribute('aria-label', label);
    panelToggle.title = label;
  }
  sidebarCollapsed(localStorage.getItem('sidebar-collapsed') === 'true');
  panelToggle.addEventListener('click', () => {
    const collapsed = !shell.hasAttribute('data-collapsed');
    localStorage.setItem('sidebar-collapsed', String(collapsed));
    sidebarCollapsed(collapsed);
  });

  if (desk) {
    document.querySelector('.desktop-help').hidden = false;
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey ||
          document.querySelector('#request-dialog').open) return;
      if (event.key.toLowerCase() === 'k' && !settings.open) {
        event.preventDefault();
        changePage('new');
      } else if (event.key === ',') {
        event.preventDefault();
        changePage('settings');
      }
    });
  }

  const colorScheme = document.querySelector('meta[name="color-scheme"]');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const options = [...settings.querySelectorAll('input[name="theme"]')];
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  function syncTheme(choice) {
    const system = choice !== 'light' && choice !== 'dark';
    const systemTheme = systemDark.matches ? 'dark' : 'light';
    const resolved = system ? systemTheme : choice;
    colorScheme.content = system ? 'light dark' : choice;
    for (const option of options) option.checked = option.value === (system ? 'system' : choice);
    document.querySelector('#system-scheme').textContent = 'System is currently ' + systemTheme + '.';
    themeColor.content = resolved === 'dark' ? '#161719' : '#f5f3ef';
    if (desk) void desk.theme(resolved).catch(() => {});
  }
  for (const option of options) {
    option.addEventListener('change', () => {
      if (!option.checked) return;
      try {
        localStorage.setItem('color-scheme', option.value);
      } catch {
        // The preference still applies in this window.
      }
      syncTheme(option.value);
    });
  }
  systemDark.addEventListener('change', () => syncTheme(colorScheme.content));
  window.addEventListener('storage', event => {
    if (event.key === 'color-scheme' || event.key === null) syncTheme(event.newValue ?? 'dark');
  });
  syncTheme(colorScheme.content);
}
