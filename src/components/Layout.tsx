import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  MessageSquare,
  Mail,
  Send,
  FileText,
  Settings,
  LogOut,
  Menu,
  X,
  Search,
  ArrowRight,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { BrandLogo } from './BrandLogo';
import { Campaign, Contact, Template } from '../types';

interface LayoutProps {
  children: React.ReactNode;
}

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeBg: string;
  activeIcon: string;
  idleIcon: string;
  hoverBg: string;
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    label: 'Dashboard',
    icon: LayoutDashboard,
    activeBg: 'bg-sky-50 text-sky-900 font-semibold ring-1 ring-sky-200/80',
    activeIcon: 'text-sky-600',
    idleIcon: 'text-sky-500/80',
    hoverBg: 'hover:bg-sky-50/60 hover:text-sky-900',
  },
  {
    to: '/contacts',
    label: 'Contacts',
    icon: Users,
    activeBg: 'bg-amber-50 text-amber-900 font-semibold ring-1 ring-amber-200/80',
    activeIcon: 'text-amber-600',
    idleIcon: 'text-amber-500/85',
    hoverBg: 'hover:bg-amber-50/60 hover:text-amber-900',
  },
  {
    to: '/whatsapp',
    label: 'WhatsApp',
    icon: MessageSquare,
    activeBg: 'bg-emerald-50 text-emerald-900 font-semibold ring-1 ring-emerald-200/80',
    activeIcon: 'text-emerald-600',
    idleIcon: 'text-emerald-500/85',
    hoverBg: 'hover:bg-emerald-50/60 hover:text-emerald-900',
  },
  {
    to: '/email',
    label: 'Email',
    icon: Mail,
    activeBg: 'bg-blue-50 text-blue-900 font-semibold ring-1 ring-blue-200/80',
    activeIcon: 'text-blue-600',
    idleIcon: 'text-blue-500/85',
    hoverBg: 'hover:bg-blue-50/60 hover:text-blue-900',
  },
  {
    to: '/campaigns',
    label: 'Campaigns',
    icon: Send,
    activeBg: 'bg-teal-50 text-teal-900 font-semibold ring-1 ring-teal-200/80',
    activeIcon: 'text-teal-600',
    idleIcon: 'text-teal-500/85',
    hoverBg: 'hover:bg-teal-50/60 hover:text-teal-900',
  },
  {
    to: '/templates',
    label: 'Templates',
    icon: FileText,
    activeBg: 'bg-rose-50 text-rose-900 font-semibold ring-1 ring-rose-200/80',
    activeIcon: 'text-rose-600',
    idleIcon: 'text-rose-500/80',
    hoverBg: 'hover:bg-rose-50/60 hover:text-rose-900',
  },
  {
    to: '/settings',
    label: 'Settings',
    icon: Settings,
    activeBg: 'bg-orange-50 text-orange-900 font-semibold ring-1 ring-orange-200/80',
    activeIcon: 'text-orange-600',
    idleIcon: 'text-orange-500/80',
    hoverBg: 'hover:bg-orange-50/60 hover:text-orange-900',
  },
];

