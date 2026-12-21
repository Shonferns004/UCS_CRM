// NGO letterhead details used across the printed HR forms. Kept in one place so
// the welcome letter, the six form templates and the HR Forms preview card all
// show the same organisation header/footer for a volunteer's NGO.

export const NGO_BRANDING = {
  BSCT: {
    name: 'Being Sevak Charitable Trust',
    tagline: 'Public Charitable Trust (Reg.) E-31948 No, Income Tax Exempted Under 80G',
    address: 'New Delite CHS Ltd, A Wing, 4th Floor, Office No 401, Chandavarkar Road, Borivali West, Mumbai, Maharashtra, 400067.',
    contact: 'Contact: 8879035035 / 8879034034 | E-mail: being.sevak@gmail.com | Website: www.beingsevak.org',
  },
  AFLF: {
    name: 'Ashray For Life Foundation',
    tagline: 'Public Charitable Trust (Reg.) E-37237 No, Income Tax Exempted Under 80G',
    address: '218, 2nd Floor, Auris Galleria, New Link Road, Auris Serenity, Malad (West), Mumbai, Maharashtra - 400064.',
    contact: '',
  },
  MANN: {
    name: 'Mann Care Foundation',
    tagline: 'Company Section 8 Corporate Identity No (CIN) : U88900MH2026NPL471199',
    address: 'Office No: 1708, One World, S.V. Road, Near N.M. High School, Malad West, Mumbai – 400064',
    contact: '',
  },
};

const NAME_TO_CODE = [
  [/being\s*sevak/i, 'BSCT'],
  [/ashray/i, 'AFLF'],
  [/mann\s*care/i, 'MANN'],
];

/** Resolves the NGO letterhead from a code and/or name (data may carry either). */
export function resolveNgoBranding({ ngoCode, ngoName } = {}) {
  const code = String(ngoCode || '').trim().toUpperCase();
  if (NGO_BRANDING[code]) {
    return { code, ...NGO_BRANDING[code] };
  }

  const name = String(ngoName || '').trim();
  if (name) {
    if (/^bsct$/i.test(name)) return { code: 'BSCT', ...NGO_BRANDING.BSCT };
    if (/^aflf$/i.test(name)) return { code: 'AFLF', ...NGO_BRANDING.AFLF };
    if (/^mann$/i.test(name)) return { code: 'MANN', ...NGO_BRANDING.MANN };
    for (const [re, mapped] of NAME_TO_CODE) {
      if (re.test(name)) return { code: mapped, ...NGO_BRANDING[mapped] };
    }
  }

  return {
    code: code || '',
    name: name || 'Being Sevak Charitable Trust',
    tagline: '',
    address: '',
    contact: '',
  };
}
