import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Copy,
  Eye,
  Pause,
  Play,
  XCircle,
  MessageSquare,
  Mail,
  X,
  Send,
  Search,
  RotateCcw,
  Download,
  ChevronDown,
  ChevronRight,
  Pencil,
  CalendarClock,
  Trash2,
  CornerUpRight,
  GitCompare,
  Trophy,
  ArrowLeftRight,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { Campaign, CampaignRecipient } from '../types';
import { useToast } from '../components/ToastContext';
import { sanitizeEmailHtml } from '../lib/sanitize';
import { downloadCsv } from '../lib/csv';
import { DeliveryInsightsPanel } from '../components/DeliveryInsightsPanel';

type FilterTab = 'all' | 'whatsapp' | 'email' | 'completed' | 'failed' | 'scheduled';

export const CampaignsPage: React.FC = () => {
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'runs' | 'insights'>('runs');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [search, setSearch] = useState('');

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailCampaign, setDetailCampaign] = useState<Campaign | null>(null);
  const [detailRecipients, setDetailRecipients] = useState<CampaignRecipient[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [recipientFilter, setRecipientFilter] = useState<'all' | 'delivered' | 'issues'>('all');
  const [recipientSearch, setRecipientSearch] = useState('');
  const [expandedRecipientId, setExpandedRecipientId] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [refreshingStats, setRefreshingStats] = useState(false);

  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [editName, setEditName] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editScheduledAt, setEditScheduledAt] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteCampaign, setConfirmDeleteCampaign] = useState<Campaign | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [simulatingId, setSimulatingId] = useState<number | null>(null);
  const [fallbackInfo, setFallbackInfo] = useState<{
    targetChannel: 'whatsapp' | 'email';
    failedTotal: number;
    eligibleCount: number;
    eligibleContactIds: number[];
    excludedCount: number;
  } | null>(null);
  const [abComparePair, setAbComparePair] = useState<{
    baseName: string;
    variantA: Campaign;
    variantB: Campaign;
  } | null>(null);

  const formatScheduleEta = (iso: string | null) => {
    if (!iso) return 'Scheduled';
    const diffMs = new Date(iso).getTime() - Date.now();
    if (diffMs <= 0) return 'Due now';
    const mins = Math.round(diffMs / 60000);
    if (mins < 60) return `in ${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 48) return `in ${hrs}h ${mins % 60}m`;
    return `in ${Math.round(hrs / 24)}d`;
  };

  const loadCampaigns = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiRequest<{ campaigns: Campaign[] }>('/api/campaigns');
      setCampaigns(res.campaigns);
    } catch (err: any) {
      if (!silent) showToast('Failed to load campaigns', err.message, 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadCampaigns();
  }, []);

  useEffect(() => {
    const v = searchParams.get('view');
    if (v === 'insights') {
      setViewMode('insights');
    } else if (v === 'runs') {
      setViewMode('runs');
    }
    const f = searchParams.get('filter') as FilterTab | null;
    if (f && ['all', 'whatsapp', 'email', 'completed', 'failed', 'scheduled'].includes(f)) {
      setFilter(f);
      setViewMode('runs');
    }
    const cid = searchParams.get('campaignId');
    if (!cid || campaigns.length === 0) return;
    const match = campaigns.find((c) => String(c.id) === cid);
    if (match) {
      void openDetails(match);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, campaigns]);

  useEffect(() => {
    const hasActive = campaigns.some((c) => c.status === 'sending');
    if (!hasActive) return;
    const timer = setInterval(() => {
      void loadCampaigns(true);
    }, 5000);
    return () => clearInterval(timer);
  }, [campaigns]);

  const abPairMap = useMemo(() => {
    const groups = new Map<string, { baseName: string; variantA?: Campaign; variantB?: Campaign }>();
    for (const c of campaigns) {
      const m = c.name.match(/^(.*) · Variant ([AB])$/);
      if (!m) continue;
      const baseName = m[1];
      const variant = m[2];
      const key = `${baseName}::${c.channel}`;
      const entry = groups.get(key) || { baseName };
      if (variant === 'A' && !entry.variantA) entry.variantA = c;
      if (variant === 'B' && !entry.variantB) entry.variantB = c;
      groups.set(key, entry);
    }
    const byId = new Map<number, { baseName: string; variantA: Campaign; variantB: Campaign }>();
    for (const g of groups.values()) {
      if (g.variantA && g.variantB) {
        const pair = { baseName: g.baseName, variantA: g.variantA, variantB: g.variantB };
        byId.set(g.variantA.id, pair);
        byId.set(g.variantB.id, pair);
      }
    }
    return byId;
  }, [campaigns]);

  const summary = useMemo(() => {
    const total = campaigns.length;
    const scheduled = campaigns.filter((c) => c.status === 'scheduled' || c.status === 'paused').length;
    const completed = campaigns.filter((c) => c.status === 'completed').length;
    const sumSent = campaigns.reduce((acc, c) => acc + c.sentCount, 0);
    const sumDelivered = campaigns.reduce((acc, c) => acc + c.deliveredCount, 0);
    const rate = sumSent > 0 ? Math.round((sumDelivered / sumSent) * 100) : 0;

    const wa = campaigns.filter((c) => c.channel === 'whatsapp');
    const em = campaigns.filter((c) => c.channel === 'email');
    const waRecipients = wa.reduce((a, c) => a + c.totalRecipients, 0);
    const waDeliv = wa.reduce((a, c) => a + c.deliveredCount, 0);
    const waRead = wa.reduce((a, c) => a + c.readCount, 0);
    const waIssues = wa.reduce((a, c) => a + c.failedCount + c.bouncedCount, 0);
    const emRecipients = em.reduce((a, c) => a + c.totalRecipients, 0);
    const emDeliv = em.reduce((a, c) => a + c.deliveredCount, 0);
    const emBounced = em.reduce((a, c) => a + c.bouncedCount, 0);
    const emIssues = em.reduce((a, c) => a + c.failedCount + c.bouncedCount, 0);

    return {
      total,
      scheduled,
      completed,
      rate,
      channelStats: {
        waCount: wa.length,
        waRecipients,
        waRate: waRecipients > 0 ? Math.round((waDeliv / waRecipients) * 100) : 0,
        waReadRate: waRecipients > 0 ? Math.round((waRead / waRecipients) * 100) : 0,
        waIssues,
        emCount: em.length,
        emRecipients,
        emRate: emRecipients > 0 ? Math.round((emDeliv / emRecipients) * 100) : 0,
        emBounced,
        emIssues,
      },
    };
  }, [campaigns]);

  const scheduledQueue = useMemo(() => {
    return campaigns
      .filter((c) => c.status === 'scheduled' || c.status === 'paused')
      .sort((a, b) => {
        const ta = a.scheduledAt ? new Date(a.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.scheduledAt ? new Date(b.scheduledAt).getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
  }, [campaigns]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (filter === 'whatsapp' && c.channel !== 'whatsapp') return false;
      if (filter === 'email' && c.channel !== 'email') return false;
      if (filter === 'completed' && c.status !== 'completed') return false;
      if (filter === 'failed' && c.status !== 'failed') return false;
      if (filter === 'scheduled' && c.status !== 'scheduled' && c.status !== 'paused') return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.channel.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [campaigns, filter, search]);

  const openDetails = async (c: Campaign) => {
    setDetailCampaign(c);
    setDetailRecipients([]);
    setFallbackInfo(null);
    setRecipientFilter('all');
    setRecipientSearch('');
    setExpandedRecipientId(null);
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const res = await apiRequest<{ campaign: Campaign; recipients: CampaignRecipient[] }>(
        `/api/campaigns/${c.id}`
      );
      setDetailCampaign(res.campaign);
      setDetailRecipients(res.recipients);
      if (res.campaign.failedCount + res.campaign.bouncedCount > 0) {
        apiRequest<{
          targetChannel: 'whatsapp' | 'email';
          failedTotal: number;
          eligibleCount: number;
          eligibleContactIds: number[];
          excludedCount: number;
        }>(`/api/campaigns/${c.id}/fallback-candidates`)
          .then((fb) => setFallbackInfo(fb))
          .catch(() => setFallbackInfo(null));
      }
    } catch (err: any) {
      showToast('Failed to load delivery report', err.message, 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDuplicate = async (c: Campaign) => {
    try {
      const res = await apiRequest<{ campaign: Campaign }>(
        `/api/campaigns/${c.id}/duplicate`,
        { method: 'POST' }
      );
      setCampaigns((prev) => [res.campaign, ...prev]);
      showToast('Campaign duplicated', `${res.campaign.name} saved as scheduled draft.`, 'success');
    } catch (err: any) {
      showToast('Duplicate failed', err.message, 'error');
    }
  };

  const openEditScheduleModal = (c: Campaign) => {
    setEditingCampaign(c);
    setEditName(c.name);
    setEditSubject(c.subject || '');
    setEditBody(c.body);
    if (c.scheduledAt) {
      const dt = new Date(c.scheduledAt);
      const localIso = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      setEditScheduledAt(localIso);
    } else {
      setEditScheduledAt('');
    }
  };

  const handleSaveScheduledEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCampaign) return;
    setSavingEdit(true);
    try {
      const res = await apiRequest<{ campaign: Campaign }>(`/api/campaigns/${editingCampaign.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          subject: editingCampaign.channel === 'email' ? editSubject.trim() : undefined,
          body: editBody,
          scheduledAt: editScheduledAt ? new Date(editScheduledAt).toISOString() : undefined,
        }),
      });
      setCampaigns((prev) =>
        prev.map((item) => (item.id === editingCampaign.id ? res.campaign : item))
      );
      setEditingCampaign(null);
      showToast('Campaign updated', `${res.campaign.name} saved`, 'success');
    } catch (err: any) {
      showToast('Update failed', err.message, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleStatusChange = async (
    c: Campaign,
    nextStatus: 'paused' | 'scheduled' | 'cancelled' | 'run_now'
  ) => {
    try {
      const res = await apiRequest<{ campaign: Campaign }>(`/api/campaigns/${c.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      setCampaigns((prev) => prev.map((item) => (item.id === c.id ? res.campaign : item)));
      showToast('Campaign updated', `${res.campaign.name} is now ${res.campaign.status}`, 'info');
    } catch (err: any) {
      showToast('Update failed', err.message, 'error');
    }
  };

  const handleRetryFailed = async () => {
    if (!detailCampaign) return;
    setRetrying(true);
    try {
      const res = await apiRequest<{ campaign: Campaign; recipients: CampaignRecipient[] }>(
        `/api/campaigns/${detailCampaign.id}/retry-failed`,
        { method: 'POST' }
      );
      setDetailCampaign(res.campaign);
      setDetailRecipients(res.recipients);
      setCampaigns((prev) =>
        prev.map((item) => (item.id === res.campaign.id ? res.campaign : item))
      );
      showToast(
        'Retry completed',
        `${res.campaign.deliveredCount}/${res.campaign.totalRecipients} delivered`,
        'success'
      );
    } catch (err: any) {
      showToast('Retry failed', err.message, 'error');
    } finally {
      setRetrying(false);
    }
  };

  const handleDeleteCampaign = async () => {
    if (!confirmDeleteCampaign) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/campaigns/${confirmDeleteCampaign.id}`, {
        method: 'DELETE',
      });
      setCampaigns((prev) => prev.filter((item) => item.id !== confirmDeleteCampaign.id));
      if (detailCampaign?.id === confirmDeleteCampaign.id) {
        setDetailOpen(false);
        setDetailCampaign(null);
      }
      showToast('Campaign deleted', confirmDeleteCampaign.name, 'info');
      setConfirmDeleteCampaign(null);
    } catch (err: any) {
      showToast('Delete failed', err.message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportReportCsv = () => {
    if (!detailCampaign || !detailRecipients.length) return;
    downloadCsv(
      `campaign_${detailCampaign.id}_report.csv`,
      ['recipient', 'destination', 'status', 'provider_message_id', 'error', 'updated_at'],
      detailRecipients.map((r) => [
        r.contactName,
        r.destination,
        r.status,
        r.providerMessageId || '',
        r.errorMessage || '',
        r.updatedAt,
      ])
    );
    showToast('Delivery report exported', `${detailRecipients.length} row(s) downloaded.`, 'success');
  };

  const handleRefreshCampaignStats = async () => {
    if (!detailCampaign) return;
    setRefreshingStats(true);
    try {
      const res = await apiRequest<{ campaign: Campaign; recipients: CampaignRecipient[] }>(
        `/api/campaigns/${detailCampaign.id}/refresh-stats`,
        { method: 'POST' }
      );
      setDetailCampaign(res.campaign);
      setDetailRecipients(res.recipients);
      setCampaigns((prev) =>
        prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
      );
      showToast('Stats recalculated', 'Delivery counts synced from recipient logs.', 'success');
    } catch (err: any) {
      showToast('Recalculate failed', err.message, 'error');
    } finally {
      setRefreshingStats(false);
    }
  };

  const handleCopyFailedDestinations = async () => {
    const failedDestinations = Array.from(
      new Set(
        detailRecipients
          .filter((r) => r.status === 'failed' || r.status === 'bounced')
          .map((r) => r.destination)
          .filter(Boolean)
      )
    );
    if (failedDestinations.length === 0) {
      showToast('No failed destinations found', undefined, 'info');
      return;
    }
    try {
      await navigator.clipboard.writeText(failedDestinations.join('\n'));
      showToast(
        'Copied failed destinations',
        `${failedDestinations.length} unique address(es) copied to clipboard.`,
        'success'
      );
    } catch {
      showToast('Clipboard blocked', 'Unable to copy automatically in this browser context.', 'error');
    }
  };

  const handleExportCampaignsCsv = () => {
    if (!filtered.length) return;
    downloadCsv(
      `connectflow_campaigns_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'id',
        'name',
        'channel',
        'mode',
        'status',
        'total_recipients',
        'sent',
        'delivered',
        'read',
        'bounced',
        'failed',
        'created_at',
      ],
      filtered.map((c) => [
        c.id,
        c.name,
        c.channel,
        c.executionMode,
        c.status,
        c.totalRecipients,
        c.sentCount,
        c.deliveredCount,
        c.readCount,
        c.bouncedCount,
        c.failedCount,
        c.createdAt,
      ])
    );
    showToast('Campaigns exported', `${filtered.length} campaign(s) saved to CSV.`, 'success');
  };

  const handleSimulateWebhook = async (
    recipient: CampaignRecipient,
    event: 'delivered' | 'read' | 'failed' | 'bounced' | 'whatsapp_stop'
  ) => {
    setSimulatingId(recipient.id);
    try {
      const res = await apiRequest<{ campaign: Campaign; recipient: CampaignRecipient }>(
        '/api/webhooks/simulate',
        {
          method: 'POST',
          body: JSON.stringify({ recipientId: recipient.id, event }),
        }
      );
      setDetailCampaign(res.campaign);
      setDetailRecipients((prev) =>
        prev.map((r) => (r.id === res.recipient.id ? res.recipient : r))
      );
      setCampaigns((prev) =>
        prev.map((c) => (c.id === res.campaign.id ? res.campaign : c))
      );
      showToast(
        'Webhook event applied',
        `${recipient.contactName}: ${event.replace('_', ' ')}`,
        event === 'failed' || event === 'bounced' ? 'info' : 'success'
      );
    } catch (err: any) {
      showToast('Webhook simulation failed', err.message, 'error');
    } finally {
      setSimulatingId(null);
    }
  };

  const filteredDetailRecipients = useMemo(() => {
    const q = recipientSearch.trim().toLowerCase();
    return detailRecipients.filter((r) => {
      if (
        recipientFilter === 'delivered' &&
        r.status !== 'delivered' &&
        r.status !== 'read' &&
        r.status !== 'sent'
      ) {
        return false;
      }
      if (recipientFilter === 'issues' && r.status !== 'failed' && r.status !== 'bounced') {
        return false;
      }
      if (q) {
        return (
          r.contactName.toLowerCase().includes(q) ||
          r.destination.toLowerCase().includes(q) ||
          (r.errorMessage || '').toLowerCase().includes(q) ||
          (r.providerMessageId || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [detailRecipients, recipientFilter, recipientSearch]);

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-md">
            <button
              type="button"
              onClick={() => setViewMode('runs')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'runs'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Runs ({campaigns.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('insights')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                viewMode === 'insights'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Delivery Insights
            </button>
          </div>
          {viewMode === 'runs' && (
            <p className="text-xs text-slate-500 font-mono tabular-nums hidden sm:block">
              {filtered.length} shown
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {viewMode === 'runs' && filtered.length > 0 && (
            <button
              type="button"
              onClick={handleExportCampaignsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          )}
          <Link
            to="/whatsapp"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-gradient-to-r from-emerald-600 to-teal-600 rounded-lg hover:from-emerald-700 hover:to-teal-700 transition-colors whitespace-nowrap shadow-xs"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>New WhatsApp</span>
          </Link>
          <Link
            to="/email"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-sky-600 rounded-lg hover:from-blue-700 hover:to-sky-700 transition-colors whitespace-nowrap shadow-xs"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>New Email</span>
          </Link>
        </div>
      </div>

      {viewMode === 'insights' ? (
        <DeliveryInsightsPanel />
      ) : (
        <>
      {/* Unified 4-Column Colorful Metric Strip */}
      <div className="bg-white border border-slate-200/90 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden">
        <div className="p-4 border-t-[3px] border-t-teal-500 bg-gradient-to-b from-teal-50/70 to-white">
          <p className="text-xs font-medium text-teal-800/80">Total Campaigns</p>
          <p className="font-display text-2xl font-semibold text-teal-950 mt-1 tabular-nums">
            {summary.total}
          </p>
        </div>
        <div className="p-4 border-t-[3px] border-t-emerald-500 bg-gradient-to-b from-emerald-50/70 to-white">
          <p className="text-xs font-medium text-emerald-800/80">Completed</p>
          <p className="font-display text-2xl font-semibold text-emerald-700 mt-1 tabular-nums">
            {summary.completed}
          </p>
        </div>
        <div className="p-4 border-t-[3px] border-t-amber-500 bg-gradient-to-b from-amber-50/70 to-white">
          <p className="text-xs font-medium text-amber-800/80">Scheduled / Paused</p>
          <p className="font-display text-2xl font-semibold text-amber-800 mt-1 tabular-nums">
            {summary.scheduled}
          </p>
        </div>
        <div className="p-4 border-t-[3px] border-t-blue-500 bg-gradient-to-b from-blue-50/70 to-white">
          <p className="text-xs font-medium text-blue-800/80">Delivery Rate</p>
          <p className="font-display text-2xl font-semibold text-blue-700 mt-1 tabular-nums">
            {summary.rate}%
          </p>
        </div>
      </div>

      {/* Omnichannel Benchmark Strip */}
      {(summary.channelStats.waCount > 0 || summary.channelStats.emCount > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-gradient-to-r from-emerald-50/70 via-white to-white border border-emerald-200/80 rounded-xl p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-emerald-800">WhatsApp Performance</p>
              <p className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                {summary.channelStats.waCount} campaigns · {summary.channelStats.waRecipients} recipients
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <p className="text-sm font-semibold text-emerald-700">
                {summary.channelStats.waRate}% deliv
              </p>
              <p className="text-[11px] text-slate-600">
                {summary.channelStats.waReadRate}% read · {summary.channelStats.waIssues} failed
              </p>
            </div>
          </div>

          <div className="bg-gradient-to-r from-blue-50/70 via-white to-white border border-blue-200/80 rounded-xl p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-blue-800">Email Performance</p>
              <p className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                {summary.channelStats.emCount} campaigns · {summary.channelStats.emRecipients} recipients
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <p className="text-sm font-semibold text-blue-700">
                {summary.channelStats.emRate}% deliv
              </p>
              <p className="text-[11px] text-slate-600">
                {summary.channelStats.emBounced} bounced · {summary.channelStats.emIssues} issues
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Scheduled Queue Strip */}
      {scheduledQueue.length > 0 && (
        <div className="bg-white border border-amber-200/80 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-amber-50/70 border-b border-amber-200/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
              <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
              <span>Upcoming Dispatch Queue</span>
            </div>
            <span className="text-[11px] font-mono text-amber-800 tabular-nums">
              {scheduledQueue.length} queued
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {scheduledQueue.slice(0, 3).map((qItem) => (
              <div
                key={qItem.id}
                className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span
                    className={`font-mono font-semibold uppercase text-[10px] ${
                      qItem.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                    }`}
                  >
                    {qItem.channel === 'whatsapp' ? 'WA' : 'EMAIL'}
                  </span>
                  <span className="font-medium text-slate-900 truncate">{qItem.name}</span>
                  <span className="text-slate-400 font-mono tabular-nums">
                    {qItem.totalRecipients} rec
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-slate-600 tabular-nums">
                    {qItem.status === 'paused' ? 'Paused · ' : ''}
                    {formatScheduleEta(qItem.scheduledAt)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditScheduleModal(qItem)}
                      className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50"
                    >
                      Reschedule
                    </button>
                    {qItem.status === 'scheduled' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(qItem, 'run_now')}
                        className="px-2 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100"
                      >
                        Run Now
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters & Live Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-md">
          {(
            [
              ['all', 'All'],
              ['whatsapp', 'WhatsApp'],
              ['email', 'Email'],
              ['completed', 'Completed'],
              ['scheduled', 'Scheduled'],
              ['failed', 'Failed'],
            ] as [FilterTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search campaign name..."
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-500"
          />
        </div>
      </div>

      {/* Campaigns Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading campaigns...</div>
        ) : filtered.length === 0 ? (
          <div className="p-14 text-center space-y-3">
            <Send className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-900">No matching campaigns</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Create a WhatsApp or Email campaign or adjust your filters to inspect historical delivery outcomes.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-semibold text-slate-500">
                  <th className="py-3 px-6">Campaign Name</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Recipients</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 min-w-[200px]">Delivery Ratio</th>
                  <th className="py-3 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((c) => {
                  const total = Math.max(1, c.totalRecipients);
                  const delivPct = Math.min(100, Math.round((c.deliveredCount / total) * 100));
                  const failPct = Math.min(
                    100 - delivPct,
                    Math.round(((c.failedCount + c.bouncedCount) / total) * 100)
                  );

                  return (
                    <tr key={c.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="py-3.5 px-6">
                        <button
                          type="button"
                          onClick={() => openDetails(c)}
                          className="text-left group"
                        >
                          <p className="font-semibold text-slate-900 group-hover:text-blue-600 transition-colors">
                            {c.name}
                          </p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            {c.executionMode === 'demo' ? 'Simulated Demo' : 'Live API'}
                          </p>
                        </button>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`text-xs font-semibold ${
                            c.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                          }`}
                        >
                          {c.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700">
                        {c.totalRecipients}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 font-mono whitespace-nowrap">
                        {c.scheduledAt && (c.status === 'scheduled' || c.status === 'paused') ? (
                          <div>
                            <p className="text-slate-700 font-medium">
                              {formatScheduleEta(c.scheduledAt)}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              {new Date(c.scheduledAt).toLocaleString()}
                            </p>
                          </div>
                        ) : (
                          new Date(c.createdAt).toLocaleDateString()
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`text-xs font-semibold capitalize ${
                            c.status === 'completed'
                              ? 'text-emerald-700'
                              : c.status === 'failed' || c.status === 'cancelled'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {c.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="space-y-1.5">
                          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
                            {delivPct > 0 && (
                              <div
                                className={
                                  c.channel === 'whatsapp' ? 'bg-emerald-600' : 'bg-blue-600'
                                }
                                style={{ width: `${delivPct}%` }}
                              />
                            )}
                            {failPct > 0 && (
                              <div className="bg-red-500" style={{ width: `${failPct}%` }} />
                            )}
                          </div>
                          <p className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {c.deliveredCount}/{c.totalRecipients} deliv
                            {c.channel === 'whatsapp' && c.readCount > 0 ? ` · ${c.readCount} read` : ''}
                            {c.bouncedCount > 0 ? ` · ${c.bouncedCount} bounced` : ''}
                            {c.failedCount > 0 ? ` · ${c.failedCount} failed` : ''}
                          </p>
                        </div>
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <div className="inline-flex items-center gap-1">
                          {abPairMap.has(c.id) && (
                            <button
                              type="button"
                              onClick={() => setAbComparePair(abPairMap.get(c.id)!)}
                              className="p-1.5 text-slate-500 hover:text-blue-600 rounded-md transition-colors"
                              title="Compare Variant A vs B"
                            >
                              <GitCompare className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openDetails(c)}
                            className="p-1.5 text-slate-400 hover:text-blue-600 rounded-md transition-colors"
                            title="View delivery report"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                c.channel === 'whatsapp'
                                  ? `/whatsapp?fromCampaign=${c.id}`
                                  : `/email?fromCampaign=${c.id}`
                              )
                            }
                            className="p-1.5 text-slate-400 hover:text-blue-600 rounded-md transition-colors"
                            title="Edit & relaunch in composer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDuplicate(c)}
                            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md transition-colors"
                            title="Duplicate campaign"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          {(c.status === 'scheduled' || c.status === 'paused') && (
                            <button
                              type="button"
                              onClick={() => openEditScheduleModal(c)}
                              className="p-1.5 text-slate-400 hover:text-blue-600 rounded-md transition-colors"
                              title="Reschedule or edit queued content"
                            >
                              <CalendarClock className="w-4 h-4" />
                            </button>
                          )}
                          {c.status === 'scheduled' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(c, 'run_now')}
                                className="p-1.5 text-slate-400 hover:text-emerald-600 rounded-md transition-colors"
                                title="Send now"
                              >
                                <Play className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(c, 'paused')}
                                className="p-1.5 text-slate-400 hover:text-amber-600 rounded-md transition-colors"
                                title="Pause scheduled campaign"
                              >
                                <Pause className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleStatusChange(c, 'cancelled')}
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors"
                                title="Cancel scheduled campaign"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          {c.status === 'paused' && (
                            <button
                              type="button"
                              onClick={() => handleStatusChange(c, 'scheduled')}
                              className="p-1.5 text-slate-400 hover:text-blue-600 rounded-md transition-colors"
                              title="Resume scheduled campaign"
                            >
                              <Play className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCampaign(c)}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors"
                            title="Delete campaign"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Campaign Delivery Report Modal */}
      {detailOpen && detailCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {detailCampaign.name} — Delivery Report
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-0.5">
                  {detailCampaign.channel.toUpperCase()} ·{' '}
                  {detailCampaign.executionMode === 'demo' ? 'Simulated Demo' : 'Live API'} ·{' '}
                  {detailCampaign.totalRecipients} recipients
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {abPairMap.has(detailCampaign.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const pair = abPairMap.get(detailCampaign.id)!;
                      setDetailOpen(false);
                      setAbComparePair(pair);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-[#F8FAFC] border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
                  >
                    <GitCompare className="w-3.5 h-3.5" />
                    <span>Compare A/B</span>
                  </button>
                )}
                {detailCampaign.deliveredCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailOpen(false);
                      navigate(
                        `/${detailCampaign.channel}?fromCampaign=${detailCampaign.id}&segment=delivered`
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap"
                  >
                    <CornerUpRight className="w-3.5 h-3.5" />
                    <span>Follow up Delivered</span>
                  </button>
                )}
                {detailCampaign.failedCount + detailCampaign.bouncedCount > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailOpen(false);
                        navigate(
                          `/${detailCampaign.channel}?fromCampaign=${detailCampaign.id}&segment=issues`
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      <CornerUpRight className="w-3.5 h-3.5" />
                      <span>Follow up Issues</span>
                    </button>
                    {fallbackInfo && fallbackInfo.eligibleCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setDetailOpen(false);
                          navigate(
                            `/${fallbackInfo.targetChannel}?contactIds=${fallbackInfo.eligibleContactIds.join(',')}&fromFallback=${detailCampaign.id}`
                          );
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          fallbackInfo.targetChannel === 'whatsapp'
                            ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                            : 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100'
                        }`}
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>
                          Recover via {fallbackInfo.targetChannel === 'whatsapp' ? 'WhatsApp' : 'Email'} (
                          {fallbackInfo.eligibleCount})
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={retrying}
                      onClick={handleRetryFailed}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                      <span>{retrying ? 'Retrying...' : 'Retry Failed'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyFailedDestinations}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Failed</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={refreshingStats}
                  onClick={handleRefreshCampaignStats}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingStats ? 'animate-spin' : ''}`} />
                  <span>{refreshingStats ? 'Syncing...' : 'Recalculate'}</span>
                </button>
                {detailRecipients.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportReportCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Segmented Horizontal Delivery Funnel Breakdown */}
              {(() => {
                const denom = Math.max(1, detailCampaign.totalRecipients);
                const delivPct = Math.round((detailCampaign.deliveredCount / denom) * 100);
                const pendingSentOnly = Math.max(
                  0,
                  detailCampaign.sentCount - detailCampaign.deliveredCount
                );
                const sentOnlyPct = Math.round((pendingSentOnly / denom) * 100);
                const bouncedPct = Math.round((detailCampaign.bouncedCount / denom) * 100);
                const failedPct = Math.round((detailCampaign.failedCount / denom) * 100);

                return (
                  <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800">Delivery Funnel</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {delivPct}% delivered
                      </span>
                    </div>
                    <div className="h-2.5 w-full bg-slate-200 rounded-full overflow-hidden flex">
                      {delivPct > 0 && (
                        <div
                          className="bg-emerald-600 h-full"
                          style={{ width: `${delivPct}%` }}
                          title={`Delivered: ${detailCampaign.deliveredCount}`}
                        />
                      )}
                      {sentOnlyPct > 0 && (
                        <div
                          className="bg-blue-500 h-full"
                          style={{ width: `${sentOnlyPct}%` }}
                          title={`Sent / In Transit: ${pendingSentOnly}`}
                        />
                      )}
                      {bouncedPct > 0 && (
                        <div
                          className="bg-amber-500 h-full"
                          style={{ width: `${bouncedPct}%` }}
                          title={`Bounced: ${detailCampaign.bouncedCount}`}
                        />
                      )}
                      {failedPct > 0 && (
                        <div
                          className="bg-red-500 h-full"
                          style={{ width: `${failedPct}%` }}
                          title={`Failed: ${detailCampaign.failedCount}`}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        Delivered: {detailCampaign.deliveredCount} ({delivPct}%)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-blue-500" />
                        Sent/Transit: {pendingSentOnly} ({sentOnlyPct}%)
                      </span>
                      {detailCampaign.channel === 'email' && (
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-amber-500" />
                          Bounced: {detailCampaign.bouncedCount} ({bouncedPct}%)
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-red-500" />
                        Failed: {detailCampaign.failedCount} ({failedPct}%)
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">Sent</p>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {detailCampaign.sentCount}
                  </p>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">Delivered</p>
                  <p className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                    {detailCampaign.deliveredCount}
                  </p>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">
                    {detailCampaign.channel === 'whatsapp' ? 'Read' : 'Bounced'}
                  </p>
                  <p className="font-mono text-lg font-bold text-blue-600 tabular-nums">
                    {detailCampaign.channel === 'whatsapp'
                      ? detailCampaign.readCount
                      : detailCampaign.bouncedCount}
                  </p>
                </div>
                <div className="p-3 bg-white border border-slate-200 rounded-lg">
                  <p className="text-[11px] text-slate-500">Failed</p>
                  <p className="font-mono text-lg font-bold text-red-600 tabular-nums">
                    {detailCampaign.failedCount}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-semibold text-slate-800">
                  Recipient Logs <span className="text-slate-400 font-normal">(click row to inspect message)</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={recipientSearch}
                      onChange={(e) => setRecipientSearch(e.target.value)}
                      placeholder="Filter recipients..."
                      className="pl-7 pr-2.5 py-1 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-blue-500 w-44"
                    />
                  </div>
                  <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                    {(
                      [
                        ['all', 'All'],
                        ['delivered', 'Delivered'],
                        ['issues', 'Failed / Bounced'],
                      ] as ['all' | 'delivered' | 'issues', string][]
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setRecipientFilter(k)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                          recipientFilter === k
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#F8FAFC] border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4">Recipient</th>
                      <th className="py-2.5 px-4">Destination</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detailLoading ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          Loading recipients...
                        </td>
                      </tr>
                    ) : filteredDetailRecipients.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-500">
                          No recipients match this status filter.
                        </td>
                      </tr>
                    ) : (
                      filteredDetailRecipients.map((r) => {
                        const isExpanded = expandedRecipientId === r.id;
                        return (
                          <React.Fragment key={r.id}>
                            <tr
                              onClick={() =>
                                setExpandedRecipientId(isExpanded ? null : r.id)
                              }
                              className="hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4 font-medium text-slate-800">
                                <span className="inline-flex items-center gap-1.5">
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  )}
                                  <span>{r.contactName}</span>
                                </span>
                              </td>
                              <td className="py-2.5 px-4 font-mono text-slate-600">
                                {r.destination}
                              </td>
                              <td className="py-2.5 px-4 font-semibold capitalize">
                                <span
                                  className={
                                    r.status === 'delivered' || r.status === 'read' || r.status === 'sent'
                                      ? 'text-emerald-700'
                                      : r.status === 'failed' || r.status === 'bounced'
                                        ? 'text-red-600'
                                        : 'text-slate-600'
                                  }
                                >
                                  {r.status}
                                  {r.isSimulated ? ' (Demo)' : ''}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-slate-500 font-mono truncate max-w-[180px]">
                                {r.errorMessage || r.providerMessageId || '—'}
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="bg-[#F8FAFC]">
                                <td colSpan={4} className="px-4 py-3.5 border-t border-slate-100">
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                                      <span>
                                        ID: {r.providerMessageId || 'Not assigned'}
                                      </span>
                                      <span className="tabular-nums">
                                        Updated {new Date(r.updatedAt).toLocaleString()}
                                      </span>
                                    </div>
                                    {r.errorMessage && (
                                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 font-mono">
                                        {r.errorMessage}
                                      </p>
                                    )}
                                    <div className="p-3 bg-white border border-slate-200 rounded-md text-xs text-slate-700">
                                      {detailCampaign.channel === 'email' ? (
                                        <div
                                          className="leading-relaxed space-y-1.5"
                                          dangerouslySetInnerHTML={{
                                            __html: sanitizeEmailHtml(r.renderedBody),
                                          }}
                                        />
                                      ) : (
                                        <p className="whitespace-pre-wrap leading-relaxed">
                                          {r.renderedBody}
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                      <span className="text-[11px] text-slate-400">
                                        Simulate webhook callback:
                                      </span>
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={simulatingId === r.id}
                                          onClick={() => handleSimulateWebhook(r, 'delivered')}
                                          className="px-2 py-1 text-[11px] font-medium text-emerald-700 bg-white border border-slate-200 rounded hover:bg-emerald-50 disabled:opacity-50"
                                        >
                                          Delivered
                                        </button>
                                        {detailCampaign.channel === 'whatsapp' ? (
                                          <>
                                            <button
                                              type="button"
                                              disabled={simulatingId === r.id}
                                              onClick={() => handleSimulateWebhook(r, 'read')}
                                              className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-white border border-slate-200 rounded hover:bg-blue-50 disabled:opacity-50"
                                            >
                                              Read
                                            </button>
                                            <button
                                              type="button"
                                              disabled={simulatingId === r.id}
                                              onClick={() => handleSimulateWebhook(r, 'whatsapp_stop')}
                                              className="px-2 py-1 text-[11px] font-medium text-amber-700 bg-white border border-slate-200 rounded hover:bg-amber-50 disabled:opacity-50"
                                            >
                                              STOP Opt-Out
                                            </button>
                                          </>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled={simulatingId === r.id}
                                            onClick={() => handleSimulateWebhook(r, 'bounced')}
                                            className="px-2 py-1 text-[11px] font-medium text-amber-700 bg-white border border-slate-200 rounded hover:bg-amber-50 disabled:opacity-50"
                                          >
                                            Bounce &amp; Suppress
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          disabled={simulatingId === r.id}
                                          onClick={() => handleSimulateWebhook(r, 'failed')}
                                          className="px-2 py-1 text-[11px] font-medium text-red-600 bg-white border border-slate-200 rounded hover:bg-red-50 disabled:opacity-50"
                                        >
                                          Failed
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reschedule / Edit Scheduled Campaign Modal */}
      {editingCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Reschedule &amp; Edit Campaign
              </h3>
              <button
                type="button"
                onClick={() => setEditingCampaign(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveScheduledEdit} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Campaign Name *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Scheduled Dispatch Time
                </label>
                <input
                  type="datetime-local"
                  value={editScheduledAt}
                  onChange={(e) => setEditScheduledAt(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              {editingCampaign.channel === 'email' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email Subject
                  </label>
                  <input
                    type="text"
                    required
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Message Content *
                </label>
                <textarea
                  rows={5}
                  required
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingCampaign(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Campaign Confirmation Modal */}
      {confirmDeleteCampaign && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Delete Campaign
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-600">
                Delete <strong className="text-slate-900">{confirmDeleteCampaign.name}</strong> and its{' '}
                <span className="font-mono tabular-nums">{confirmDeleteCampaign.totalRecipients}</span>{' '}
                recipient delivery record(s)? This cannot be undone.
              </p>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCampaign(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDeleteCampaign}
                  className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-60"
                >
                  {deleting ? 'Deleting...' : 'Delete Campaign'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* A/B Split Winner Comparison Modal */}
      {abComparePair && (() => {
        const { baseName, variantA, variantB } = abComparePair;
        const rateOf = (c: Campaign) =>
          c.totalRecipients > 0
            ? Math.round((c.deliveredCount / c.totalRecipients) * 1000) / 10
            : 0;
        const readRateOf = (c: Campaign) =>
          c.totalRecipients > 0
            ? Math.round((c.readCount / c.totalRecipients) * 1000) / 10
            : 0;
        const issueRateOf = (c: Campaign) =>
          c.totalRecipients > 0
            ? Math.round(((c.failedCount + c.bouncedCount) / c.totalRecipients) * 1000) / 10
            : 0;

        const scoreA = rateOf(variantA) * 100 + readRateOf(variantA) - issueRateOf(variantA);
        const scoreB = rateOf(variantB) * 100 + readRateOf(variantB) - issueRateOf(variantB);
        const winnerKey: 'A' | 'B' | 'tie' =
          scoreA > scoreB ? 'A' : scoreB > scoreA ? 'B' : 'tie';
        const winnerCampaign = winnerKey === 'B' ? variantB : variantA;

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
            <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    {baseName} — A/B Split Comparison
                  </h3>
                  <p className="text-xs text-slate-500 font-mono mt-0.5 tabular-nums">
                    {variantA.channel.toUpperCase()} · {variantA.totalRecipients + variantB.totalRecipients} total recipients ·{' '}
                    {winnerKey === 'tie'
                      ? 'Currently tied'
                      : `Variant ${winnerKey} leads`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setAbComparePair(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(
                    [
                      ['A', variantA],
                      ['B', variantB],
                    ] as const
                  ).map(([label, item]) => {
                    const isWinner = winnerKey === label;
                    const delivPct = rateOf(item);
                    const readPct = readRateOf(item);
                    const issuePct = issueRateOf(item);
                    return (
                      <div
                        key={item.id}
                        className={`p-4 rounded-xl border space-y-3 ${
                          isWinner
                            ? 'bg-[#F8FAFC] border-slate-300'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-display text-sm font-semibold text-slate-900">
                            Variant {label}
                          </span>
                          {isWinner && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <Trophy className="w-3.5 h-3.5" />
                              <span>Leading</span>
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-2 py-2 border-y border-slate-200/80 text-xs">
                          <div>
                            <p className="text-slate-500">Delivered</p>
                            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                              {delivPct}%
                            </p>
                            <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {item.deliveredCount}/{item.totalRecipients}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">
                              {item.channel === 'whatsapp' ? 'Read' : 'Bounced'}
                            </p>
                            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                              {item.channel === 'whatsapp'
                                ? `${readPct}%`
                                : item.bouncedCount}
                            </p>
                            <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {item.channel === 'whatsapp'
                                ? `${item.readCount} read`
                                : 'bounced'}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Issues</p>
                            <p
                              className={`font-mono font-semibold tabular-nums mt-0.5 ${
                                item.failedCount + item.bouncedCount > 0
                                  ? 'text-red-600'
                                  : 'text-slate-900'
                              }`}
                            >
                              {issuePct}%
                            </p>
                            <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {item.failedCount + item.bouncedCount} total
                            </p>
                          </div>
                        </div>

                        {item.subject && (
                          <p className="text-xs text-slate-800">
                            <span className="text-slate-400">Subject: </span>
                            <span className="font-medium">{item.subject}</span>
                          </p>
                        )}

                        <div className="p-2.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-600 max-h-28 overflow-y-auto">
                          {item.channel === 'email' ? (
                            <div
                              className="leading-relaxed"
                              dangerouslySetInnerHTML={{
                                __html: sanitizeEmailHtml(item.body),
                              }}
                            />
                          ) : (
                            <p className="whitespace-pre-wrap leading-relaxed">{item.body}</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {winnerKey === 'tie'
                      ? 'Both variants performed identically so far.'
                      : `Variant ${winnerKey} leads by ${Math.abs(rateOf(variantA) - rateOf(variantB)).toFixed(1)}% delivery rate`}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAbComparePair(null)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAbComparePair(null);
                        navigate(
                          `/${winnerCampaign.channel}?fromCampaign=${winnerCampaign.id}`
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <CornerUpRight className="w-3.5 h-3.5" />
                      <span>Relaunch Same</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAbComparePair(null);
                        navigate(
                          `/${winnerCampaign.channel}?fromCampaign=${winnerCampaign.id}&excludePair=${variantA.id},${variantB.id}`
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      <span>
                        {winnerKey === 'tie'
                          ? 'Promote Variant A to Unreached'
                          : `Promote Variant ${winnerKey} to Unreached`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
        </>
      )}
    </div>
  );
};

