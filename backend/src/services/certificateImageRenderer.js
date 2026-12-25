import sharp from 'sharp';
import { openSync } from 'fontkit';
import { existsSync } from 'node:fs';

// Image certificate renderer — composites styled text overlays onto the
// uploaded certificate background. No LibreOffice, no placeholder text in the
// image. Coordinates are always in the ORIGINAL image pixel space.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FONT_ASSETS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts');
const ASSETS_DIR = FONT_ASSETS;

const FONTS = [
  { name: 'Arial', weight: 400, style: 'normal', file: 'arial.ttf' },
  { name: 'Arial', weight: 700, style: 'normal', file: 'arialbd.ttf' },
  { name: 'Calibri', weight: 400, style: 'normal', file: 'calibri.ttf' },
  { name: 'Calibri', weight: 700, style: 'normal', file: 'calibrib.ttf' },
  { name: 'Cambria', weight: 400, style: 'normal', file: 'cambria.ttc' },
  { name: 'Cambria', weight: 700, style: 'normal', file: 'cambriab.ttf' },
  { name: 'Georgia', weight: 400, style: 'normal', file: 'georgia.ttf' },
  { name: 'Georgia', weight: 700, style: 'normal', file: 'georgiab.ttf' },
  { name: 'Times New Roman', weight: 400, style: 'normal', file: 'times.ttf' },
  { name: 'Times New Roman', weight: 700, style: 'normal', file: 'timesbd.ttf' },
  { name: 'Verdana', weight: 400, style: 'normal', file: 'verdana.ttf' },
  { name: 'Verdana', weight: 700, style: 'normal', file: 'verdanab.ttf' },
  { name: 'Tahoma', weight: 400, style: 'normal', file: 'tahoma.ttf' },
  { name: 'Tahoma', weight: 700, style: 'normal', file: 'tahomabd.ttf' },
  { name: 'Courier New', weight: 400, style: 'normal', file: 'cour.ttf' },
  { name: 'Courier New', weight: 700, style: 'normal', file: 'courbd.ttf' },
  { name: 'Impact', weight: 400, style: 'normal', file: 'impact.ttf' },
  { name: 'Comic Sans MS', weight: 400, style: 'normal', file: 'comic.ttf' },
  { name: 'Segoe UI', weight: 400, style: 'normal', file: 'segoeui.ttf' },
  { name: 'Segoe UI', weight: 700, style: 'normal', file: 'segoeuib.ttf' },
  { name: 'Bookman Old Style', weight: 400, style: 'normal', file: 'BOOKOS.TTF' },
  { name: 'Bookman Old Style', weight: 700, style: 'normal', file: 'BOOKOSB.TTF' },
  { name: 'Poppins', weight: 400, style: 'normal', file: 'Poppins-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Poppins', weight: 700, style: 'normal', file: 'Poppins-Bold.ttf', dir: ASSETS_DIR },
  { name: 'Montserrat', weight: 400, style: 'normal', file: 'Montserrat-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Montserrat', weight: 500, style: 'normal', file: 'Montserrat-Medium-inst.ttf', dir: ASSETS_DIR },
  { name: 'Montserrat', weight: 700, style: 'normal', file: 'Montserrat-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Open Sans', weight: 400, style: 'normal', file: 'OpenSans-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Open Sans', weight: 700, style: 'normal', file: 'OpenSans-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Playfair Display', weight: 400, style: 'normal', file: 'PlayfairDisplay-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Playfair Display', weight: 700, style: 'normal', file: 'PlayfairDisplay-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cinzel', weight: 400, style: 'normal', file: 'Cinzel-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cinzel', weight: 700, style: 'normal', file: 'Cinzel-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Inter', weight: 400, style: 'normal', file: 'Inter-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Inter', weight: 700, style: 'normal', file: 'Inter-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Lato', weight: 400, style: 'normal', file: 'Lato-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Lato', weight: 700, style: 'normal', file: 'Lato-Bold.ttf', dir: ASSETS_DIR },
  { name: 'Glacial Indifference', weight: 400, style: 'normal', file: 'GlacialIndifference-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Glacial Indifference', weight: 700, style: 'normal', file: 'GlacialIndifference-Bold.ttf', dir: ASSETS_DIR },
  { name: 'Kelvinch', weight: 400, style: 'normal', file: 'Kelvinch-Roman.ttf', dir: ASSETS_DIR },
  { name: 'Kelvinch', weight: 700, style: 'normal', file: 'Kelvinch-Bold.ttf', dir: ASSETS_DIR },
  { name: 'Kelvinch', weight: 400, style: 'italic', file: 'Kelvinch-Italic.ttf', dir: ASSETS_DIR },
  { name: 'Kelvinch', weight: 700, style: 'italic', file: 'Kelvinch-BoldItalic.ttf', dir: ASSETS_DIR },
  { name: 'Cormorant Garamond', weight: 400, style: 'normal', file: 'CormorantGaramond-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cormorant Garamond', weight: 500, style: 'normal', file: 'CormorantGaramond-Medium-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cormorant Garamond', weight: 700, style: 'normal', file: 'CormorantGaramond-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cormorant Garamond', weight: 400, style: 'italic', file: 'CormorantGaramond-Italic-inst.ttf', dir: ASSETS_DIR },
  { name: 'Cormorant Garamond', weight: 700, style: 'italic', file: 'CormorantGaramond-BoldItalic-inst.ttf', dir: ASSETS_DIR },
  { name: 'Podkova', weight: 400, style: 'normal', file: 'Podkova-Regular-inst.ttf', dir: ASSETS_DIR },
  { name: 'Podkova', weight: 700, style: 'normal', file: 'Podkova-Bold-inst.ttf', dir: ASSETS_DIR },
  { name: 'Great Vibes', weight: 400, style: 'normal', file: 'GreatVibes-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Pinyon Script', weight: 400, style: 'normal', file: 'PinyonScript-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Alex Brush', weight: 400, style: 'normal', file: 'AlexBrush-Regular.ttf', dir: ASSETS_DIR },
  { name: 'Allura', weight: 400, style: 'normal', file: 'Allura-Regular.ttf', dir: ASSETS_DIR },
];

