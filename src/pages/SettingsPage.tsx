import React, { useEffect, useMemo, useState } from 'react';
import {
  User,
  MessageSquare,
  Mail,
  Bell,
  Shield,
  LogOut,
  Save,
  Copy,
  Check,
  Activity,
  Search,
  Download,
  Webhook,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { downloadCsv } from '../lib/csv';
import { AuditLog } from '../types';
import { useToast } from '../components/ToastContext';
import { ConnectWhatsAppModal } from '../components/ConnectWhatsAppModal';
import { ConnectEmailModal } from '../components/ConnectEmailModal';

interface RecentRecipientOption {
  id: number;
  campaignId: number;
  campaignName: string;
  channel: 'whatsapp' | 'email';
  contactName: string;
  destination: string;
  status: string;
  providerMessageId: string | null;
  updatedAt: string;
}

interface SuppressedContactItem {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  suppressedEmail: boolean;
  emailUnsubscribedAt: string | null;
  whatsappOptOutAt: string | null;
}

export const SettingsPage: React.FC = () => {
  const { profile, integrations, quota, refreshProfile, logout } = useAuth();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [notifyCampaignComplete, setNotifyCampaignComplete] = useState(true);
  const [notifyDeliveryFailures, setNotifyDeliveryFailures] = useState(true);
  const [dailySendLimit, setDailySendLimit] = useState(500);
  const [saving, setSaving] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState<'whatsapp' | 'email' | null>(null);

  const [waModalOpen, setWaModalOpen] = useState(false);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [recentRecipients, setRecentRecipients] = useState<RecentRecipientOption[]>([]);
  const [simRecipientId, setSimRecipientId] = useState<string>('');
  const [simulatingEvent, setSimulatingEvent] = useState<string | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditChannelFilter, setAuditChannelFilter] = useState<'all' | 'whatsapp' | 'email' | 'system'>('all');
  const [suppressedContacts, setSuppressedContacts] = useState<SuppressedContactItem[]>([]);
  const [suppressionSearch, setSuppressionSearch] = useState('');
  const [exportingCompliance, setExportingCompliance] = useState(false);
  const [restoringContactId, setRestoringContactId] = useState<number | null>(null);
  const [testingChannel, setTestingChannel] = useState<'whatsapp' | 'email' | null>(null);
  const [testResults, setTestResults] = useState<{
    whatsapp?: { ok: boolean; mode: string; message: string };
    email?: { ok: boolean; mode: string; message: string };
  }>({});

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || '');
      setCompanyName(profile.companyName || '');
      setNotifyCampaignComplete(profile.notifyCampaignComplete);
      setNotifyDeliveryFailures(profile.notifyDeliveryFailures);
      setDailySendLimit(profile.dailySendLimit);
    }
  }, [profile]);

  const loadSettingsTelemetry = async () => {
    try {
      const [logsRes, recRes, compRes] = await Promise.all([
        apiRequest<{ logs: AuditLog[] }>('/api/audit-logs'),
        apiRequest<{ recipients: RecentRecipientOption[] }>('/api/recipients/recent'),
        apiRequest<{ suppressedContacts: SuppressedContactItem[] }>('/api/compliance/summary'),
      ]);
      setAuditLogs(logsRes.logs);
      setRecentRecipients(recRes.recipients);
      setSuppressedContacts(compRes.suppressedContacts || []);
      if (recRes.recipients.length > 0 && !simRecipientId) {
        setSimRecipientId(String(recRes.recipients[0].id));
      }
    } catch {
      // Ignore if unavailable
    }
  };

  useEffect(() => {
    void loadSettingsTelemetry();
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          companyName,
          notifyCampaignComplete,
          notifyDeliveryFailures,
          dailySendLimit,
        }),
      });
      await refreshProfile();
      showToast('Settings saved', 'Profile and preferences updated.', 'success');
    } catch (err: any) {
      showToast('Update failed', err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnectWhatsApp = async () => {
    await apiRequest('/api/integrations/whatsapp', {
      method: 'PUT',
      body: JSON.stringify({ disconnect: true }),
    });
    await refreshProfile();
    showToast('WhatsApp disconnected', undefined, 'info');
  };

  const handleDisconnectEmail = async () => {
    await apiRequest('/api/integrations/email', {
      method: 'PUT',
      body: JSON.stringify({ disconnect: true }),
    });
    await refreshProfile();
    showToast('Email provider disconnected', undefined, 'info');
  };

  const handleTestConnection = async (channel: 'whatsapp' | 'email') => {
    setTestingChannel(channel);
    try {
      const res = await apiRequest<{ ok: boolean; mode: string; details?: string; message?: string }>(
        '/api/integrations/test-connection',
        {
          method: 'POST',
          body: JSON.stringify({ channel }),
        }
      );
      const summary = res.details || res.message || 'Connection verified successfully.';
      setTestResults((prev) => ({
        ...prev,
        [channel]: { ok: res.ok, mode: res.mode, message: summary },
      }));
      showToast(
        `${channel === 'whatsapp' ? 'WhatsApp' : 'Email'} connection verified`,
        summary,
        'success'
      );
    } catch (err: any) {
      const msg = err.message || 'Verification failed';
      setTestResults((prev) => ({
        ...prev,
        [channel]: { ok: false, mode: 'live', message: msg },
      }));
      showToast('Connection check failed', msg, 'error');
    } finally {
      setTestingChannel(null);
    }
  };

  const copyWebhook = async (channel: 'whatsapp' | 'email') => {
    try {
      const url = `${window.location.origin}/api/webhooks/${channel}`;
      await navigator.clipboard.writeText(url);
      setCopiedWebhook(channel);
      setTimeout(() => setCopiedWebhook(null), 1800);
      showToast('Webhook URL copied', url, 'info');
    } catch {
      showToast('Copy failed', 'Unable to copy to clipboard', 'error');
    }
  };

  const selectedSimRecipient = useMemo(
    () => recentRecipients.find((r) => String(r.id) === simRecipientId) || recentRecipients[0] || null,
    [recentRecipients, simRecipientId]
  );

  const handleSimulateWebhook = async (
    event: 'delivered' | 'read' | 'failed' | 'bounced' | 'whatsapp_stop'
  ) => {
    if (!selectedSimRecipient) return;
    setSimulatingEvent(event);
    try {
      await apiRequest('/api/webhooks/simulate', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: selectedSimRecipient.id,
          event,
        }),
      });
      await loadSettingsTelemetry();
      showToast(
        'Webhook callback processed',
        `${selectedSimRecipient.destination} → ${event.replace('_', ' ').toUpperCase()}`,
        event === 'bounced' || event === 'whatsapp_stop' || event === 'failed' ? 'info' : 'success'
      );
    } catch (err: any) {
      showToast('Simulation failed', err.message, 'error');
    } finally {
      setSimulatingEvent(null);
    }
  };

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditChannelFilter === 'whatsapp' && log.channel !== 'whatsapp') return false;
      if (auditChannelFilter === 'email' && log.channel !== 'email') return false;
      if (auditChannelFilter === 'system' && Boolean(log.channel)) return false;
      if (q) {
        return (
          log.details.toLowerCase().includes(q) ||
          log.action.toLowerCase().includes(q) ||
          (log.channel || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [auditLogs, auditSearch, auditChannelFilter]);

  const filteredSuppressedContacts = useMemo(() => {
    const q = suppressionSearch.trim().toLowerCase();
    if (!q) return suppressedContacts;
    return suppressedContacts.filter(
      (sc) =>
        sc.name.toLowerCase().includes(q) ||
        (sc.email || '').toLowerCase().includes(q) ||
        (sc.phone || '').toLowerCase().includes(q)
    );
  }, [suppressedContacts, suppressionSearch]);

  const handleExportSuppressionCsv = () => {
    if (suppressedContacts.length === 0) return;
    downloadCsv(
      `connectflow_suppression_list_${new Date().toISOString().slice(0, 10)}.csv`,
      ['id', 'name', 'email', 'phone', 'email_suppressed', 'email_unsubscribed_at', 'whatsapp_opt_out_at'],
      suppressedContacts.map((sc) => [
        sc.id,
        sc.name,
        sc.email || '',
        sc.phone || '',
        sc.suppressedEmail ? 'yes' : 'no',
        sc.emailUnsubscribedAt || '',
        sc.whatsappOptOutAt || '',
      ])
    );
    showToast('Suppression list exported', `${suppressedContacts.length} contact(s) saved to CSV.`, 'success');
  };

  const handleExportComplianceSnapshot = async () => {
    setExportingCompliance(true);
    try {
      const snapshot = await apiRequest<Record<string, unknown>>('/api/compliance/export');
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `connectflow_compliance_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Compliance report exported', 'Consent & audit snapshot downloaded (secrets excluded).', 'success');
      void loadSettingsTelemetry();
    } catch (err: any) {
      showToast('Export failed', err.message || 'Unable to export compliance snapshot.', 'error');
    } finally {
      setExportingCompliance(false);
    }
  };

  const handleRestoreSuppression = async (
    item: SuppressedContactItem,
    channel: 'email' | 'whatsapp'
  ) => {
    setRestoringContactId(item.id);
    try {
      await apiRequest(`/api/contacts/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify(
          channel === 'email'
            ? { emailOptIn: true, suppressedEmail: false }
            : { whatsappOptIn: true }
        ),
      });
      await loadSettingsTelemetry();
      showToast(
        `${channel === 'email' ? 'Email' : 'WhatsApp'} consent restored`,
        item.name,
        'success'
      );
    } catch (err: any) {
      showToast('Restore failed', err.message, 'error');
    } finally {
      setRestoringContactId(null);
    }
  };

  const handleExportAuditCsv = () => {
    if (!filteredAuditLogs.length) return;
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['timestamp', 'channel', 'action', 'details'].join(',');
    const rows = filteredAuditLogs.map((log) =>
      [esc(log.createdAt), esc(log.channel || 'system'), esc(log.action), esc(log.details)].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `connectflow_audit_log_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Audit log exported', `${filteredAuditLogs.length} event(s) saved to CSV.`, 'success');
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Profile, Rate Limits & Notifications */}
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-white border border-slate-200/90 border-t-[3px] border-t-orange-500 rounded-xl overflow-hidden"
        >
          <div className="px-6 py-3.5 bg-gradient-to-r from-orange-50/75 to-white border-b border-slate-200/80 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-orange-600" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Profile &amp; Preferences
              </h2>
            </div>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-rose-600 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="p-6 space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Company / Organization
                </label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Acme Corp"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Email
                </label>
                <input
                  type="email"
                  disabled
                  value={profile?.email || ''}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-[#F8FAFC] text-slate-500 font-mono"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Daily Campaign Recipient Limit
                  </label>
                  {quota && (
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {quota.todaySent} / {dailySendLimit} used today
                    </span>
                  )}
                </div>
                <input
                  type="number"
                  min={10}
                  max={10000}
                  value={dailySendLimit}
                  onChange={(e) => setDailySendLimit(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="pt-5 border-t border-slate-200 space-y-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-slate-500" />
                <h4 className="text-xs font-semibold text-slate-700">
                  Notification Preferences
                </h4>
              </div>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyCampaignComplete}
                  onChange={(e) => setNotifyCampaignComplete(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Notify when scheduled or bulk campaigns finish dispatching</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyDeliveryFailures}
                  onChange={(e) => setNotifyDeliveryFailures(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Alert on API delivery failures or bounced addresses</span>
              </label>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-100">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
              </button>
            </div>
          </div>
        </form>

        {/* Right Column: Messaging Channel Integrations */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <MessageSquare className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    WhatsApp Business API
                  </h2>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {integrations?.whatsappConnected && integrations.whatsappMode === 'live'
                      ? `Live · ID ${integrations.whatsappPhoneNumberId}`
                      : 'Demo Mode'}
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-semibold ${
                  integrations?.whatsappConnected && integrations.whatsappMode === 'live'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {integrations?.whatsappConnected && integrations.whatsappMode === 'live'
                  ? 'Connected'
                  : 'Demo'}
              </span>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Connect your official Meta Business Phone Number ID and System User Token. Credentials remain server-side only.
            </p>

            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFC] border border-slate-200 rounded-lg">
              <code className="text-[11px] font-mono text-slate-700 truncate">
                /api/webhooks/whatsapp
              </code>
              <button
                type="button"
                onClick={() => copyWebhook('whatsapp')}
                className="text-slate-400 hover:text-slate-700 shrink-0"
                title="Copy full webhook URL"
              >
                {copiedWebhook === 'whatsapp' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900 select-none">
                Webhook payload format
              </summary>
              <pre className="mt-2 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg font-mono text-[10px] text-slate-600 overflow-x-auto">
{`{
  "entry": [{
    "changes": [{
      "value": {
        "statuses": [{ "id": "wamid...", "status": "delivered" }]
      }
    }]
  }]
}`}
              </pre>
            </details>

            {testResults.whatsapp && (
              <p
                className={`text-xs px-3 py-2 rounded-lg border ${
                  testResults.whatsapp.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {testResults.whatsapp.message}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setWaModalOpen(true)}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors"
              >
                Configure WhatsApp
              </button>
              <button
                type="button"
                disabled={testingChannel === 'whatsapp'}
                onClick={() => handleTestConnection('whatsapp')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                <Activity className="w-3.5 h-3.5 text-emerald-600" />
                <span>{testingChannel === 'whatsapp' ? 'Testing...' : 'Test Connection'}</span>
              </button>
              {integrations?.whatsappConnected && (
                <button
                  type="button"
                  onClick={handleDisconnectWhatsApp}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                >
                  Disconnect
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Gmail / Email Connection
                  </h2>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {integrations?.emailConnected
                      ? `${integrations.emailMode === 'live' ? 'Live' : 'Demo'} · ${integrations.emailFromAddress}`
                      : 'Not configured'}
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-semibold ${
                  integrations?.emailConnected ? 'text-blue-600' : 'text-slate-400'
                }`}
              >
                {integrations?.emailConnected ? 'Active' : 'Unset'}
              </span>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              Configure your sender email address via Gmail SMTP App Password, custom SMTP relay, or Resend API key. Delivery and bounce webhooks automatically suppress bounced addresses.
            </p>

            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#F8FAFC] border border-slate-200 rounded-lg">
              <code className="text-[11px] font-mono text-slate-700 truncate">
                /api/webhooks/email
              </code>
              <button
                type="button"
                onClick={() => copyWebhook('email')}
                className="text-slate-400 hover:text-slate-700 shrink-0"
                title="Copy email webhook URL"
              >
                {copiedWebhook === 'email' ? (
                  <Check className="w-3.5 h-3.5 text-blue-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <details className="text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900 select-none">
                Webhook payload format
              </summary>
              <pre className="mt-2 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg font-mono text-[10px] text-slate-600 overflow-x-auto">
{`{
  "type": "email.bounced",
  "data": { "email_id": "<provider_msg_id>" }
}`}
              </pre>
            </details>

            {testResults.email && (
              <p
                className={`text-xs px-3 py-2 rounded-lg border ${
                  testResults.email.ok
                    ? 'bg-blue-50 border-blue-200 text-blue-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {testResults.email.message}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEmailModalOpen(true)}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors"
              >
                Configure Email
              </button>
              {integrations?.emailConnected && (
                <>
                  <button
                    type="button"
                    disabled={testingChannel === 'email'}
                    onClick={() => handleTestConnection('email')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors"
                  >
                    <Activity className="w-3.5 h-3.5 text-blue-600" />
                    <span>{testingChannel === 'email' ? 'Testing...' : 'Test Connection'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectEmail}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Interactive Webhook Event Simulator */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Webhook className="w-4 h-4 text-slate-500 shrink-0" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Webhook Simulator
                </h2>
              </div>
              {selectedSimRecipient && (
                <span className="text-[11px] font-mono text-slate-500 uppercase">
                  {selectedSimRecipient.status}
                </span>
              )}
            </div>

            {recentRecipients.length === 0 ? (
              <p className="text-xs text-slate-500">
                Dispatch a campaign first to test live delivery, read, bounce, and STOP callbacks against real recipients.
              </p>
            ) : (
              <>
                <select
                  value={selectedSimRecipient ? String(selectedSimRecipient.id) : ''}
                  onChange={(e) => setSimRecipientId(e.target.value)}
                  aria-label="Select recent recipient to simulate webhook"
                  className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-[#F8FAFC] text-slate-800 font-mono"
                >
                  {recentRecipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      [{r.channel.toUpperCase()}] {r.destination} · {r.campaignName} ({r.status})
                    </option>
                  ))}
                </select>

                {selectedSimRecipient && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      selectedSimRecipient.channel === 'whatsapp'
                        ? [
                            ['delivered', 'Delivered'],
                            ['read', 'Read'],
                            ['whatsapp_stop', 'STOP Opt-Out'],
                            ['failed', 'Failed'],
                          ]
                        : [
                            ['delivered', 'Delivered'],
                            ['read', 'Opened'],
                            ['bounced', 'Bounce & Suppress'],
                            ['failed', 'Failed'],
                          ]
                    ).map(([ev, label]) => (
                      <button
                        key={ev}
                        type="button"
                        disabled={Boolean(simulatingEvent)}
                        onClick={() =>
                          handleSimulateWebhook(
                            ev as 'delivered' | 'read' | 'failed' | 'bounced' | 'whatsapp_stop'
                          )
                        }
                        className={`px-2.5 py-1.5 text-[11px] font-medium border rounded-md transition-colors disabled:opacity-50 whitespace-nowrap ${
                          ev === 'bounced' || ev === 'whatsapp_stop' || ev === 'failed'
                            ? 'border-red-200 text-red-700 bg-white hover:bg-red-50'
                            : 'border-slate-200 text-slate-700 bg-white hover:bg-slate-50'
                        }`}
                      >
                        {simulatingEvent === ev ? 'Updating...' : label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          {/* Suppression & Opt-Out Compliance List */}
          <div className="bg-white border border-slate-200/90 border-t-[3px] border-t-rose-500 rounded-xl p-5 space-y-3 bg-gradient-to-b from-rose-50/30 to-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-rose-600 shrink-0" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Suppression &amp; Opt-Outs
                </h2>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  · {suppressedContacts.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {suppressedContacts.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportSuppressionCsv}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={exportingCompliance}
                  onClick={handleExportComplianceSnapshot}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  title="Download full consent & audit compliance snapshot (excludes all API keys)"
                >
                  <Download className="w-3 h-3" />
                  <span>{exportingCompliance ? 'Exporting...' : 'Compliance JSON'}</span>
                </button>
              </div>
            </div>

            {suppressedContacts.length === 0 ? (
              <p className="text-xs text-slate-500">
                No suppressed emails or WhatsApp STOP opt-outs recorded. Unsubscribes and hard bounces appear here automatically.
              </p>
            ) : (
              <>
                {suppressedContacts.length > 3 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={suppressionSearch}
                      onChange={(e) => setSuppressionSearch(e.target.value)}
                      placeholder="Filter suppressed contacts..."
                      className="w-full pl-7 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {filteredSuppressedContacts.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500">
                      No matching suppressed contacts.
                    </p>
                  ) : (
                    filteredSuppressedContacts.map((sc) => (
                  <div
                    key={sc.id}
                    className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{sc.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {[
                          sc.suppressedEmail || sc.emailUnsubscribedAt ? sc.email : null,
                          sc.whatsappOptOutAt ? sc.phone : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(sc.suppressedEmail || sc.emailUnsubscribedAt) && (
                        <button
                          type="button"
                          disabled={restoringContactId === sc.id}
                          onClick={() => handleRestoreSuppression(sc, 'email')}
                          className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          Restore Email
                        </button>
                      )}
                      {sc.whatsappOptOutAt && (
                        <button
                          type="button"
                          disabled={restoringContactId === sc.id}
                          onClick={() => handleRestoreSuppression(sc, 'whatsapp')}
                          className="px-2 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          Restore WA
                        </button>
                      )}
                    </div>
                  </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Audit Log */}
      <div className="bg-white border border-slate-200/90 border-t-[3px] border-t-sky-500 rounded-xl overflow-hidden">
        <div className="px-6 py-3.5 bg-gradient-to-r from-sky-50/75 to-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-sky-600" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Audit Log
            </h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              · {filteredAuditLogs.length} events
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search audit events..."
                className="pl-7 pr-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-blue-500 w-44"
              />
            </div>

            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px] font-medium">
              {(
                [
                  ['all', 'All'],
                  ['whatsapp', 'WhatsApp'],
                  ['email', 'Email'],
                  ['system', 'System'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAuditChannelFilter(k)}
                  className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                    auditChannelFilter === k
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={filteredAuditLogs.length === 0}
              onClick={handleExportAuditCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
          {filteredAuditLogs.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No audit events match your filters.
            </p>
          ) : (
            filteredAuditLogs.map((log) => (
              <div
                key={log.id}
                className="px-6 py-3 flex items-start justify-between gap-4 text-xs hover:bg-[#F8FAFC] transition-colors"
              >
                <div className="min-w-0 flex-1 flex items-center gap-2.5">
                  <span
                    className={`text-[11px] font-mono font-semibold shrink-0 w-16 ${
                      log.channel === 'whatsapp'
                        ? 'text-emerald-700'
                        : log.channel === 'email'
                          ? 'text-blue-600'
                          : 'text-slate-400'
                    }`}
                  >
                    {log.channel ? log.channel.toUpperCase() : 'SYSTEM'}
                  </span>
                  <span className="text-slate-700">{log.details}</span>
                </div>
                <span className="text-slate-400 font-mono whitespace-nowrap tabular-nums">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      <ConnectWhatsAppModal open={waModalOpen} onClose={() => setWaModalOpen(false)} />
      <ConnectEmailModal open={emailModalOpen} onClose={() => setEmailModalOpen(false)} />
    </div>
  );
};

