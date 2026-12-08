export type Platform =
  | 'website'
  | 'email'
  | 'facebook'
  | 'instagram'
  | 'whatsapp'
  | 'telegram';

export type ConversationStatus =
  | 'new'
  | 'pending'
  | 'replied'
  | 'booked'
  | 'archived';

export interface Env {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ASSETS: Fetcher;
  ADMIN_PASSCODE?: string;
  META_VERIFY_TOKEN?: string;
  META_APP_SECRET?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface BusinessRow {
  id: string;
  name: string;
  slug: string;
  accent_color: string;
  created_at: string;
}

export interface ChannelRow {
  id: string;
  business_id: string;
  platform: Platform;
  account_name: string;
  external_id: string;
  access_token: string | null;
  is_active: number;
  created_at: string;
}

export interface ConversationRow {
  id: string;
  business_id: string;
  channel_id: string;
  external_thread_id: string;
  customer_name: string;
  customer_handle: string | null;
  status: ConversationStatus;
  unread_count: number;
  last_message_preview: string;
  last_message_at: string;
  created_at: string;
  // Joined fields
  business_name?: string;
  business_accent?: string;
  platform?: Platform;
  channel_name?: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  direction: 'inbound' | 'outbound';
  sender_name: string;
  body: string;
  media_key: string | null;
  external_message_id: string | null;
  created_at: string;
}

export interface QuickReplyRow {
  id: string;
  business_id: string;
  title: string;
  body: string;
  created_at: string;
}
