// Delivery failure notices (mailer-daemon / postmaster / Mail Delivery
// Subsystem) live in the Mailbox "Failed" folder, never in Inbox.
export function isFailedMailRow(row) {
  const fromName = String(row?.from_name || '').toLowerCase();
  const fromEmail = String(row?.from_email || '').toLowerCase();
  const subject = String(row?.subject || '').toLowerCase();
  return /mail delivery (subsystem|system)/.test(fromName)
    || /^(mailer-daemon|mail-daemon|postmaster)@/.test(fromEmail)
    || /(delivery status notification|undelivered mail|returned mail|delivery has failed|delivery failure|mail delivery failed|failure notice)/.test(subject);
}
