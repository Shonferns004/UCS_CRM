import { resolveNgoBranding } from './ngoBranding';

// Inline (not stylesheet) so each of the six printed templates picks up the
// same NGO letterhead regardless of its own scoped CSS resets.
export function FormOrgHeader({ ngoName, ngoCode, fontSize = 22, marginBottom = 4 }) {
  const brand = resolveNgoBranding({ ngoName, ngoCode });
  return (
    <div style={{ textAlign: 'center', marginBottom }}>
      <div
        style={{
          fontFamily: 'Georgia, "Times New Roman", serif',
          fontSize,
          fontWeight: 700,
          lineHeight: 1.1,
        }}
      >
        {brand.name}
      </div>
      <div style={{ borderTop: '2px solid #7d1e1e', margin: '3px 0' }} />
      {brand.tagline ? (
        <div style={{ fontSize: 8, lineHeight: 1.2 }}>{brand.tagline}</div>
      ) : null}
    </div>
  );
}

export function FormOrgFooter({ ngoName, ngoCode, fontSize = '7.5pt' }) {
  const brand = resolveNgoBranding({ ngoName, ngoCode });
  if (!brand.address && !brand.contact) return null;
  return (
    <div
      style={{
        marginTop: 'auto',
        borderTop: '2px solid #7b2020',
        paddingTop: 3,
        textAlign: 'center',
        fontSize,
        lineHeight: 1.3,
      }}
    >
      {brand.address ? <div>Reg. Add.: {brand.address}</div> : null}
      {brand.contact ? <div>{brand.contact}</div> : null}
    </div>
  );
}