export const FONT_FAMILIES = [...new Set(FONTS.map((f) => f.name))];

// Commercial calligraphy face — resvg has no Bickham Script Pro file, so draw
// it with the closest bundled script face instead of falling back to Inter.
const FAMILY_ALIASES = { 'Bickham Script Pro': 'Great Vibes' };

const FONT_DIRS = ['C:\\Windows\\Fonts', '/usr/share/fonts', '/usr/local/share/fonts', '/Library/Fonts', '/System/Library/Fonts'];

// A missing family must degrade to a bundled, normal-case font — never to
// whatever font happens to sit first on disk. (Cinzel, the first bundled file
// alphabetically, draws every glyph as a capital, so an unmatched family used
// to silently render "ALL CAPS".)
const FALLBACK_FAMILY = 'Inter'; // bundled in FONT_ASSETS

const fontCache = new Map();

// Family names saved by older templates sometimes carry the style as a suffix
// ("Kelvinch Italic", "Arial Bold"). Split that back into family + weight/style
// so the right face file is measured and drawn.
function parseFamily(raw) {
  let s = String(raw || 'Arial').trim() || 'Arial';
  let italic = false;
  let bold = false;
  s = s.replace(/\bBold\b/gi, () => { bold = true; return '' });
  s = s.replace(/\bItalic\b/gi, () => { italic = true; return '' });
  s = s.replace(/\b(Regular|Medium)\b/gi, '').replace(/\s+/g, ' ').trim() || 'Arial';
  s = FAMILY_ALIASES[s] || s;
  return { family: s, italic, bold };
}

function bucketWeight(weight, bold) {
  const n = Number(weight) || 400;
  if (bold || n >= 600) return 700;
  if (n >= 500) return 500;
  return 400;
}

function isItalicStyle(style, parsed) {
  return String(style?.fontStyle || '').toLowerCase() === 'italic' || !!parsed?.italic;
}

function fontPathFor(family, weight, italic) {
  const parsed = parseFamily(family);
  const base = parsed.family;
  const wantItalic = !!italic || parsed.italic;
  const w = bucketWeight(parsed.bold ? 700 : weight, parsed.bold);
  const candidates = [];
  const push = (wt, it) => {
    if (!candidates.some((c) => c.wt === wt && c.it === it)) candidates.push({ wt, it });
  };
  push(w, wantItalic);
  if (w === 700) push(500, wantItalic);
  push(400, wantItalic);
  if (wantItalic) {
    push(w, false);
    if (w === 700) push(500, false);
    push(400, false);
  }
  for (const c of candidates) {
    const pick = FONTS.find((f) => f.name === base && f.weight === c.wt && f.style === (c.it ? 'italic' : 'normal'));
    if (!pick) continue;
    for (const dir of (pick.dir ? [pick.dir, ...FONT_DIRS] : FONT_DIRS)) {
      const p = `${dir}/${pick.file}`;
      if (existsSync(p)) return p;
    }
  }
  return null;
}

