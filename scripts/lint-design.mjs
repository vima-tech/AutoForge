#!/usr/bin/env node
/**
 * AutoForge Design System Static Gate (DESIGN.md)
 *
 * Checks:
 *  1. Zero undefined CSS custom properties `var(--*)` in src/index.css and src/**.{ts,tsx}.
 *  2. Zero unregistered `<Icon name="..." />` literals vs src/components/Icon.tsx.
 *  3. Zero native `<select>`, `window.confirm(`, or `alert(` in UI components/pages.
 *  4. Zero stray hardcoded hex colors in UI JSX styles (outside documented exceptions).
 *  5. WCAG 2.1 AA contrast gate across all 6 popular themes × dark/light modes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const CSS_PATH = path.join(SRC, 'index.css');
const ICON_PATH = path.join(SRC, 'components/Icon.tsx');

const errors = [];
const warnings = [];

function walk(dir, exts) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, exts));
    else if (exts.some(ext => ent.name.endsWith(ext))) out.push(full);
  }
  return out;
}

function rel(p) {
  return path.relative(ROOT, p);
}

const css = fs.readFileSync(CSS_PATH, 'utf8');
const tsFiles = walk(SRC, ['.ts', '.tsx']);

// ─── 1. CSS Variable Integrity ───────────────────────────────────────────────
const definedVars = new Set([
  // Runtime / inline custom properties set dynamically by components
  '--rs',
  '--ic-sz',
  '--theme-accent',
  '--report-fs',
]);
for (const m of css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) {
  definedVars.add(m[1]);
}

function checkVarRefs(filePath, text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
      const name = m[1];
      if (!definedVars.has(name)) {
        errors.push(`[css-var] Undefined ${name} at ${rel(filePath)}:${i + 1}`);
      }
    }
  }
}

checkVarRefs(CSS_PATH, css);
for (const f of tsFiles) {
  checkVarRefs(f, fs.readFileSync(f, 'utf8'));
}

// ─── 2. Icon Name Integrity ──────────────────────────────────────────────────
const iconSrc = fs.readFileSync(ICON_PATH, 'utf8');
const iconNames = new Set();
const iconsBlockMatch = iconSrc.match(/const (?:PATHS|ICONS)[\s\S]*?=\s*\{([\s\S]*?)\n\};/);
if (iconsBlockMatch) {
  for (const m of iconsBlockMatch[1].matchAll(/^\s*(?:'([^']+)'|"([^"]+)"|([a-zA-Z0-9_-]+))\s*:/gm)) {
    iconNames.add(m[1] || m[2] || m[3]);
  }
}

for (const f of tsFiles) {
  const text = fs.readFileSync(f, 'utf8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/<Icon\b[^>]*\bname=(?:"([^"]+)"|'([^']+)')/g)) {
      const name = m[1] || m[2];
      if (!iconNames.has(name)) {
        errors.push(`[icon] Missing icon "${name}" at ${rel(f)}:${i + 1}`);
      }
    }
  }
}

// ─── 3. Forbidden Primitives & Hardcoded Hex Guard ───────────────────────────
const HEX_ALLOWLIST = new Set([
  'src/theme.ts',
  'src/data/mock.ts',
  'src/components/Icon.tsx',
  'src/components/Titlebar.tsx',
]);

for (const f of tsFiles) {
  const r = rel(f);
  if (!r.endsWith('.tsx')) continue;
  const text = fs.readFileSync(f, 'utf8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue;

    if (/<select[\s>]/.test(line)) {
      errors.push(`[native-select] Use <Select> instead of <select> at ${r}:${i + 1}`);
    }
    if (/\bwindow\.confirm\s*\(/.test(line)) {
      errors.push(`[native-dialog] Use <ConfirmDialog> instead of window.confirm() at ${r}:${i + 1}`);
    }
    if (/(^|[^\w.])alert\s*\(/.test(line)) {
      errors.push(`[native-dialog] Use <Toast>/<Callout> instead of alert() at ${r}:${i + 1}`);
    }

    if (!HEX_ALLOWLIST.has(r)) {
      // Flag inline hex colors inside style/color props (allow #fff on QR canvas box)
      const hexMatches = [...line.matchAll(/['"`](#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))['"`]/g)];
      for (const m of hexMatches) {
        const hex = m[1].toLowerCase();
        // Allow pure white QR code quiet-zone canvas
        const nextLine = lines[i + 1] ?? '';
        if (hex === '#fff' && (/qr|QR/i.test(line) || /qr|QR/i.test(nextLine))) continue;
        // Allow swatch/palette color pickers in Settings (custom role color palette)
        if (r === 'src/pages/Settings.tsx' && /COLORS|palette|swatch|defaultColor/i.test(line)) continue;
        warnings.push(`[hardcoded-hex] Hardcoded ${m[1]} at ${r}:${i + 1}`);
      }
    }
  }
}

// ─── 4. WCAG 2.1 AA Contrast Gate (6 Popular Themes × Dark / Light) ──────────
function hexToRgb(hex) {
  const h = hex.trim().replace(/^#/, '');
  if (h.length === 3) {
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
  }
  if (h.length === 6) {
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  return null;
}

function relLuminance([r, g, b]) {
  const lin = c => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fgHex, bgHex) {
  const a = hexToRgb(fgHex);
  const b = hexToRgb(bgHex);
  if (!a || !b) return null;
  const l1 = relLuminance(a);
  const l2 = relLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// Strip CSS comments and parse top-level rule blocks
const cleanCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
const blockRegex = /([^{}]+)\{([^{}]+)\}/g;
const themeBlocks = [];
for (const m of cleanCss.matchAll(blockRegex)) {
  const selector = m[1].trim().replace(/\s+/g, ' ');
  const body = m[2];
  const vars = {};
  for (const vm of body.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
    vars[vm[1]] = vm[2].trim();
  }
  if (Object.keys(vars).length > 0) {
    themeBlocks.push({ selector, vars });
  }
}

const PALETTES = [
  'claude', 'github', 'linear', 'catppuccin', 'nord', 'tokyo',
];

function computeVars(palette, mode) {
  const acc = {};
  for (const { selector, vars } of themeBlocks) {
    const parts = selector.split(',').map(s => s.trim());
    let matched = false;
    for (const s of parts) {
      if (s === ':root') matched = true;
      else if (s === `[data-theme="${mode}"]`) matched = true;
      else if (s === `[data-palette="${palette}"]`) matched = true;
      else if (s === `[data-theme="${mode}"][data-palette="${palette}"]`) matched = true;
      else if (mode === 'light' && (s === 'html[data-theme="light"]' || s === 'html[data-theme="light"][data-palette]')) matched = true;
    }
    if (matched) Object.assign(acc, vars);
  }
  // Resolve simple var(--x) indirections (up to 4 hops)
  for (let hop = 0; hop < 4; hop++) {
    for (const [k, v] of Object.entries(acc)) {
      const m = v.match(/^var\(\s*(--[a-zA-Z0-9_-]+)\s*\)$/);
      if (m && acc[m[1]]) acc[k] = acc[m[1]];
    }
  }
  return acc;
}

const AA_TOKENS = [
  '--text', '--text-2', '--text-3',
  '--ember-text', '--green-text', '--blue-text', '--violet-text', '--red-text', '--amber-text',
];

let contrastChecks = 0;
let contrastFails = 0;
let minRatio = Infinity;
let minInfo = '';

for (const palette of PALETTES) {
  for (const mode of ['dark', 'light']) {
    const v = computeVars(palette, mode);
    const bg = v['--bg'];
    const bg2 = v['--bg-2'];
    if (!bg || !bg2) {
      errors.push(`[contrast] Missing --bg/--bg-2 for ${palette}/${mode}`);
      continue;
    }
    for (const tok of AA_TOKENS) {
      const fg = v[tok];
      if (!fg) {
        errors.push(`[contrast] Missing ${tok} for ${palette}/${mode}`);
        continue;
      }
      for (const [bgName, bgVal] of [['--bg', bg], ['--bg-2', bg2]]) {
        const cr = contrastRatio(fg, bgVal);
        if (cr === null) continue;
        contrastChecks++;
        if (cr < minRatio) {
          minRatio = cr;
          minInfo = `${palette}/${mode} ${tok} (${fg}) on ${bgName} (${bgVal})`;
        }
        if (cr < 4.5) {
          contrastFails++;
          errors.push(`[contrast] ${palette}/${mode} ${tok} (${fg}) on ${bgName} (${bgVal}) = ${cr.toFixed(2)}:1 (< 4.5:1)`);
        }
      }
    }
    // --text-faint >= 3.0:1 on --bg
    if (v['--text-faint']) {
      const cr = contrastRatio(v['--text-faint'], bg);
      if (cr !== null) {
        contrastChecks++;
        if (cr < 3.0) {
          contrastFails++;
          errors.push(`[contrast] ${palette}/${mode} --text-faint (${v['--text-faint']}) on --bg (${bg}) = ${cr.toFixed(2)}:1 (< 3.0:1)`);
        }
      }
    }
    // Primary button & user bubble foregrounds >= 4.5:1
    for (const [fgTok, bgTok] of [['--on-ember', '--ember'], ['--bubble-me-text', '--bubble-me']]) {
      const fg = v[fgTok];
      const bgVal = v[bgTok];
      if (!fg || !bgVal) continue;
      const cr = contrastRatio(fg, bgVal);
      if (cr === null) continue;
      contrastChecks++;
      if (cr < minRatio) {
        minRatio = cr;
        minInfo = `${palette}/${mode} ${fgTok} (${fg}) on ${bgTok} (${bgVal})`;
      }
      if (cr < 4.5) {
        contrastFails++;
        errors.push(`[contrast] ${palette}/${mode} ${fgTok} (${fg}) on ${bgTok} (${bgVal}) = ${cr.toFixed(2)}:1 (< 4.5:1)`);
      }
    }
  }
}

// ─── Report ──────────────────────────────────────────────────────────────────
console.log(`AutoForge Design Gate Summary:`);
console.log(`  CSS variables defined : ${definedVars.size}`);
console.log(`  Icons registered      : ${iconNames.size}`);
console.log(`  WCAG contrast checks  : ${contrastChecks} (${contrastFails} failed, lowest AA = ${minRatio.toFixed(2)}:1 @ ${minInfo})`);
console.log(`  Warnings              : ${warnings.length}`);
console.log(`  Errors                : ${errors.length}`);

if (warnings.length > 0) {
  console.log('\nWarnings:');
  for (const w of warnings) console.log('  ' + w);
}
if (errors.length > 0) {
  console.error('\nErrors:');
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('\nPASS: All design system checks passed.');
