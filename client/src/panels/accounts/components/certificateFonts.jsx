// Fonts available to certificate image templates. The first two groups cover
// the BSCT black-and-gold certificate direction; Google Fonts loads them in
// client/index.html and the backend bundles the same faces for PNG rendering.
export const CERT_FONT_GROUPS = [
  {
    label: 'Recommended certificate fonts',
    fonts: ['Cinzel', 'Cormorant Garamond', 'Great Vibes', 'Montserrat', 'Lato'],
  },
  {
    label: 'Cursive / Script',
    fonts: ['Pinyon Script', 'Alex Brush', 'Bickham Script Pro', 'Allura'],
  },
  {
    label: 'More fonts',
    fonts: [
      'Poppins', 'Open Sans', 'Playfair Display', 'Inter', 'Glacial Indifference',
      'Kelvinch', 'Kelvinch Italic', 'Podkova', 'Arial', 'Calibri', 'Cambria',
      'Georgia', 'Times New Roman', 'Verdana', 'Tahoma', 'Courier New', 'Impact',
      'Comic Sans MS', 'Segoe UI', 'Bookman Old Style',
    ],
  },
]

export const CERT_FONT_FAMILIES = CERT_FONT_GROUPS.flatMap((g) => g.fonts)

// Bickham Script Pro is a commercial font and is not loaded in the browser;
// fall back to Great Vibes so the preview still looks like calligraphy.
export const CERT_FONT_STACKS = {
  Cinzel: "'Cinzel', Georgia, serif",
  'Cormorant Garamond': "'Cormorant Garamond', Georgia, serif",
  'Great Vibes': "'Great Vibes', 'Pinyon Script', cursive",
  Montserrat: "'Montserrat', 'Segoe UI', sans-serif",
  Lato: "'Lato', 'Segoe UI', sans-serif",
  'Pinyon Script': "'Pinyon Script', 'Great Vibes', cursive",
  'Alex Brush': "'Alex Brush', 'Great Vibes', cursive",
  'Bickham Script Pro': "'Bickham Script Pro', 'Great Vibes', cursive",
  Allura: "'Allura', 'Great Vibes', cursive",
  'Playfair Display': "'Playfair Display', Georgia, serif",
}

export function certFontCss(family) {
  const f = String(family || 'Arial').trim() || 'Arial'
  return CERT_FONT_STACKS[f] || `'${f.replace(/'/g, '')}', sans-serif`
}

export function CertFontOptions() {
  return CERT_FONT_GROUPS.map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.fonts.map((f) => <option key={f} value={f}>{f}</option>)}
    </optgroup>
  ))
}
