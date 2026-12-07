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
  mediaKey?: string | null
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

  let dispatchedExternally = false;
  let dispatchNote = 'Reply saved in OneDesk';
  let externalMessageId: string | null = null;

  if (conv.platform === 'facebook' || conv.platform === 'instagram') {
    if (conv.access_token) {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(
          conv.access_token
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipient: { id: conv.external_thread_id },
            messaging_type: 'RESPONSE',
            message: { text: body },
          }),
        }
      );
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Meta API error (${resp.status}): ${errText}`);
      }
      const data = (await resp.json()) as { message_id?: string };
      externalMessageId = data.message_id ?? null;
      dispatchedExternally = true;
      dispatchNote = `Sent via Meta ${conv.platform} API`;
    }
  } else if (conv.platform === 'whatsapp') {
    const token = conv.access_token || env.WHATSAPP_ACCESS_TOKEN;
    if (token) {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(
          conv.external_id
        )}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: conv.external_thread_id,
            type: 'text',
            text: { body },
          }),
        }
      );
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`WhatsApp API error (${resp.status}): ${errText}`);
      }
      const data = (await resp.json()) as { messages?: Array<{ id?: string }> };
      externalMessageId = data.messages?.[0]?.id ?? null;
      dispatchedExternally = true;
      dispatchNote = 'Sent via WhatsApp Cloud API';
    }
  } else if (conv.platform === 'telegram') {
    const token = conv.access_token || env.TELEGRAM_BOT_TOKEN;
    if (token) {
      const resp = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: conv.external_thread_id,
            text: body,
          }),
        }
      );
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Telegram API error (${resp.status}): ${errText}`);
      }
      const data = (await resp.json()) as { result?: { message_id?: number } };
      externalMessageId = data.result?.message_id
        ? String(data.result.message_id)
        : null;
      dispatchedExternally = true;
      dispatchNote = 'Sent via Telegram Bot API';
    }
  } else if (conv.platform === 'email') {
    if (env.RESEND_API_KEY && conv.customer_handle) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: conv.external_id,
          to: [conv.customer_handle],
          subject: `Re: Your inquiry with ${conv.account_name}`,
          text: body,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Email API error (${resp.status}): ${errText}`);
      }
      const data = (await resp.json()) as { id?: string };
      externalMessageId = data.id ?? null;
      dispatchedExternally = true;
      dispatchNote = 'Sent via Resend Email API';
    }
  } else if (conv.platform === 'website') {
    dispatchNote = 'Saved in inbox (website inquiry reply)';
  }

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
      body,
      mediaKey ?? null,
      externalMessageId
    )
    .run();

  const preview = body.trim().slice(0, 140) || '[Attachment]';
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
