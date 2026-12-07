import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Users,
  MessageSquare,
  Mail,
  ArrowRight,
  Clock,
  Settings2,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { DashboardData } from '../types';
import { useAuth } from '../context/AuthContext';

export const DashboardPage: React.FC = () => {
  const { integrations, profile } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [chartChannel, setChartChannel] = useState<'all' | 'whatsapp' | 'email'>('all');
  const [chartMode, setChartMode] = useState<'campaigns' | 'daily'>('campaigns');
  const [dailyMetric, setDailyMetric] = useState<'channel' | 'outcome'>('channel');
  const [range, setRange] = useState<'7d' | '30d' | 'all'>('all');

  const fetchDashboard = async (targetRange: '7d' | '30d' | 'all', isManual = false) => {
    if (data || isManual) setRefreshing(true);
    try {
      const res = await apiRequest<DashboardData>(`/api/dashboard?range=${targetRange}`);
      setData(res);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void fetchDashboard(range);
  }, [range]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 bg-[#F8FAFC] border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 h-64 bg-[#F8FAFC] border border-slate-200 rounded-xl animate-pulse" />
          <div className="h-64 bg-[#F8FAFC] border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">
        {error || 'Unable to load dashboard data.'}
      </div>
    );
  }

  const totalSent = data.stats.whatsappSent + data.stats.emailsSent;
  const deliveryRate =
    totalSent > 0 ? Math.round((data.stats.successfulDeliveries / totalSent) * 100) : 0;

  const waLive = integrations?.whatsappConnected && integrations.whatsappMode === 'live';
  const emailLive = integrations?.emailConnected && integrations.emailMode === 'live';

  const chartCampaigns = [...data.recentCampaigns]
    .filter((c) => chartChannel === 'all' || c.channel === chartChannel)
    .reverse();
  const maxCampaignTotal = Math.max(
    1,
    ...chartCampaigns.map((c) => Math.max(c.totalRecipients, c.sentCount))
  );

  const dailyPoints = (data.dailyTrend || []).map((pt) => {
    const sent =
      chartChannel === 'whatsapp'
        ? pt.whatsappSent
        : chartChannel === 'email'
          ? pt.emailSent
          : pt.whatsappSent + pt.emailSent;
    const total = Math.max(sent, pt.delivered + pt.failed);
    return { ...pt, total };
  });
  const maxDailyTotal = Math.max(1, ...dailyPoints.map((d) => d.total));
  const activeMaxTotal = chartMode === 'campaigns' ? maxCampaignTotal : maxDailyTotal;
  const midTick = Math.round(activeMaxTotal / 2);

  const waDeliveryRate =
    data.stats.whatsappSent > 0 && data.channelBreakdown
      ? Math.min(100, Math.round((data.channelBreakdown.whatsappDelivered / data.stats.whatsappSent) * 100))
      : null;
  const emailDeliveryRate =
    data.stats.emailsSent > 0 && data.channelBreakdown
      ? Math.min(100, Math.round((data.channelBreakdown.emailDelivered / data.stats.emailsSent) * 100))
      : null;

  return (
    <div className="space-y-6">
      {/* Quick Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="font-display text-base font-semibold text-slate-900">
            {profile?.displayName ? `${profile.displayName.split(' ')[0]}'s workspace` : 'Overview'}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            Live messaging performance across WhatsApp and Email
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/whatsapp"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-gradient-to-r from-emerald-600 to-teal-600 rounded-lg hover:from-emerald-700 hover:to-teal-700 transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Send WhatsApp Message</span>
          </Link>
          <Link
            to="/email"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-gradient-to-r from-blue-600 to-sky-600 rounded-lg hover:from-blue-700 hover:to-sky-700 transition-colors whitespace-nowrap shrink-0 shadow-xs"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Send Email</span>
          </Link>
          <Link
            to="/contacts"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200/90 rounded-lg hover:bg-amber-100/80 transition-colors whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5 text-amber-600" />
            <span>Manage Contacts</span>
          </Link>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void fetchDashboard(range, true)}
            className="inline-flex items-center justify-center p-1.5 text-sky-700 bg-white border border-sky-200 rounded-lg hover:bg-sky-50 disabled:opacity-50 transition-colors shrink-0"
            title="Refresh metrics"
            aria-label="Refresh dashboard metrics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Unified 5-Column Colorful Metric Strip */}
      <div
        className={`bg-white border border-slate-200/90 rounded-xl grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden transition-opacity ${
          refreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        <Link
          to="/contacts"
          className="p-4 border-t-[3px] border-t-amber-500 bg-gradient-to-b from-amber-50/70 to-white hover:from-amber-50 transition-colors"
        >
          <p className="text-xs font-medium text-amber-800/80">Total Contacts</p>
          <p className="font-display text-2xl font-semibold text-amber-950 mt-1 tabular-nums">
            {data.stats.totalContacts.toLocaleString()}
          </p>
        </Link>

        <Link
          to="/whatsapp"
          className="p-4 border-t-[3px] border-t-emerald-500 bg-gradient-to-b from-emerald-50/70 to-white hover:from-emerald-50 transition-colors"
        >
          <p className="text-xs font-medium text-emerald-800/80">WhatsApp Sent</p>
          <p className="font-display text-2xl font-semibold text-emerald-700 mt-1 tabular-nums">
            {data.stats.whatsappSent.toLocaleString()}
          </p>
        </Link>

        <Link
          to="/email"
          className="p-4 border-t-[3px] border-t-blue-500 bg-gradient-to-b from-blue-50/70 to-white hover:from-blue-50 transition-colors"
        >
          <p className="text-xs font-medium text-blue-800/80">Emails Sent</p>
          <p className="font-display text-2xl font-semibold text-blue-700 mt-1 tabular-nums">
            {data.stats.emailsSent.toLocaleString()}
          </p>
        </Link>

        <Link
          to="/campaigns"
          className="p-4 border-t-[3px] border-t-teal-500 bg-gradient-to-b from-teal-50/70 to-white hover:from-teal-50 transition-colors"
        >
          <p className="text-xs font-medium text-teal-800/80">Successful Deliveries</p>
          <div className="flex items-baseline gap-2 mt-1">
            <p className="font-display text-2xl font-semibold text-teal-900 tabular-nums">
              {data.stats.successfulDeliveries.toLocaleString()}
            </p>
            {totalSent > 0 && (
              <span className="text-xs font-mono font-semibold text-emerald-700 tabular-nums">
                {deliveryRate}%
              </span>
            )}
          </div>
        </Link>

        <Link
          to="/campaigns?filter=failed"
          className="p-4 col-span-2 sm:col-span-1 border-t-[3px] border-t-rose-500 bg-gradient-to-b from-rose-50/70 to-white hover:from-rose-50 transition-colors"
        >
          <p className="text-xs font-medium text-rose-800/80">Failed Messages</p>
          <p className="font-display text-2xl font-semibold text-rose-600 mt-1 tabular-nums">
            {data.stats.failedMessages.toLocaleString()}
          </p>
        </Link>
      </div>

      {/* Delivery Chart + Channel Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              {chartMode === 'campaigns' ? 'Delivery Breakdown' : 'Daily Send Volume'}
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-[11px] font-medium">
                {(['7d', '30d', 'all'] as const).map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setRange(val);
                      setHoveredIdx(null);
                    }}
                    className={`px-2 py-1 rounded-md transition-colors ${
                      range === val ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {val === 'all' ? 'All' : val.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setChartMode('campaigns');
                    setHoveredIdx(null);
                  }}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    chartMode === 'campaigns' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  Campaigns
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChartMode('daily');
                    setHoveredIdx(null);
                  }}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    chartMode === 'daily' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  Daily
                </button>
              </div>

              {chartMode === 'daily' && (
                <div className="inline-flex p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setDailyMetric('channel')}
                    className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                      dailyMetric === 'channel' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    By Channel
                  </button>
                  <button
                    type="button"
                    onClick={() => setDailyMetric('outcome')}
                    className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                      dailyMetric === 'outcome' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    Outcomes
                  </button>
                </div>
              )}

              {(chartMode === 'campaigns' || dailyMetric === 'channel') && (
                <select
                  value={chartChannel}
                  onChange={(e) => {
                    setChartChannel(e.target.value as 'all' | 'whatsapp' | 'email');
                    setHoveredIdx(null);
                  }}
                  aria-label="Filter chart channel"
                  className="px-2.5 py-1 text-[11px] font-medium bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="all">All Channels</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Email</option>
                </select>
              )}
            </div>
          </div>

          {chartMode === 'campaigns' ? (
            chartCampaigns.length === 0 ? (
              <div className="h-44 border border-dashed border-slate-200 rounded-lg bg-[#F8FAFC] flex flex-col items-center justify-center text-center p-6">
                <p className="text-xs font-medium text-slate-600">No campaign activity in this range</p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative h-44 flex">
                  <div className="flex flex-col justify-between pr-3 py-1 text-[10px] font-mono text-slate-400 tabular-nums select-none text-right w-8 shrink-0">
                    <span>{activeMaxTotal}</span>
                    <span>{midTick}</span>
                    <span>0</span>
                  </div>

                  <div className="relative flex-1 flex items-end gap-3 pt-4 border-b border-l border-slate-200 px-3">
                    {chartCampaigns.map((c, idx) => {
                      const delivered = Math.max(
                        c.deliveredCount,
                        c.sentCount - c.failedCount - c.bouncedCount
                      );
                      const failed = c.failedCount + c.bouncedCount;
                      const total = Math.max(1, c.totalRecipients);
                      const barHeightPct = Math.max(12, Math.round((total / activeMaxTotal) * 100));
                      const failPct = Math.round((failed / total) * 100);
                      const isHovered = hoveredIdx === idx;
                      const dimmed = hoveredIdx !== null && !isHovered;

                      return (
                        <div
                          key={c.id}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onMouseLeave={() => setHoveredIdx(null)}
                          onClick={() => navigate(`/campaigns?campaignId=${c.id}`)}
                          className={`flex-1 flex flex-col items-center justify-end h-full cursor-pointer relative transition-opacity ${
                            dimmed ? 'opacity-45' : 'opacity-100'
                          }`}
                        >
                          {isHovered && (
                            <div className="absolute -top-2 -translate-y-full z-10 bg-slate-900 text-white text-[11px] rounded-lg px-2.5 py-1.5 whitespace-nowrap shadow-md pointer-events-none">
                              <p className="font-semibold">{c.name}</p>
                              <p className="font-mono text-slate-300 tabular-nums">
                                {delivered}/{total} delivered · {failed} failed
                              </p>
                            </div>
                          )}
                          <div
                            style={{ height: `${barHeightPct}%` }}
                            className="w-full max-w-[36px] rounded-t-md overflow-hidden flex flex-col justify-end bg-slate-100"
                          >
                            {failPct > 0 && (
                              <div
                                style={{ height: `${failPct}%` }}
                                className="w-full bg-gradient-to-b from-rose-500 to-orange-500"
                              />
                            )}
                            <div
                              style={{ height: `${100 - failPct}%` }}
                              className={`w-full ${
                                c.channel === 'whatsapp'
                                  ? 'bg-gradient-to-t from-emerald-600 to-teal-400'
                                  : 'bg-gradient-to-t from-blue-600 to-sky-400'
                              }`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center gap-3 pl-11 pr-3">
                  {chartCampaigns.map((c) => (
                    <p
                      key={c.id}
                      className="flex-1 text-center text-[11px] text-slate-500 truncate"
                    >
                      {c.name}
                    </p>
                  ))}
                </div>
              </div>
            )
          ) : dailyPoints.length === 0 || dailyPoints.every((d) => d.total === 0) ? (
            <div className="h-44 border border-dashed border-slate-200 rounded-lg bg-[#F8FAFC] flex flex-col items-center justify-center text-center p-6">
              <p className="text-xs font-medium text-slate-600">No daily volume recorded yet</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative h-44 flex">
                <div className="flex flex-col justify-between pr-3 py-1 text-[10px] font-mono text-slate-400 tabular-nums select-none text-right w-8 shrink-0">
                  <span>{activeMaxTotal}</span>
                  <span>{midTick}</span>
                  <span>0</span>
                </div>

                <div className="relative flex-1 flex items-end gap-2 pt-4 border-b border-l border-slate-200 px-2.5">
                  {dailyPoints.map((pt, idx) => {
                    const waPart = chartChannel === 'email' ? 0 : pt.whatsappSent;
                    const emailPart = chartChannel === 'whatsapp' ? 0 : pt.emailSent;
                    const denomChannel = Math.max(1, waPart + emailPart);
                    const outcomeDenom = Math.max(1, pt.delivered + pt.failed);
                    const activeTotal =
                      dailyMetric === 'outcome' ? pt.delivered + pt.failed : pt.total;
                    const barHeightPct =
                      activeTotal > 0 ? Math.max(8, Math.round((activeTotal / activeMaxTotal) * 100)) : 3;
                    const waShare = Math.round((waPart / denomChannel) * 100);
                    const emailShare = 100 - waShare;
                    const failShare = Math.round((pt.failed / outcomeDenom) * 100);
                    const delivShare = 100 - failShare;
                    const isHovered = hoveredIdx === idx;
                    const dimmed = hoveredIdx !== null && !isHovered;

                    return (
                      <div
                        key={pt.date}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        onClick={() => navigate('/campaigns')}
                        className={`flex-1 flex flex-col items-center justify-end h-full cursor-pointer relative transition-opacity ${
                          dimmed ? 'opacity-45' : 'opacity-100'
                        }`}
                      >
                        {isHovered && (
                          <div className="absolute -top-2 -translate-y-full z-10 bg-slate-900 text-white text-[11px] rounded-lg px-2.5 py-1.5 whitespace-nowrap shadow-md pointer-events-none">
                            <p className="font-semibold">{pt.label}</p>
                            <p className="font-mono text-slate-300 tabular-nums">
                              {dailyMetric === 'outcome'
                                ? `${pt.delivered} delivered · ${pt.failed} issues`
                                : `${waPart} WA · ${emailPart} Email`}
                            </p>
                          </div>
                        )}
                        <div
                          style={{ height: `${barHeightPct}%` }}
                          className={`w-full max-w-[28px] rounded-t-md overflow-hidden flex flex-col justify-end ${
                            activeTotal === 0 ? 'bg-slate-200/70' : 'bg-slate-100'
                          }`}
                        >
                          {activeTotal > 0 &&
                            (dailyMetric === 'outcome' ? (
                              <>
                                {pt.failed > 0 && (
                                  <div
                                    style={{ height: `${failShare}%` }}
                                    className="w-full bg-gradient-to-b from-rose-500 to-orange-500"
                                  />
                                )}
                                {pt.delivered > 0 && (
                                  <div
                                    style={{ height: `${delivShare}%` }}
                                    className="w-full bg-gradient-to-t from-emerald-600 to-teal-400"
                                  />
                                )}
                              </>
                            ) : (
                              <>
                                {emailPart > 0 && (
                                  <div
                                    style={{ height: `${emailShare}%` }}
                                    className="w-full bg-gradient-to-t from-blue-600 to-sky-400"
                                  />
                                )}
                                {waPart > 0 && (
                                  <div
                                    style={{ height: `${waShare}%` }}
                                    className="w-full bg-gradient-to-t from-emerald-600 to-teal-400"
                                  />
                                )}
                              </>
                            ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center gap-2 pl-10 pr-2.5">
                {dailyPoints.map((pt, idx) => (
                  <p
                    key={pt.date}
                    className="flex-1 text-center text-[10px] font-mono text-slate-400 truncate tabular-nums"
                  >
                    {dailyPoints.length <= 7 || idx % 2 === 0 ? pt.label : ''}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Channel Status */}
        <div className="bg-white border border-slate-200/90 rounded-xl divide-y divide-slate-200/80 flex flex-col overflow-hidden">
          <div className="px-5 py-3.5 bg-gradient-to-r from-sky-50/80 via-white to-emerald-50/70 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900">Channels</h2>
            <Link
              to="/settings"
              className="text-xs font-medium text-sky-700 hover:text-sky-900 inline-flex items-center gap-1"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Settings</span>
            </Link>
          </div>

          <div className="p-5 space-y-2 flex-1 bg-emerald-50/35">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span className="text-sm font-semibold text-emerald-950">WhatsApp</span>
              </div>
              <span className={`text-xs font-semibold ${waLive ? 'text-emerald-700' : 'text-amber-700'}`}>
                {waLive ? 'Live API' : 'Demo Mode'}
              </span>
            </div>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              {data.stats.whatsappOptedIn} opted-in (
              {data.stats.totalContacts > 0
                ? Math.round((data.stats.whatsappOptedIn / data.stats.totalContacts) * 100)
                : 0}
              %)
              {waDeliveryRate !== null ? ` · ${waDeliveryRate}% deliv` : ''}
            </p>
            <div className="h-1.5 w-full bg-emerald-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-teal-500"
                style={{
                  width: `${
                    data.stats.totalContacts > 0
                      ? Math.min(100, Math.round((data.stats.whatsappOptedIn / data.stats.totalContacts) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <Link
              to="/whatsapp"
              className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 pt-1"
            >
              <span>Compose message</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="p-5 space-y-2 flex-1 bg-blue-50/35">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-blue-600" />
                <span className="text-sm font-semibold text-blue-950">Email</span>
              </div>
              <span className={`text-xs font-semibold ${emailLive ? 'text-blue-700' : 'text-amber-700'}`}>
                {emailLive ? 'Live Relay' : integrations?.emailConnected ? 'Demo Mode' : 'Not configured'}
              </span>
            </div>
            <p className="text-xs text-slate-600 font-mono tabular-nums">
              {data.stats.emailOptedIn} opted-in (
              {data.stats.totalContacts > 0
                ? Math.round((data.stats.emailOptedIn / data.stats.totalContacts) * 100)
                : 0}
              %)
              {emailDeliveryRate !== null ? ` · ${emailDeliveryRate}% deliv` : ''}
            </p>
            <div className="h-1.5 w-full bg-blue-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-blue-600 to-sky-400"
                style={{
                  width: `${
                    data.stats.totalContacts > 0
                      ? Math.min(100, Math.round((data.stats.emailOptedIn / data.stats.totalContacts) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <Link
              to="/email"
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 pt-1"
            >
              <span>Compose email</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {data.quota && (
            <div className="px-5 py-3.5 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Daily Send Quota</span>
                <span className="font-mono font-semibold text-slate-800 tabular-nums">
                  {data.quota.todaySent.toLocaleString()} / {data.quota.dailyLimit.toLocaleString()}
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    data.quota.todaySent >= data.quota.dailyLimit
                      ? 'bg-red-500'
                      : data.quota.todaySent >= data.quota.dailyLimit * 0.8
                        ? 'bg-amber-500'
                        : 'bg-blue-600'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((data.quota.todaySent / Math.max(1, data.quota.dailyLimit)) * 100)
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {data.channelBreakdown &&
            (data.channelBreakdown.scheduledCount > 0 ||
              data.channelBreakdown.suppressedCount > 0 ||
              data.channelBreakdown.whatsappOptOutCount > 0) && (
              <div className="px-5 py-3 bg-[#F8FAFC] flex items-center justify-between text-[11px] font-mono tabular-nums">
                <Link
                  to="/campaigns?filter=scheduled"
                  className="text-slate-600 hover:text-blue-600 transition-colors"
                >
                  {data.channelBreakdown.scheduledCount} scheduled →
                </Link>
                <Link
                  to="/settings"
                  className="text-slate-500 hover:text-slate-800 transition-colors"
                >
                  {data.channelBreakdown.suppressedCount + data.channelBreakdown.whatsappOptOutCount}{' '}
                  opted-out/suppr
                </Link>
              </div>
            )}
        </div>
      </div>

      {/* Recent Campaigns & Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900">Recent Campaigns</h2>
            <Link
              to="/campaigns"
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {data.recentCampaigns.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-slate-700">No campaigns sent yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Launch your first WhatsApp or Email campaign to see results here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-[#F8FAFC]">
                    <th className="py-2.5 px-5">Campaign</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-right">Delivered</th>
                    <th className="py-2.5 px-5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {data.recentCampaigns.map((c) => {
                    const deliv = Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount);
                    return (
                      <tr
                        key={c.id}
                        onClick={() => navigate(`/campaigns?campaignId=${c.id}`)}
                        className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-5">
                          <p className="font-medium text-slate-900 truncate max-w-[220px]">{c.name}</p>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-xs font-semibold ${
                              c.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                            }`}
                          >
                            {c.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                          {deliv}/{c.totalRecipients}
                        </td>
                        <td className="py-3 px-5 text-right">
                          <span
                            className={`text-xs font-medium capitalize ${
                              c.status === 'completed'
                                ? 'text-emerald-700'
                                : c.status === 'failed'
                                  ? 'text-red-600'
                                  : 'text-amber-700'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">Recent Activity</h2>
          </div>
          <div className="divide-y divide-slate-100 flex-1">
            {data.recentActivity.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No recent activity yet.
              </div>
            ) : (
              data.recentActivity.slice(0, 6).map((log) => (
                <div key={log.id} className="px-5 py-3 flex items-start gap-2.5 hover:bg-slate-50/70 transition-colors">
                  <Clock
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      log.channel === 'whatsapp'
                        ? 'text-emerald-600'
                        : log.channel === 'email'
                          ? 'text-blue-600'
                          : 'text-amber-500'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-slate-700 leading-relaxed">{log.details}</p>
                    <p className="text-[11px] text-slate-400 font-mono mt-0.5 tabular-nums">
                      {new Date(log.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