function getFont(family, weight, italic) {
  const key = `${family || 'Arial'}|${weight || 400}|${italic ? 1 : 0}`;
  if (fontCache.has(key)) return fontCache.get(key);
  const parsed = parseFamily(family);
  let font = null;
  for (const candidate of [family, parsed.family, FALLBACK_FAMILY, 'Arial']) {
    const p = fontPathFor(candidate, weight, italic);
    if (!p) continue;
    try { font = openSync(p); break; } catch { /* try the next candidate */ }
  }
  fontCache.set(key, font);
  return font;
}

// The family name written into the SVG has to be one resvg can actually find;
// resvg's own fallback picks the first loaded font, which may be an all-caps
// display face. Resolve to a family whose file exists on this machine.
function resolveSvgFamily(family) {
  const { family: base } = parseFamily(family);
  if (fontPathFor(base, 400, false) || fontPathFor(base, 700, false) || fontPathFor(base, 400, true)) return base;
  return FALLBACK_FAMILY;
}

function measure(font, text, size, letterSpacing = 0) {
  if (!font) return text.length * size * 0.55;
  try {
    const run = font.layout(text);
    const advance = run.advanceWidth / font.unitsPerEm;
    return advance * size + Math.max(0, text.length - 1) * letterSpacing;
  } catch {
    // Some fonts expose broken OTL tables that crash fontkit’s layout engine.
    // Degrade to a conservative average-width estimate so rendering still works.
    return text.length * size * 0.55 + Math.max(0, text.length - 1) * letterSpacing;
  }
}

function wrapText(font, text, size, maxWidth, letterSpacing) {
  const paragraphs = String(text ?? '').split(/\r?\n/);
  const lines = [];
  for (const para of paragraphs) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { lines.push(''); continue; }
      // Hard-break words that alone exceed the box width, so long unbroken
      // strings wrap to the next line instead of overflowing.
      const broken = [];
      for (let w of words) {
        if (measure(font, w, size, letterSpacing) <= maxWidth) { broken.push(w); continue; }
        let chunk = '';
        for (const ch of w) {
          if (measure(font, chunk + ch, size, letterSpacing) <= maxWidth || !chunk) chunk += ch;
          else { broken.push(chunk); chunk = ch; }
        }
        if (chunk) broken.push(chunk);
      }
      let line = broken[0];
      for (let i = 1; i < broken.length; i += 1) {
        const candidate = `${line} ${broken[i]}`;
        if (measure(font, candidate, size, letterSpacing) <= maxWidth) line = candidate;
        else { lines.push(line); line = broken[i]; }
      }
      lines.push(line);
  }
  return lines;
}

