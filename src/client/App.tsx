import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Flower2,
  Globe,
  Lock,
  Mail,
  Menu,
  MessageCircle,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  checkHealth,
  createChannel,
  createQuickReply,
  deleteChannel,
  deleteQuickReply,
  fetchBootstrap,
  fetchConversations,
  fetchMessages,
  fetchSyncCheck,
  getPasscodeToken,
  sendReply,
  setPasscodeToken,
  simulateWebsiteInquiry,
  updateChannel,
  updateConversationStatus,
  updateQuickReply,
  uploadMedia,
  verifyPasscode,
} from './api';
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

const PLATFORM_LABELS: Record<Platform, string> = {
  website: 'Website',
  email: 'Email',
  facebook: 'Messenger',
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
};

const STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All Open' },
  { value: 'new', label: 'New' },
  { value: 'pending', label: 'Pending' },
  { value: 'replied', label: 'Replied' },
  { value: 'booked', label: 'Booked' },
  { value: 'archived', label: 'Archived' },
];

function parseUtcDate(iso: string) {
  const date = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getDayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatTime(iso: string) {
  const date = parseUtcDate(iso);
  if (!date) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatListTime(iso: string) {
  const date = parseUtcDate(iso);
  if (!date) return iso;
  const now = new Date();
  if (getDayKey(date) === getDayKey(now)) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (getDayKey(date) === getDayKey(yesterday)) {
    return 'Yesterday';
  }
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateDivider(iso: string) {
  const date = parseUtcDate(iso);
  if (!date) return '';
  const now = new Date();
  if (getDayKey(date) === getDayKey(now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (getDayKey(date) === getDayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

let chimeAudioUrl: string | null = null;
let chimeAudioEl: HTMLAudioElement | null = null;

function getChimeAudio(): HTMLAudioElement | null {
  try {
    if (!chimeAudioUrl) {
      // Generate a longer, attention-grabbing 1.4s double-bell PCM WAV chime
      const sampleRate = 22050;
      const duration = 1.4;
      const numSamples = Math.floor(sampleRate * duration);
      const buffer = new ArrayBuffer(44 + numSamples * 2);
      const view = new DataView(buffer);
      const writeStr = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) {
          view.setUint8(offset + i, str.charCodeAt(i));
        }
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + numSamples * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // Mono
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, numSamples * 2, true);

      const notes = [
        { start: 0.0, freq: 783.99, decay: 6 },
        { start: 0.14, freq: 987.77, decay: 6 },
        { start: 0.28, freq: 1174.66, decay: 4.5 },
        { start: 0.62, freq: 783.99, decay: 6 },
        { start: 0.76, freq: 987.77, decay: 6 },
        { start: 0.9, freq: 1318.51, decay: 3.5 },
      ];

      for (let i = 0; i < numSamples; i++) {
        const t = i / sampleRate;
        let sample = 0;
        for (const n of notes) {
          if (t >= n.start) {
            const localT = t - n.start;
            const env = Math.exp(-localT * n.decay);
            sample += Math.sin(2 * Math.PI * n.freq * localT) * env * 0.35;
          }
        }
        view.setInt16(
          44 + i * 2,
          Math.max(-1, Math.min(1, sample)) * 32767,
          true
        );
      }

      const blob = new Blob([buffer], { type: 'audio/wav' });
      chimeAudioUrl = URL.createObjectURL(blob);
    }

    if (!chimeAudioEl) {
      chimeAudioEl = new Audio(chimeAudioUrl);
      chimeAudioEl.volume = 1.0;
    }
    return chimeAudioEl;
  } catch {
    return null;
  }
}

function playNotificationChime(onBlocked?: () => void) {
  try {
    const audio = getChimeAudio();
    if (!audio) return;
    audio.currentTime = 0;
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        onBlocked?.();
      });
    }
  } catch {
    onBlocked?.();
  }
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

function readRouteFromUrl() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const params = new URLSearchParams(window.location.search);
  return {
    businessId: segments[0] ? decodeURIComponent(segments[0]) : 'mayas-flowers',
    conversationId: segments[1] ? decodeURIComponent(segments[1]) : null,
    platform: params.get('platform') || 'all',
    status: params.get('status') || 'all',
    q: params.get('q') || '',
  };
}

function buildRouteUrl(state: {
  businessId: string;
  conversationId: string | null;
  platform: string;
  status: string;
  q: string;
}) {
  const path = state.conversationId
    ? `/${encodeURIComponent(state.businessId)}/${encodeURIComponent(state.conversationId)}`
    : `/${encodeURIComponent(state.businessId)}`;
  const params = new URLSearchParams();
  if (state.platform && state.platform !== 'all') {
    params.set('platform', state.platform);
  }
  if (state.status && state.status !== 'all') {
    params.set('status', state.status);
  }
  if (state.q) {
    params.set('q', state.q);
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

export function App() {
  const initialRoute = useMemo(() => readRouteFromUrl(), []);
  const [authReady, setAuthReady] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [locked, setLocked] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [counts, setCounts] = useState<BusinessCount[]>([]);
  const [platformCounts, setPlatformCounts] = useState<PlatformCount[]>([]);

  const [businessFilter, setBusinessFilter] = useState(initialRoute.businessId);
  const [platformFilter, setPlatformFilter] = useState(initialRoute.platform);
  const [statusFilter, setStatusFilter] = useState(initialRoute.status);
  const [searchQuery, setSearchQuery] = useState(initialRoute.q);

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(
    initialRoute.conversationId
  );
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const [replyText, setReplyText] = useState('');
  const [pendingMediaKey, setPendingMediaKey] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const [showSimulator, setShowSimulator] = useState(false);
  const [simName, setSimName] = useState('');
  const [simContact, setSimContact] = useState('');
  const [simMessage, setSimMessage] = useState('');

  const [showAddChannel, setShowAddChannel] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newChBusiness, setNewChBusiness] = useState('mayas-flowers');
  const [chEditingId, setChEditingId] = useState<string | null>(null);
  const [newChPlatform, setNewChPlatform] = useState<Platform>('facebook');
  const [newChName, setNewChName] = useState('');
  const [newChExternalId, setNewChExternalId] = useState('');
  const [newChToken, setNewChToken] = useState('');

  const [alertsEnabled, setAlertsEnabled] = useState(
    () => localStorage.getItem('onedesk_alerts') === '1'
  );
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [hasUnseenAlert, setHasUnseenAlert] = useState(false);
  const prevCountsMapRef = useRef<Record<string, number> | null>(null);
  const lastFingerprintRef = useRef<string | null>(null);

  const [showSavedReplies, setShowSavedReplies] = useState(false);
  const [qrBusinessId, setQrBusinessId] = useState('mayas-flowers');
  const [qrEditingId, setQrEditingId] = useState<string | null>(null);
  const [qrTitle, setQrTitle] = useState('');
  const [qrBody, setQrBody] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const loadAll = useCallback(async () => {
    const [boot, convData] = await Promise.all([
      fetchBootstrap(),
      fetchConversations({
        businessId: businessFilter,
        platform: platformFilter,
        status: statusFilter,
        q: searchQuery,
      }),
    ]);
    setBusinesses(boot.businesses);
    setChannels(boot.channels);
    setQuickReplies(boot.quickReplies);
    setCounts(boot.counts);
    setPlatformCounts(boot.platformCounts || []);
    setConversations(convData.conversations);
  }, [businessFilter, platformFilter, statusFilter, searchQuery]);

  useEffect(() => {
    (async () => {
      try {
        const health = await checkHealth();
        setAuthRequired(health.authRequired);
        if (health.authRequired) {
          const saved = getPasscodeToken();
          if (!saved) {
            setLocked(true);
            setAuthReady(true);
            return;
          }
          try {
            await verifyPasscode(saved);
          } catch {
            setPasscodeToken('');
            setLocked(true);
            setAuthReady(true);
            return;
          }
        }
        setAuthReady(true);
        await loadAll();
      } catch (err) {
        setAuthReady(true);
        showToast(err instanceof Error ? err.message : 'Unable to load OneDesk');
      }
    })();
  }, [loadAll, showToast]);

  useEffect(() => {
    if (!authReady || locked) return;
    fetchConversations({
      businessId: businessFilter,
      platform: platformFilter,
      status: statusFilter,
      q: searchQuery,
    })
      .then((res) => setConversations(res.conversations))
      .catch(() => {});
  }, [authReady, locked, businessFilter, platformFilter, statusFilter, searchQuery]);

  // Keep latest filter/active state in a ref so the 20s interval never resets
  const liveStateRef = useRef({
    businessFilter,
    platformFilter,
    statusFilter,
    searchQuery,
    activeId,
    activeConv,
    alertsEnabled,
  });
  liveStateRef.current = {
    businessFilter,
    platformFilter,
    statusFilter,
    searchQuery,
    activeId,
    activeConv,
    alertsEnabled,
  };

  // Smart 10-second auto-sync (runs reliably across tabs & businesses)
  useEffect(() => {
    if (!authReady || locked) return;

    const syncNow = async () => {
      const state = liveStateRef.current;
      try {
        const { fingerprint } = await fetchSyncCheck();
        if (
          lastFingerprintRef.current !== null &&
          fingerprint === lastFingerprintRef.current
        ) {
          return;
        }
        lastFingerprintRef.current = fingerprint;

        const [boot, convData] = await Promise.all([
          fetchBootstrap(),
          fetchConversations({
            businessId: state.businessFilter,
            platform: state.platformFilter,
            status: state.statusFilter,
            q: state.searchQuery,
          }),
        ]);

        const nextMap: Record<string, number> = {};
        for (const item of boot.counts) {
          nextMap[item.business_id] =
            item.unread_messages ?? item.unread_conversations ?? 0;
        }

        const increasedBizIds: string[] = [];
        if (state.alertsEnabled && prevCountsMapRef.current !== null) {
          for (const [bizId, nextVal] of Object.entries(nextMap)) {
            const prevVal = prevCountsMapRef.current[bizId] ?? 0;
            if (nextVal > prevVal) {
              increasedBizIds.push(bizId);
            }
          }
        }
        prevCountsMapRef.current = nextMap;

        setCounts(boot.counts);
        setPlatformCounts(boot.platformCounts || []);
        setConversations(convData.conversations);

        let activeInboundAlert = false;
        if (state.activeId) {
          const latest = convData.conversations.find(
            (c) => c.id === state.activeId
          );
          if (
            latest &&
            state.activeConv &&
            latest.last_message_at !== state.activeConv.last_message_at
          ) {
            const msgData = await fetchMessages(state.activeId);
            setActiveConv(msgData.conversation);
            setMessages(msgData.messages);
            const newest = msgData.messages[msgData.messages.length - 1];
            if (state.alertsEnabled && newest?.direction === 'inbound') {
              activeInboundAlert = true;
            }
          }
        }

        if (increasedBizIds.length > 0 || activeInboundAlert) {
          playNotificationChime(() => setSoundBlocked(true));
          if (document.visibilityState !== 'visible') {
            setHasUnseenAlert(true);
          }
          const targetBizId =
            increasedBizIds[0] || state.activeConv?.business_id;
          const bizName =
            boot.businesses.find((b) => b.id === targetBizId)?.name ||
            'OneDesk';
          showToast(`New inquiry in ${bizName}!`);
          if (
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            const n = new Notification(`New inquiry — ${bizName}`, {
              body: 'Click to open OneDesk and reply.',
              requireInteraction: true,
              tag: `onedesk-${targetBizId || 'new'}`,
            });
            n.onclick = () => {
              window.focus();
              n.close();
            };
          }
        }
      } catch {
        // Ignore transient background sync errors
      }
    };

    // Use an inline Web Worker timer so background tabs aren't throttled
    let timerWorker: Worker | null = null;
    let fallbackIntervalId: number | null = null;
    try {
      const workerBlob = new Blob(
        ['setInterval(() => postMessage("tick"), 10000);'],
        { type: 'application/javascript' }
      );
      timerWorker = new Worker(URL.createObjectURL(workerBlob));
      timerWorker.onmessage = () => {
        syncNow();
      };
    } catch {
      fallbackIntervalId = window.setInterval(syncNow, 10_000);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setHasUnseenAlert(false);
        syncNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timerWorker) timerWorker.terminate();
      if (fallbackIntervalId !== null) window.clearInterval(fallbackIntervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authReady, locked, showToast]);

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id);
    const data = await fetchMessages(id);
    setActiveConv(data.conversation);
    setMessages(data.messages);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c))
    );
  }, []);

  // Sync URL with current business, conversation, and filters
  useEffect(() => {
    if (!authReady || locked) return;
    const nextUrl = buildRouteUrl({
      businessId: businessFilter,
      conversationId: activeId,
      platform: platformFilter,
      status: statusFilter,
      q: searchQuery,
    });
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (currentUrl !== nextUrl) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [
    authReady,
    locked,
    businessFilter,
    activeId,
    platformFilter,
    statusFilter,
    searchQuery,
  ]);

  // Load active conversation from URL on initial unlock/load
  useEffect(() => {
    if (!authReady || locked || !initialRoute.conversationId) return;
    openConversation(initialRoute.conversationId).catch(() => {
      setActiveId(null);
    });
  }, [authReady, locked, initialRoute.conversationId, openConversation]);

  // Support browser Back/Forward navigation
  useEffect(() => {
    const onPopState = () => {
      const route = readRouteFromUrl();
      setBusinessFilter(route.businessId);
      setPlatformFilter(route.platform);
      setStatusFilter(route.status);
      setSearchQuery(route.q);
      if (route.conversationId) {
        openConversation(route.conversationId).catch(() => {
          setActiveId(null);
        });
      } else {
        setActiveId(null);
        setActiveConv(null);
        setMessages([]);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [openConversation]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeId]);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [replyText, activeId]);

  const availablePlatforms = useMemo(() => {
    const filtered =
      businessFilter === 'all'
        ? channels
        : channels.filter((ch) => ch.business_id === businessFilter);
    return Array.from(new Set(filtered.map((ch) => ch.platform)));
  }, [channels, businessFilter]);

  const activeQuickReplies = useMemo(() => {
    if (!activeConv) return [];
    return quickReplies.filter((qr) => qr.business_id === activeConv.business_id);
  }, [quickReplies, activeConv]);

  const slashQuery = replyText.startsWith('/')
    ? replyText.slice(1).toLowerCase()
    : null;
  const filteredSlashReplies = useMemo(() => {
    if (slashQuery === null) return [];
    return activeQuickReplies.filter(
      (qr) =>
        qr.title.toLowerCase().includes(slashQuery) ||
        qr.body.toLowerCase().includes(slashQuery)
    );
  }, [activeQuickReplies, slashQuery]);

  const activeBusiness = useMemo(
    () => businesses.find((b) => b.id === businessFilter) || businesses[0] || null,
    [businesses, businessFilter]
  );

  const totalUnread = useMemo(
    () =>
      counts.reduce(
        (sum, item) => sum + (item.unread_conversations || 0),
        0
      ),
    [counts]
  );

  useEffect(() => {
    if (prevCountsMapRef.current === null && counts.length > 0) {
      const initialMap: Record<string, number> = {};
      for (const item of counts) {
        initialMap[item.business_id] =
          item.unread_messages ?? item.unread_conversations ?? 0;
      }
      prevCountsMapRef.current = initialMap;
    }
    const baseTitle = "OneDesk — Maya's Flower Shop & Apros Wellness Spa";
    const normalTitle = totalUnread > 0 ? `(${totalUnread}) ${baseTitle}` : baseTitle;
    if (!hasUnseenAlert) {
      document.title = normalTitle;
      return;
    }
    let flip = false;
    const flashId = window.setInterval(() => {
      flip = !flip;
      document.title = flip ? '🔴 NEW INQUIRY — OneDesk' : normalTitle;
    }, 1000);
    return () => {
      window.clearInterval(flashId);
      document.title = normalTitle;
    };
  }, [totalUnread, counts, hasUnseenAlert]);

  // Unlock HTMLAudioElement on first user tap/click after page reload
  useEffect(() => {
    if (!alertsEnabled) return;
    const unlock = () => {
      getChimeAudio();
      setSoundBlocked(false);
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [alertsEnabled]);

  async function toggleAlerts() {
    const next = !alertsEnabled;
    if (next) {
      playNotificationChime(() => setSoundBlocked(true));
      setSoundBlocked(false);
      localStorage.setItem('onedesk_alerts', '1');
      setAlertsEnabled(true);
      if ('Notification' in window) {
        if (Notification.permission === 'denied') {
          showToast('Sound ON — enable browser notifications in site settings for popups');
        } else if (Notification.permission === 'default') {
          const perm = await Notification.requestPermission().catch(() => 'default');
          showToast(
            perm === 'granted'
              ? 'Sound & browser popups enabled!'
              : 'Sound ON (allow popups in browser for banners)'
          );
        } else {
          showToast('Sound & browser popups enabled!');
        }
      } else {
        showToast('Sound alerts enabled');
      }
    } else {
      localStorage.removeItem('onedesk_alerts');
      setAlertsEnabled(false);
      setSoundBlocked(false);
      setHasUnseenAlert(false);
      showToast('Alerts muted');
    }
  }

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    try {
      await verifyPasscode(passcodeInput);
      setPasscodeToken(passcodeInput);
      setLocked(false);
      await loadAll();
    } catch {
      setAuthError('Incorrect passcode');
    }
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!activeConv || (!replyText.trim() && !pendingMediaKey)) return;
    setSending(true);
    try {
      const res = await sendReply(
        activeConv.id,
        replyText.trim(),
        `${activeConv.business_name} Team`,
        pendingMediaKey
      );
      setReplyText('');
      setPendingMediaKey(null);
      await openConversation(activeConv.id);
      await loadAll();
      showToast(res.dispatchNote);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reply failed');
    } finally {
      setSending(false);
    }
  }

  async function handleStatusChange(status: ConversationStatus) {
    if (!activeConv) return;
    await updateConversationStatus(activeConv.id, status);
    setActiveConv({ ...activeConv, status });
    await loadAll();
    showToast(`Marked as ${status}`);
  }

  async function uploadImageFile(file: File) {
    setUploadingMedia(true);
    try {
      const res = await uploadMedia(file);
      setPendingMediaKey(res.key);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingMedia(false);
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await uploadImageFile(file);
  }

  async function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          await uploadImageFile(file);
          break;
        }
      }
    }
  }

  function openSavedRepliesModal(bizId?: string) {
    setQrBusinessId(bizId || businessFilter || 'mayas-flowers');
    setQrEditingId(null);
    setQrTitle('');
    setQrBody('');
    setShowSavedReplies(true);
  }

  async function handleSaveQuickReply(e: React.FormEvent) {
    e.preventDefault();
    if (!qrTitle.trim() || !qrBody.trim()) return;
    try {
      if (qrEditingId) {
        await updateQuickReply(qrEditingId, {
          title: qrTitle.trim(),
          body: qrBody.trim(),
        });
        showToast('Saved reply updated');
      } else {
        await createQuickReply({
          businessId: qrBusinessId,
          title: qrTitle.trim(),
          body: qrBody.trim(),
        });
        showToast('Saved reply added');
      }
      setQrEditingId(null);
      setQrTitle('');
      setQrBody('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save reply');
    }
  }

  async function handleDeleteQuickReply(id: string) {
    try {
      await deleteQuickReply(id);
      if (qrEditingId === id) {
        setQrEditingId(null);
        setQrTitle('');
        setQrBody('');
      }
      await loadAll();
      showToast('Saved reply deleted');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete reply');
    }
  }

  async function handleSimulateSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!simMessage.trim()) return;
    try {
      await simulateWebsiteInquiry({
        name: simName || 'Website Visitor',
        contact: simContact || 'customer@example.com',
        message: simMessage,
      });
      setShowSimulator(false);
      setSimName('');
      setSimContact('');
      setSimMessage('');
      await loadAll();
      showToast('Test inquiry added to OneDesk!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not send test inquiry');
    }
  }

  function openChannelsModal(bizId?: string) {
    setNewChBusiness(bizId || businessFilter || 'mayas-flowers');
    setChEditingId(null);
    setNewChPlatform('facebook');
    setNewChName('');
    setNewChExternalId('');
    setNewChToken('');
    setShowAddChannel(true);
  }

  async function handleAddChannel(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (chEditingId) {
        await updateChannel(chEditingId, {
          accountName: newChName,
          externalId: newChExternalId,
          accessToken: newChToken || undefined,
        });
        showToast('Channel updated!');
      } else {
        await createChannel({
          businessId: newChBusiness,
          platform: newChPlatform,
          accountName: newChName,
          externalId: newChExternalId,
          accessToken: newChToken || undefined,
        });
        showToast('Channel connected!');
      }
      setChEditingId(null);
      setNewChName('');
      setNewChExternalId('');
      setNewChToken('');
      await loadAll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save channel');
    }
  }

  async function handleDeleteChannel(id: string) {
    try {
      await deleteChannel(id);
      if (chEditingId === id) {
        setChEditingId(null);
        setNewChName('');
        setNewChExternalId('');
        setNewChToken('');
      }
      await loadAll();
      showToast('Channel removed');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove channel');
    }
  }

  if (!authReady) {
    return <div className="empty-state">Loading OneDesk...</div>;
  }

  if (locked && authRequired) {
    return (
      <div className="modal-backdrop">
        <form className="modal-card" onSubmit={handleUnlock}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={20} />
            <h2 style={{ margin: 0, fontSize: 18 }}>OneDesk Locked</h2>
          </div>
          <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>
            Enter your passcode to view Maya&apos;s Flower Shop &amp; Apros Wellness Spa inquiries.
          </p>
          <div className="field">
            <label>Passcode</label>
            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder="Enter passcode"
              autoFocus
            />
          </div>
          {authError && (
            <div style={{ color: '#e11d48', fontSize: 13 }}>{authError}</div>
          )}
          <button className="btn-primary" type="submit">
            Unlock OneDesk
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Mobile Sidebar Backdrop */}
      <div
        className={`sidebar-backdrop ${mobileMenuOpen ? 'mobile-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
      />

      {/* Left Sidebar */}
      <aside className={`sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div
          className="brand-header"
          style={{ justifyContent: 'space-between' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <div className="brand-logo">1D</div>
            <div>
              <div className="brand-title">OneDesk</div>
              <div className="brand-sub">All inquiries, one place</div>
            </div>
          </div>
          <button
            className="btn-icon mobile-close-btn"
            style={{
              background: 'rgba(255,255,255,0.08)',
              borderColor: 'rgba(255,255,255,0.14)',
              color: '#f3f4f6',
              padding: 6,
            }}
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close menu"
          >
            <X size={16} />
          </button>
        </div>

        <div>
          <div className="nav-section-label">Inboxes</div>
          <div className="nav-list">
            {businesses.map((biz) => {
              const unread =
                counts.find((c) => c.business_id === biz.id)
                  ?.unread_conversations || 0;
              return (
                <button
                  key={biz.id}
                  className={`nav-item ${businessFilter === biz.id ? 'active' : ''}`}
                  onClick={() => {
                    setBusinessFilter(biz.id);
                    setPlatformFilter('all');
                    setActiveId(null);
                    setActiveConv(null);
                    setMessages([]);
                    setMobileMenuOpen(false);
                  }}
                >
                  <span className="nav-item-left">
                    <span
                      className="dot"
                      style={{ background: biz.accent_color }}
                    />
                    <span>{biz.name}</span>
                  </span>
                  {unread > 0 && <span className="badge">{unread}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="nav-section-channels">
          <div className="nav-section-label">
            {activeBusiness ? activeBusiness.name : 'Sources'}
          </div>
          <div className="nav-list">
            {availablePlatforms.map((plat) => {
              const platUnread =
                platformCounts.find(
                  (pc) =>
                    pc.business_id === businessFilter && pc.platform === plat
                )?.unread_conversations || 0;
              return (
                <button
                  key={plat}
                  className={`nav-item ${platformFilter === plat ? 'active' : ''}`}
                  onClick={() => {
                    setPlatformFilter(platformFilter === plat ? 'all' : plat);
                    setMobileMenuOpen(false);
                  }}
                >
                  <span className="nav-item-left">
                    {plat === 'email' ? (
                      <Mail size={15} />
                    ) : plat === 'website' ? (
                      <Globe size={15} />
                    ) : (
                      <MessageCircle size={15} />
                    )}
                    <span>{PLATFORM_LABELS[plat]}</span>
                  </span>
                  {platUnread > 0 && <span className="badge">{platUnread}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            className="btn-sidebar"
            onClick={() => {
              setMobileMenuOpen(false);
              openSavedRepliesModal(businessFilter);
            }}
          >
            <Zap size={14} /> Saved Replies
          </button>
          <button
            className="btn-sidebar"
            onClick={() => {
              setMobileMenuOpen(false);
              setShowSimulator(true);
            }}
          >
            <Flower2 size={14} /> Send Test Inquiry
          </button>
          <button
            className="btn-sidebar"
            onClick={() => {
              setMobileMenuOpen(false);
              openChannelsModal(businessFilter);
            }}
          >
            <Plus size={14} /> Manage Channels
          </button>
        </div>
      </aside>

      {/* Middle Pane: Inquiry List */}
      <section className={`conv-pane ${activeId ? 'hidden-mobile' : ''}`}>
        <div className="conv-header">
          <div className="conv-header-top">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {activeBusiness && (
                <span
                  className="dot"
                  style={{ background: activeBusiness.accent_color }}
                />
              )}
              <div>
                <span className="conv-header-title">
                  {activeBusiness ? activeBusiness.name : 'Inquiries'}
                </span>
                <span className="conv-count-pill">{conversations.length}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                className="btn-icon"
                onClick={toggleAlerts}
                title={alertsEnabled ? 'Mute inquiry alerts' : 'Enable sound alerts'}
                style={{
                  padding: 6,
                  color: alertsEnabled ? '#0d9488' : undefined,
                }}
              >
                {alertsEnabled ? <Bell size={14} /> : <BellOff size={14} />}
              </button>
              <button
                className="btn-icon"
                onClick={() => loadAll()}
                title="Refresh inquiries"
                style={{ padding: 6 }}
              >
                <RefreshCw size={14} />
              </button>
            </div>
          </div>
          <div className="search-box">
            <Search size={14} color="#64748b" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer or message..."
            />
          </div>
          <div className="status-pills">
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                className={`pill ${statusFilter === opt.value ? 'active' : ''}`}
                onClick={() => setStatusFilter(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="mobile-filters-row">
            <select
              className="mobile-filter-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              className="mobile-filter-select"
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              aria-label="Filter by channel"
            >
              <option value="all">All Sources</option>
              {availablePlatforms.map((plat) => {
                const platUnread =
                  platformCounts.find(
                    (pc) =>
                      pc.business_id === businessFilter && pc.platform === plat
                  )?.unread_conversations || 0;
                return (
                  <option key={plat} value={plat}>
                    {PLATFORM_LABELS[plat]}
                    {platUnread > 0 ? ` (${platUnread})` : ''}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        <div className="conv-list">
          {conversations.length === 0 ? (
            <div className="empty-state">No inquiries match your filters.</div>
          ) : (
            conversations.map((conv) => {
              const accent = conv.business_accent || '#64748b';
              return (
                <button
                  key={conv.id}
                  className={`conv-card ${activeId === conv.id ? 'active' : ''} ${
                    conv.unread_count > 0 ? 'unread' : ''
                  }`}
                  onClick={() => openConversation(conv.id)}
                >
                  <div
                    className="avatar"
                    style={{
                      background: `${accent}1a`,
                      color: accent,
                    }}
                  >
                    {getInitials(conv.customer_name)}
                  </div>

                  <div className="conv-card-body">
                    <div className="conv-card-top">
                      <span className="conv-customer">
                        <span className="conv-customer-name">
                          {conv.customer_name}
                        </span>
                        {conv.unread_count > 0 && (
                          <span className="badge">{conv.unread_count}</span>
                        )}
                      </span>
                      <span className="conv-time">
                        {formatListTime(conv.last_message_at)}
                      </span>
                    </div>

                    <div className="conv-preview">
                      {conv.last_message_preview}
                    </div>

                    <div className="conv-meta">
                      <span className="tag">
                        <span
                          className="dot"
                          style={{ background: accent, width: 6, height: 6 }}
                        />
                        {conv.platform
                          ? PLATFORM_LABELS[conv.platform]
                          : 'Channel'}
                        {' · '}
                        {conv.business_name}
                      </span>
                      <span className={`status-badge status-${conv.status}`}>
                        {conv.status}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Right Pane: Thread View */}
      <main className={`thread-pane ${!activeId ? 'hidden-mobile' : ''}`}>
        {!activeConv ? (
          <div className="empty-state">
            <div className="empty-card">
              <Sparkles size={28} color="#e11d48" style={{ marginBottom: 10 }} />
              <div style={{ fontWeight: 700, fontSize: 16, color: '#0f172a' }}>
                Welcome to OneDesk
              </div>
              <div style={{ fontSize: 13, marginTop: 6, lineHeight: 1.5 }}>
                Select an inquiry on the left to view the conversation and reply
                for Maya&apos;s Flower Shop or Apros Wellness Spa.
              </div>
            </div>
          </div>
        ) : (
          <>
            <header className="thread-header">
              <div className="thread-header-left">
                <button
                  className="btn-icon mobile-back"
                  onClick={() => setActiveId(null)}
                >
                  <ArrowLeft size={16} />
                </button>
                <div
                  className="avatar"
                  style={{
                    background: `${activeConv.business_accent || '#0f172a'}1a`,
                    color: activeConv.business_accent || '#0f172a',
                  }}
                >
                  {getInitials(activeConv.customer_name)}
                </div>
                <div className="thread-customer-info">
                  <h2>{activeConv.customer_name}</h2>
                  <div className="thread-customer-sub">
                    {activeConv.business_name} ·{' '}
                    {activeConv.platform
                      ? PLATFORM_LABELS[activeConv.platform]
                      : ''}{' '}
                    ({activeConv.customer_handle || activeConv.external_thread_id})
                  </div>
                </div>
              </div>

              <select
                className="status-select"
                value={activeConv.status}
                onChange={(e) =>
                  handleStatusChange(e.target.value as ConversationStatus)
                }
              >
                <option value="new">New</option>
                <option value="pending">Pending</option>
                <option value="replied">Replied</option>
                <option value="booked">Booked / Ordered</option>
                <option value="archived">Archived</option>
              </select>
            </header>

            <div className="messages-scroll">
              <div className="context-banner">
                Inquiry via{' '}
                <strong>
                  {activeConv.platform
                    ? PLATFORM_LABELS[activeConv.platform]
                    : 'Channel'}
                </strong>{' '}
                · {activeConv.business_name}
                {activeConv.customer_handle &&
                  activeConv.customer_handle !== activeConv.customer_name && (
                    <> · {activeConv.customer_handle}</>
                  )}
              </div>

              {messages.map((msg, idx) => {
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const currDate = parseUtcDate(msg.created_at);
                const prevDate = prevMsg
                  ? parseUtcDate(prevMsg.created_at)
                  : null;
                const showDateDivider =
                  currDate &&
                  (!prevDate || getDayKey(currDate) !== getDayKey(prevDate));
                const hidePlaceholderText =
                  Boolean(msg.media_key) &&
                  (msg.body === '[Image]' || msg.body === '[Attachment]');
                return (
                  <div
                    key={msg.id}
                    style={{ display: 'flex', flexDirection: 'column' }}
                  >
                    {showDateDivider && (
                      <div className="date-divider">
                        {formatDateDivider(msg.created_at)}
                      </div>
                    )}
                    <div className={`msg-row ${msg.direction}`}>
                      <div
                        className="msg-bubble"
                        style={
                          msg.direction === 'outbound' &&
                          activeConv.business_accent
                            ? { background: activeConv.business_accent }
                            : undefined
                        }
                      >
                        {!hidePlaceholderText && <div>{msg.body}</div>}
                        {msg.media_key && (
                          <img
                            className="msg-media"
                            src={`/media/${msg.media_key}`}
                            alt="Attachment"
                            onClick={() =>
                              setLightboxUrl(`/media/${msg.media_key}`)
                            }
                          />
                        )}
                      </div>
                      <div className="msg-meta">
                        {msg.sender_name} · {formatTime(msg.created_at)}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={messagesEndRef} />
            </div>

            <div className="composer-wrap">
              <div className="composer-card">
                {slashQuery !== null && filteredSlashReplies.length > 0 && (
                  <div className="slash-menu">
                    {filteredSlashReplies.map((qr) => (
                      <button
                        key={qr.id}
                        type="button"
                        className="slash-item"
                        onClick={() => setReplyText(qr.body)}
                      >
                        <span className="slash-item-title">⚡ {qr.title}</span>
                        <span className="slash-item-body">{qr.body}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="quick-replies-bar">
                  {activeQuickReplies.map((qr) => (
                    <button
                      key={qr.id}
                      type="button"
                      className="qr-chip"
                      onClick={() => setReplyText(qr.body)}
                    >
                      ⚡ {qr.title}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="qr-manage-chip"
                    onClick={() =>
                      openSavedRepliesModal(activeConv.business_id)
                    }
                  >
                    + Manage Replies
                  </button>
                </div>

                {pendingMediaKey && (
                  <div className="attachment-preview-box">
                    <img
                      className="attachment-thumb"
                      src={`/media/${pendingMediaKey}`}
                      alt="Pending upload"
                    />
                    <button
                      type="button"
                      className="attachment-remove"
                      onClick={() => setPendingMediaKey(null)}
                      title="Remove attachment"
                    >
                      ×
                    </button>
                  </div>
                )}

                <form className="composer-form" onSubmit={handleSendReply}>
                  <label className="btn-icon" title="Attach image">
                    <Paperclip size={16} />
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handleFileUpload}
                      disabled={uploadingMedia}
                    />
                  </label>

                  <textarea
                    ref={composerRef}
                    className="composer-textarea"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onPaste={handlePaste}
                    rows={1}
                    onKeyDown={(e) => {
                      if (
                        slashQuery !== null &&
                        filteredSlashReplies.length > 0 &&
                        (e.key === 'Tab' ||
                          (e.key === 'Enter' && !e.shiftKey))
                      ) {
                        e.preventDefault();
                        setReplyText(filteredSlashReplies[0].body);
                        return;
                      }
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendReply(e);
                      }
                    }}
                  />

                  <button
                    className="btn-primary"
                    type="submit"
                    style={
                      activeConv.business_accent
                        ? { background: activeConv.business_accent }
                        : undefined
                    }
                    disabled={
                      sending ||
                      uploadingMedia ||
                      (!replyText.trim() && !pendingMediaKey)
                    }
                  >
                    <Send size={14} />
                    {uploadingMedia ? 'Uploading...' : 'Send'}
                  </button>
                </form>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Send Test Inquiry Modal */}
      {showSimulator && (
        <div
          className="modal-backdrop"
          onClick={() => setShowSimulator(false)}
        >
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSimulateSubmit}
          >
            <h3 style={{ margin: 0 }}>Send a Test Website Inquiry</h3>
            <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
              Simulates a customer submitting the inquiry form on Maya&apos;s Flower Shop website.
            </p>
            <div className="field">
              <label>Customer Name</label>
              <input
                value={simName}
                onChange={(e) => setSimName(e.target.value)}
                placeholder="e.g. Bianca Cruz"
              />
            </div>
            <div className="field">
              <label>Email or Phone</label>
              <input
                value={simContact}
                onChange={(e) => setSimContact(e.target.value)}
                placeholder="e.g. bianca@example.com"
              />
            </div>
            <div className="field">
              <label>Message</label>
              <textarea
                rows={3}
                value={simMessage}
                onChange={(e) => setSimMessage(e.target.value)}
                placeholder="Do you deliver white roses tomorrow morning?"
                required
              />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="pill"
                onClick={() => setShowSimulator(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Send Test Inquiry
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manage Channels Modal */}
      {showAddChannel && (
        <div
          className="modal-backdrop"
          onClick={() => setShowAddChannel(false)}
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 540 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <h3 style={{ margin: 0 }}>Manage Channels</h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowAddChannel(false)}
                style={{ padding: 6 }}
              >
                <X size={15} />
              </button>
            </div>

            <div className="field">
              <label>Business</label>
              <select
                value={newChBusiness}
                onChange={(e) => {
                  setNewChBusiness(e.target.value);
                  setChEditingId(null);
                  setNewChName('');
                  setNewChExternalId('');
                  setNewChToken('');
                }}
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                maxHeight: 200,
                overflowY: 'auto',
              }}
            >
              {channels
                .filter((ch) => ch.business_id === newChBusiness)
                .map((ch) => (
                  <div key={ch.id} className="saved-reply-item">
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 13,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span>
                          {PLATFORM_LABELS[ch.platform]} · {ch.account_name}
                        </span>
                        {ch.has_token === 1 && (
                          <span className="token-pill">Key saved</span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: '#64748b',
                          marginTop: 2,
                        }}
                      >
                        ID: {ch.external_id}
                      </div>
                    </div>
                    <div className="saved-reply-actions">
                      <button
                        type="button"
                        className="btn-icon"
                        title="Edit"
                        style={{ padding: 6 }}
                        onClick={() => {
                          setChEditingId(ch.id);
                          setNewChPlatform(ch.platform);
                          setNewChName(ch.account_name);
                          setNewChExternalId(ch.external_id);
                          setNewChToken('');
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        title="Delete"
                        style={{ padding: 6, color: '#e11d48' }}
                        onClick={() => handleDeleteChannel(ch.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            <form
              onSubmit={handleAddChannel}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid #e5e7eb',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                {chEditingId ? 'Edit Channel' : 'Connect New Channel'}
              </div>
              {!chEditingId && (
                <div className="field">
                  <label>Channel Type</label>
                  <select
                    value={newChPlatform}
                    onChange={(e) =>
                      setNewChPlatform(e.target.value as Platform)
                    }
                  >
                    <option value="website">Website Form</option>
                    <option value="email">Email</option>
                    <option value="facebook">Facebook Messenger</option>
                    <option value="instagram">Instagram DMs</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="telegram">Telegram</option>
                  </select>
                </div>
              )}
              <div className="field">
                <label>Display Name</label>
                <input
                  value={newChName}
                  onChange={(e) => setNewChName(e.target.value)}
                  placeholder="e.g. Apros Spa Instagram"
                  required
                />
              </div>
              <div className="field">
                <label>Page / Account ID or Email Address</label>
                <input
                  value={newChExternalId}
                  onChange={(e) => setNewChExternalId(e.target.value)}
                  placeholder="e.g. hello@aproswellness.com"
                  required
                />
              </div>
              <div className="field">
                <label>
                  {chEditingId
                    ? 'New Connection Key (leave blank to keep existing)'
                    : 'Connection Key (Optional)'}
                </label>
                <input
                  type="password"
                  value={newChToken}
                  onChange={(e) => setNewChToken(e.target.value)}
                  placeholder={
                    chEditingId
                      ? 'Leave blank to keep current key'
                      : 'Needed only for sending replies'
                  }
                />
              </div>
              <div
                style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}
              >
                {chEditingId && (
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      setChEditingId(null);
                      setNewChName('');
                      setNewChExternalId('');
                      setNewChToken('');
                    }}
                  >
                    Cancel Edit
                  </button>
                )}
                <button type="submit" className="btn-primary">
                  {chEditingId ? 'Update Channel' : 'Save Channel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Saved Replies Manager Modal */}
      {showSavedReplies && (
        <div
          className="modal-backdrop"
          onClick={() => setShowSavedReplies(false)}
        >
          <div
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 540 }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <h3 style={{ margin: 0 }}>Saved Replies</h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowSavedReplies(false)}
                style={{ padding: 6 }}
              >
                <X size={15} />
              </button>
            </div>

            <div className="field">
              <label>Business</label>
              <select
                value={qrBusinessId}
                onChange={(e) => {
                  setQrBusinessId(e.target.value);
                  setQrEditingId(null);
                  setQrTitle('');
                  setQrBody('');
                }}
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                maxHeight: 210,
                overflowY: 'auto',
              }}
            >
              {quickReplies.filter((q) => q.business_id === qrBusinessId)
                .length === 0 ? (
                <div style={{ fontSize: 13, color: '#64748b' }}>
                  No saved replies for this business yet.
                </div>
              ) : (
                quickReplies
                  .filter((q) => q.business_id === qrBusinessId)
                  .map((q) => (
                    <div key={q.id} className="saved-reply-item">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>
                          ⚡ {q.title}
                        </div>
                        <div
                          style={{
                            fontSize: 12.5,
                            color: '#475569',
                            marginTop: 2,
                            whiteSpace: 'pre-wrap',
                          }}
                        >
                          {q.body}
                        </div>
                      </div>
                      <div className="saved-reply-actions">
                        <button
                          type="button"
                          className="btn-icon"
                          title="Edit"
                          style={{ padding: 6 }}
                          onClick={() => {
                            setQrEditingId(q.id);
                            setQrTitle(q.title);
                            setQrBody(q.body);
                          }}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="btn-icon"
                          title="Delete"
                          style={{ padding: 6, color: '#e11d48' }}
                          onClick={() => handleDeleteQuickReply(q.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>

            <form
              onSubmit={handleSaveQuickReply}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                paddingTop: 10,
                borderTop: '1px solid #e5e7eb',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                {qrEditingId ? 'Edit Saved Reply' : 'Add New Saved Reply'}
              </div>
              <div className="field">
                <label>Short Title</label>
                <input
                  value={qrTitle}
                  onChange={(e) => setQrTitle(e.target.value)}
                  placeholder="e.g. Bouquet Price List"
                  required
                />
              </div>
              <div className="field">
                <label>Message Text</label>
                <textarea
                  rows={3}
                  value={qrBody}
                  onChange={(e) => setQrBody(e.target.value)}
                  placeholder="Type the reply template..."
                  required
                />
              </div>
              <div
                style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}
              >
                {qrEditingId && (
                  <button
                    type="button"
                    className="pill"
                    onClick={() => {
                      setQrEditingId(null);
                      setQrTitle('');
                      setQrBody('');
                    }}
                  >
                    Cancel Edit
                  </button>
                )}
                <button type="submit" className="btn-primary">
                  {qrEditingId ? 'Update Reply' : 'Add Reply'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-size Image Lightbox */}
      {lightboxUrl && (
        <div className="modal-backdrop" onClick={() => setLightboxUrl(null)}>
          <img
            className="lightbox-img"
            src={lightboxUrl}
            alt="Full size preview"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (shown on inquiry list) */}
      {!activeId && (
        <nav className="mobile-bottom-bar" aria-label="Mobile navigation">
          {businesses.map((biz) => {
            const unread =
              counts.find((c) => c.business_id === biz.id)
                ?.unread_conversations || 0;
            const isMaya = biz.id === 'mayas-flowers';
            return (
              <button
                key={biz.id}
                type="button"
                className={`mobile-tab ${businessFilter === biz.id ? 'active' : ''}`}
                onClick={() => {
                  setBusinessFilter(biz.id);
                  setPlatformFilter('all');
                  setActiveId(null);
                  setActiveConv(null);
                  setMessages([]);
                }}
              >
                {isMaya ? (
                  <Flower2
                    size={18}
                    color={
                      businessFilter === biz.id ? biz.accent_color : 'currentColor'
                    }
                  />
                ) : (
                  <Sparkles
                    size={18}
                    color={
                      businessFilter === biz.id ? biz.accent_color : 'currentColor'
                    }
                  />
                )}
                <span>{isMaya ? "Maya's" : 'Apros'}</span>
                {unread > 0 && (
                  <span className="mobile-tab-badge">{unread}</span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            className="mobile-tab"
            onClick={() => openSavedRepliesModal(businessFilter)}
          >
            <Zap size={18} />
            <span>Replies</span>
          </button>

          <button
            type="button"
            className="mobile-tab"
            onClick={() => setMobileMenuOpen(true)}
          >
            <Menu size={18} />
            <span>More</span>
          </button>
        </nav>
      )}

      {soundBlocked && alertsEnabled && (
        <button
          type="button"
          className="sound-unlock-banner"
          onClick={() => {
            setSoundBlocked(false);
            playNotificationChime();
          }}
        >
          <Bell size={15} /> Tap to enable sound alerts for this session
        </button>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
