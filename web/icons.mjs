const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11 1.5 1.5m0-14-1.5 1.5m-11 11L5 19"/>',
  moon: '<path d="M20.8 14.2A8.6 8.6 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z"/>',
  'screen-up': '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8m-4-7V7m-2.5 2.5L12 7l2.5 2.5"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18m-12 0v11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sliders: '<path d="M5 4v16m7-16v16m7-16v16M3 9h4m3 6h4m3-7h4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.1-3 4m.1 3h.01"/>',
  laptop: '<path d="M5 17V6a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v11M3 17h18v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 .4l4-4a4 4 0 0 0-5.7-5.7L12 6m2 5a4 4 0 0 0-6-.4l-4 4a4 4 0 0 0 5.7 5.7l2.3-2.3"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  shield: '<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10z"/><path d="m9 12 2 2 4-4"/>',
  windows: '<path d="M3 4h8v7H3zm10-1 8-1v9h-8zM3 13h8v7H3zm10 0h8v9l-8-1z"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  'arrow-up-right': '<path d="M6 18 18 6M8 6h10v10"/>',
  'arrow-right': '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  hash: '<path d="M10 3 8 21m8-18-2 18M4 9h16M4 15h16"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  power: '<path d="M12 2v10m-5.6-7a8 8 0 1 0 11.2 0"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01m4-.01h.01m4-.01h.01m4-.01h.01M6 13h.01m4-.01h.01m4-.01h.01m4-.01h.01M9 16h6"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  expand: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  'folder-clock': '<path d="M12 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5l2 2h8a2 2 0 0 1 2 2v2"/><circle cx="17.5" cy="16.5" r="4.5"/><path d="M17.5 14.5v2.2l1.2.8"/>'
};
export function icon(name) {
  const element = document.createElement('i');
  element.dataset.icon = name;
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || '') + '</svg>';
  return element;
}
export function decorate() {
  for (const node of document.querySelectorAll('i[data-icon]')) node.replaceWith(icon(node.dataset.icon));
}
