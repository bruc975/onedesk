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

export interface Business {
  id: string;
  name: string;
  slug: string;
  accent_color: string;
}

export interface Channel {
  id: string;
  business_id: string;
  platform: Platform;
  account_name: string;
  external_id: string;
  is_active: number;
  has_token?: number;
}

export interface Conversation {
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
  business_name?: string;
  business_accent?: string;
  platform?: Platform;
  channel_name?: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  direction: 'inbound' | 'outbound';
  sender_name: string;
  body: string;
  media_key: string | null;
  created_at: string;
}

export interface QuickReply {
  id: string;
  business_id: string;
  title: string;
  body: string;
}

export interface BusinessCount {
  business_id: string;
  total_count: number;
  unread_conversations: number;
  unread_messages?: number;
}

export interface PlatformCount {
  business_id: string;
  platform: Platform;
  unread_conversations: number;
}
