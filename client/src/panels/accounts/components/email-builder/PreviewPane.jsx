export default function PreviewPane({ html, loading, error }) {
  return (
    <aside className="eb-preview-card eb-preview-clean">
      {error ? <div className="be-alert">{error}</div> : null}
      <div className="eb-preview-frame-wrap">
        {html ? (
          <iframe
            className="eb-preview-frame is-desktop"
            title="Email preview"
            srcDoc={html}
            sandbox=""
          />
        ) : (
          <div className="eb-empty-note">{loading ? 'Rendering preview...' : 'Add a block to see the preview.'}</div>
        )}
      </div>
    </aside>
  );
}
