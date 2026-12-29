/**
 * Backfill company contact emails for CSR reports extracted before email
 * discovery existed. Scans only the company's own public website; never guesses
 * addresses.
 */

import db from '../config/db.js';
import {
  fetchWithHttp,
  findCompanyEmailsInText,
  findWebsiteEmails,
  findWebsiteEmailsViaEgo,
} from '../../scripts/csr-proof/lib.mjs';

function websiteForReport(report) {
  const direct = String(report.website || '').trim();
  if (direct) return direct;
  try {
    const host = new URL(report.source_url).hostname;
    if (host && !/^(localhost|127\.|10\.)/i.test(host)) return host;
  } catch {
    // ignore
  }
  return '';
}

export async function enrichMissingEmails({ limit = 25 } = {}) {
  const { rows } = await db._pool.query(
    `SELECT id, company_name, website, source_url
       FROM csr_reports
      WHERE company_emails IS NULL OR cardinality(company_emails) = 0
      ORDER BY created_at DESC
      LIMIT $1`,
    [limit],
  );

  const results = [];
  // Small concurrency: polite to company websites, still quick for a few rows.
  const queue = [...rows];
  const worker = async () => {
    while (queue.length) {
      const report = queue.shift();
      const website = websiteForReport(report);
      if (!website) {
        results.push({ id: report.id, company_name: report.company_name, emails: [], source: null });
        continue;
      }
      try {
        let emails = [];
        let source = null;
        // 1) The CSR report itself (most likely to list the company's CSR contact).
        try {
          const pdf = await fetchWithHttp(report.source_url);
          emails = findCompanyEmailsInText(pdf.text || '', website);
          if (emails.length) source = 'report';
        } catch {
          // PDF unavailable or scanned
        }
        // 2) Company website (plain HTTP).
        if (!emails.length) {
          try {
            emails = await findWebsiteEmails(website, { companyName: report.company_name });
            if (emails.length) source = 'website';
          } catch {
            // fall through to ego
          }
        }
        // 3) Company website via ego(lite) for JS-heavy / bot-protected sites.
        if (!emails.length) {
          try {
            emails = await findWebsiteEmailsViaEgo(website, { companyName: report.company_name });
            if (emails.length) source = 'website-ego';
          } catch {
            // no browser available or page blocked
          }
        }
        if (emails.length) {
          await db._pool.query(
            `UPDATE csr_reports
                SET company_emails = $2, email_source = $3, updated_at = NOW()
              WHERE id = $1`,
            [report.id, emails, source],
          );
        }
        results.push({
          id: report.id,
          company_name: report.company_name,
          website,
          emails,
          source,
        });
      } catch (err) {
        results.push({
          id: report.id,
          company_name: report.company_name,
          website,
          emails: [],
          error: err?.message || 'lookup failed',
        });
      }
    }
  };
  await Promise.all([worker(), worker()]);

  const updated = results.filter((r) => r.emails.length > 0).length;
  return { checked: rows.length, updated, results };
}
