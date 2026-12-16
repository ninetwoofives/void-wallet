// Writes the standalone logo files: an animated SVG (README, web page) and a still favicon.
// Standalone files spin with SVG's own animation, which works inside <img> tags too.
import { logoSvg } from '../src/logo.js';
const SPIN = '<animateTransform attributeName="transform" type="rotate" from="0" to="-360" dur="9s" repeatCount="indefinite"/>';
export const animatedLogo = (size) => logoSvg({ size, spin: false, glow: false, badge: true }).replace('<g class="vspin">', `<g class="vspin">${SPIN}`);
export const stillLogo = (size) => logoSvg({ size, spin: false, glow: false, badge: true });
