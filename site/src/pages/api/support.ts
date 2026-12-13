// Support form handler. /support posts a plain HTML form here; this route
// checks Cloudflare Turnstile, emails the message to SUPPORT_TO through the
// Email Service binding, and redirects back to /support with a status, so the
// form works with no client-side JavaScript beyond the Turnstile widget.
// The recipient lives in wrangler.jsonc vars, never in page HTML.
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const prerender = false;

const LIMITS = { name: 100, email: 254, topic: 60, message: 5000 } as const;
const TOPICS = ['App help', 'Data and privacy', 'Bug report', 'Something else'];

function back(status: 'sent' | 'invalid' | 'verify' | 'failed'): Response {
  return new Response(null, { status: 303, headers: { Location: `/support?status=${status}#contact` } });
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

async function verifyTurnstile(token: string, ip: string | null): Promise<boolean> {
  const body = new FormData();
  body.append('secret', env.TURNSTILE_SECRET);
  body.append('response', token);
  if (ip) body.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
  const outcome = (await res.json()) as { success: boolean };
  return outcome.success === true;
}

export const POST: APIRoute = async ({ request }) => {
  const data = await request.formData();
  const field = (k: string) => String(data.get(k) ?? '').trim();
  const name = field('name');
  const email = field('email');
  const topic = field('topic');
  const message = field('message');

  // Honeypot: a hidden field people never fill. Pretend success to bots.
  if (field('website')) return back('sent');

  if (
    !name || name.length > LIMITS.name ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > LIMITS.email ||
    !TOPICS.includes(topic) ||
    !message || message.length > LIMITS.message
  ) {
    return back('invalid');
  }

  const token = field('cf-turnstile-response');
  if (!token || !(await verifyTurnstile(token, request.headers.get('CF-Connecting-IP')))) {
    return back('verify');
  }

  const text = `From: ${name} <${email}>\nTopic: ${topic}\n\n${message}`;
  try {
    await env.EMAIL.send({
      to: env.SUPPORT_TO,
      from: { email: env.SUPPORT_FROM, name: 'Healthy Cooking support form' },
      replyTo: email,
      subject: `[Support] ${topic}: ${name}`.slice(0, 200),
      text,
      html: `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre>`,
    });
  } catch (err) {
    console.error('support form send failed', err);
    return back('failed');
  }
  return back('sent');
};
