import React, { useMemo, useState } from 'react';
import { Link2, X } from 'lucide-react';

interface TrackedLinkModalProps {
  open: boolean;
  channel: 'whatsapp' | 'email';
  defaultCampaignSlug: string;
  abVariant?: 'A' | 'B' | null;
  onClose: () => void;
  onInsert: (trackedUrl: string, label: string, asButton?: boolean) => void;
}

export const TrackedLinkModal: React.FC<TrackedLinkModalProps> = ({
  open,
  channel,
  defaultCampaignSlug,
  abVariant,
  onClose,
  onInsert,
}) => {
  const [rawUrl, setRawUrl] = useState('https://');
  const [label, setLabel] = useState('Learn More');
  const [utmSource, setUtmSource] = useState('connectflow');
  const [utmCampaign, setUtmCampaign] = useState('');
  const [utmContent, setUtmContent] = useState('');
  const [asButton, setAsButton] = useState(channel === 'email');
  const [error, setError] = useState<string | null>(null);

  const resolvedCampaign =
    utmCampaign.trim() ||
    defaultCampaignSlug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') ||
    'campaign';

  const resolvedContent =
    utmContent.trim() || (abVariant ? `variant_${abVariant.toLowerCase()}` : '');

  const previewUrl = useMemo(() => {
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed === 'https://' || trimmed === 'http://') return '';
    try {
      const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      if (utmSource.trim()) parsed.searchParams.set('utm_source', utmSource.trim());
      parsed.searchParams.set('utm_medium', channel);
      parsed.searchParams.set('utm_campaign', resolvedCampaign);
      if (resolvedContent) parsed.searchParams.set('utm_content', resolvedContent);
      return parsed.toString();
    } catch {
      return '';
    }
  }, [rawUrl, utmSource, channel, resolvedCampaign, resolvedContent]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rawUrl.trim();
    if (/^(javascript|data|vbscript):/i.test(trimmed)) {
      setError('Only http:// or https:// destination URLs are allowed.');
      return;
    }
    if (!previewUrl) {
      setError('Enter a valid destination URL (e.g. https://example.com/offer).');
      return;
    }
    setError(null);
    onInsert(previewUrl, label.trim() || previewUrl, channel === 'email' && asButton);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2
              className={`w-4 h-4 ${
                channel === 'whatsapp' ? 'text-emerald-600' : 'text-blue-600'
              }`}
            />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Insert UTM Tracked Link
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700"
            aria-label="Close link builder"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Destination URL *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={rawUrl}
              onChange={(e) => {
                setRawUrl(e.target.value);
                setError(null);
              }}
              placeholder="https://yoursite.com/launch"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>

          {channel === 'email' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Link / Button Text
                </label>
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="View Details"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 pb-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={asButton}
                  onChange={(e) => setAsButton(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Insert as CTA button</span>
              </label>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                utm_source
              </label>
              <input
                type="text"
                value={utmSource}
                onChange={(e) => setUtmSource(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                utm_campaign
              </label>
              <input
                type="text"
                value={utmCampaign}
                onChange={(e) => setUtmCampaign(e.target.value)}
                placeholder={resolvedCampaign}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                utm_content
              </label>
              <input
                type="text"
                value={utmContent}
                onChange={(e) => setUtmContent(e.target.value)}
                placeholder={resolvedContent || 'optional'}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>

          {previewUrl && (
            <div className="p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg">
              <p className="text-[10px] font-medium text-slate-500 mb-1">Tracked URL preview</p>
              <p className="text-[11px] font-mono text-slate-800 break-all">{previewUrl}</p>
            </div>
          )}

          {error && <p className="text-xs text-rose-600 font-medium">{error}</p>}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`px-4 py-1.5 text-xs font-semibold text-white rounded-lg transition-colors ${
                channel === 'whatsapp'
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              Insert Tracked Link
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
