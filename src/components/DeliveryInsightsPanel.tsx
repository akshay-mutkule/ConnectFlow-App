import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, AlertCircle, BarChart3, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { DeliveryInsights } from '../types';

export const DeliveryInsightsPanel: React.FC = () => {
  const navigate = useNavigate();
  const [days, setDays] = useState<'7' | '30' | '90' | 'all'>('30');
  const [insights, setInsights] = useState<DeliveryInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiRequest<DeliveryInsights>(`/api/analytics/delivery-insights?days=${days}`)
      .then((res) => {
        if (active) setInsights(res);
      })
      .catch((err: any) => {
        if (active) setError(err.message || 'Failed to load delivery insights');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

  const maxHourSent = insights
    ? Math.max(1, ...insights.hourlyPerformance.map((h) => h.sent))
    : 1;

  const totalFailures = insights
    ? insights.failureReasons.reduce((sum, item) => sum + item.count, 0)
    : 0;

  return (
    <div className="space-y-6">
      {/* Range Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <BarChart3 className="w-4 h-4 text-slate-400" />
          <span>Aggregated delivery telemetry across dispatched campaigns (UTC)</span>
        </div>

        <div className="inline-flex p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-md text-xs font-medium">
          {(
            [
              ['7', '7D'],
              ['30', '30D'],
              ['90', '90D'],
              ['all', 'All'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setDays(val)}
              className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap ${
                days === val
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-20 bg-[#F8FAFC] border border-slate-200 rounded-lg animate-pulse"
              />
            ))}
          </div>
          <div className="h-56 bg-[#F8FAFC] border border-slate-200 rounded-lg animate-pulse" />
        </div>
      ) : error || !insights ? (
        <div className="bg-white border border-red-200 rounded-lg p-6 text-sm text-red-700">
          {error || 'Unable to compute delivery insights.'}
        </div>
      ) : (
        <>
          {/* Summary Strip */}
          <div className="bg-white border border-slate-200/90 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden">
            <div className="p-4 border-t-[3px] border-t-sky-500 bg-gradient-to-b from-sky-50/70 to-white">
              <p className="text-xs font-medium text-sky-800/80">Messages Sent</p>
              <p className="font-display text-2xl font-semibold text-sky-950 mt-1 tabular-nums">
                {insights.summary.totalSent.toLocaleString()}
              </p>
            </div>
            <div className="p-4 border-t-[3px] border-t-emerald-500 bg-gradient-to-b from-emerald-50/70 to-white">
              <p className="text-xs font-medium text-emerald-800/80">Delivery Rate</p>
              <p className="font-display text-2xl font-semibold text-emerald-700 mt-1 tabular-nums">
                {insights.summary.deliveryRate}%
              </p>
            </div>
            <div className="p-4 border-t-[3px] border-t-blue-500 bg-gradient-to-b from-blue-50/70 to-white">
              <p className="text-xs font-medium text-blue-800/80">Read / Open Rate</p>
              <p className="font-display text-2xl font-semibold text-blue-700 mt-1 tabular-nums">
                {insights.summary.readRate}%
              </p>
            </div>
            <div className="p-4 border-t-[3px] border-t-amber-500 bg-gradient-to-b from-amber-50/70 to-white">
              <p className="text-xs font-medium text-amber-800/80">Best Send Hour (UTC)</p>
              <p className="font-display text-2xl font-semibold text-amber-900 mt-1 tabular-nums">
                {insights.bestHour ? insights.bestHour.label : '—'}
              </p>
              {insights.bestHour && (
                <p className="text-[11px] font-mono text-amber-700 tabular-nums mt-0.5">
                  {insights.bestHour.deliveryRate}% deliv · {insights.bestHour.sent} sent
                </p>
              )}
            </div>
          </div>

          {/* 24-Hour Send Window Chart */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-slate-400" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Hourly Send Performance (UTC)
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {insights.summary.totalCampaigns} campaign
                {insights.summary.totalCampaigns === 1 ? '' : 's'} analyzed
              </span>
            </div>

            {insights.summary.totalSent === 0 ? (
              <div className="h-36 border border-dashed border-slate-200 rounded-lg bg-[#F8FAFC] flex items-center justify-center text-xs text-slate-500">
                Dispatch campaigns in this timeframe to see hourly send-window metrics.
              </div>
            ) : (
              <div className="space-y-2">
                <div className="h-40 flex items-end gap-1 border-b border-l border-slate-200 px-2 pt-4">
                  {insights.hourlyPerformance.map((h) => {
                    const heightPct =
                      h.sent > 0 ? Math.max(8, Math.round((h.sent / maxHourSent) * 100)) : 2;
                    const isBest = insights.bestHour?.hour === h.hour;
                    const isHovered = hoveredHour === h.hour;
                    return (
                      <div
                        key={h.hour}
                        onMouseEnter={() => setHoveredHour(h.hour)}
                        onMouseLeave={() => setHoveredHour(null)}
                        className="flex-1 h-full flex flex-col items-center justify-end relative"
                      >
                        {isHovered && h.sent > 0 && (
                          <div className="absolute -top-2 -translate-y-full z-10 bg-slate-900 text-white text-[11px] rounded-md px-2.5 py-1.5 whitespace-nowrap shadow-md pointer-events-none">
                            <p className="font-semibold font-mono">{h.label} UTC</p>
                            <p className="font-mono text-slate-300 tabular-nums">
                              {h.sent} sent · {h.deliveryRate}% deliv · {h.readRate}% read
                            </p>
                          </div>
                        )}
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`w-full rounded-t transition-opacity ${
                            h.sent === 0
                              ? 'bg-slate-100'
                              : isBest
                                ? 'bg-gradient-to-t from-emerald-600 to-teal-400'
                                : 'bg-gradient-to-t from-blue-600 to-sky-400 opacity-85 hover:opacity-100'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1 px-2 text-[10px] font-mono text-slate-400 tabular-nums">
                  {insights.hourlyPerformance.map((h) => (
                    <span key={h.hour} className="flex-1 text-center">
                      {h.hour % 3 === 0 ? String(h.hour).padStart(2, '0') : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Template Leaderboard + Failure Diagnostics */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Template Performance Leaderboard
                </h2>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {insights.templatePerformance.length} used
                </span>
              </div>

              {insights.templatePerformance.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No template-backed campaigns found in this window. Launch a campaign from the Templates page to track performance.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-5">Template</th>
                        <th className="py-2.5 px-3 text-right">Runs</th>
                        <th className="py-2.5 px-3 text-right">Sent</th>
                        <th className="py-2.5 px-3 text-right">Delivered</th>
                        <th className="py-2.5 px-3 text-right">Read</th>
                        <th className="py-2.5 px-5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {insights.templatePerformance.map((tpl) => (
                        <tr key={tpl.templateId} className="hover:bg-[#F8FAFC] transition-colors">
                          <td className="py-3 px-5">
                            <p className="font-medium text-slate-900 truncate max-w-[210px]">
                              {tpl.name}
                            </p>
                            <p
                              className={`text-[11px] font-mono ${
                                tpl.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                              }`}
                            >
                              {tpl.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}
                            </p>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                            {tpl.campaignsCount}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                            {tpl.totalSent.toLocaleString()}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {tpl.deliveryRate}%
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                            {tpl.readRate}%
                          </td>
                          <td className="py-3 px-5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                navigate(
                                  tpl.channel === 'whatsapp'
                                    ? `/whatsapp?templateId=${tpl.templateId}`
                                    : `/email?templateId=${tpl.templateId}`
                                )
                              }
                              className="inline-flex items-center gap-1 font-semibold text-blue-600 hover:text-blue-700 whitespace-nowrap"
                            >
                              <span>Use</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Failure Diagnostics */}
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-slate-400" />
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Failure Diagnostics
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {totalFailures} issues
                </span>
              </div>

              {insights.failureReasons.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 flex-1 flex items-center justify-center">
                  No failed or bounced deliveries recorded in this timeframe.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 p-4 space-y-3">
                  {insights.failureReasons.map((item, idx) => {
                    const share =
                      totalFailures > 0 ? Math.round((item.count / totalFailures) * 100) : 0;
                    return (
                      <div key={`${item.channel}-${idx}`} className={idx > 0 ? 'pt-3 space-y-1.5' : 'space-y-1.5'}>
                        <div className="flex items-start justify-between gap-2 text-xs">
                          <p className="text-slate-800 leading-snug break-words min-w-0">
                            <span
                              className={`font-mono font-semibold text-[10px] mr-1.5 uppercase ${
                                item.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                              }`}
                            >
                              {item.channel === 'whatsapp' ? 'WA' : 'Email'}
                            </span>
                            {item.reason}
                          </p>
                          <span className="font-mono font-semibold text-red-600 tabular-nums shrink-0">
                            {item.count}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-rose-100 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-rose-500 to-orange-400"
                            style={{ width: `${share}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
