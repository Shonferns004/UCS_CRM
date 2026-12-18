import { useEffect, useState } from 'react';

const DARK_PREVIEW_CSS = `<style id="eb-preview-dark-theme">
  html, body { background: #0b1220 !important; }
  body > table, body > table > tbody > tr > td { background: #0b1220 !important; }
  .eb-content { background: #111827 !important; }
  .eb-content table, .eb-content tr, .eb-content td:not([bgcolor]) { background-color: transparent !important; }
  .eb-content h1, .eb-content h2, .eb-content h3, .eb-content p,
  .eb-content div, .eb-content li, .eb-content span,
  .eb-content strong, .eb-content em, .eb-content u, .eb-content s { color: #e5e7eb !important; }
  .eb-content td:not([bgcolor]) a { color: #7dd3fc !important; }
  .eb-content img { opacity: 0.96; }
</style>`;

function themedHtml(html, theme) {
  if (!html || theme !== 'dark') return html;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${DARK_PREVIEW_CSS}</head>`);
  return `${DARK_PREVIEW_CSS}${html}`;
}

function SunIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

function ExpandIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
      <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export default function PreviewPane({
  html,
  loading,
  error,
  device,
  onDeviceChange,
  sample,
  onSampleChange,
}) {
  const [theme, setTheme] = useState('light');
  const [fullscreen, setFullscreen] = useState(false);
  const bytes = html ? new TextEncoder().encode(html).length : 0;
  const kb = bytes ? (bytes / 1024).toFixed(1) : '0';
  const heavy = bytes > 102 * 1024;
  const previewHtml = themedHtml(html, theme);

  useEffect(() => {
    if (!fullscreen) return undefined;
    const onKeyDown = (event) => { if (event.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen]);

  const deviceToggle = (
    <div className="eb-device-toggle">
      <button type="button" className={device === 'desktop' ? 'is-active' : ''} onClick={() => onDeviceChange('desktop')}>Desktop</button>
      <button type="button" className={device === 'mobile' ? 'is-active' : ''} onClick={() => onDeviceChange('mobile')}>Mobile</button>
    </div>
  );

  const themeButton = (
    <button
      type="button"
      className="eb-preview-tool-btn"
      onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
      title={theme === 'dark' ? 'Switch preview to light mode' : 'Switch preview to dark mode'}
      aria-label={theme === 'dark' ? 'Switch preview to light mode' : 'Switch preview to dark mode'}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
      <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
    </button>
  );

  const sampleInputs = (
    <div className="eb-preview-sample">
      <input
        className="be-input"
        value={sample.name}
        onChange={(e) => onSampleChange({ ...sample, name: e.target.value })}
        placeholder="Sample name"
        aria-label="Sample name"
      />
      <input
        className="be-input"
        value={sample.email}
        onChange={(e) => onSampleChange({ ...sample, email: e.target.value })}
        placeholder="Sample email"
        aria-label="Sample email"
      />
    </div>
  );

  return (
    <>
      <aside className="eb-preview-card">
        <div className="eb-preview-head">
          <strong>Live preview</strong>
          <div className="eb-preview-tools">
            {deviceToggle}
            {themeButton}
            <button
              type="button"
              className="eb-preview-tool-btn is-icon"
              onClick={() => setFullscreen(true)}
              title="Fullscreen preview"
              aria-label="Open fullscreen preview"
            >
              <ExpandIcon />
            </button>
          </div>
        </div>

        {sampleInputs}

        {error ? <div className="be-alert">{error}</div> : null}

        <div className={`eb-preview-frame-wrap${theme === 'dark' ? ' is-dark' : ''}`}>
          {html ? (
            <iframe
              className={`eb-preview-frame is-${device}`}
              title="Email preview"
              srcDoc={previewHtml}
              sandbox=""
            />
          ) : (
            <div className="eb-empty-note">{loading ? 'Rendering preview...' : 'Add a block to see the preview.'}</div>
          )}
        </div>

        <div className="eb-preview-meta">
          {loading ? 'Rendering...' : `HTML size: ${kb} KB`}
          {heavy ? ' — Getting close to Gmail’s 102 KB clipping limit.' : ''}
        </div>
      </aside>

      {fullscreen ? (
        <div
          className={`eb-preview-modal${theme === 'dark' ? ' is-dark' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen email preview"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setFullscreen(false); }}
        >
          <div className="eb-preview-modal-panel">
            <div className="eb-preview-modal-head">
              <strong>Live preview</strong>
              <div className="eb-preview-modal-samples">
                <input
                  className="be-input"
                  value={sample.name}
                  onChange={(e) => onSampleChange({ ...sample, name: e.target.value })}
                  placeholder="Sample name"
                  aria-label="Sample name"
                />
                <input
                  className="be-input"
                  value={sample.email}
                  onChange={(e) => onSampleChange({ ...sample, email: e.target.value })}
                  placeholder="Sample email"
                  aria-label="Sample email"
                />
              </div>
              <div className="eb-preview-tools">
                {deviceToggle}
                {themeButton}
                <button
                  type="button"
                  className="eb-preview-tool-btn is-icon"
                  onClick={() => setFullscreen(false)}
                  title="Close fullscreen preview"
                  aria-label="Close fullscreen preview"
                >
                  <CloseIcon />
                </button>
              </div>
            </div>
            {error ? <div className="be-alert">{error}</div> : null}
            <div className="eb-preview-modal-body">
              {html ? (
                <iframe
                  className={`eb-preview-frame is-${device} is-fullscreen`}
                  title="Fullscreen email preview"
                  srcDoc={previewHtml}
                  sandbox=""
                />
              ) : (
                <div className="eb-empty-note">{loading ? 'Rendering preview...' : 'Add a block to see the preview.'}</div>
              )}
            </div>
            <div className="eb-preview-modal-meta">
              {loading ? 'Rendering...' : `HTML size: ${kb} KB`}
              {heavy ? ' — Getting close to Gmail’s 102 KB clipping limit.' : ''}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
