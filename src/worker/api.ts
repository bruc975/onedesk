import { Hono } from 'hono';
import { sendOutboundReply } from './db';
import type {
  BusinessRow,
  ChannelRow,
  ConversationRow,
  ConversationStatus,
  Env,
  MessageRow,
  Platform,
  QuickReplyRow,
} from './types';

export const apiRouter = new Hono<{ Bindings: Env }>();

apiRouter.get('/health', (c) => {
  return c.json({
    ok: true,
    authRequired: Boolean(c.env.ADMIN_PASSCODE),
    timestamp: new Date().toISOString(),
  });
});

apiRouter.post('/auth/verify', async (c) => {
  if (!c.env.ADMIN_PASSCODE) {
    return c.json({ ok: true, authRequired: false });
  }
  const { passcode } = await c.req.json<{ passcode?: string }>();
  if (passcode === c.env.ADMIN_PASSCODE) {
    return c.json({ ok: true, authRequired: true });
  }
  return c.json({ ok: false, error: 'Invalid passcode' }, 401);
});

// Protect all other /api/* routes when ADMIN_PASSCODE is configured
apiRouter.use('*', async (c, next) => {
  if (
    c.req.path === '/api/health' ||
    c.req.path === '/api/auth/verify' ||
    !c.env.ADMIN_PASSCODE
  ) {
    return next();
  }

  const authHeader = c.req.header('Authorization');
  const bearer = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : null;
  const queryToken = c.req.query('token');

  if (
    bearer === c.env.ADMIN_PASSCODE ||
    queryToken === c.env.ADMIN_PASSCODE
  ) {
    return next();
  }

  return c.json({ error: 'Unauthorized' }, 401);
});

apiRouter.get('/bootstrap', async (c) => {
  const [businesses, channels, quickReplies, counts, platformCounts] =
    await Promise.all([
      c.env.DB.prepare('SELECT * FROM businesses ORDER BY name ASC').all<BusinessRow>(),
      c.env.DB.prepare(
        `SELECT id, business_id, platform, account_name, external_id, is_active, created_at,
                CASE WHEN access_token IS NOT NULL AND access_token != '' THEN 1 ELSE 0 END AS has_token
         FROM channels
         ORDER BY business_id, platform`
      ).all<Omit<ChannelRow, 'access_token'> & { has_token: number }>(),
      c.env.DB.prepare(
        'SELECT * FROM quick_replies ORDER BY business_id, title'
      ).all<QuickReplyRow>(),
      c.env.DB.prepare(
        `SELECT business_id,
                COUNT(*) as total_count,
                SUM(CASE WHEN unread_count > 0 THEN 1 ELSE 0 END) as unread_conversations,
                COALESCE(SUM(unread_count), 0) as unread_messages
         FROM conversations
         WHERE status IN ('new', 'pending', 'replied', 'booked')
         GROUP BY business_id`
      ).all<{
        business_id: string;
        total_count: number;
        unread_conversations: number;
        unread_messages: number;
      }>(),
      c.env.DB.prepare(
        `SELECT c.business_id,
                ch.platform,
                SUM(CASE WHEN c.unread_count > 0 THEN 1 ELSE 0 END) as unread_conversations
         FROM conversations c
         JOIN channels ch ON ch.id = c.channel_id
         WHERE c.status IN ('new', 'pending', 'replied', 'booked')
         GROUP BY c.business_id, ch.platform`
      ).all<{
        business_id: string;
        platform: Platform;
        unread_conversations: number;
      }>(),
    ]);

  return c.json({
    businesses: businesses.results,
    channels: channels.results,
    quickReplies: quickReplies.results,
    counts: counts.results,
    platformCounts: platformCounts.results,
  });
});

