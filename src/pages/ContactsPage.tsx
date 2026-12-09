import React, { useEffect, useState, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Upload,
  Search,
  Trash2,
  Edit2,
  FolderPlus,
  CheckSquare,
  Square,
  X,
  AlertTriangle,
  MessageSquare,
  Mail,
  Download,
  Tag,
  Clock,
  GitMerge,
  SlidersHorizontal,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { downloadCsv } from '../lib/csv';
import { Contact, ContactGroup, ContactHistoryItem } from '../types';
import { useToast } from '../components/ToastContext';

type SegmentRuleField = 'tag' | 'group' | 'consent' | 'activity' | 'info' | 'source';

interface SegmentRule {
  id: string;
  field: SegmentRuleField;
  op: string;
  value: string;
}

export const ContactsPage: React.FC = () => {
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<ContactGroup[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState<number | 'all'>('all');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [activityFilter, setActivityFilter] = useState<'all' | 'never' | '7d' | 'recent'>('all');
  const [consentFilter, setConsentFilter] = useState<'all' | 'whatsapp' | 'email' | 'both' | 'suppressed'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'name' | 'most_sent' | 'least_recent'>('newest');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [inspectedContact, setInspectedContact] = useState<Contact | null>(null);
  const [contactHistory, setContactHistory] = useState<ContactHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [bulkGroupId, setBulkGroupId] = useState<string>('');
  const [bulkTagInput, setBulkTagInput] = useState<string>('');

  // Modals
  const [contactModalOpen, setContactModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [dedupeModalOpen, setDedupeModalOpen] = useState(false);
  const [primaryByCluster, setPrimaryByCluster] = useState<Record<number, number>>({});
  const [mergingClusterIdx, setMergingClusterIdx] = useState<number | null>(null);
  const [segmentModalOpen, setSegmentModalOpen] = useState(false);
  const [segmentName, setSegmentName] = useState('');
  const [segmentDesc, setSegmentDesc] = useState('');
  const [savingSegment, setSavingSegment] = useState(false);
  const [segmentOpen, setSegmentOpen] = useState(false);
  const [segmentMatchMode, setSegmentMatchMode] = useState<'all' | 'any'>('all');
  const [segmentRules, setSegmentRules] = useState<SegmentRule[]>([]);

  // Contact Form State
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formTags, setFormTags] = useState('');
  const [formGroupIds, setFormGroupIds] = useState<number[]>([]);
  const [formWaOptIn, setFormWaOptIn] = useState(false);
  const [formEmailOptIn, setFormEmailOptIn] = useState(false);
  const [saving, setSaving] = useState(false);

  // New Group State
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');

  // Import State
  const [importTab, setImportTab] = useState<'file' | 'paste'>('file');
  const [pasteText, setPasteText] = useState('');
  const [importRows, setImportRows] = useState<
    { name: string; phone: string; email: string; tags: string }[]
  >([]);
  const [importSource, setImportSource] = useState<'csv' | 'excel'>('csv');
  const [importGroupIds, setImportGroupIds] = useState<number[]>([]);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importing, setImporting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [cRes, gRes] = await Promise.all([
        apiRequest<{ contacts: Contact[] }>('/api/contacts'),
        apiRequest<{ groups: ContactGroup[] }>('/api/groups'),
      ]);
      setContacts(cRes.contacts);
      setGroups(gRes.groups);

      const cid = searchParams.get('contactId');
      if (cid) {
        const match = cRes.contacts.find((c) => String(c.id) === cid);
        if (match) setInspectedContact(match);
      }
    } catch (err: any) {
      showToast('Failed to load contacts', err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (!inspectedContact) {
      setContactHistory([]);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    apiRequest<{ history: ContactHistoryItem[] }>(`/api/contacts/${inspectedContact.id}/history`)
      .then((res) => {
        if (active) setContactHistory(res.history);
      })
      .catch(() => {
        if (active) setContactHistory([]);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [inspectedContact?.id]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    contacts.forEach((c) => c.tags.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [contacts]);

  const evaluateSegmentRule = (c: Contact, rule: SegmentRule, now: number): boolean => {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const isWaReady = c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone);
    const isEmailReady =
      c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email);
    const isSuppressed = Boolean(
      c.suppressedEmail || c.emailUnsubscribedAt || c.whatsappOptOutAt
    );

    switch (rule.field) {
      case 'tag': {
        const hasTag =
          rule.value === '__any__' ? c.tags.length > 0 : c.tags.includes(rule.value);
        return rule.op === 'missing' ? !hasTag : hasTag;
      }
      case 'group': {
        const inGroup =
          rule.value === '__any__'
            ? c.groupIds.length > 0
            : c.groupIds.includes(Number(rule.value));
        return rule.op === 'not_in' ? !inGroup : inGroup;
      }
      case 'consent': {
        if (rule.value === 'wa_ready') return isWaReady;
        if (rule.value === 'email_ready') return isEmailReady;
        if (rule.value === 'both') return isWaReady && isEmailReady;
        if (rule.value === 'suppressed') return isSuppressed;
        return true;
      }
      case 'activity': {
        if (rule.value === 'never') return (c.messagesSent ?? 0) === 0 && !c.lastContactedAt;
        if (rule.value === 'stale_7d') {
          return !c.lastContactedAt || now - new Date(c.lastContactedAt).getTime() >= sevenDaysMs;
        }
        if (rule.value === 'recent_7d') {
          return Boolean(
            c.lastContactedAt && now - new Date(c.lastContactedAt).getTime() < sevenDaysMs
          );
        }
        if (rule.value === 'sent_min_3') return (c.messagesSent ?? 0) >= 3;
        return true;
      }
      case 'info': {
        const hasField = rule.value === 'email' ? Boolean(c.email) : Boolean(c.phone);
        return rule.op === 'missing' ? !hasField : hasField;
      }
      case 'source':
        return c.source === rule.value;
      default:
        return true;
    }
  };

  const addSegmentRule = () => {
    const defaultField: SegmentRuleField = allTags.length > 0 ? 'tag' : 'consent';
    setSegmentRules((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        field: defaultField,
        op: defaultField === 'tag' ? 'has' : 'is',
        value: defaultField === 'tag' ? allTags[0] || '__any__' : 'wa_ready',
      },
    ]);
    setSegmentOpen(true);
  };

  const updateSegmentRuleField = (id: string, field: SegmentRuleField) => {
    setSegmentRules((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        if (field === 'tag') {
          return { ...r, field, op: 'has', value: allTags[0] || '__any__' };
        }
        if (field === 'group') {
          return {
            ...r,
            field,
            op: 'in',
            value: groups[0] ? String(groups[0].id) : '__any__',
          };
        }
        if (field === 'consent') {
          return { ...r, field, op: 'is', value: 'wa_ready' };
        }
        if (field === 'activity') {
          return { ...r, field, op: 'is', value: 'never' };
        }
        if (field === 'info') {
          return { ...r, field, op: 'has', value: 'phone' };
        }
        return { ...r, field: 'source', op: 'is', value: 'csv' };
      })
    );
  };

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    return contacts.filter((c) => {
      if (q) {
        const matchName = c.name.toLowerCase().includes(q);
        const matchPhone = (c.phone || '').toLowerCase().includes(q);
        const matchEmail = (c.email || '').toLowerCase().includes(q);
        if (!matchName && !matchPhone && !matchEmail) return false;
      }
      if (selectedGroupId !== 'all' && !c.groupIds.includes(selectedGroupId)) {
        return false;
      }
      if (selectedTag !== 'all' && !c.tags.includes(selectedTag)) {
        return false;
      }
      if (activityFilter === 'never') {
        if ((c.messagesSent ?? 0) > 0 || c.lastContactedAt) return false;
      } else if (activityFilter === '7d' && c.lastContactedAt) {
        if (now - new Date(c.lastContactedAt).getTime() < sevenDaysMs) return false;
      } else if (activityFilter === 'recent') {
        if (!c.lastContactedAt || now - new Date(c.lastContactedAt).getTime() >= sevenDaysMs) {
          return false;
        }
      }
      if (consentFilter === 'whatsapp' && (!c.whatsappOptIn || Boolean(c.whatsappOptOutAt) || !c.phone)) {
        return false;
      }
      if (
        consentFilter === 'email' &&
        (!c.emailOptIn || c.suppressedEmail || Boolean(c.emailUnsubscribedAt) || !c.email)
      ) {
        return false;
      }
      if (
        consentFilter === 'both' &&
        !(
          c.whatsappOptIn &&
          !c.whatsappOptOutAt &&
          Boolean(c.phone) &&
          c.emailOptIn &&
          !c.suppressedEmail &&
          !c.emailUnsubscribedAt &&
          Boolean(c.email)
        )
      ) {
        return false;
      }
      if (
        consentFilter === 'suppressed' &&
        !c.suppressedEmail &&
        !c.emailUnsubscribedAt &&
        !c.whatsappOptOutAt
      ) {
        return false;
      }
      if (segmentRules.length > 0) {
        const matched =
          segmentMatchMode === 'all'
            ? segmentRules.every((rule) => evaluateSegmentRule(c, rule, now))
            : segmentRules.some((rule) => evaluateSegmentRule(c, rule, now));
        if (!matched) return false;
      }
      return true;
    }).sort((a, b) => {
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'most_sent') {
        return (b.messagesSent ?? 0) - (a.messagesSent ?? 0) || a.name.localeCompare(b.name);
      }
      if (sortBy === 'least_recent') {
        const ta = a.lastContactedAt ? new Date(a.lastContactedAt).getTime() : 0;
        const tb = b.lastContactedAt ? new Date(b.lastContactedAt).getTime() : 0;
        return ta - tb;
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    contacts,
    search,
    selectedGroupId,
    selectedTag,
    activityFilter,
    consentFilter,
    sortBy,
    segmentRules,
    segmentMatchMode,
  ]);

  const audienceSummary = useMemo(() => {
    const waReady = contacts.filter((c) => c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone)).length;
    const emailReady = contacts.filter(
      (c) => c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email)
    ).length;
    const bothReady = contacts.filter(
      (c) =>
        c.whatsappOptIn &&
        !c.whatsappOptOutAt &&
        Boolean(c.phone) &&
        c.emailOptIn &&
        !c.suppressedEmail &&
        !c.emailUnsubscribedAt &&
        Boolean(c.email)
    ).length;
    const suppressed = contacts.filter(
      (c) => c.suppressedEmail || Boolean(c.emailUnsubscribedAt) || Boolean(c.whatsappOptOutAt)
    ).length;
    return { total: contacts.length, waReady, emailReady, bothReady, suppressed };
  }, [contacts]);

  const duplicateClusters = useMemo(() => {
    const parent = new Map<number, number>();
    const find = (x: number): number => {
      const p = parent.get(x) ?? x;
      if (p !== x) {
        const root = find(p);
        parent.set(x, root);
        return root;
      }
      return p;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(rb, ra);
    };

    const byPhone = new Map<string, number>();
    const byEmail = new Map<string, number>();

    for (const c of contacts) {
      parent.set(c.id, c.id);
      const digits = (c.phone || '').replace(/\D/g, '');
      if (digits.length >= 7) {
        const existing = byPhone.get(digits);
        if (existing) union(existing, c.id);
        else byPhone.set(digits, c.id);
      }
      const em = (c.email || '').trim().toLowerCase();
      if (em) {
        const existing = byEmail.get(em);
        if (existing) union(existing, c.id);
        else byEmail.set(em, c.id);
      }
    }

    const grouped = new Map<number, Contact[]>();
    for (const c of contacts) {
      const root = find(c.id);
      const list = grouped.get(root) || [];
      list.push(c);
      grouped.set(root, list);
    }

    return Array.from(grouped.values())
      .filter((list) => list.length > 1)
      .map((list) => {
        const sorted = [...list].sort(
          (a, b) => (b.messagesSent ?? 0) - (a.messagesSent ?? 0) || a.id - b.id
        );
        const reason =
          sorted[0].email && sorted.slice(1).some((d) => d.email?.toLowerCase() === sorted[0].email?.toLowerCase())
            ? sorted[0].email!
            : sorted[0].phone || 'Matching identifier';
        return { reason, contacts: sorted };
      });
  }, [contacts]);

  const handleMergeCluster = async (clusterIdx: number) => {
    const cluster = duplicateClusters[clusterIdx];
    if (!cluster) return;
    const primaryId = primaryByCluster[clusterIdx] || cluster.contacts[0].id;
    const duplicateIds = cluster.contacts.filter((c) => c.id !== primaryId).map((c) => c.id);
    if (!duplicateIds.length) return;

    setMergingClusterIdx(clusterIdx);
    try {
      await apiRequest('/api/contacts/merge', {
        method: 'POST',
        body: JSON.stringify({ primaryId, duplicateIds }),
      });
      await loadData();
      showToast('Duplicates merged', `Merged ${duplicateIds.length} duplicate record(s).`, 'success');
    } catch (err: any) {
      showToast('Merge failed', err.message, 'error');
    } finally {
      setMergingClusterIdx(null);
    }
  };

  const importDuplicateCount = useMemo(() => {
    if (!importRows.length) return 0;
    const normPhone = (p: string) => p.replace(/[^\d+]/g, '');
    const existingPhones = new Set(
      contacts.map((c) => normPhone(c.phone || '')).filter(Boolean)
    );
    const existingEmails = new Set(
      contacts.map((c) => (c.email || '').trim().toLowerCase()).filter(Boolean)
    );
    const seenPhones = new Set<string>();
    const seenEmails = new Set<string>();
    let dupes = 0;
    for (const row of importRows) {
      const p = normPhone(row.phone);
      const em = row.email.trim().toLowerCase();
      if ((p && (existingPhones.has(p) || seenPhones.has(p))) || (em && (existingEmails.has(em) || seenEmails.has(em)))) {
        dupes++;
      } else {
        if (p) seenPhones.add(p);
        if (em) seenEmails.add(em);
      }
    }
    return dupes;
  }, [importRows, contacts]);

  const openAddContact = () => {
    setEditingContact(null);
    setFormName('');
    setFormPhone('');
    setFormEmail('');
    setFormTags('');
    setFormGroupIds(selectedGroupId !== 'all' ? [selectedGroupId] : []);
    setFormWaOptIn(false);
    setFormEmailOptIn(false);
    setContactModalOpen(true);
  };

  const openEditContact = (c: Contact) => {
    setEditingContact(c);
    setFormName(c.name);
    setFormPhone(c.phone || '');
    setFormEmail(c.email || '');
    setFormTags(c.tags.join(', '));
    setFormGroupIds(c.groupIds || []);
    setFormWaOptIn(c.whatsappOptIn);
    setFormEmailOptIn(c.emailOptIn);
    setContactModalOpen(true);
  };

  const handleSaveContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: formName.trim(),
        phone: formPhone.trim() || null,
        email: formEmail.trim() || null,
        tags: formTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        groupIds: formGroupIds,
        whatsappOptIn: formWaOptIn,
        emailOptIn: formEmailOptIn,
      };
      if (editingContact) {
        const res = await apiRequest<{ contact: Contact }>(
          `/api/contacts/${editingContact.id}`,
          { method: 'PATCH', body: JSON.stringify(payload) }
        );
        setContacts((prev) =>
          prev.map((item) => (item.id === editingContact.id ? res.contact : item))
        );
        if (inspectedContact?.id === editingContact.id) {
          setInspectedContact(res.contact);
        }
        showToast('Contact updated', res.contact.name, 'success');
      } else {
        const res = await apiRequest<{ contact: Contact }>('/api/contacts', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setContacts((prev) => [res.contact, ...prev]);
        showToast('Contact added', res.contact.name, 'success');
      }
      setContactModalOpen(false);
    } catch (err: any) {
      showToast('Validation error', err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteContact = async (c: Contact) => {
    try {
      await apiRequest(`/api/contacts/${c.id}`, { method: 'DELETE' });
      setContacts((prev) => prev.filter((item) => item.id !== c.id));
      setSelectedIds((prev) => prev.filter((id) => id !== c.id));
      if (inspectedContact?.id === c.id) setInspectedContact(null);
      showToast('Contact deleted', c.name, 'info');
    } catch (err: any) {
      showToast('Delete failed', err.message, 'error');
    }
  };

  const toggleConsent = async (c: Contact, channel: 'whatsapp' | 'email') => {
    try {
      const payload =
        channel === 'whatsapp'
          ? { whatsappOptIn: !c.whatsappOptIn }
          : { emailOptIn: !c.emailOptIn };
      const res = await apiRequest<{ contact: Contact }>(`/api/contacts/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setContacts((prev) => prev.map((item) => (item.id === c.id ? res.contact : item)));
      if (inspectedContact?.id === c.id) setInspectedContact(res.contact);
    } catch (err: any) {
      showToast('Update failed', err.message, 'error');
    }
  };

  const handleRemoveTag = async (c: Contact, tagToRemove: string) => {
    try {
      const nextTags = c.tags.filter((t) => t !== tagToRemove);
      const res = await apiRequest<{ contact: Contact }>(`/api/contacts/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ tags: nextTags }),
      });
      setContacts((prev) => prev.map((item) => (item.id === c.id ? res.contact : item)));
      if (inspectedContact?.id === c.id) setInspectedContact(res.contact);
      showToast('Tag removed', `#${tagToRemove} removed from ${c.name}`, 'info');
    } catch (err: any) {
      showToast('Failed to remove tag', err.message, 'error');
    }
  };

  const handleParsePastedRows = (raw: string) => {
    setPasteText(raw);
    setImportSource('csv');
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      setImportRows([]);
      return;
    }
    const parsed = lines
      .map((line, index) => {
        const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
        const cols = line.split(delimiter).map((v) => v.trim().replace(/^["']|["']$/g, ''));
        if (
          index === 0 &&
          /^(name|full\s*name)$/i.test(cols[0] || '') &&
          cols.slice(1).some((c) => /phone|email|mobile/i.test(c))
        ) {
          return null;
        }
        const name = cols[0] || '';
        let phone = '';
        let email = '';
        let tags = '';
        for (let i = 1; i < cols.length; i++) {
          const val = cols[i] || '';
          if (!val) continue;
          if (!email && val.includes('@')) {
            email = val;
          } else if (!phone && /^[\d+\s().-]{7,}$/.test(val)) {
            phone = val;
          } else {
            tags = tags ? `${tags}, ${val}` : val;
          }
        }
        if (!name || (!phone && !email)) return null;
        return { name, phone, email, tags };
      })
      .filter((r): r is { name: string; phone: string; email: string; tags: string } => Boolean(r));
    setImportRows(parsed);
  };

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllFiltered = () => {
    if (
      filteredContacts.length > 0 &&
      filteredContacts.every((c) => selectedIds.includes(c.id))
    ) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredContacts.map((c) => c.id));
    }
  };

  const selectAllEligible = (channel: 'whatsapp' | 'email') => {
    const eligible = filteredContacts
      .filter((c) =>
        channel === 'whatsapp'
          ? c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone)
          : c.emailOptIn && !c.suppressedEmail && Boolean(c.email)
      )
      .map((c) => c.id);
    setSelectedIds(eligible);
    showToast(
      `Selected ${eligible.length} ${channel === 'whatsapp' ? 'WhatsApp' : 'Email'} opted-in contacts`,
      undefined,
      'info'
    );
  };

  const runBulkAction = async (
    action:
      | 'add_group'
      | 'add_tag'
      | 'whatsapp_opt_in'
      | 'whatsapp_opt_out'
      | 'email_opt_in'
      | 'email_opt_out'
      | 'unsuppress_email'
      | 'delete',
    opts?: { groupId?: number; tag?: string }
  ) => {
    if (!selectedIds.length) return;
    try {
      const res = await apiRequest<{ ok: boolean; contacts?: Contact[] }>(
        '/api/contacts/bulk-action',
        {
          method: 'POST',
          body: JSON.stringify({
            ids: selectedIds,
            action,
            groupId: opts?.groupId,
            tag: opts?.tag,
          }),
        }
      );
      if (action === 'delete') {
        setContacts((prev) => prev.filter((c) => !selectedIds.includes(c.id)));
        showToast(`Deleted ${selectedIds.length} contact(s)`, undefined, 'info');
        setSelectedIds([]);
      } else if (res.contacts) {
        const updatedMap = new Map(res.contacts.map((c) => [c.id, c]));
        setContacts((prev) => prev.map((c) => updatedMap.get(c.id) || c));
        if (inspectedContact && updatedMap.has(inspectedContact.id)) {
          setInspectedContact(updatedMap.get(inspectedContact.id)!);
        }
        showToast('Bulk update applied', `${selectedIds.length} contact(s) updated`, 'success');
      }
    } catch (err: any) {
      showToast('Bulk update failed', err.message, 'error');
    }
  };

  const downloadSampleCsv = () => {
    const csv =
      'name,phone,email,tags\nAlex Rivera,+15550192834,alex@example.com,"vip, customer"\nMaya Lin,+15550148821,maya@example.com,"newsletter"\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'connectflow_contacts_sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileParse = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isExcel = /\.(xlsx|xls)$/i.test(file.name);
    setImportSource(isExcel ? 'excel' : 'csv');
    try {
      const XLSX = await import('xlsx');
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const jsonRows: Record<string, any>[] = XLSX.utils.sheet_to_json(firstSheet, {
        defval: '',
      });

      const mapped = jsonRows.map((row) => {
        const normalized: Record<string, string> = {};
        Object.entries(row).forEach(([k, v]) => {
          normalized[k.trim().toLowerCase()] = String(v ?? '').trim();
        });
        return {
          name:
            normalized['name'] ||
            normalized['full name'] ||
            normalized['fullname'] ||
            `${normalized['first name'] || ''} ${normalized['last name'] || ''}`.trim(),
          phone: normalized['phone'] || normalized['phone number'] || normalized['mobile'] || '',
          email: normalized['email'] || normalized['email address'] || '',
          tags: normalized['tags'] || normalized['tag'] || '',
        };
      });

      setImportRows(mapped.filter((r) => r.name && (r.phone || r.email)));
    } catch {
      showToast('Parse error', 'Could not read CSV or Excel file.', 'error');
    }
  };

  const handleImportConfirm = async () => {
    if (!importRows.length) return;
    setImporting(true);
    try {
      const res = await apiRequest<{
        importedCount: number;
        skippedCount: number;
        duplicateCount?: number;
        contacts: Contact[];
      }>('/api/contacts/import', {
        method: 'POST',
        body: JSON.stringify({
          contacts: importRows,
          source: importSource,
          groupIds: importGroupIds,
          skipDuplicates,
        }),
      });
      setContacts((prev) => [...res.contacts, ...prev]);
      const dupeNote =
        res.duplicateCount && res.duplicateCount > 0
          ? `${res.duplicateCount} duplicate(s) skipped. `
          : '';
      showToast(
        `Imported ${res.importedCount} contacts`,
        `${dupeNote}Consent defaulted to opted-out until permission is verified.`,
        'success'
      );
      setImportModalOpen(false);
      setImportRows([]);
    } catch (err: any) {
      showToast('Import failed', err.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    try {
      const res = await apiRequest<{ group: ContactGroup }>('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: newGroupName.trim(),
          description: newGroupDesc.trim(),
        }),
      });
      setGroups((prev) => [...prev, res.group]);
      setNewGroupName('');
      setNewGroupDesc('');
      setGroupModalOpen(false);
      showToast('Group created', res.group.name, 'success');
    } catch (err: any) {
      showToast('Failed to create group', err.message, 'error');
    }
  };

  const handleDeleteGroup = async (g: ContactGroup) => {
    try {
      await apiRequest(`/api/groups/${g.id}`, { method: 'DELETE' });
      setGroups((prev) => prev.filter((item) => item.id !== g.id));
      if (selectedGroupId === g.id) setSelectedGroupId('all');
      showToast('Group removed', g.name, 'info');
    } catch (err: any) {
      showToast('Failed to delete group', err.message, 'error');
    }
  };

  const openSaveSegmentModal = (countOverride?: number) => {
    const count = countOverride ?? selectedIds.length;
    const parts: string[] = [];
    if (selectedTag !== 'all') parts.push(`#${selectedTag}`);
    if (consentFilter === 'whatsapp') parts.push('WA Ready');
    else if (consentFilter === 'email') parts.push('Email Ready');
    else if (consentFilter === 'both') parts.push('Omnichannel');
    if (activityFilter === 'never') parts.push('Never Contacted');
    else if (activityFilter === '7d') parts.push('Inactive 7d+');
    if (segmentRules.length > 0 && parts.length === 0) {
      parts.push(`Smart Segment (${count})`);
    }
    setSegmentName(parts.length > 0 ? parts.join(' · ') : `Segment (${count})`);
    setSegmentDesc('');
    setSegmentModalOpen(true);
  };

  const handleSaveSegmentGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!segmentName.trim() || !selectedIds.length) return;
    setSavingSegment(true);
    try {
      const res = await apiRequest<{ group: ContactGroup; assignedCount: number }>(
        '/api/groups/from-contacts',
        {
          method: 'POST',
          body: JSON.stringify({
            name: segmentName.trim(),
            description: segmentDesc.trim() || null,
            contactIds: selectedIds,
          }),
        }
      );
      await loadData();
      setSegmentModalOpen(false);
      setSelectedGroupId(res.group.id);
      showToast(
        'Segment group saved',
        `"${res.group.name}" created with ${res.assignedCount} contact(s).`,
        'success'
      );
    } catch (err: any) {
      showToast('Failed to save segment', err.message, 'error');
    } finally {
      setSavingSegment(false);
    }
  };

  const groupMap = useMemo(() => {
    const m = new Map<number, string>();
    groups.forEach((g) => m.set(g.id, g.name));
    return m;
  }, [groups]);

  const handleExportCsv = () => {
    const targetList =
      selectedIds.length > 0
        ? contacts.filter((c) => selectedIds.includes(c.id))
        : filteredContacts;

    if (!targetList.length) {
      showToast('No contacts to export', 'Add or adjust filters before exporting.', 'error');
      return;
    }

    downloadCsv(
      `connectflow_contacts_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'name',
        'phone',
        'email',
        'tags',
        'groups',
        'whatsapp_opt_in',
        'email_opt_in',
        'suppressed_email',
        'messages_sent',
        'last_contacted_at',
      ],
      targetList.map((c) => {
        const grpNames = c.groupIds
          .map((id) => groupMap.get(id))
          .filter(Boolean)
          .join('; ');
        return [
          c.name,
          c.phone || '',
          c.email || '',
          c.tags.join(', '),
          grpNames,
          c.whatsappOptIn && !c.whatsappOptOutAt ? 'yes' : 'no',
          c.emailOptIn && !c.suppressedEmail ? 'yes' : 'no',
          c.suppressedEmail ? 'yes' : 'no',
          c.messagesSent ?? 0,
          c.lastContactedAt || '',
        ];
      })
    );
    showToast('Contacts exported', `${targetList.length} contact(s) saved to CSV.`, 'success');
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500 font-mono tabular-nums">
          {filteredContacts.length} shown · {contacts.length} total
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {duplicateClusters.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPrimaryByCluster({});
                setDedupeModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap"
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>Merge Duplicates ({duplicateClusters.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setGroupModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New Group</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{selectedIds.length > 0 ? `Export (${selectedIds.length})` : 'Export CSV'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportTab('file');
              setPasteText('');
              setImportRows([]);
              setImportModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import CSV / Excel</span>
          </button>
          <button
            type="button"
            onClick={openAddContact}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-gradient-to-r from-amber-600 to-orange-500 rounded-lg hover:from-amber-700 hover:to-orange-600 transition-colors whitespace-nowrap shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      {/* Audience Channel Readiness Strip */}
      <div className="bg-white border border-slate-200/90 rounded-xl grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 overflow-hidden">
        {(
          [
            [
              'all',
              'Total Audience',
              audienceSummary.total,
              'text-amber-950',
              'border-t-amber-500',
              'from-amber-50/80',
              'bg-amber-50/90',
            ],
            [
              'whatsapp',
              'WhatsApp Ready',
              audienceSummary.waReady,
              'text-emerald-700',
              'border-t-emerald-500',
              'from-emerald-50/75',
              'bg-emerald-50/90',
            ],
            [
              'email',
              'Email Ready',
              audienceSummary.emailReady,
              'text-blue-700',
              'border-t-blue-500',
              'from-blue-50/75',
              'bg-blue-50/90',
            ],
            [
              'both',
              'Omnichannel Ready',
              audienceSummary.bothReady,
              'text-teal-800',
              'border-t-teal-500',
              'from-teal-50/75',
              'bg-teal-50/90',
            ],
            [
              'suppressed',
              'Opted-Out / Suppr.',
              audienceSummary.suppressed,
              'text-rose-600',
              'border-t-rose-500',
              'from-rose-50/75',
              'bg-rose-50/90',
            ],
          ] as const
        ).map(([key, label, count, accent, topBar, gradFrom, activeBg]) => (
          <button
            key={key}
            type="button"
            onClick={() => setConsentFilter(key)}
            className={`p-3.5 text-left border-t-[3px] ${topBar} transition-colors ${
              consentFilter === key
                ? activeBg
                : `bg-gradient-to-b ${gradFrom} to-white hover:to-slate-50/60`
            }`}
          >
            <p className="text-[11px] font-medium text-slate-600">{label}</p>
            <p className={`font-display text-xl font-semibold mt-0.5 tabular-nums ${accent}`}>
              {count.toLocaleString()}
            </p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        {/* Groups List */}
        <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-2.5 space-y-0.5">
          <p className="text-[11px] font-medium text-slate-500 px-2.5 py-1.5">Groups</p>
          <button
            type="button"
            onClick={() => setSelectedGroupId('all')}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
              selectedGroupId === 'all'
                ? 'bg-white text-slate-900 font-medium border border-slate-200'
                : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900'
            }`}
          >
            <span>All Contacts</span>
            <span className="font-mono tabular-nums text-slate-500">{contacts.length}</span>
          </button>

          {groups.map((g) => {
            const count = contacts.filter((c) => c.groupIds.includes(g.id)).length;
            return (
              <div key={g.id} className="flex items-center gap-1 group">
                <button
                  type="button"
                  onClick={() => setSelectedGroupId(g.id)}
                  className={`flex-1 flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors min-w-0 ${
                    selectedGroupId === g.id
                      ? 'bg-white text-slate-900 font-medium border border-slate-200'
                      : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900'
                  }`}
                >
                  <span className="truncate">{g.name}</span>
                  <span className="font-mono tabular-nums ml-2 text-slate-500">{count}</span>
                </button>
                {!g.isDefault && (
                  <button
                    type="button"
                    onClick={() => handleDeleteGroup(g)}
                    className="p-1 text-slate-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity"
                    aria-label={`Delete group ${g.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Main Directory */}
        <div className="lg:col-span-3 space-y-3">
          {/* Search & Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, phone, or email..."
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                aria-label="Filter by tag"
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Tags</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>

              <select
                value={activityFilter}
                onChange={(e) =>
                  setActivityFilter(e.target.value as 'all' | 'never' | '7d' | 'recent')
                }
                aria-label="Filter by outreach activity"
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Activity</option>
                <option value="never">Never Contacted</option>
                <option value="7d">Not Messaged in 7d</option>
                <option value="recent">Messaged in Last 7d</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'newest' | 'name' | 'most_sent' | 'least_recent')
                }
                aria-label="Sort contacts"
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="newest">Sort: Newest</option>
                <option value="name">Sort: Name (A–Z)</option>
                <option value="most_sent">Sort: Most Engaged</option>
                <option value="least_recent">Sort: Least Recently Contacted</option>
              </select>

              <div className="flex items-center gap-0.5 p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-md">
                {(['all', 'whatsapp', 'email', 'both', 'suppressed'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setConsentFilter(f)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      consentFilter === f
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f === 'all'
                      ? 'All'
                      : f === 'whatsapp'
                        ? 'WA Opt-In'
                        : f === 'email'
                          ? 'Email Opt-In'
                          : f === 'both'
                            ? 'Both'
                            : 'Suppressed'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  if (!segmentOpen && segmentRules.length === 0) {
                    addSegmentRule();
                  } else {
                    setSegmentOpen((prev) => !prev);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                  segmentOpen || segmentRules.length > 0
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>
                  Segment Rules{segmentRules.length > 0 ? ` (${segmentRules.length})` : ''}
                </span>
              </button>
            </div>
          </div>

          {segmentOpen && (
            <div className="bg-gradient-to-b from-amber-50/45 to-white border border-amber-200/80 rounded-lg p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900">Audience Segmenter</span>
                  <select
                    value={segmentMatchMode}
                    onChange={(e) => setSegmentMatchMode(e.target.value as 'all' | 'any')}
                    aria-label="Segment rule matching mode"
                    className="px-2 py-1 text-xs font-medium border border-slate-200 rounded bg-white text-slate-700"
                  >
                    <option value="all">Match ALL rules (AND)</option>
                    <option value="any">Match ANY rule (OR)</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={addSegmentRule}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 bg-white border border-amber-200 rounded-md hover:bg-amber-50 whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Rule</span>
                  </button>
                  {segmentRules.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSegmentRules([])}
                      className="px-2 py-1 text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
                    >
                      Clear Rules
                    </button>
                  )}
                </div>
              </div>

              {segmentRules.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Add conditions to dynamically filter contacts by tags, group membership, consent, activity, or source.
                </p>
              ) : (
                <div className="space-y-2">
                  {segmentRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-md p-2"
                    >
                      <select
                        value={rule.field}
                        onChange={(e) =>
                          updateSegmentRuleField(rule.id, e.target.value as SegmentRuleField)
                        }
                        aria-label="Segment field"
                        className="px-2 py-1 text-xs font-medium border border-slate-200 rounded bg-[#F8FAFC] text-slate-800"
                      >
                        <option value="tag">Tag</option>
                        <option value="group">Group</option>
                        <option value="consent">Channel Consent</option>
                        <option value="activity">Outreach Activity</option>
                        <option value="info">Contact Field</option>
                        <option value="source">Import Source</option>
                      </select>

                      {rule.field === 'tag' && (
                        <>
                          <select
                            value={rule.op}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) => (r.id === rule.id ? { ...r, op: e.target.value } : r))
                              )
                            }
                            aria-label="Tag operator"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                          >
                            <option value="has">has tag</option>
                            <option value="missing">does not have tag</option>
                          </select>
                          <select
                            value={rule.value}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, value: e.target.value } : r
                                )
                              )
                            }
                            aria-label="Tag value"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700 min-w-[130px]"
                          >
                            <option value="__any__">Any tag</option>
                            {allTags.map((t) => (
                              <option key={t} value={t}>
                                #{t}
                              </option>
                            ))}
                          </select>
                        </>
                      )}

                      {rule.field === 'group' && (
                        <>
                          <select
                            value={rule.op}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) => (r.id === rule.id ? { ...r, op: e.target.value } : r))
                              )
                            }
                            aria-label="Group operator"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                          >
                            <option value="in">is member of</option>
                            <option value="not_in">is not member of</option>
                          </select>
                          <select
                            value={rule.value}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, value: e.target.value } : r
                                )
                              )
                            }
                            aria-label="Group value"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700 min-w-[140px]"
                          >
                            <option value="__any__">Any group</option>
                            {groups.map((g) => (
                              <option key={g.id} value={String(g.id)}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                        </>
                      )}

                      {rule.field === 'consent' && (
                        <select
                          value={rule.value}
                          onChange={(e) =>
                            setSegmentRules((prev) =>
                              prev.map((r) =>
                                r.id === rule.id ? { ...r, value: e.target.value } : r
                              )
                            )
                          }
                          aria-label="Consent status"
                          className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                        >
                          <option value="wa_ready">WhatsApp Opted-In &amp; Reachable</option>
                          <option value="email_ready">Email Opted-In &amp; Not Suppressed</option>
                          <option value="both">Omnichannel Ready (WA + Email)</option>
                          <option value="suppressed">Suppressed or Opted-Out</option>
                        </select>
                      )}

                      {rule.field === 'activity' && (
                        <select
                          value={rule.value}
                          onChange={(e) =>
                            setSegmentRules((prev) =>
                              prev.map((r) =>
                                r.id === rule.id ? { ...r, value: e.target.value } : r
                              )
                            )
                          }
                          aria-label="Outreach activity condition"
                          className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                        >
                          <option value="never">Never contacted</option>
                          <option value="stale_7d">Not messaged in last 7 days</option>
                          <option value="recent_7d">Messaged within last 7 days</option>
                          <option value="sent_min_3">Engaged (3+ messages sent)</option>
                        </select>
                      )}

                      {rule.field === 'info' && (
                        <>
                          <select
                            value={rule.op}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) => (r.id === rule.id ? { ...r, op: e.target.value } : r))
                              )
                            }
                            aria-label="Contact field operator"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                          >
                            <option value="has">has</option>
                            <option value="missing">is missing</option>
                          </select>
                          <select
                            value={rule.value}
                            onChange={(e) =>
                              setSegmentRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? { ...r, value: e.target.value } : r
                                )
                              )
                            }
                            aria-label="Contact field type"
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                          >
                            <option value="phone">Phone number</option>
                            <option value="email">Email address</option>
                          </select>
                        </>
                      )}

                      {rule.field === 'source' && (
                        <select
                          value={rule.value}
                          onChange={(e) =>
                            setSegmentRules((prev) =>
                              prev.map((r) =>
                                r.id === rule.id ? { ...r, value: e.target.value } : r
                              )
                            )
                          }
                          aria-label="Import source value"
                          className="px-2 py-1 text-xs border border-slate-200 rounded bg-white text-slate-700"
                        >
                          <option value="manual">Added manually</option>
                          <option value="csv">Imported via CSV</option>
                          <option value="excel">Imported via Excel</option>
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setSegmentRules((prev) => prev.filter((r) => r.id !== rule.id))
                        }
                        className="ml-auto p-1 text-slate-400 hover:text-rose-600"
                        aria-label="Remove rule"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-amber-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-slate-600 tabular-nums">
                  {filteredContacts.length} matched contact(s)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={filteredContacts.length === 0}
                    onClick={() => setSelectedIds(filteredContacts.map((c) => c.id))}
                    className="px-2.5 py-1 font-semibold text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                  >
                    Select Matched ({filteredContacts.length})
                  </button>
                  <button
                    type="button"
                    disabled={filteredContacts.length === 0}
                    onClick={() => {
                      const matchedIds = filteredContacts.map((c) => c.id);
                      setSelectedIds(matchedIds);
                      openSaveSegmentModal(matchedIds.length);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-amber-800 bg-white border border-amber-200 rounded hover:bg-amber-50 disabled:opacity-40 whitespace-nowrap"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Save as Group</span>
                  </button>
                  <button
                    type="button"
                    disabled={filteredContacts.length === 0}
                    onClick={() =>
                      navigate(`/whatsapp?contactIds=${filteredContacts.map((c) => c.id).join(',')}`)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Send WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    disabled={filteredContacts.length === 0}
                    onClick={() =>
                      navigate(`/email?contactIds=${filteredContacts.map((c) => c.id).join(',')}`)
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Send Email</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Selection & Bulk Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs">
            <div className="flex items-center gap-3 text-slate-600">
              <button
                type="button"
                onClick={selectAllFiltered}
                className="font-semibold text-blue-600 hover:text-blue-700"
              >
                {filteredContacts.length > 0 &&
                filteredContacts.every((c) => selectedIds.includes(c.id))
                  ? 'Clear selection'
                  : 'Select all shown'}
              </button>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <button
                type="button"
                onClick={() => selectAllEligible('whatsapp')}
                className="font-semibold text-emerald-700 hover:text-emerald-800"
              >
                Select WA eligible
              </button>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <button
                type="button"
                onClick={() => selectAllEligible('email')}
                className="font-semibold text-blue-600 hover:text-blue-700"
              >
                Select Email eligible
              </button>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 bg-[#F8FAFC] border border-slate-200 rounded-lg px-3 py-1.5">
                <span className="font-mono font-semibold text-slate-800 tabular-nums">
                  {selectedIds.length} selected
                </span>
                <select
                  value={bulkGroupId}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val) {
                      void runBulkAction('add_group', { groupId: Number(val) });
                      setBulkGroupId('');
                    }
                  }}
                  className="text-xs border border-slate-200 rounded px-2 py-1 bg-white text-slate-700"
                >
                  <option value="">Add to group...</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <div className="inline-flex items-center border border-slate-200 rounded bg-white overflow-hidden">
                  <Tag className="w-3 h-3 text-slate-400 ml-2 shrink-0" />
                  <input
                    type="text"
                    value={bulkTagInput}
                    onChange={(e) => setBulkTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && bulkTagInput.trim()) {
                        e.preventDefault();
                        void runBulkAction('add_tag', { tag: bulkTagInput.trim() });
                        setBulkTagInput('');
                      }
                    }}
                    placeholder="Add tag..."
                    className="w-24 px-1.5 py-1 text-xs bg-transparent focus:outline-none text-slate-700"
                  />
                  {bulkTagInput.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        void runBulkAction('add_tag', { tag: bulkTagInput.trim() });
                        setBulkTagInput('');
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 border-l border-slate-200"
                    >
                      Apply
                    </button>
                  )}
                </div>
                <select
                  value=""
                  onChange={(e) => {
                    const val = e.target.value as
                      | 'whatsapp_opt_in'
                      | 'whatsapp_opt_out'
                      | 'email_opt_in'
                      | 'email_opt_out'
                      | 'unsuppress_email'
                      | '';
                    if (val) void runBulkAction(val);
                  }}
                  aria-label="Bulk consent action"
                  className="text-xs border border-slate-200 rounded px-2 py-1 bg-white text-slate-700"
                >
                  <option value="">Consent...</option>
                  <option value="whatsapp_opt_in">Enable WhatsApp Opt-In</option>
                  <option value="whatsapp_opt_out">Disable WhatsApp Opt-In</option>
                  <option value="email_opt_in">Enable Email Opt-In</option>
                  <option value="email_opt_out">Disable Email Opt-In</option>
                  <option value="unsuppress_email">Clear Email Suppression</option>
                </select>
                <button
                  type="button"
                  onClick={() => openSaveSegmentModal()}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Save Group</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/whatsapp?contactIds=${selectedIds.join(',')}`)}
                  className="px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>WhatsApp</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/email?contactIds=${selectedIds.join(',')}`)}
                  className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email</span>
                </button>
                <button
                  type="button"
                  onClick={() => runBulkAction('delete')}
                  className="px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </div>

          {/* Contacts Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading contacts...</div>
            ) : filteredContacts.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <p className="text-sm font-semibold text-slate-900">No contacts match your filters</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Add a contact manually or import a CSV / Excel file to begin building your audience.
                </p>
                <button
                  type="button"
                  onClick={openAddContact}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Contact</span>
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#F8FAFC] text-xs font-medium text-slate-500">
                      <th className="py-3 pl-4 pr-2 w-10">
                        <button
                          type="button"
                          onClick={selectAllFiltered}
                          className="text-slate-400 hover:text-slate-700"
                          aria-label="Toggle select all"
                        >
                          {filteredContacts.every((c) => selectedIds.includes(c.id)) ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </th>
                      <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Groups &amp; Tags</th>
                      <th className="py-3 px-4">WhatsApp</th>
                      <th className="py-3 px-4">Email</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredContacts.map((c) => {
                      const isSelected = selectedIds.includes(c.id);
                      const groupNames = c.groupIds
                        .map((id) => groupMap.get(id))
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setInspectedContact(c)}
                          className={`hover:bg-slate-50/80 transition-colors cursor-pointer ${
                            isSelected ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <td
                            className="py-3.5 pl-4 pr-2"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleSelect(c.id);
                            }}
                          >
                            <button
                              type="button"
                              className="text-slate-400 hover:text-slate-700"
                              aria-label={`Select ${c.name}`}
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-blue-600" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                          <td className="py-3.5 px-4">
                            <p className="font-medium text-slate-900">{c.name}</p>
                            <p className="text-xs text-slate-500 font-mono">
                              {[c.phone, c.email].filter(Boolean).join(' · ')}
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                              {(c.messagesSent ?? 0) > 0
                                ? `${c.messagesSent} sent · Last ${new Date(c.lastContactedAt!).toLocaleDateString()}`
                                : 'Never contacted'}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-600">
                            <p className="truncate max-w-[180px]">{groupNames || 'Unassigned'}</p>
                            {c.tags.length > 0 && (
                              <p className="text-slate-400 truncate max-w-[180px]">
                                {c.tags.join(' · ')}
                              </p>
                            )}
                          </td>
                          <td
                            className="py-3.5 px-4"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (c.phone) void toggleConsent(c, 'whatsapp');
                            }}
                          >
                            <button
                              type="button"
                              disabled={!c.phone}
                              className={`text-xs font-medium ${
                                !c.phone
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : c.whatsappOptIn && !c.whatsappOptOutAt
                                    ? 'text-emerald-700 hover:text-emerald-800'
                                    : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {!c.phone
                                ? 'No phone'
                                : c.whatsappOptIn && !c.whatsappOptOutAt
                                  ? 'Opted-In'
                                  : 'Opted-Out'}
                            </button>
                          </td>
                          <td
                            className="py-3.5 px-4"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (c.email) void toggleConsent(c, 'email');
                            }}
                          >
                            <button
                              type="button"
                              disabled={!c.email}
                              className={`text-xs font-medium ${
                                !c.email
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : c.suppressedEmail
                                    ? 'text-red-600'
                                    : c.emailOptIn
                                      ? 'text-blue-600 hover:text-blue-700'
                                      : 'text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {!c.email
                                ? 'No email'
                                : c.suppressedEmail
                                  ? 'Unsubscribed'
                                  : c.emailOptIn
                                    ? 'Opted-In'
                                    : 'Opted-Out'}
                            </button>
                          </td>
                          <td
                            className="py-3.5 px-4 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditContact(c)}
                                className="p-1.5 text-slate-400 hover:text-blue-600 rounded-md transition-colors"
                                aria-label={`Edit ${c.name}`}
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteContact(c)}
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded-md transition-colors"
                                aria-label={`Delete ${c.name}`}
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
        </div>
      </div>

      {/* Slide-Over Contact Inspector Drawer */}
      {inspectedContact && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/30"
          onClick={() => setInspectedContact(null)}
        >
          <div
            className="w-full max-w-md bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center font-display font-bold text-sm">
                  {inspectedContact.name
                    .split(' ')
                    .map((s) => s[0])
                    .join('')
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    {inspectedContact.name}
                  </h3>
                  <p className="text-xs text-slate-500 capitalize">
                    Added via {inspectedContact.source} ·{' '}
                    {new Date(inspectedContact.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedContact(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 flex-1 overflow-y-auto space-y-6">
              <div className="space-y-3 text-sm">
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500">Phone</span>
                  <span className="font-mono text-xs text-slate-900">
                    {inspectedContact.phone || '—'}
                  </span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500">Email</span>
                  <span className="text-xs text-slate-900">{inspectedContact.email || '—'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500">Groups</span>
                  <span className="text-xs text-slate-900 text-right">
                    {inspectedContact.groupIds
                      .map((id) => groupMap.get(id))
                      .filter(Boolean)
                      .join(', ') || 'Unassigned'}
                  </span>
                </div>
                <div className="flex justify-between items-start gap-3 py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500 pt-0.5">Tags</span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {inspectedContact.tags.length > 0 ? (
                      inspectedContact.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-[#F8FAFC] border border-slate-200 rounded text-slate-700"
                        >
                          <span>#{tag}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveTag(inspectedContact, tag)}
                            aria-label={`Remove tag ${tag}`}
                            className="text-slate-400 hover:text-red-600"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-500">None</span>
                    )}
                  </div>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500">Messages Sent</span>
                  <span className="font-mono text-xs text-slate-900 tabular-nums">
                    {inspectedContact.messagesSent ?? 0}
                  </span>
                </div>
                <div className="flex justify-between py-2 border-b border-slate-100">
                  <span className="text-xs text-slate-500">Last Contacted</span>
                  <span className="font-mono text-xs text-slate-700 tabular-nums">
                    {inspectedContact.lastContactedAt
                      ? new Date(inspectedContact.lastContactedAt).toLocaleString()
                      : 'Never contacted'}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold text-slate-500">Channel Consent Controls</p>

                <div className="p-4 border border-slate-200 rounded-xl flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900">WhatsApp Business</p>
                    <p className="text-xs text-slate-500">
                      {inspectedContact.whatsappOptOutAt
                        ? `Opted out ${new Date(inspectedContact.whatsappOptOutAt).toLocaleDateString()}`
                        : inspectedContact.whatsappOptIn
                          ? 'Active opt-in permission'
                          : 'Not opted in'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!inspectedContact.phone}
                    onClick={() => toggleConsent(inspectedContact, 'whatsapp')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      inspectedContact.whatsappOptIn && !inspectedContact.whatsappOptOutAt
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {inspectedContact.whatsappOptIn && !inspectedContact.whatsappOptOutAt
                      ? 'Opted-In'
                      : 'Opted-Out'}
                  </button>
                </div>

                <div className="p-4 border border-slate-200 rounded-xl flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-900">Email Marketing</p>
                    <p className="text-xs text-slate-500">
                      {inspectedContact.suppressedEmail
                        ? `Suppressed${
                            inspectedContact.emailUnsubscribedAt
                              ? ` (${new Date(inspectedContact.emailUnsubscribedAt).toLocaleDateString()})`
                              : ''
                          }`
                        : inspectedContact.emailOptIn
                          ? 'Active opt-in permission'
                          : 'Not opted in'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!inspectedContact.email}
                    onClick={() => toggleConsent(inspectedContact, 'email')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                      inspectedContact.emailOptIn && !inspectedContact.suppressedEmail
                        ? 'bg-blue-50 border-blue-200 text-blue-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    {inspectedContact.suppressedEmail
                      ? 'Unsubscribed'
                      : inspectedContact.emailOptIn
                        ? 'Opted-In'
                        : 'Opted-Out'}
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <p className="text-xs font-semibold text-slate-500">Direct Outreach</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={!inspectedContact.whatsappOptIn || !inspectedContact.phone}
                    onClick={() => navigate(`/whatsapp?contactId=${inspectedContact.id}`)}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>
                  <button
                    type="button"
                    disabled={!inspectedContact.emailOptIn || inspectedContact.suppressedEmail || !inspectedContact.email}
                    onClick={() => navigate(`/email?contactId=${inspectedContact.id}`)}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Send Email</span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-500">Campaign Outreach History</p>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {contactHistory.length} event(s)
                  </span>
                </div>
                {historyLoading ? (
                  <p className="text-xs text-slate-400 py-3">Loading outreach log...</p>
                ) : contactHistory.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3">
                    No WhatsApp or Email campaigns dispatched to this contact yet.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {contactHistory.map((item) => (
                      <div key={item.id} className="p-3 space-y-1 hover:bg-[#F8FAFC] transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            {item.campaignName}
                          </span>
                          <span
                            className={`text-[11px] font-semibold capitalize shrink-0 ${
                              item.status === 'delivered' || item.status === 'read' || item.status === 'sent'
                                ? 'text-emerald-700'
                                : item.status === 'failed' || item.status === 'bounced'
                                  ? 'text-red-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
                          <span
                            className={
                              item.channel === 'whatsapp' ? 'text-emerald-700' : 'text-blue-600'
                            }
                          >
                            {item.channel === 'whatsapp' ? 'WhatsApp' : 'Email'} · {item.executionMode}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            {new Date(item.updatedAt).toLocaleDateString()}
                          </span>
                        </div>
                        {item.errorMessage && (
                          <p className="text-[11px] text-red-600 font-mono truncate">
                            {item.errorMessage}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between bg-[#F8FAFC]">
              <button
                type="button"
                onClick={() => {
                  const target = inspectedContact;
                  setInspectedContact(null);
                  openEditContact(target);
                }}
                className="text-xs font-semibold text-slate-700 hover:text-slate-900"
              >
                Edit Contact Details
              </button>
              <button
                type="button"
                onClick={() => handleDeleteContact(inspectedContact)}
                className="text-xs font-semibold text-red-600 hover:text-red-700"
              >
                Delete Contact
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Contact Modal */}
      {contactModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                {editingContact ? 'Edit Contact' : 'Add Contact'}
              </h3>
              <button
                type="button"
                onClick={() => setContactModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveContact} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone Number (E.164)
                  </label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="+15550192834"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={formEmail}
                    onChange={(e) => setFormEmail(e.target.value)}
                    placeholder="alex@company.com"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={formTags}
                  onChange={(e) => setFormTags(e.target.value)}
                  placeholder="vip, onboarding, newsletter"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Contact Groups
                </label>
                <div className="flex flex-wrap gap-2">
                  {groups.map((g) => {
                    const active = formGroupIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() =>
                          setFormGroupIds((prev) =>
                            active ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                          )
                        }
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          active
                            ? 'bg-blue-50 border-blue-200 text-blue-700'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">
                  Separate Marketing Consent
                </p>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formWaOptIn}
                    onChange={(e) => setFormWaOptIn(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Opted-in for WhatsApp Business messages</span>
                </label>
                <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formEmailOptIn}
                    onChange={(e) => setFormEmailOptIn(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Opted-in for Email marketing campaigns</span>
                </label>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setContactModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import CSV / Excel Modal */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Import Contacts (CSV or Excel)
              </h3>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-800 leading-relaxed">
                  Imported contacts are never automatically treated as opted-in. Both WhatsApp and Email consent default to Opted-Out until explicit permission is recorded.
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex p-0.5 bg-[#F8FAFC] border border-slate-200 rounded-md text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setImportTab('file');
                      setImportRows([]);
                    }}
                    className={`px-3 py-1 rounded transition-colors ${
                      importTab === 'file' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Upload File
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportTab('paste');
                      handleParsePastedRows(pasteText);
                    }}
                    className={`px-3 py-1 rounded transition-colors ${
                      importTab === 'paste' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Quick Paste
                  </button>
                </div>

                <button
                  type="button"
                  onClick={downloadSampleCsv}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download sample CSV</span>
                </button>
              </div>

              {importTab === 'file' ? (
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={handleFileParse}
                  className="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-200 file:text-xs file:font-medium file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
                />
              ) : (
                <div className="space-y-1.5">
                  <textarea
                    rows={4}
                    value={pasteText}
                    onChange={(e) => handleParsePastedRows(e.target.value)}
                    placeholder={`Alex Rivera, +15550192834, alex@company.com, vip\nMaya Lin, +15550148821, maya@company.com, newsletter`}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <p className="text-[11px] text-slate-500">
                    Paste rows separated by commas, tabs, or semicolons: Name, Phone/Email, Tags
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Assign Imported Contacts to Groups
                </label>
                <div className="flex flex-wrap gap-2">
                  {groups.map((g) => {
                    const active = importGroupIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() =>
                          setImportGroupIds((prev) =>
                            active ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                          )
                        }
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                          active
                            ? 'bg-blue-50 border-blue-200 text-blue-700'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {importRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Skip existing duplicates (recommended)</span>
                    </label>
                    {importDuplicateCount > 0 && (
                      <span className="font-mono text-amber-700 tabular-nums">
                        {importDuplicateCount} duplicate(s) detected
                      </span>
                    )}
                  </div>
                  <div className="border border-slate-200 rounded-lg max-h-48 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2 px-3">Name</th>
                          <th className="py-2 px-3">Phone</th>
                          <th className="py-2 px-3">Email</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {importRows.slice(0, 8).map((r, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-3 font-medium text-slate-800">{r.name}</td>
                            <td className="py-2 px-3 font-mono text-slate-600">{r.phone || '—'}</td>
                            <td className="py-2 px-3 text-slate-600">{r.email || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {importRows.length > 8 && (
                      <p className="text-[11px] text-slate-500 px-3 py-2 border-t border-slate-100">
                        +{importRows.length - 8} more valid rows ready to import
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!importRows.length || importing}
                  onClick={handleImportConfirm}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60"
                >
                  {importing
                    ? 'Importing...'
                    : `Import ${
                        skipDuplicates
                          ? Math.max(0, importRows.length - importDuplicateCount)
                          : importRows.length
                      } Contacts`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Group Modal */}
      {groupModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Create Custom Contact Group
              </h3>
              <button
                type="button"
                onClick={() => setGroupModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateGroup} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Group Name *
                </label>
                <input
                  type="text"
                  required
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. VIP Clients"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="Optional description"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setGroupModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
                >
                  Create Group
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Duplicate Contact Resolver Modal */}
      {dedupeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Duplicate Contacts Resolver
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Merging combines tags, groups, missing fields, and historical outreach records into the primary contact.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDedupeModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {duplicateClusters.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-8">
                  All duplicate contacts have been resolved.
                </p>
              ) : (
                duplicateClusters.map((cluster, idx) => {
                  const selectedPrimaryId = primaryByCluster[idx] || cluster.contacts[0].id;
                  return (
                    <div
                      key={idx}
                      className="border border-slate-200 rounded-lg overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-slate-200 flex items-center justify-between gap-2">
                        <p className="text-xs font-mono text-slate-700 truncate">
                          Match: {cluster.reason} · {cluster.contacts.length} records
                        </p>
                        <button
                          type="button"
                          disabled={mergingClusterIdx === idx}
                          onClick={() => handleMergeCluster(idx)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                        >
                          <GitMerge className="w-3.5 h-3.5" />
                          <span>{mergingClusterIdx === idx ? 'Merging...' : 'Merge Cluster'}</span>
                        </button>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {cluster.contacts.map((c) => (
                          <label
                            key={c.id}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="radio"
                                name={`cluster-${idx}`}
                                checked={selectedPrimaryId === c.id}
                                onChange={() =>
                                  setPrimaryByCluster((prev) => ({ ...prev, [idx]: c.id }))
                                }
                                className="text-blue-600"
                              />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {c.name}{' '}
                                  {selectedPrimaryId === c.id && (
                                    <span className="text-[11px] font-mono text-blue-600 font-normal">
                                      (Primary)
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500 truncate">
                                  {[c.phone, c.email].filter(Boolean).join(' · ')}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                              {c.messagesSent ?? 0} sent · {c.tags.length} tags
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Save Selection as Reusable Segment Group Modal */}
      {segmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Save Selection as Group
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  {selectedIds.length} contact(s) will be assigned to this reusable segment
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSegmentModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSegmentGroup} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Segment Group Name *
                </label>
                <input
                  type="text"
                  required
                  value={segmentName}
                  onChange={(e) => setSegmentName(e.target.value)}
                  placeholder="e.g. Inactive VIP Leads"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={segmentDesc}
                  onChange={(e) => setSegmentDesc(e.target.value)}
                  placeholder="Optional audience notes"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSegmentModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSegment}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingSegment ? 'Saving...' : 'Save Segment Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
