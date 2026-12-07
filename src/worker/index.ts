import { Hono } from 'hono';
import { apiRouter } from './api';
import { findChannelByExternalId, ingestInboundMessage } from './db';
import type { Env } from './types';
import { webhooksRouter } from './webhooks';

const app = new Hono<{ Bindings: Env }>();

app.route('/api', apiRouter);
app.route('/webhooks', webhooksRouter);

// Serve uploaded media from R2 by unguessable key (used by Meta/WhatsApp/Email & UI)
app.get('/media/*', async (c) => {
  const key = c.req.path.replace(/^\/media\//, '');
  if (!key || key.includes('..')) {
    return c.notFound();
  }
  const object = await c.env.MEDIA_BUCKET.get(key);
  if (!object) {
    return c.notFound();
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return new Response(object.body, { headers });
});

// Fallback to Cloudflare Workers Static Assets (React SPA)
app.all('*', async (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch: app.fetch,

  /**
   * Cloudflare Email Worker handler
   * Route emails like orders@mayasflowers.com or hello@aproswellness.com
   * directly into the unified inbox for $0!
   */
  async email(
    message: ForwardableEmailMessage,
    env: Env,
    _ctx: ExecutionContext
  ) {
    const recipient = message.to.toLowerCase();
    const channel = await findChannelByExternalId(env.DB, 'email', recipient);
    if (!channel) {
      message.setReject(`No inbox channel configured for ${recipient}`);
      return;
    }

    const rawText = await new Response(message.raw).text();
    const subject = message.headers.get('subject') || '(No subject)';
    // Simple plain-text extraction fallback from raw MIME
    const bodyPreview =
      rawText.split(/\r?\n\r?\n/).slice(1).join('\n').trim().slice(0, 2000) ||
      subject;

    await ingestInboundMessage(env.DB, {
      channelId: channel.id,
      businessId: channel.business_id,
      externalThreadId: message.from.toLowerCase(),
      customerName: message.from,
      customerHandle: message.from,
      body: `Subject: ${subject}\n\n${bodyPreview}`,
      externalMessageId: message.headers.get('message-id'),
    });
  },

  /**
   * Hourly cron: automatically archive conversations inactive for > 48 hours
   */
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    _ctx: ExecutionContext
  ) {
    await env.DB.prepare(
      `UPDATE conversations
       SET status = 'archived'
       WHERE status != 'archived'
         AND last_message_at <= datetime('now', '-48 hours')`
    ).run();
  },
};
