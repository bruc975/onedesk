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
    phone?: string;
    email?: string;
    message?: string;
  }>();

  const name = payload.name?.trim() || 'Website Visitor';
  const email = payload.email?.trim() || '';
  const phone = payload.phone?.trim() || '';
  const contact =
    payload.contact?.trim() ||
    email ||
    phone ||
    `web-${crypto.randomUUID().slice(0, 8)}`;
  const rawMessage = payload.message?.trim();

  if (!rawMessage) {
    return c.json({ error: 'Message is required' }, 400);
  }

  // Ensure phone & email are visible in the message body if not already included
  const contactLines: string[] = [];
  if (phone && !rawMessage.includes(phone)) {
    contactLines.push(`Phone: ${phone}`);
  }
  if (email && !rawMessage.includes(email)) {
    contactLines.push(`Email: ${email}`);
  }
  if (
    !phone &&
    !email &&
    payload.contact?.trim() &&
    !rawMessage.includes(payload.contact.trim())
  ) {
    contactLines.push(`Contact: ${payload.contact.trim()}`);
  }

  const message =
    contactLines.length > 0
      ? `${contactLines.join('\n')}\n\n${rawMessage}`
      : rawMessage;

  const result = await ingestInboundMessage(c.env.DB, {
    channelId: channel.id,
    businessId: channel.business_id,
    externalThreadId: contact,
    customerName: name,
    customerHandle: email || contact,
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
        message?: {
          mid?: string;
          text?: string;
          is_echo?: boolean;
          attachments?: Array<{
            type?: string;
            payload?: { url?: string; sticker_id?: number };
          }>;
        };
      }>;
      standby?: Array<{
        sender?: { id?: string };
        recipient?: { id?: string };
        message?: {
          mid?: string;
          text?: string;
          is_echo?: boolean;
          attachments?: Array<{
            type?: string;
            payload?: { url?: string; sticker_id?: number };
          }>;
        };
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
      const text = event.message?.text?.trim() || '';
      const attachments = event.message?.attachments ?? [];
      if (!senderId || (!text && attachments.length === 0)) continue;

      // Resolve customer's real name via Meta Graph API when token is available
      let customerName = `${platform === 'instagram' ? 'IG' : 'FB'} User ${senderId.slice(-4)}`;
      if (channel.access_token) {
        try {
          const isIgLoginToken =
            platform === 'instagram' && channel.access_token.startsWith('IG');
          const profileUrl =
            platform === 'instagram'
              ? `https://${
                  isIgLoginToken ? 'graph.instagram.com' : 'graph.facebook.com'
                }/v21.0/${encodeURIComponent(
                  senderId
                )}?fields=name,username&access_token=${encodeURIComponent(
                  channel.access_token
                )}`
              : `https://graph.facebook.com/v21.0/${encodeURIComponent(
                  senderId
                )}?fields=first_name,last_name,name&access_token=${encodeURIComponent(
                  channel.access_token
                )}`;
          const profileRes = await fetch(profileUrl);
          if (profileRes.ok) {
            const profile = (await profileRes.json()) as {
              name?: string;
              username?: string;
              first_name?: string;
              last_name?: string;
            };
            const resolved =
              profile.name ||
              (profile.username ? `@${profile.username}` : '') ||
              [profile.first_name, profile.last_name].filter(Boolean).join(' ');
            if (resolved) customerName = resolved;
          }
        } catch {
          // Keep fallback name if profile lookup fails
        }
      }

      // Download image/sticker attachments into R2 so they never expire
      if (attachments.length > 0) {
        for (let i = 0; i < attachments.length; i++) {
          const att = attachments[i];
          let mediaKey: string | null = null;
          if (
            att?.type === 'image' &&
            att.payload?.url &&
            c.env.MEDIA_BUCKET
          ) {
            try {
              const imgRes = await fetch(att.payload.url);
              if (imgRes.ok) {
                const contentType =
                  imgRes.headers.get('content-type') || 'image/jpeg';
                const ext = contentType.includes('png')
                  ? 'png'
                  : contentType.includes('gif')
                    ? 'gif'
                    : contentType.includes('webp')
                      ? 'webp'
                      : 'jpg';
                mediaKey = `attachments/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
                await c.env.MEDIA_BUCKET.put(
                  mediaKey,
                  await imgRes.arrayBuffer(),
                  { httpMetadata: { contentType } }
                );
              }
            } catch {
              // Keep null if media download fails
            }
          }

          const fallbackBody = att?.payload?.sticker_id
            ? '[Sticker]'
            : att?.type === 'image'
              ? '[Image]'
              : att?.type
                ? `[${att.type}]`
                : '[Attachment]';

          await ingestInboundMessage(c.env.DB, {
            channelId: channel.id,
            businessId: channel.business_id,
            externalThreadId: senderId,
            customerName,
            customerHandle: senderId,
            body: i === 0 && text ? text : fallbackBody,
            mediaKey,
            externalMessageId:
              i === 0
                ? event.message?.mid ?? null
                : event.message?.mid
                  ? `${event.message.mid}-${i}`
                  : null,
          });
        }
      } else {
        await ingestInboundMessage(c.env.DB, {
          channelId: channel.id,
          businessId: channel.business_id,
          externalThreadId: senderId,
          customerName,
          customerHandle: senderId,
          body: text,
          externalMessageId: event.message?.mid ?? null,
        });
      }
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
      photo?: Array<{ file_id?: string }>;
    };
  }>();

  const msg = update.message;
  const chatId = msg?.chat?.id;
  const text = msg?.text ?? msg?.caption ?? '';
  const largestPhoto =
    msg?.photo && msg.photo.length > 0
      ? msg.photo[msg.photo.length - 1]
      : null;

  if (!chatId || (!text && !largestPhoto?.file_id)) {
    return c.json({ ok: true, ignored: true });
  }

  let mediaKey: string | null = null;
  const botToken = channel.access_token || c.env.TELEGRAM_BOT_TOKEN;
  if (largestPhoto?.file_id && botToken && c.env.MEDIA_BUCKET) {
    try {
      const fileInfoRes = await fetch(
        `https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(
          largestPhoto.file_id
        )}`
      );
      if (fileInfoRes.ok) {
        const fileInfo = (await fileInfoRes.json()) as {
          result?: { file_path?: string };
        };
        const filePath = fileInfo.result?.file_path;
        if (filePath) {
          const imgRes = await fetch(
            `https://api.telegram.org/file/bot${botToken}/${filePath}`
          );
          if (imgRes.ok) {
            const ext = filePath.split('.').pop() || 'jpg';
            mediaKey = `attachments/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
            await c.env.MEDIA_BUCKET.put(mediaKey, await imgRes.arrayBuffer(), {
              httpMetadata: {
                contentType: imgRes.headers.get('content-type') || 'image/jpeg',
              },
            });
          }
        }
      }
    } catch {
      // Keep null if Telegram photo download fails
    }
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
    body: text || '[Image]',
    mediaKey,
    externalMessageId: msg.message_id ? String(msg.message_id) : null,
  });

  return c.json({ ok: true });
});

function extractReadableEmailText(rawText: string, subject: string): string {
  // Prefer text/plain part in multipart MIME emails (e.g. Gmail replies)
  const plainMatch = rawText.match(
    /Content-Type:\s*text\/plain[^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n([\s\S]*?)(?:\r?\n--[^\r\n]+|$)/i
  );
  let body = plainMatch
    ? plainMatch[1]
    : rawText.split(/\r?\n\r?\n/).slice(1).join('\n');
  // Decode basic quoted-printable soft line breaks
  body = body.replace(/=\r?\n/g, '').replace(/=3D/gi, '=').trim();
  // Strip quoted reply history ("On ... wrote:") to keep the bubble clean
  const replySplit = body.split(/\r?\nOn .+wrote:\r?\n/)[0]?.trim();
  const cleanBody = (replySplit || body).slice(0, 2000);
  return cleanBody ? `Subject: ${subject}\n\n${cleanBody}` : subject;
}

/**
 * 5. External Email Worker Bridge Webhook
 * POST /webhooks/email
 */
webhooksRouter.post('/email', async (c) => {
  const payload = await c.req.json<{
    to?: string;
    from?: string;
    subject?: string;
    raw?: string;
    text?: string;
    messageId?: string;
  }>();

  const recipient = payload.to?.trim().toLowerCase();
  const sender = payload.from?.trim();
  if (!recipient || !sender) {
    return c.json({ error: 'to and from are required' }, 400);
  }

  const channel = await findChannelByExternalId(c.env.DB, 'email', recipient);
  if (!channel) {
    return c.json({ error: `No email channel configured for ${recipient}` }, 404);
  }

  const subject = payload.subject?.trim() || '(No subject)';
  const body = payload.text?.trim()
    ? `Subject: ${subject}\n\n${payload.text.trim().slice(0, 2000)}`
    : payload.raw
      ? extractReadableEmailText(payload.raw, subject)
      : subject;

  const result = await ingestInboundMessage(c.env.DB, {
    channelId: channel.id,
    businessId: channel.business_id,
    externalThreadId: sender.toLowerCase(),
    customerName: sender,
    customerHandle: sender,
    body,
    externalMessageId: payload.messageId ?? null,
  });

  return c.json({ ok: true, ...result }, 201);
});
