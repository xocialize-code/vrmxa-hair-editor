// Light and dark (DES-4). The system's setting decides until the person switches with the top-bar
// button; that choice is remembered on this computer. `?theme=light|dark` in the address forces a
// look for one visit without remembering it (the screenshot tool uses it).
import { reactive } from 'vue';

export const THEME_KEY = 'vrmxa-theme';
export const look = reactive({ dark: false, choice: null });

const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** The look asked for in the address, in the query or in the hash's query. */
export function forcedLook(loc = window.location) {
  const fromSearch = new URLSearchParams(loc.search).get('theme');
  const hashQuery = (loc.hash || '').split('?')[1];
  const fromHash = hashQuery ? new URLSearchParams(hashQuery).get('theme') : null;
  const v = fromSearch || fromHash;
  return v === 'light' || v === 'dark' ? v : null;
}

function saved() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function applyLook() {
  look.dark = look.choice ? look.choice === 'dark' : !!media()?.matches;
  document.documentElement.classList.toggle('dark', look.dark);
}

let listening = false;
export function initLook() {
  look.choice = forcedLook() || saved();
  applyLook();
  const mq = media();
  if (mq && !listening) {
    listening = true;
    mq.addEventListener?.('change', () => {
      if (!look.choice) applyLook();
    });
  }
}

/** The top-bar button: switch to the other look and remember it. */
export function toggleLook() {
  look.choice = look.dark ? 'light' : 'dark';
  try {
    localStorage.setItem(THEME_KEY, look.choice);
  } catch {}
  applyLook();
}
