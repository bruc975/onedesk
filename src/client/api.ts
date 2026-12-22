import type {
  Business,
  BusinessCount,
  Channel,
  Conversation,
  ConversationStatus,
  Message,
  Platform,
  PlatformCount,
  QuickReply,
} from './types';

let passcodeToken = localStorage.getItem('inbox_passcode') || '';

export function setPasscodeToken(token: string) {
  passcodeToken = token;
  if (token) {
    localStorage.setItem('inbox_passcode', token);
  } else {
    localStorage.removeItem('inbox_passcode');
  }
}

export function getPasscodeToken() {
  return passcodeToken;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (passcodeToken) {
    headers.set('Authorization', `Bearer ${passcodeToken}`);
  }
  const resp = await fetch(path, { ...init, headers });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({ error: resp.statusText }))) as {
      error?: string;
    };
    throw new Error(err.error || `Request failed (${resp.status})`);
  }
  return resp.json() as Promise<T>;
}

export async function checkHealth() {
  return apiFetch<{ ok: boolean; authRequired: boolean }>('/api/health');
}

export async function verifyPasscode(passcode: string) {
  return apiFetch<{ ok: boolean; authRequired: boolean }>('/api/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode }),
  });
}

export async function fetchBootstrap() {
  return apiFetch<{
    businesses: Business[];
    channels: Channel[];
    quickReplies: QuickReply[];
    counts: BusinessCount[];
    platformCounts: PlatformCount[];
  }>('/api/bootstrap');
}

export async function fetchSyncCheck() {
  return apiFetch<{ fingerprint: string }>('/api/sync-check');
}

export async function fetchConversations(filters: {
  businessId: string;
  platform: string;
  status: string;
  q: string;
}) {
  const params = new URLSearchParams();
  if (filters.businessId) params.set('businessId', filters.businessId);
  if (filters.platform) params.set('platform', filters.platform);
  if (filters.status) params.set('status', filters.status);
  if (filters.q) params.set('q', filters.q);
  return apiFetch<{ conversations: Conversation[] }>(
    `/api/conversations?${params.toString()}`
  );
}

export async function fetchMessages(conversationId: string) {
  return apiFetch<{ conversation: Conversation; messages: Message[] }>(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages`
  );
}

export async function sendReply(
  conversationId: string,
  body: string,
  senderName: string,
  mediaKey?: string | null
) {
  return apiFetch<{
    ok: boolean;
    messageId: string;
    dispatchedExternally: boolean;
    dispatchNote: string;
  }>(`/api/conversations/${encodeURIComponent(conversationId)}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body, senderName, mediaKey }),
  });
}

export async function updateConversationStatus(
  conversationId: string,
  status: ConversationStatus
) {
  return apiFetch<{ ok: boolean; status: ConversationStatus }>(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }
  );
}

export async function createChannel(payload: {
  businessId: string;
  platform: Platform;
  accountName: string;
  externalId: string;
  accessToken?: string;
}) {
  return apiFetch<{ ok: boolean; id: string }>('/api/channels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function updateChannel(
  id: string,
  payload: {
    accountName: string;
    externalId: string;
    accessToken?: string;
  }
) {
  return apiFetch<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteChannel(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/channels/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
}

export async function uploadMedia(file: File) {
  const form = new FormData();
  form.append('file', file);
  const headers = new Headers();
  if (passcodeToken) {
    headers.set('Authorization', `Bearer ${passcodeToken}`);
  }
  const resp = await fetch('/api/media/upload', {
    method: 'POST',
    headers,
    body: form,
  });
  if (!resp.ok) {
    throw new Error('Failed to upload attachment');
  }
  return resp.json() as Promise<{ ok: boolean; key: string }>;
}

export async function createQuickReply(payload: {
  businessId: string;
  title: string;
  body: string;
}) {
  return apiFetch<{ ok: boolean; id: string }>('/api/quick-replies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function updateQuickReply(
  id: string,
  payload: { title: string; body: string }
) {
  return apiFetch<{ ok: boolean }>(
    `/api/quick-replies/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteQuickReply(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/quick-replies/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );
}

export async function simulateWebsiteInquiry(payload: {
  name: string;
  contact: string;
  message: string;
}) {
  const resp = await fetch('/webhooks/website/mayas-flowers-web', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error('Failed to submit test inquiry');
  }
  return resp.json();
}
