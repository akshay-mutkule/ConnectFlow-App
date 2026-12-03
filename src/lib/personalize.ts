export interface PersonalizeContact {
  name: string;
  phone?: string | null;
  email?: string | null;
}

const TOKEN_REGEX = /\{\{\s*(name|first_name|phone|email)(?:\s*\|\s*([^}]+))?\s*\}\}/gi;

export function personalizeText(
  template: string,
  contact: PersonalizeContact,
  defaults?: { name?: string; firstName?: string; phone?: string; email?: string }
): string {
  const fullName = (contact.name || '').trim();
  const firstName = fullName.split(/\s+/)[0] || '';
  const phone = (contact.phone || '').trim();
  const email = (contact.email || '').trim();

  return template.replace(TOKEN_REGEX, (_match, rawKey: string, rawFallback?: string) => {
    const key = rawKey.toLowerCase();
    const fallback = rawFallback ? rawFallback.trim() : '';

    if (key === 'first_name') {
      return firstName || fallback || defaults?.firstName || 'there';
    }
    if (key === 'name') {
      return fullName || fallback || defaults?.name || 'Friend';
    }
    if (key === 'phone') {
      return phone || fallback || defaults?.phone || '';
    }
    if (key === 'email') {
      return email || fallback || defaults?.email || '';
    }
    return fallback;
  });
}

export interface MetaTemplateParamItem {
  position: number;
  rawToken: string;
  key: 'name' | 'first_name' | 'phone' | 'email';
  value: string;
}

export function extractOrderedMetaTemplateParams(
  templateBody: string,
  contact: PersonalizeContact,
  defaults?: { name?: string; firstName?: string; phone?: string; email?: string }
): MetaTemplateParamItem[] {
  const fullName = (contact.name || '').trim();
  const firstName = fullName.split(/\s+/)[0] || '';
  const phone = (contact.phone || '').trim();
  const email = (contact.email || '').trim();

  const items: MetaTemplateParamItem[] = [];
  const regex = new RegExp(TOKEN_REGEX.source, 'gi');
  let match: RegExpExecArray | null;
  let position = 1;

  while ((match = regex.exec(templateBody)) !== null) {
    const key = match[1].toLowerCase() as 'name' | 'first_name' | 'phone' | 'email';
    const fallback = match[2] ? match[2].trim() : '';
    let value = fallback;
    if (key === 'first_name') {
      value = firstName || fallback || defaults?.firstName || 'there';
    } else if (key === 'name') {
      value = fullName || fallback || defaults?.name || 'Friend';
    } else if (key === 'phone') {
      value = phone || fallback || defaults?.phone || '';
    } else if (key === 'email') {
      value = email || fallback || defaults?.email || '';
    }
    items.push({
      position: position++,
      rawToken: match[0],
      key,
      value,
    });
  }

  return items;
}

export function countMissingVariableContacts(
  template: string,
  contacts: PersonalizeContact[]
): number {
  const tokens: Array<{ key: string; hasFallback: boolean }> = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_REGEX.source, 'gi');
  while ((match = regex.exec(template)) !== null) {
    tokens.push({
      key: match[1].toLowerCase(),
      hasFallback: Boolean(match[2] && match[2].trim()),
    });
  }
  if (tokens.length === 0) return 0;

  return contacts.filter((c) =>
    tokens.some((t) => {
      if (t.hasFallback) return false;
      if (t.key === 'name' || t.key === 'first_name') return !c.name.trim();
      if (t.key === 'phone') return !(c.phone || '').trim();
      if (t.key === 'email') return !(c.email || '').trim();
      return false;
    })
  ).length;
}

const KNOWN_KEYS = new Set(['name', 'first_name', 'phone', 'email']);

export function analyzePersonalization(
  template: string,
  contacts: PersonalizeContact[]
): {
  tokens: string[];
  unknownTokens: string[];
  missingCount: number;
} {
  const allTokenMatches = template.match(/\{\{\s*([^}|]+?)(?:\s*\|[^}]*)?\s*\}\}/g) || [];
  const tokens = Array.from(new Set(allTokenMatches));
  const unknownSet = new Set<string>();

  for (const raw of tokens) {
    const inner = raw.replace(/^\{\{\s*|\s*\}\}$/g, '').split('|')[0].trim().toLowerCase();
    if (inner && !KNOWN_KEYS.has(inner)) {
      unknownSet.add(raw);
    }
  }

  return {
    tokens,
    unknownTokens: Array.from(unknownSet),
    missingCount: countMissingVariableContacts(template, contacts),
  };
}

export function analyzeEmailContent(
  subject: string,
  htmlBody: string
): {
  subjectLength: number;
  subjectHint: string | null;
  linkCount: number;
  insecureLinks: number;
  textChars: number;
} {
  const cleanSubject = subject.trim();
  const subjectLength = cleanSubject.length;
  let subjectHint: string | null = null;
  if (subjectLength > 0 && subjectLength < 15) {
    subjectHint = 'Subject is short (<15 chars)';
  } else if (subjectLength > 75) {
    subjectHint = 'Long subject (>75 chars) may truncate on mobile';
  } else if (/[!]{2,}|FREE|URGENT|ACT NOW/i.test(cleanSubject)) {
    subjectHint = 'Avoid all-caps triggers or repeated "!" in subject';
  }

  const hrefMatches = htmlBody.match(/href\s*=\s*["']([^"']+)["']/gi) || [];
  const insecureLinks = hrefMatches.filter((m) => /["']http:\/\//i.test(m)).length;
  const plainText = htmlBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  return {
    subjectLength,
    subjectHint,
    linkCount: hrefMatches.length,
    insecureLinks,
    textChars: plainText.length,
  };
}
