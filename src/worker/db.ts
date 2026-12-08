import type { ChannelRow, ConversationRow, Env, Platform } from './types';

export interface InboundMessageInput {
  channelId: string;
  businessId: string;
  externalThreadId: string;
  customerName: string;
  customerHandle?: string | null;
  body: string;
  externalMessageId?: string | null;
  mediaKey?: string | null;
}

export async function findChannelByExternalId(
  db: D1Database,
  platform: Platform,
  externalId: string
): Promise<ChannelRow | null> {
  return db
    .prepare(
      'SELECT * FROM channels WHERE platform = ? AND external_id = ? AND is_active = 1 LIMIT 1'
    )
    .bind(platform, externalId)
    .first<ChannelRow>();
}

export async function ingestInboundMessage(
  db: D1Database,
  input: InboundMessageInput
): Promise<{ conversationId: string; messageId: string }> {
  const preview = input.body.trim().slice(0, 140) || '[Attachment]';
  const existing = await db
    .prepare(
      'SELECT id, status FROM conversations WHERE channel_id = ? AND external_thread_id = ? LIMIT 1'
    )
    .bind(input.channelId, input.externalThreadId)
    .first<{ id: string; status: string }>();

  let conversationId: string;

  if (existing) {
    conversationId = existing.id;
    const nextStatus = existing.status === 'archived' ? 'new' : existing.status;
    await db
      .prepare(
        `UPDATE conversations
         SET customer_name = COALESCE(NULLIF(?, ''), customer_name),
             customer_handle = COALESCE(?, customer_handle),
             status = ?,
             unread_count = unread_count + 1,
             last_message_preview = ?,
             last_message_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        input.customerName,
        input.customerHandle ?? null,
        nextStatus,
        preview,
        conversationId
      )
      .run();
  } else {
    conversationId = `conv-${crypto.randomUUID()}`;
    await db
      .prepare(
        `INSERT INTO conversations (
           id, business_id, channel_id, external_thread_id,
           customer_name, customer_handle, status, unread_count,
           last_message_preview, last_message_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'new', 1, ?, datetime('now'))`
      )
      .bind(
        conversationId,
        input.businessId,
        input.channelId,
        input.externalThreadId,
        input.customerName,
        input.customerHandle ?? null,
        preview
      )
      .run();
  }

  const messageId = `msg-${crypto.randomUUID()}`;
  await db
    .prepare(
      `INSERT INTO messages (
         id, conversation_id, direction, sender_name, body, media_key, external_message_id
       ) VALUES (?, ?, 'inbound', ?, ?, ?, ?)`
    )
    .bind(
      messageId,
      conversationId,
      input.customerName,
      input.body,
      input.mediaKey ?? null,
      input.externalMessageId ?? null
    )
    .run();

  return { conversationId, messageId };
}

export async function sendOutboundReply(
  env: Env,
  conversationId: string,
  body: string,
  senderName: string,
  mediaKey?: string | null,
  publicOrigin?: string
): Promise<{
  messageId: string;
  dispatchedExternally: boolean;
  dispatchNote: string;
}> {
  const conv = await env.DB.prepare(
    `SELECT c.*, ch.platform, ch.external_id, ch.access_token, ch.account_name
     FROM conversations c
     JOIN channels ch ON ch.id = c.channel_id
     WHERE c.id = ? LIMIT 1`
  )
    .bind(conversationId)
    .first<
      ConversationRow & {
        platform: Platform;
        external_id: string;
        access_token: string | null;
        account_name: string;
      }
    >();

  if (!conv) {
    throw new Error('Conversation not found');
  }

  const trimmedBody = body.trim();
  const hasText = Boolean(trimmedBody) && trimmedBody !== '[Image]';
  const publicMediaUrl =
    mediaKey && publicOrigin
      ? `${publicOrigin}/media/${mediaKey}`
      : null;

  let dispatchedExternally = false;
  let dispatchNote = 'Reply saved in OneDesk';
  let externalMessageId: string | null = null;

  if (conv.platform === 'facebook' || conv.platform === 'instagram') {
    if (conv.access_token) {
      const isIgLoginToken =
        conv.platform === 'instagram' && conv.access_token.startsWith('IG');
      const endpoint = isIgLoginToken
        ? `https://graph.instagram.com/v21.0/me/messages?access_token=${encodeURIComponent(
            conv.access_token
          )}`
        : conv.platform === 'instagram'
          ? `https://graph.facebook.com/v21.0/${encodeURIComponent(
              conv.external_id
            )}/messages?access_token=${encodeURIComponent(conv.access_token)}`
          : `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(
              conv.access_token
            )}`;

      if (publicMediaUrl) {
        const mediaResp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipient: { id: conv.external_thread_id },
            messaging_type: 'RESPONSE',
            message: {
              attachment: {
                type: 'image',
                payload: { url: publicMediaUrl, is_reusable: true },
              },
            },
          }),
        });
        if (!mediaResp.ok) {
          const errText = await mediaResp.text();
          throw new Error(
            `Meta media error (${mediaResp.status}): ${errText}`
          );
        }
        const mediaData = (await mediaResp.json()) as { message_id?: string };
        externalMessageId = mediaData.message_id ?? null;
      }

      if (hasText) {
        const textResp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipient: { id: conv.external_thread_id },
            messaging_type: 'RESPONSE',
            message: { text: trimmedBody },
          }),
        });
        if (!textResp.ok) {
          const errText = await textResp.text();
          throw new Error(`Meta API error (${textResp.status}): ${errText}`);
        }
        const data = (await textResp.json()) as { message_id?: string };
        externalMessageId = data.message_id ?? externalMessageId;
      }

      dispatchedExternally = true;
      dispatchNote = `Sent via ${conv.platform === 'instagram' ? 'Instagram' : 'Messenger'}`;
    }
  } else if (conv.platform === 'whatsapp') {
    const token = conv.access_token || env.WHATSAPP_ACCESS_TOKEN;
    if (token) {
      const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(
        conv.external_id
      )}/messages`;

      if (publicMediaUrl) {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: conv.external_thread_id,
            type: 'image',
            image: {
              link: publicMediaUrl,
              ...(hasText ? { caption: trimmedBody } : {}),
            },
          }),
        });
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`WhatsApp media error (${resp.status}): ${errText}`);
        }
        const data = (await resp.json()) as {
          messages?: Array<{ id?: string }>;
        };
        externalMessageId = data.messages?.[0]?.id ?? null;
      } else if (hasText) {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: conv.external_thread_id,
            type: 'text',
            text: { body: trimmedBody },
          }),
        });
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`WhatsApp API error (${resp.status}): ${errText}`);
        }
        const data = (await resp.json()) as {
          messages?: Array<{ id?: string }>;
        };
        externalMessageId = data.messages?.[0]?.id ?? null;
      }

      dispatchedExternally = true;
      dispatchNote = 'Sent via WhatsApp';
    }
  } else if (conv.platform === 'telegram') {
    const token = conv.access_token || env.TELEGRAM_BOT_TOKEN;
    if (token) {
      if (mediaKey) {
        const obj = await env.MEDIA_BUCKET.get(mediaKey);
        if (!obj) {
          throw new Error('Attachment not found in storage');
        }
        const form = new FormData();
        form.append('chat_id', conv.external_thread_id);
        form.append(
          'photo',
          new Blob([await obj.arrayBuffer()], {
            type: obj.httpMetadata?.contentType || 'image/jpeg',
          }),
          mediaKey.split('/').pop() || 'photo.jpg'
        );
        if (hasText) {
          form.append('caption', trimmedBody);
        }
        const resp = await fetch(
          `https://api.telegram.org/bot${token}/sendPhoto`,
          { method: 'POST', body: form }
        );
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`Telegram photo error (${resp.status}): ${errText}`);
        }
        const data = (await resp.json()) as {
          result?: { message_id?: number };
        };
        externalMessageId = data.result?.message_id
          ? String(data.result.message_id)
          : null;
      } else if (hasText) {
        const resp = await fetch(
          `https://api.telegram.org/bot${token}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: conv.external_thread_id,
              text: trimmedBody,
            }),
          }
        );
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`Telegram API error (${resp.status}): ${errText}`);
        }
        const data = (await resp.json()) as {
          result?: { message_id?: number };
        };
        externalMessageId = data.result?.message_id
          ? String(data.result.message_id)
          : null;
      }

      dispatchedExternally = true;
      dispatchNote = 'Sent via Telegram';
    }
  } else if (conv.platform === 'email') {
    const emailMatch = conv.customer_handle?.match(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
    );
    const toEmail = emailMatch?.[0] ?? null;
    if (env.RESEND_API_KEY && toEmail) {
      const emailText = publicMediaUrl
        ? `${hasText ? `${trimmedBody}\n\n` : ''}Attachment: ${publicMediaUrl}`
        : trimmedBody;
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: conv.external_id,
          to: [toEmail],
          subject: `Re: Your inquiry with ${conv.account_name}`,
          text: emailText,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Email API error (${resp.status}): ${errText}`);
      }
      const data = (await resp.json()) as { id?: string };
      externalMessageId = data.id ?? null;
      dispatchedExternally = true;
      dispatchNote = 'Sent via Email';
    }
  } else if (conv.platform === 'website') {
    const emailMatch = conv.customer_handle?.match(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
    );
    const toEmail = emailMatch?.[0] ?? null;
    if (env.RESEND_API_KEY && toEmail) {
      const emailChannel = await env.DB.prepare(
        "SELECT external_id FROM channels WHERE business_id = ? AND platform = 'email' AND is_active = 1 LIMIT 1"
      )
        .bind(conv.business_id)
        .first<{ external_id: string }>();
      const fromEmail =
        env.RESEND_FROM_EMAIL ||
        (emailChannel && !emailChannel.external_id.endsWith('.example')
          ? emailChannel.external_id
          : null);

      if (fromEmail) {
        const emailText = publicMediaUrl
          ? `${hasText ? `${trimmedBody}\n\n` : ''}Attachment: ${publicMediaUrl}`
          : trimmedBody;
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [toEmail],
            subject: `Re: Your inquiry with ${conv.account_name}`,
            text: emailText,
          }),
        });
        if (!resp.ok) {
          const errText = await resp.text();
          throw new Error(`Email API error (${resp.status}): ${errText}`);
        }
        const data = (await resp.json()) as { id?: string };
        externalMessageId = data.id ?? null;
        dispatchedExternally = true;
        dispatchNote = 'Sent via Email';
      } else {
        dispatchNote =
          'Saved in OneDesk (set a verified Email channel to send replies)';
      }
    } else if (!env.RESEND_API_KEY) {
      dispatchNote =
        'Saved in OneDesk (add RESEND_API_KEY to email website inquiries)';
    } else {
      dispatchNote = 'Saved in OneDesk (no customer email address)';
    }
  }

  const storedBody = hasText ? trimmedBody : '[Image]';
  const messageId = `msg-${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO messages (
       id, conversation_id, direction, sender_name, body, media_key, external_message_id
     ) VALUES (?, ?, 'outbound', ?, ?, ?, ?)`
  )
    .bind(
      messageId,
      conversationId,
      senderName,
      storedBody,
      mediaKey ?? null,
      externalMessageId
    )
    .run();

  const preview = (hasText ? trimmedBody : '[Image]').slice(0, 140);
  await env.DB.prepare(
    `UPDATE conversations
     SET status = CASE WHEN status = 'new' OR status = 'pending' THEN 'replied' ELSE status END,
         unread_count = 0,
         last_message_preview = ?,
         last_message_at = datetime('now')
     WHERE id = ?`
  )
    .bind(preview, conversationId)
    .run();

  return { messageId, dispatchedExternally, dispatchNote };
}
