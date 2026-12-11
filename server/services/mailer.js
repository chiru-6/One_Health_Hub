// Sends email through Brevo's HTTPS API.
// Render's free plan blocks SMTP ports (25/465/587), so plain SMTP (e.g. Gmail + nodemailer)
// would time out in production. An HTTPS API works everywhere.
//
// Env vars:
//   BREVO_API_KEY  - from https://app.brevo.com -> SMTP & API -> API Keys
//   MAIL_FROM      - a sender email you verified in Brevo (Senders, Domains & Dedicated IPs -> Senders)
//   MAIL_FROM_NAME - optional display name (default "One Health Hub")

const isConfigured = () => Boolean(process.env.BREVO_API_KEY && process.env.MAIL_FROM);

async function sendMail({ to, subject, html, text }) {
  if (!isConfigured()) {
    throw new Error('Email is not configured (set BREVO_API_KEY and MAIL_FROM)');
  }
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { email: process.env.MAIL_FROM, name: process.env.MAIL_FROM_NAME || 'One Health Hub' },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Brevo API error ${res.status}: ${body.slice(0, 300)}`);
  }
}

module.exports = { sendMail, isConfigured };
