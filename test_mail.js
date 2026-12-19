/**
 * Quick Test Script for Mail Service — sends the same applause email real likes send.
 * Run with:
 *   node test_mail.js
 * or choose who gets it and who "liked" the work:
 *   node test_mail.js your.email@niit.com "Your Name" "Liker Name"
 */
require('dotenv').config();
const fetch = require('node-fetch');
const { buildLikeEmail } = require('./likeEmail');

async function testEmail() {
  const targetEmail = process.argv[2] || 'Aasif.khan@niitmts.com';
  const targetName = process.argv[3] || 'Aasif Khan';
  const likerName = process.argv[4] || 'Prafull Khanduri';

  console.log(`\n📧 Sending test applause email...`);
  console.log(`   To:       ${targetName} <${targetEmail}>`);
  console.log(`   Liked by: ${likerName}`);
  console.log(`   From:     ${process.env.MAIL_FROM_NAME} <${process.env.MAIL_FROM_EMAIL}>`);
  console.log(`   Service:  ${process.env.MAIL_API_BASE}/v1/mails`);

  const mailUrl = process.env.MAIL_API_BASE.replace(/\/+$/, '') + '/v1/mails';
  const idempotencyKey = 'test-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const { subject, text, html } = buildLikeEmail({
    makerName: targetName,
    likerName,
    totalLikes: 1,
    fromName: process.env.MAIL_FROM_NAME,
  });

  try {
    const response = await fetch(mailUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.MAIL_TOKEN}`,
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from: { email: process.env.MAIL_FROM_EMAIL, name: process.env.MAIL_FROM_NAME },
        to: [{ email: targetEmail, name: targetName }],
        subject,
        text,
        html,
      }),
    });

    const body = await response.text();

    if (response.status === 202 || response.ok) {
      console.log(`\n✅ Email successfully dispatched! (HTTP ${response.status})`);
      console.log(`   Response: ${body}\n`);
    } else {
      console.error(`\n❌ Mail service error (HTTP ${response.status}):`);
      console.error(`   ${body}\n`);
    }
  } catch (err) {
    console.error(`\n❌ Failed to connect to mail service:`, err.message, '\n');
  }
}

testEmail();
