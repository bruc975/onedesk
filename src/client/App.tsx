import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Flower2,
  Globe,
  Lock,
  Mail,
  Menu,
  MessageCircle,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  checkHealth,
  createChannel,
  fetchBootstrap,
  fetchConversations,
  fetchMessages,
  getPasscodeToken,
  sendReply,
  setPasscodeToken,
  simulateWebsiteInquiry,
  updateConversationStatus,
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

function formatTime(iso: string) {
  const date = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}

export function App() {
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

  const [businessFilter, setBusinessFilter] = useState('mayas-flowers');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const [replyText, setReplyText] = useState('');
  const [pendingMediaKey, setPendingMediaKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [showSimulator, setShowSimulator] = useState(false);
  const [simName, setSimName] = useState('');
  const [simContact, setSimContact] = useState('');
  const [simMessage, setSimMessage] = useState('');

  const [showAddChannel, setShowAddChannel] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newChBusiness, setNewChBusiness] = useState('mayas-flowers');
  const [newChPlatform, setNewChPlatform] = useState<Platform>('facebook');
  const [newChName, setNewChName] = useState('');
  const [newChExternalId, setNewChExternalId] = useState('');
  const [newChToken, setNewChToken] = useState('');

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

  // Smart 20-second auto-sync (only when tab is visible)
  useEffect(() => {
    if (!authReady || locked) return;

    const syncNow = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const [boot, convData] = await Promise.all([
          fetchBootstrap(),
          fetchConversations({
            businessId: businessFilter,
            platform: platformFilter,
            status: statusFilter,
            q: searchQuery,
          }),
        ]);
        setCounts(boot.counts);
        setPlatformCounts(boot.platformCounts || []);
        setConversations(convData.conversations);

        if (activeId) {
          const latest = convData.conversations.find((c) => c.id === activeId);
          if (
            latest &&
            activeConv &&
            latest.last_message_at !== activeConv.last_message_at
          ) {
            const msgData = await fetchMessages(activeId);
            setActiveConv(msgData.conversation);
            setMessages(msgData.messages);
          }
        }
      } catch {
        // Ignore transient background sync errors
      }
    };

    const intervalId = window.setInterval(syncNow, 20_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    authReady,
    locked,
    businessFilter,
    platformFilter,
    statusFilter,
    searchQuery,
    activeId,
    activeConv,
  ]);

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id);
    const data = await fetchMessages(id);
    setActiveConv(data.conversation);
    setMessages(data.messages);
    setConversations((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unread_count: 0 } : c))
    );
  }, []);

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
    const baseTitle = "OneDesk — Maya's Flower Shop & Apros Wellness Spa";
    document.title = totalUnread > 0 ? `(${totalUnread}) ${baseTitle}` : baseTitle;
  }, [totalUnread]);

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

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await uploadMedia(file);
      setPendingMediaKey(res.key);
      showToast('Image attached');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed');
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

  async function handleAddChannel(e: React.FormEvent) {
    e.preventDefault();
    try {
      await createChannel({
        businessId: newChBusiness,
        platform: newChPlatform,
        accountName: newChName,
        externalId: newChExternalId,
        accessToken: newChToken || undefined,
      });
      setShowAddChannel(false);
      setNewChName('');
      setNewChExternalId('');
      setNewChToken('');
      await loadAll();
      showToast('Channel connected!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to connect channel');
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
            <button
              className={`nav-item ${platformFilter === 'all' ? 'active' : ''}`}
              onClick={() => {
                setPlatformFilter('all');
                setMobileMenuOpen(false);
              }}
            >
              <span className="nav-item-left">
                <MessageCircle size={15} />
                <span>All</span>
              </span>
              {(counts.find((c) => c.business_id === businessFilter)
                ?.unread_conversations || 0) > 0 && (
                <span className="badge">
                  {counts.find((c) => c.business_id === businessFilter)
                    ?.unread_conversations || 0}
                </span>
              )}
            </button>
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
                    setPlatformFilter(plat);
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
              setShowSimulator(true);
            }}
          >
            <Flower2 size={14} /> Send Test Inquiry
          </button>
          <button
            className="btn-sidebar"
            onClick={() => {
              setMobileMenuOpen(false);
              setShowAddChannel(true);
            }}
          >
            <Plus size={14} /> Connect Channel
          </button>
        </div>
      </aside>

      {/* Middle Pane: Inquiry List */}
      <section className={`conv-pane ${activeId ? 'hidden-mobile' : ''}`}>
        <div className="conv-header">
          <div className="conv-header-top">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                className="btn-icon mobile-menu-btn"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
                style={{ padding: 6 }}
              >
                <Menu size={16} />
                {totalUnread > 0 && (
                  <span className="mobile-menu-badge">{totalUnread}</span>
                )}
              </button>
              <div>
                <span className="conv-header-title">
                  {activeBusiness ? activeBusiness.name : 'Inquiries'}
                </span>
                <span className="conv-count-pill">{conversations.length}</span>
              </div>
            </div>
            <button
              className="btn-icon"
              onClick={() => loadAll()}
              title="Refresh inquiries"
              style={{ padding: 6 }}
            >
              <RefreshCw size={14} />
            </button>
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
                        {formatTime(conv.last_message_at)}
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
              </div>

              {messages.map((msg) => (
                <div key={msg.id} className={`msg-row ${msg.direction}`}>
                  <div
                    className="msg-bubble"
                    style={
                      msg.direction === 'outbound' && activeConv.business_accent
                        ? { background: activeConv.business_accent }
                        : undefined
                    }
                  >
                    {msg.body}
                    {msg.media_key && (
                      <img
                        className="msg-media"
                        src={`/api/media/${msg.media_key}${
                          getPasscodeToken()
                            ? `?token=${encodeURIComponent(getPasscodeToken())}`
                            : ''
                        }`}
                        alt="Attachment"
                      />
                    )}
                  </div>
                  <div className="msg-meta">
                    {msg.sender_name} · {formatTime(msg.created_at)}
                  </div>
                </div>
              ))}
            </div>

            <div className="composer-wrap">
              <div className="composer-card">
                {activeQuickReplies.length > 0 && (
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
                  </div>
                )}

                {pendingMediaKey && (
                  <div className="attachment-pill">
                    <span>Image attached</span>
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
                    />
                  </label>

                  <textarea
                    className="composer-textarea"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={`Reply as ${activeConv.business_name}...`}
                    rows={1}
                    onKeyDown={(e) => {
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
                    disabled={sending || (!replyText.trim() && !pendingMediaKey)}
                  >
                    <Send size={14} />
                    Send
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

      {/* Connect Channel Modal */}
      {showAddChannel && (
        <div
          className="modal-backdrop"
          onClick={() => setShowAddChannel(false)}
        >
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddChannel}
          >
            <h3 style={{ margin: 0 }}>Connect a Channel</h3>
            <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
              Link a social page, messaging account, or email address to a business.
            </p>
            <div className="field">
              <label>Business</label>
              <select
                value={newChBusiness}
                onChange={(e) => setNewChBusiness(e.target.value)}
              >
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Channel Type</label>
              <select
                value={newChPlatform}
                onChange={(e) => setNewChPlatform(e.target.value as Platform)}
              >
                <option value="website">Website Form</option>
                <option value="email">Email</option>
                <option value="facebook">Facebook Messenger</option>
                <option value="instagram">Instagram DMs</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="telegram">Telegram</option>
              </select>
            </div>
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
              <label>Connection Key (Optional)</label>
              <input
                type="password"
                value={newChToken}
                onChange={(e) => setNewChToken(e.target.value)}
                placeholder="Needed only for sending replies"
              />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="pill"
                onClick={() => setShowAddChannel(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Save Channel
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