apiRouter.get('/sync-check', async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT MAX(last_message_at) AS latest_at,
            COALESCE(SUM(unread_count), 0) AS total_unread,
            COUNT(*) AS active_count
     FROM conversations
     WHERE status IN ('new', 'pending', 'replied', 'booked')`
  ).first<{
    latest_at: string | null;
    total_unread: number;
    active_count: number;
  }>();

  const fingerprint = `${row?.latest_at ?? ''}|${row?.total_unread ?? 0}|${row?.active_count ?? 0}`;
  return c.json({ fingerprint });
});

apiRouter.get('/conversations', async (c) => {
  const businessId = c.req.query('businessId');
  const platform = c.req.query('platform');
  const status = c.req.query('status');
  const q = c.req.query('q')?.trim();

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (businessId && businessId !== 'all') {
    clauses.push('c.business_id = ?');
    params.push(businessId);
  }
  if (platform && platform !== 'all') {
    clauses.push('ch.platform = ?');
    params.push(platform);
  }
  if (status && status !== 'all') {
    clauses.push('c.status = ?');
    params.push(status);
  } else {
    clauses.push("c.status IN ('new', 'pending', 'replied', 'booked')");
  }
  if (q) {
    clauses.push(
      '(c.customer_name LIKE ? OR c.customer_handle LIKE ? OR c.last_message_preview LIKE ?)'
    );
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const stmt = c.env.DB.prepare(
    `SELECT c.*,
            b.name AS business_name,
            b.accent_color AS business_accent,
            ch.platform AS platform,
            ch.account_name AS channel_name
     FROM conversations c
     JOIN businesses b ON b.id = c.business_id
     JOIN channels ch ON ch.id = c.channel_id
     ${whereSql}
     ORDER BY c.last_message_at DESC
     LIMIT 100`
  ).bind(...params);

  const result = await stmt.all<ConversationRow>();
  return c.json({ conversations: result.results });
});

apiRouter.get('/conversations/:id/messages', async (c) => {
  const id = c.req.param('id');

  const conv = await c.env.DB.prepare(
    `SELECT c.*, b.name AS business_name, b.accent_color AS business_accent,
            ch.platform AS platform, ch.account_name AS channel_name
     FROM conversations c
     JOIN businesses b ON b.id = c.business_id
     JOIN channels ch ON ch.id = c.channel_id
     WHERE c.id = ? LIMIT 1`
  )
    .bind(id)
    .first<ConversationRow>();

  if (!conv) {
    return c.json({ error: 'Conversation not found' }, 404);
  }

  if (conv.unread_count > 0) {
    await c.env.DB.prepare(
      'UPDATE conversations SET unread_count = 0 WHERE id = ?'
    )
      .bind(id)
      .run();
    conv.unread_count = 0;
  }

  const messages = await c.env.DB.prepare(
    'SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC'
  )
    .bind(id)
    .all<MessageRow>();

  return c.json({ conversation: conv, messages: messages.results });
});

apiRouter.post('/conversations/:id/reply', async (c) => {
  const id = c.req.param('id');
  const { body, senderName, mediaKey } = await c.req.json<{
    body?: string;
    senderName?: string;
    mediaKey?: string | null;
  }>();

  if (!body?.trim() && !mediaKey) {
    return c.json({ error: 'Reply body or attachment is required' }, 400);
  }

  try {
    const publicOrigin = new URL(c.req.url).origin;
    const result = await sendOutboundReply(
      c.env,
      id,
      body?.trim() || '',
      senderName?.trim() || 'Team',
      mediaKey,
      publicOrigin
    );
    return c.json({ ok: true, ...result }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send reply';
    return c.json({ error: message }, 500);
  }
});

apiRouter.patch('/conversations/:id', async (c) => {
  const id = c.req.param('id');
  const { status } = await c.req.json<{ status?: ConversationStatus }>();
  const allowed: ConversationStatus[] = [
    'new',
    'pending',
    'replied',
    'booked',
    'archived',
  ];

  if (!status || !allowed.includes(status)) {
    return c.json({ error: 'Invalid status' }, 400);
  }

  await c.env.DB.prepare('UPDATE conversations SET status = ? WHERE id = ?')
    .bind(status, id)
    .run();

  return c.json({ ok: true, status });
});

apiRouter.post('/channels', async (c) => {
  const { businessId, platform, accountName, externalId, accessToken } =
    await c.req.json<{
      businessId?: string;
      platform?: Platform;
      accountName?: string;
      externalId?: string;
      accessToken?: string;
    }>();

  if (!businessId || !platform || !accountName || !externalId) {
    return c.json(
      { error: 'businessId, platform, accountName, and externalId are required' },
      400
    );
  }

  const id = `ch-${crypto.randomUUID().slice(0, 8)}`;
  await c.env.DB.prepare(
    `INSERT INTO channels (id, business_id, platform, account_name, external_id, access_token)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      businessId,
      platform,
      accountName.trim(),
      externalId.trim(),
      accessToken?.trim() || null
    )
    .run();

  return c.json({ ok: true, id }, 201);
});

