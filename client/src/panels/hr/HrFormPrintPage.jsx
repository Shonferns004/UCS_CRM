import { useEffect, useState } from 'react';
import { API_BASE } from '../../lib/apiBase';
import HrFormPrintDocument from './components/forms/HrFormPrintDocument';

function decodePayload(raw) {
  try {
    const normal = String(raw || '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = normal + '='.repeat((4 - (normal.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

function initialPayload() {
  if (typeof window === 'undefined') return null;
  if (window.__HR_FORM_DATA__) return window.__HR_FORM_DATA__;
  return decodePayload(new URLSearchParams(window.location.search).get('data'));
}

function submissionIdFromPath() {
  const match = String(window.location.pathname || '').match(/\/hr-form-view\/(\d+)\/?$/);
  return match ? match[1] : null;
}

/**
 * The seven-page volunteer pack. Used two ways:
 *   1. Server-side PDF rendering (legacy): the backend injects
 *      window.__HR_FORM_DATA__ and prints the page.
 *   2. Online preview (current): HR opens /hr-form-view/<id>?token=... and the
 *      page fetches the same data from the public token endpoint.
 */
export default function HrFormPrintPage() {
  const [payload, setPayload] = useState(initialPayload);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(() => !initialPayload());

  useEffect(() => {
    if (payload) return undefined;
    const submissionId = submissionIdFromPath();
    const token = new URLSearchParams(window.location.search).get('token');
    if (!submissionId || !token) {
      setError('This form link is not valid.');
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    fetch(`${API_BASE}/onboarding/form-view-data/${submissionId}?token=${encodeURIComponent(token)}`)
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.message || `Could not load the form (${response.status})`);
        }
        return response.json();
      })
      .then((data) => {
        if (!cancelled) setPayload(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || 'Could not load the form.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [payload]);

  useEffect(() => {
    if (!payload) return undefined;
    let cancelled = false;
    const markReady = async () => {
      try {
        await document.fonts?.ready;
      } catch {
        // font loading is best-effort
      }
      const images = Array.from(document.images);
      await Promise.all(
        images.map(
          (img) =>
            new Promise((resolve) => {
              if (img.complete) return resolve(null);
              img.addEventListener('load', () => resolve(null), { once: true });
              img.addEventListener('error', () => resolve(null), { once: true });
            }),
        ),
      );
      if (!cancelled) window.__hrFormReady = true;
    };
    void markReady();
    return () => {
      cancelled = true;
    };
  }, [payload]);

  if (error) {
    return <div style={{ padding: 40, fontFamily: 'Arial, sans-serif', color: '#b91c1c' }}>{error}</div>;
  }
  if (loading || !payload?.personal) {
    return <div style={{ padding: 40, fontFamily: 'Arial, sans-serif', color: '#4b5563' }}>Loading form…</div>;
  }

  return (
    <div>
      <style>{`@media print { .hr-view-actions { display: none !important; } }`}</style>
      <div
        className="hr-view-actions"
        style={{ position: 'fixed', top: 14, right: 14, zIndex: 1000 }}
      >
        <button
          type="button"
          onClick={() => window.print()}
          style={{
            background: '#1e3a8a',
            color: '#fff',
            border: 0,
            borderRadius: 8,
            padding: '10px 18px',
            fontSize: 14,
            fontWeight: 600,
            cursor: 'pointer',
            boxShadow: '0 2px 8px rgba(0,0,0,.2)',
          }}
        >
          Print / Save as PDF
        </button>
      </div>
      <HrFormPrintDocument data={payload} />
    </div>
  );
}
