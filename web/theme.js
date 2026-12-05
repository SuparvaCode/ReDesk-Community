document.documentElement.classList.toggle('is-desktop', Boolean(window.desk));
try {
  const pref = localStorage.getItem('color-scheme');
  const choice = pref === 'light' || pref === 'system' ? pref : 'dark';
  document.querySelector('meta[name="color-scheme"]').content = choice === 'system' ? 'light dark' : choice;
} catch {
  // The system scheme is available even when site storage is blocked.
}