function layoutField(font, value, style) {
  const maxWidth = Math.max(10, Number(style.width) || 100);
  const maxH = Math.max(10, Number(style.height) || 40);
  const lineHeight = Number(style.lineHeight) > 0 ? Number(style.lineHeight) : 1.2;
  const letterSpacing = Number(style.letterSpacing) || 0;
  const autoFit = style.autoFit !== false;
  const minSize = Math.max(6, Number(style.minFontSize) || 12);
  let size = Math.max(minSize, Number(style.fontSize) || 32);
  let lines = wrapText(font, value, size, maxWidth, letterSpacing);
  if (autoFit) {
    // Shrink until everything fits the box.
    let guard = 0;
    while (guard < 200 && size > minSize &&
      (lines.length * size * lineHeight > maxH || lines.some((l) => measure(font, l, size, letterSpacing) > maxWidth))) {
      size -= 1;
      lines = wrapText(font, value, size, maxWidth, letterSpacing);
      guard += 1;
    }
  }
  return { size, lines, lineHeight, letterSpacing };
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function svgForField(style, value, font) {
  const x = Number(style.x) || 0;
  const y = Number(style.y) || 0;
  const w = Math.max(10, Number(style.width) || 100);
  const h = Math.max(10, Number(style.height) || 40);
  const align = ['left', 'center', 'right', 'justify'].includes(style.textAlign) ? style.textAlign : 'center';
  const svgFamilyRaw = String(style.fontFamily || 'Arial');
  const parsedFamily = parseFamily(svgFamilyRaw);
  const svgFontFamily = resolveSvgFamily(svgFamilyRaw);
  const svgItalic = isItalicStyle(style, parsedFamily);
  const svgWeight = bucketWeight(style.fontWeight, parsedFamily.bold);
  const valign = ['top', 'middle', 'bottom'].includes(style.verticalAlign) ? style.verticalAlign : 'middle';
  const color = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(String(style.color || '')) ? style.color : '#111111';
  const { size, lines, lineHeight, letterSpacing } = layoutField(font, value, style);
  const lineH = size * lineHeight;
  const totalH = lines.length * lineH;
  const startY = valign === 'top' ? y : valign === 'bottom' ? y + h - totalH : y + (h - totalH) / 2;
  const anchorX = align === 'left' ? x + 4 : align === 'right' ? x + w - 4 : x + w / 2;
  const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
  let ascent = size * 0.8;
  if (font) {
    try { ascent = (font.ascent / font.unitsPerEm) * size; } catch { /* keep estimate */ }
  }
  const tspans = lines.map((line, i) => {
    const ly = startY + i * lineH + ascent;
    if (align === 'justify') {
      const words = line.split(/\s+/).filter(Boolean);
      if (i < lines.length - 1 && words.length > 1) {
        const wordWidths = words.map((w) => measure(font, w, size, letterSpacing));
        const total = wordWidths.reduce((a, b) => a + b, 0);
        const gap = (w - total) / (words.length - 1);
        let cx = x + 4;
        let out = '';
        words.forEach((wl, wi) => {
          out += `<text x="${cx}" y="${ly}" font-family="${escapeXml(svgFontFamily)}" font-size="${size}" font-weight="${svgWeight}" font-style="${svgItalic ? 'italic' : 'normal'}" fill="${escapeXml(color)}" text-anchor="start" letter-spacing="${letterSpacing}">${escapeXml(wl)}</text>`;
          cx += wordWidths[wi] + gap + letterSpacing;
        });
        return out;
      }
      return `<text x="${x + 4}" y="${ly}" font-family="${escapeXml(svgFontFamily)}" font-size="${size}" font-weight="${svgWeight}" font-style="${svgItalic ? 'italic' : 'normal'}" fill="${escapeXml(color)}" text-anchor="start" letter-spacing="${letterSpacing}">${escapeXml(line)}</text>`;
    }
    return `<text x="${anchorX}" y="${ly}" font-family="${escapeXml(svgFontFamily)}" font-size="${size}" font-weight="${svgWeight}" font-style="${svgItalic ? 'italic' : 'normal'}" fill="${escapeXml(color)}" text-anchor="${anchor}" letter-spacing="${letterSpacing}">${escapeXml(line)}</text>`;
  }).join('');
  return tspans;
}

// Renders the final PNG: background image + styled field values.
export async function renderImageCertificate(imageBuffer, fields, values) {
  const meta = await sharp(imageBuffer).metadata();
  const width = meta.width;
  const height = meta.height;
  let overlays = '';
  for (const f of fields || []) {
    const style = f.style || {};
    if (style.hidden) continue;
    const raw = values && values[f.field_key] != null ? String(values[f.field_key]) : null;
    // A field default always fills an empty/missing value, whether the field
    // is required or optional — no value and no default stays blank.
    const value = raw != null && raw.trim() !== ''
      ? raw
      : String(f.default_value ?? '');
    if (!value) continue;
    const parsed = parseFamily(style.fontFamily);
    const font = getFont(style.fontFamily, style.fontWeight, isItalicStyle(style, parsed));
    overlays += svgForField({ ...style, x: style.x ?? f.position_x, y: style.y ?? f.position_y, width: style.width ?? f.width, height: style.height ?? f.height }, value, font);
  }
  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${overlays}</svg>`;
  const { Resvg } = await import('@resvg/resvg-js');
  const resvg = new Resvg(svg, {
    font: {
      fontDirs: [FONT_ASSETS, 'C:\\Windows\\Fonts', '/usr/share/fonts', '/usr/local/share/fonts', '/Library/Fonts', '/System/Library/Fonts'].filter((d) => existsSync(d)),
      loadSystemFonts: true,
      defaultFontFamily: FALLBACK_FAMILY,
    },
  });
  const overlay = Buffer.from(resvg.render().asPng());
  const png = await sharp(imageBuffer)
    .composite([{ input: overlay, top: 0, left: 0 }])
    .png()
    .toBuffer();
  return { buffer: png, width, height };
}

export async function getImageDimensions(buffer) {
  try {
    const meta = await sharp(buffer).metadata();
    if (!meta.width || !meta.height) return null;
    return { width: meta.width, height: meta.height, format: meta.format };
  } catch {
    return null;
  }
}
