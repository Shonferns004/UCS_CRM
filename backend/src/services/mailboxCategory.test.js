import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMailboxMessage, isMailboxCategory, normalizeMailboxCategory } from './mailboxCategory.js';

test('category helpers validate Gmail-style tabs', () => {
  assert.equal(isMailboxCategory('promotions'), true);
  assert.equal(isMailboxCategory('social'), true);
  assert.equal(isMailboxCategory('bogus'), false);
  assert.equal(normalizeMailboxCategory(' FORUMS '), 'forums');
  assert.equal(normalizeMailboxCategory('bogus'), 'primary');
});

test('social network notifications land in Social', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'notifications-noreply@linkedin.com',
    fromName: 'LinkedIn',
    subject: 'You have 1 new invitation',
  }), 'social');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'notify@facebookmail.com',
    fromName: 'Facebook',
    subject: 'You have a new friend request',
  }), 'social');
});

test('marketing offers and newsletters land in Promotions', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'marketing@shop.example.com',
    fromName: 'Shop',
    subject: 'Mega Sale — flat 50% off this weekend',
  }), 'promotions');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'hello@brand.example.com',
    fromName: 'Brand',
    subject: 'Weekly digest',
    bodyText: 'View this email in your browser and shop now.',
    headers: { 'list-unsubscribe': '<mailto:unsub@brand.example.com>' },
  }), 'promotions');
});

test('orders, receipts and bank transaction alerts land in Purchases', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'order-update@amazon.in',
    fromName: 'Amazon.in',
    subject: 'Your order has been shipped',
  }), 'purchases');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'alerts@hdfcbank.com',
    fromName: 'HDFC Bank',
    subject: 'Transaction alert: amount debited from your account',
  }), 'purchases');
});

test('account, security and bank statement mail land in Updates', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'noreply-accounts@google.com',
    fromName: 'Google',
    subject: 'Security alert: new sign-in on your Google Account',
  }), 'updates');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'alerts@hdfcbank.com',
    fromName: 'HDFC Bank',
    subject: 'Your monthly e-statement is ready',
  }), 'updates');
});

test('mailing lists and group digests land in Forums', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'noreply@groups.io',
    fromName: 'Volunteers Group',
    subject: 'Daily digest',
  }), 'forums');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'list@lists.example.org',
    fromName: 'Example List',
    subject: 'Discussion summary',
    headers: { 'list-id': '<list.lists.example.org>', precedence: 'list' },
  }), 'forums');
});

test('campaign replies and personal replies always stay in Primary', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'notifications@company.example.com',
    subject: 'Re: Mega Sale offer order confirmation',
    campaignId: 42,
  }), 'primary');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'priya@company.example.com',
    fromName: 'Priya',
    subject: 'Re: CSR partnership proposal',
    headers: { 'in-reply-to': '<abc@company.example.com>' },
  }), 'primary');
  assert.equal(classifyMailboxMessage({
    fromEmail: 'csr@company.example.com',
    subject: 'Ref- RCM3090417: Exploring CSR Partnership Opportunities',
    bodyText: 'Thanks for reaching out to us!',
  }), 'primary');
});

test('self-forwarded contact form mail stays in Primary', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'acticossportsandevents@gmail.com',
    accountEmail: 'acticossportsandevents@gmail.com',
    subject: '[Contact Inquiry] Corporate sports event',
  }), 'primary');
});

test('Gmail category label header wins when present', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'news@example.com',
    subject: 'Hello',
    headers: { 'x-gmail-labels': 'Category Purchases' },
  }), 'purchases');
});

test('unknown personal mail falls back to Primary', () => {
  assert.equal(classifyMailboxMessage({
    fromEmail: 'anjalibirthare6@gmail.com',
    fromName: 'Anjali Birthare',
    subject: 'Application for Junior Sports Operations Role',
  }), 'primary');
});
