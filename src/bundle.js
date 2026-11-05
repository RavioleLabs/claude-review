// The overlay served to browsers: a config line, the UI strings (src/i18n.js without `export`) and src/overlay.js.
import { readFileSync } from 'node:fs';
import { FRAME_NAME } from './pages.js';

export function overlayBundle({ endpoint = '/__review', lang = 'auto', reload = false, generation = null, publish = null, board = false } = {}) {
  const strings = readFileSync(new URL('./i18n.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  const overlay = readFileSync(new URL('./overlay.js', import.meta.url), 'utf8');
  return `const CONFIG = ${JSON.stringify({ endpoint, lang, frameName: FRAME_NAME, reload, generation, publish, board })};\n${strings}\n${overlay}`;
}
