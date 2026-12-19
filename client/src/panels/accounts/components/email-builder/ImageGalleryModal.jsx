import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiGet, apiDelete } from '../../api/auth';
import { Check, Image as ImageIcon, RefreshCw, Trash2, X } from 'lucide-react';

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ImageGalleryModal({ open, currentUrl = '', onClose, onPick, onDeleted }) {
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState('');
  const [broken, setBroken] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiGet('/accounts/bulk-email/assets?limit=200');
      const list = Array.isArray(data?.assets) ? data.assets : Array.isArray(data) ? data : [];
      setAssets(list);
    } catch (e) {
      setError(e?.message || 'Could not load the Cloudinary gallery.');
      setAssets([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setError('');
    setBroken({});
    load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !deleting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, deleting, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter((a) => `${a.filename || ''} ${a.publicId || ''}`.toLowerCase().includes(q));
  }, [assets, query]);

  const removeAsset = async (asset) => {
    if (!asset || deleting) return;
    const ok = window.confirm(
      `Delete "${asset.filename || 'this image'}" from Cloudinary?\n\n`
      + 'This removes it from the gallery permanently and can break any template or email that uses this image URL.',
    );
    if (!ok) return;
    setDeleting(asset.publicId);
    setError('');
    try {
      await apiDelete(`/accounts/bulk-email/assets?publicId=${encodeURIComponent(asset.publicId)}`);
      setAssets((prev) => prev.filter((a) => a.publicId !== asset.publicId));
      setBroken((prev) => {
        if (!prev[asset.publicId]) return prev;
        const next = { ...prev };
        delete next[asset.publicId];
        return next;
      });
      onDeleted?.(asset.url);
    } catch (e) {
      setError(e?.message || 'Could not delete the image from Cloudinary.');
    } finally {
      setDeleting('');
    }
  };

  if (!open) return null;

  const pick = (asset) => {
    if (!asset?.url) return;
    onPick?.(asset.url);
    onClose?.();
  };

  return createPortal(
    <div
      className="eb-gallery-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !deleting) onClose?.(); }}
    >
      <div className="eb-gallery-modal" role="dialog" aria-modal="true" aria-label="Cloudinary image gallery">
        <div className="eb-gallery-head">
          <div className="eb-gallery-head-copy">
            <h3>Cloudinary Gallery</h3>
            <p>Pick an uploaded image to reuse it, or delete it from Cloudinary.</p>
          </div>
          <button type="button" className="eb-gallery-close" onClick={onClose} disabled={!!deleting} aria-label="Close gallery">
            <X size={16} />
          </button>
        </div>

        <div className="eb-gallery-toolbar">
          <label className="eb-gallery-search">
            <ImageIcon size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search images..."
              aria-label="Search gallery images"
            />
          </label>
          <span className="eb-gallery-count">{filtered.length} image{filtered.length === 1 ? '' : 's'}</span>
          <button type="button" className="eb-gallery-refresh" onClick={load} disabled={loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {error && <div className="eb-gallery-error">{error}</div>}

        <div className="eb-gallery-body">
          {loading ? (
            <div className="eb-gallery-empty">Loading Cloudinary images...</div>
          ) : filtered.length === 0 ? (
            <div className="eb-gallery-empty">
              {assets.length === 0
                ? 'No Cloudinary images yet. Upload an image from a block, then reuse it here.'
                : 'No gallery images match this search.'}
            </div>
          ) : (
            <div className="eb-gallery-grid">
              {filtered.map((asset) => {
                const isCurrent = Boolean(currentUrl && asset.url === currentUrl);
                const isDeleting = deleting === asset.publicId;
                return (
                  <div
                    key={asset.publicId}
                    className={`eb-gallery-tile${isCurrent ? ' is-current' : ''}`}
                    title={asset.filename || 'Cloudinary image'}
                  >
                    <button
                      type="button"
                      className="eb-gallery-tile-btn"
                      onClick={() => pick(asset)}
                      aria-label={`Use ${asset.filename || 'image'}`}
                    >
                      {broken[asset.publicId] ? (
                        <span className="eb-gallery-broken"><ImageIcon size={22} /> Preview unavailable</span>
                      ) : (
                        <img
                          src={asset.url}
                          alt={asset.filename || 'Cloudinary image'}
                          loading="lazy"
                          onError={() => setBroken((prev) => ({ ...prev, [asset.publicId]: true }))}
                        />
                      )}
                      {isCurrent && <span className="eb-gallery-current"><Check size={11} /> In use</span>}
                    </button>
                    <button
                      type="button"
                      className="eb-gallery-tile-del"
                      onClick={() => removeAsset(asset)}
                      disabled={isDeleting || (!!deleting && !isDeleting)}
                      title="Delete from Cloudinary"
                      aria-label={`Delete ${asset.filename || 'image'} from Cloudinary`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="eb-gallery-foot">
          <span>Cloudinary · email-assets folder</span>
          <button type="button" className="eb-gallery-done" onClick={onClose} disabled={!!deleting}>Close</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
