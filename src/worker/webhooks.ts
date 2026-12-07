import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { findChannelByExternalId, ingestInboundMessage } from './db';
import type { Env } from './types';

export const webhooksRouter = new Hono<{ Bindings: Env }>();

// Allow external websites (e.g., Maya's Flower Shop) to submit inquiries
webhooksRouter.use('/website/*', cors());

/**
 * 1. Website Inquiry Form Webhook
 * POST /webhooks/website/:externalId
 * Body: { name: string, contact: string, message: string }
 */
webhooksRouter.post('/website/:externalId', async (c) => {
  const externalId = c.req.param('externalId');
  const channel = await findChannelByExternalId(c.env.DB, 'website', externalId);
  if (!channel) {
    return c.json({ error: 'Unknown website channel' }, 404);
  }

  const payload = await c.req.json<{
    name?: string;
    contact?: string;
    message?: string;
  }>();

  const name = payload.name?.trim() || 'Website Visitor';
  const contact = payload.contact?.trim() || `web-${crypto.randomUUID().slice(0, 8)}`;
  const message = payload.message?.trim();

  if (!message) {
    return c.json({ error: 'Message is required' }, 400);
  }

  const result = await ingestInboundMessage(c.env.DB, {
    channelId: channel.id,
    businessId: channel.business_id,
    externalThreadId: contact,
    customerName: name,
    customerHandle: contact,
    body: message,
  });

  return c.json({ ok: true, ...result }, 201);
});

/**
 * 2. Meta (Facebook Messenger & Instagram) Webhook Verification & Ingestion
 */
webhooksRouter.get('/meta', (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');

  if (mode === 'subscribe' && token && token === c.env.META_VERIFY_TOKEN) {
    return c.text(challenge || '', 200);
  }
  return c.text('Forbidden', 403);
});

webhooksRouter.post('/meta', async (c) => {
  const body = await c.req.json<{
    object?: string;
    entry?: Array<{
      id?: string;
      messaging?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        message?: { mid?: string; text?: string; is_echo?: boolean };
      }>;
      standby?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        message?: { mid?: string; text?: string; is_echo?: boolean };
      }>;
    }>;
  }>();

  const platform =
    body.object === 'instagram'
      ? 'instagram'
      : body.object === 'page'
        ? 'facebook'
        : null;

  if (!platform || !Array.isArray(body.entry)) {
    console.log('Meta webhook ignored:', body.object);
    return c.json({ ok: true, ignored: true });
  }

  for (const entry of body.entry) {
    const pageOrIgId = entry.id;
    const events = entry.messaging ?? entry.standby;
    if (!pageOrIgId || !Array.isArray(events)) {
      console.log('Meta webhook missing id or events:', pageOrIgId);
      continue;
    }

    const channel = await findChannelByExternalId(
      c.env.DB,
      platform,
      pageOrIgId
    );
    if (!channel) {
      console.log('Meta webhook channel not found:', platform, pageOrIgId);
      continue;
    }

    for (const event of events) {
      if (event.message?.is_echo) continue;
      const senderId = event.sender?.id;
      const text = event.message?.text;
      if (!senderId || !text) continue;

      await ingestInboundMessage(c.env.DB, {
        channelId: channel.id,
        businessId: channel.business_id,
        externalThreadId: senderId,
        customerName: `${platform === 'instagram' ? 'IG' : 'FB'} User ${senderId.slice(-4)}`,
        customerHandle: senderId,
        body: text,
        externalMessageId: event.message?.mid ?? null,
      });
    }
  }

  return c.json({ ok: true });
});

/**
 * 3. WhatsApp Cloud API Webhook Verification & Ingestion
 */
webhooksRouter.get('/whatsapp', (c) => {
  const mode = c.req.query('hub.mode');
  const token = c.req.query('hub.verify_token');
  const challenge = c.req.query('hub.challenge');

  if (
    mode === 'subscribe' &&
    token &&
    token === (c.env.WHATSAPP_VERIFY_TOKEN || c.env.META_VERIFY_TOKEN)
  ) {
    return c.text(challenge || '', 200);
  }
  return c.text('Forbidden', 403);
});

webhooksRouter.post('/whatsapp', async (c) => {
  const body = await c.req.json<{
    entry?: Array<{
      changes?: Array<{
        value?: {
          metadata?: { phone_number_id?: string };
          contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
          messages?: Array<{
            id?: string;
            from?: string;
            type?: string;
            text?: { body?: string };
          }>;
        };
      }>;
    }>;
  }>();

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId || !value?.messages) continue;

      const channel = await findChannelByExternalId(
        c.env.DB,
        'whatsapp',
        phoneNumberId
      );
      if (!channel) continue;

      for (const msg of value.messages) {
        if (!msg.from) continue;
        const contact = value.contacts?.find((ct) => ct.wa_id === msg.from);
        const text =
          msg.text?.body ?? `[${msg.type ?? 'media'} message received]`;

        await ingestInboundMessage(c.env.DB, {
          channelId: channel.id,
          businessId: channel.business_id,
          externalThreadId: msg.from,
          customerName: contact?.profile?.name || `+${msg.from}`,
          customerHandle: `+${msg.from}`,
          body: text,
          externalMessageId: msg.id ?? null,
        });
      }
    }
  }

  return c.json({ ok: true });
});

/**
 * 4. Telegram Bot Webhook
 * POST /webhooks/telegram/:externalId
 */
webhooksRouter.post('/telegram/:externalId', async (c) => {
  if (c.env.TELEGRAM_WEBHOOK_SECRET) {
    const secret = c.req.header('X-Telegram-Bot-Api-Secret-Token');
    if (secret !== c.env.TELEGRAM_WEBHOOK_SECRET) {
      return c.text('Unauthorized', 401);
    }
  }

  const externalId = c.req.param('externalId');
  const channel = await findChannelByExternalId(
    c.env.DB,
    'telegram',
    externalId
  );
  if (!channel) {
    return c.json({ error: 'Unknown Telegram channel' }, 404);
  }

  const update = await c.req.json<{
    message?: {
      message_id?: number;
      chat?: { id?: number };
      from?: { first_name?: string; last_name?: string; username?: string };
      text?: string;
      caption?: string;
    };
  }>();

  const msg = update.message;
  const chatId = msg?.chat?.id;
  const text = msg?.text ?? msg?.caption;

  if (!chatId || !text) {
    return c.json({ ok: true, ignored: true });
  }

  const fullName = [msg.from?.first_name, msg.from?.last_name]
    .filter(Boolean)
    .join(' ');
  const handle = msg.from?.username ? `@${msg.from.username}` : `tg:${chatId}`;

  await ingestInboundMessage(c.env.DB, {
    channelId: channel.id,
    businessId: channel.business_id,
    externalThreadId: String(chatId),
    customerName: fullName || handle,
    customerHandle: handle,
    body: text,
    externalMessageId: msg.message_id ? String(msg.message_id) : null,
  });

  return c.json({ ok: true });
});