apiRouter.patch('/channels/:id', async (c) => {
  const id = c.req.param('id');
  const { accountName, externalId, accessToken } = await c.req.json<{
    accountName?: string;
    externalId?: string;
    accessToken?: string;
  }>();

  if (!accountName?.trim() || !externalId?.trim()) {
    return c.json(
      { error: 'accountName and externalId are required' },
      400
    );
  }

  if (accessToken !== undefined && accessToken.trim() !== '') {
    await c.env.DB.prepare(
      `UPDATE channels
       SET account_name = ?, external_id = ?, access_token = ?
       WHERE id = ?`
    )
      .bind(accountName.trim(), externalId.trim(), accessToken.trim(), id)
      .run();
  } else {
    await c.env.DB.prepare(
      `UPDATE channels
       SET account_name = ?, external_id = ?
       WHERE id = ?`
    )
      .bind(accountName.trim(), externalId.trim(), id)
      .run();
  }

  return c.json({ ok: true });
});

apiRouter.delete('/channels/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM channels WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

apiRouter.post('/quick-replies', async (c) => {
  const { businessId, title, body } = await c.req.json<{
    businessId?: string;
    title?: string;
    body?: string;
  }>();

  if (!businessId || !title?.trim() || !body?.trim()) {
    return c.json({ error: 'businessId, title, and body are required' }, 400);
  }

  const id = `qr-${crypto.randomUUID().slice(0, 8)}`;
  await c.env.DB.prepare(
    'INSERT INTO quick_replies (id, business_id, title, body) VALUES (?, ?, ?, ?)'
  )
    .bind(id, businessId, title.trim(), body.trim())
    .run();

  return c.json({ ok: true, id }, 201);
});

apiRouter.patch('/channels/:id', async (c) => {
  const id = c.req.param('id');
  const { accountName, externalId, accessToken } = await c.req.json<{
    accountName?: string;
    externalId?: string;
    accessToken?: string;
  }>();

  if (!accountName?.trim() || !externalId?.trim()) {
    return c.json(
      { error: 'accountName and externalId are required' },
      400
    );
  }

  if (accessToken !== undefined && accessToken.trim() !== '') {
    await c.env.DB.prepare(
      `UPDATE channels
       SET account_name = ?, external_id = ?, access_token = ?
       WHERE id = ?`
    )
      .bind(accountName.trim(), externalId.trim(), accessToken.trim(), id)
      .run();
  } else {
    await c.env.DB.prepare(
      `UPDATE channels
       SET account_name = ?, external_id = ?
       WHERE id = ?`
    )
      .bind(accountName.trim(), externalId.trim(), id)
      .run();
  }

  return c.json({ ok: true });
});

apiRouter.delete('/channels/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM channels WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

apiRouter.patch('/quick-replies/:id', async (c) => {
  const id = c.req.param('id');
  const { title, body } = await c.req.json<{
    title?: string;
    body?: string;
  }>();

  if (!title?.trim() || !body?.trim()) {
    return c.json({ error: 'title and body are required' }, 400);
  }

  await c.env.DB.prepare(
    'UPDATE quick_replies SET title = ?, body = ? WHERE id = ?'
  )
    .bind(title.trim(), body.trim(), id)
    .run();

  return c.json({ ok: true });
});

apiRouter.delete('/quick-replies/:id', async (c) => {
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM quick_replies WHERE id = ?')
    .bind(id)
    .run();

  return c.json({ ok: true });
});

apiRouter.post('/media/upload', async (c) => {
  const formData = await c.req.formData();
  const file = formData.get('file');
  if (!(file instanceof File)) {
    return c.json({ error: 'Missing file field' }, 400);
  }

  const ext = file.name.split('.').pop() || 'bin';
  const key = `attachments/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await c.env.MEDIA_BUCKET.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
  });

  return c.json({ ok: true, key }, 201);
});

apiRouter.get('/media/*', async (c) => {
  const key = c.req.path.replace(/^\/api\/media\//, '');
  const object = await c.env.MEDIA_BUCKET.get(key);
  if (!object) {
    return c.notFound();
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  return new Response(object.body, { headers });
});
