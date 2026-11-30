import { useEffect, useMemo } from 'react';
import ReceiptTemplate_BeingSevak from './components/ReceiptTemplate_BeingSevak';
import ReceiptTemplate_MannCar from './components/ReceiptTemplate_MannCar';
import ReceiptTemplate_Ashray from './components/ReceiptTemplate_Ashray';

const TEMPLATES = {
  beingsevak: ReceiptTemplate_BeingSevak,
  manncar: ReceiptTemplate_MannCar,
  ashray: ReceiptTemplate_Ashray,
};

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

/**
 * Standalone receipt sheet used only for server-side PDF printing. The AI responder
 * opens this page with a base64 payload, the real Accounts template renders it, and
 * the backend prints the page to PDF — so a WhatsApp receipt looks exactly like the
 * one downloaded from Accounts.
 */
export default function ReceiptPrintPage() {
  const payload = useMemo(
    () => decodePayload(new URLSearchParams(window.location.search).get('data')),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const markReady = async () => {
      try {
        await document.fonts?.ready;
      } catch {
        // fonts are best effort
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
      if (!cancelled) window.__receiptReady = true;
    };
    void markReady();
    return () => {
      cancelled = true;
    };
  }, [payload]);

  if (!payload?.donor) {
    return <div style={{ padding: 40, fontFamily: 'Arial, sans-serif' }}>Receipt data missing.</div>;
  }

  const Template = TEMPLATES[payload.template] || TEMPLATES.beingsevak;
  return (
    <div style={{ margin: 0, padding: 0, background: '#ffffff' }}>
      <Template donor={payload.donor} index={0} signature={null} project={payload.project} />
    </div>
  );
}