export const Layout: React.FC<LayoutProps> = ({ children }) => {
  const { profile, firebaseUser, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const [cmdResults, setCmdResults] = useState<{
    contacts: Contact[];
    campaigns: Campaign[];
    templates: Template[];
  }>({ contacts: [], campaigns: [], templates: [] });
  const [cmdLoading, setCmdLoading] = useState(false);
  const [cmdActiveIdx, setCmdActiveIdx] = useState(0);

  const quickActions = [
    { label: 'Send WhatsApp Message', path: '/whatsapp', meta: 'Compose campaign' },
    { label: 'Send Email', path: '/email', meta: 'Compose email' },
    { label: 'Manage Contacts', path: '/contacts', meta: 'Audience & tags' },
    { label: 'Delivery Insights', path: '/campaigns?view=insights', meta: 'Analytics & diagnostics' },
    { label: 'Templates Library', path: '/templates', meta: 'Approved & drafts' },
    { label: 'Workspace Settings', path: '/settings', meta: 'Integrations & compliance' },
  ];

  const location = useLocation();
  const navigate = useNavigate();

  const currentTitle =
    NAV_ITEMS.find((item) =>
      item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
    )?.label || 'Dashboard';

  const displayName =
    profile?.displayName || firebaseUser?.displayName || profile?.email?.split('@')[0] || 'User';
  const displayEmail = profile?.email || firebaseUser?.email || '';
  const initials = displayName
    .split(' ')
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setCmdOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!cmdOpen) return;
    const q = cmdQuery.trim();
    if (!q) {
      setCmdResults({ contacts: [], campaigns: [], templates: [] });
      return;
    }
    const timer = setTimeout(async () => {
      setCmdLoading(true);
      try {
        const res = await apiRequest<{
          contacts: Contact[];
          campaigns: Campaign[];
          templates: Template[];
        }>(`/api/search?q=${encodeURIComponent(q)}`);
        setCmdResults(res);
      } catch {
        // Ignore transient search errors
      } finally {
        setCmdLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [cmdQuery, cmdOpen]);

  const flatItems: Array<{ key: string; path: string }> = !cmdQuery.trim()
    ? quickActions.map((qa) => ({ key: `qa-${qa.path}`, path: qa.path }))
    : [
        ...cmdResults.contacts.map((c) => ({ key: `c-${c.id}`, path: `/contacts?contactId=${c.id}` })),
        ...cmdResults.campaigns.map((c) => ({
          key: `cmp-${c.id}`,
          path: `/campaigns?campaignId=${c.id}`,
        })),
        ...cmdResults.templates.map((t) => ({
          key: `t-${t.id}`,
          path: t.channel === 'whatsapp' ? `/whatsapp?templateId=${t.id}` : `/email?templateId=${t.id}`,
        })),
      ];

  useEffect(() => {
    setCmdActiveIdx(0);
  }, [cmdQuery, cmdOpen, cmdResults.contacts.length, cmdResults.campaigns.length, cmdResults.templates.length]);

  const jumpTo = (path: string) => {
    setCmdOpen(false);
    setCmdQuery('');
    setCmdActiveIdx(0);
    navigate(path);
  };

  const handleCmdKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCmdActiveIdx((prev) => (prev + 1) % flatItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCmdActiveIdx((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = flatItems[cmdActiveIdx];
      if (target) jumpTo(target.path);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-gradient-to-b from-white via-[#F7FBFF] to-[#F2FBF7] border-r border-slate-200/90 w-56">
      <div className="h-[3px] w-full cf-spectrum-bar shrink-0" />
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200/80 shrink-0">
        <BrandLogo size="sm" />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors whitespace-nowrap ${
                  isActive
                    ? item.activeBg
                    : `text-slate-600 font-normal ${item.hoverBg}`
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? item.activeIcon : item.idleIcon
                    }`}
                  />
                  <span>{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200/80 shrink-0 space-y-1 bg-white/70">
        <NavLink
          to="/settings"
          onClick={() => setMobileOpen(false)}
          className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-sky-50/70 transition-colors"
        >
          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-emerald-500 via-teal-500 to-sky-600 text-white flex items-center justify-center text-[11px] font-semibold shrink-0 font-display shadow-xs">
            {initials || 'CF'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-slate-900 truncate">{displayName}</p>
            <p className="text-[11px] text-slate-500 truncate">{displayEmail}</p>
          </div>
        </NavLink>
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F7FB] flex">
      <aside className="hidden lg:block fixed inset-y-0 left-0 z-30 w-56">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-50 h-full">{sidebarContent}</div>
        </div>
      )}

      <div className="flex-1 lg:pl-56 flex flex-col min-w-0 bg-[#F4F7FB]">
        <div className="h-[3px] w-full cf-spectrum-bar sticky top-0 z-30" />
        <header className="h-14 bg-white/95 backdrop-blur-xs border-b border-slate-200/90 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-[3px] z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display font-semibold text-slate-900 text-[15px] truncate">
              {currentTitle}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="inline-flex items-center justify-between gap-4 px-3 py-1.5 text-xs text-slate-500 bg-sky-50/50 border border-sky-200/70 rounded-lg hover:border-sky-300 hover:bg-sky-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 sm:w-56"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-sky-600" />
              <span className="hidden sm:inline">Search...</span>
            </span>
            <kbd className="hidden sm:inline font-mono text-[10px] text-sky-700/70">
              ⌘K
            </kbd>
          </button>
        </header>

        <main className="flex-1 p-5 sm:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>

      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/30 pt-20 p-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                onKeyDown={handleCmdKeyDown}
                placeholder="Search contacts, campaigns, or templates..."
                className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setCmdOpen(false)}
                className="text-xs font-mono text-slate-400 hover:text-slate-700 px-1.5 py-0.5 border border-slate-200 rounded"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 space-y-3">
              {!cmdQuery.trim() ? (
                <div className="p-1 space-y-0.5">
                  <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Quick Actions
                  </p>
                  {quickActions.map((qa, idx) => (
                    <button
                      key={qa.path}
                      type="button"
                      onMouseEnter={() => setCmdActiveIdx(idx)}
                      onClick={() => jumpTo(qa.path)}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                        cmdActiveIdx === idx
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{qa.label}</span>
                      <span className="inline-flex items-center gap-2 text-[11px] text-slate-400 font-normal">
                        <span>{qa.meta}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              ) : cmdLoading ? (
                <p className="p-6 text-center text-xs text-slate-500">Searching...</p>
              ) : cmdResults.contacts.length === 0 &&
                cmdResults.campaigns.length === 0 &&
                cmdResults.templates.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No matching results found.
                </p>
              ) : (
                <>
                  {cmdResults.contacts.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">Contacts</p>
                      {cmdResults.contacts.map((c, idx) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseEnter={() => setCmdActiveIdx(idx)}
                          onClick={() => jumpTo(`/contacts?contactId=${c.id}`)}
                          className={`w-full flex items-center justify-between px-3 py-2 text-left rounded-lg ${
                            cmdActiveIdx === idx ? 'bg-slate-100' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div>
                            <p className="text-xs font-semibold text-slate-900">{c.name}</p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {[c.phone, c.email].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                        </button>
                      ))}
                    </div>
                  )}
                  {cmdResults.campaigns.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">Campaigns</p>
                      {cmdResults.campaigns.map((c, idx) => {
                        const globalIdx = cmdResults.contacts.length + idx;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onMouseEnter={() => setCmdActiveIdx(globalIdx)}
                            onClick={() => jumpTo(`/campaigns?campaignId=${c.id}`)}
                            className={`w-full flex items-center justify-between px-3 py-2 text-left rounded-lg ${
                              cmdActiveIdx === globalIdx ? 'bg-slate-100' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div>
                              <p className="text-xs font-semibold text-slate-900">{c.name}</p>
                              <p className="text-[11px] text-slate-500 capitalize">
                                {c.channel} · {c.status}
                              </p>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {cmdResults.templates.length > 0 && (
                    <div>
                      <p className="px-2 py-1 text-[11px] font-semibold text-slate-400">Templates</p>
                      {cmdResults.templates.map((t, idx) => {
                        const globalIdx = cmdResults.contacts.length + cmdResults.campaigns.length + idx;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onMouseEnter={() => setCmdActiveIdx(globalIdx)}
                            onClick={() =>
                              jumpTo(
                                t.channel === 'whatsapp'
                                  ? `/whatsapp?templateId=${t.id}`
                                  : `/email?templateId=${t.id}`
                              )
                            }
                            className={`w-full flex items-center justify-between px-3 py-2 text-left rounded-lg ${
                              cmdActiveIdx === globalIdx ? 'bg-slate-100' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div>
                              <p className="text-xs font-semibold text-slate-900">{t.name}</p>
                              <p className="text-[11px] text-slate-500 capitalize">{t.channel}</p>
                            </div>
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="px-4 py-2 bg-[#F8FAFC] border-t border-slate-200 flex items-center justify-between text-[11px] font-mono text-slate-400">
              <span>↑↓ navigate · ↵ open</span>
              <span>ESC close</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
