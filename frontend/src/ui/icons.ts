/** Hand-drawn 24px stroke icons; all inherit `currentColor`. */
const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  mic: svg(
    '<rect x="9" y="2.8" width="6" height="11.2" rx="3"/><path d="M5.6 11.2a6.4 6.4 0 0 0 12.8 0"/><path d="M12 17.6v3.2"/><path d="M8.8 20.8h6.4"/>',
  ),
  arrowUp: svg('<path d="M12 19V5"/><path d="M6.2 10.8 12 5l5.8 5.8"/>'),
  close: svg('<path d="m6.5 6.5 11 11"/><path d="m17.5 6.5-11 11"/>'),
  moon: svg('<path d="M19.6 14.8A8.2 8.2 0 0 1 9.2 4.4a8.2 8.2 0 1 0 10.4 10.4Z"/>'),
  panel: svg(
    '<rect x="3.2" y="4.4" width="17.6" height="15.2" rx="4"/><path d="M14.8 4.8v14.4"/><path d="M7.2 9.2h3.6"/><path d="M7.2 12.4h3.6"/>',
  ),
  working: svg(
    '<path d="M12 3.4v3"/><path d="M12 17.6v3"/><path d="M3.4 12h3"/><path d="M17.6 12h3"/><rect x="7.2" y="7.2" width="9.6" height="9.6" rx="3"/>',
  ),
  sleep: svg('<path d="M19.6 14.8A8.2 8.2 0 0 1 9.2 4.4a8.2 8.2 0 1 0 10.4 10.4Z"/><path d="M15.2 5.4h2.8l-2.8 3h2.8"/>'),
  listener: svg(
    '<path d="M5 10.5a8.5 8.5 0 0 1 14 0"/><path d="M8 13a5 5 0 0 1 8 0"/><circle cx="12" cy="16" r="1.2" fill="currentColor" stroke="none"/>',
  ),
  send: svg('<path d="M12 19V5"/><path d="M6.2 10.8 12 5l5.8 5.8"/>'),
  trace: svg(
    '<path d="M6 4.2v15.6"/><circle cx="6" cy="8.2" r="1.9" fill="currentColor" stroke="none"/><circle cx="6" cy="15.8" r="1.9" fill="currentColor" stroke="none"/><path d="M11.2 8.2h7.6"/><path d="M11.2 15.8h5"/>',
  ),
  gear: svg(
    '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  ),
};

export const LOGO_MARK = `<img class="brand__mark" src="${import.meta.env.BASE_URL}icon.svg" width="34" height="34" alt="" draggable="false" />`;
