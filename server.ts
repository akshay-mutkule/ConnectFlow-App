import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import nodemailer from 'nodemailer';
import { eq, desc, and, inArray, gte } from 'drizzle-orm';
import { db, pool } from './src/db/index.ts';
import {
  users,
  integrations,
  contactGroups,
  contacts,
  templates,
  campaigns,
  campaignRecipients,
  auditLogs,
} from './src/db/schema.ts';
import { getOrCreateUser } from './src/db/users.ts';
import { requireAuth } from './src/middleware/auth.ts';
import type { AuthRequest } from './src/middleware/auth.ts';
import {
  executeCampaignById,
  markContactUnsubscribed,
  normalizePhoneE164,
  personalizeMessage,
  processAllDueScheduledCampaigns,
  processDueScheduledCampaigns,
  sendEmailMessage,
  sendWhatsAppMessage,
} from './src/services/messaging.ts';
import { extractOrderedMetaTemplateParams } from './src/lib/personalize.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(
  express.json({
    limit: '5mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

function isSafeExternalSmtpHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase();
  if (!host || host.length > 253) return false;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return false;
  }
  return /^[a-z0-9.-]+$/.test(host);
}

function parsePositiveId(raw: unknown): number | null {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function getAppBaseUrl(req: express.Request): string {
  if (process.env.APP_URL) return process.env.APP_URL;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

async function resolveDbUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = req.user!.email || `${uid}@connectflow.local`;
  const name = (req.user!.name as string | undefined) || undefined;
  return getOrCreateUser(uid, email, name);
}

async function getTodaySentCount(userId: number): Promise<number> {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todaysCampaigns = await db
    .select({ sentCount: campaigns.sentCount })
    .from(campaigns)
    .where(and(eq(campaigns.userId, userId), gte(campaigns.createdAt, startOfToday)));
  return todaysCampaigns.reduce((acc, c) => acc + c.sentCount, 0);
}

async function filterByChannelCooldown(
  userId: number,
  channel: 'whatsapp' | 'email',
  eligibleContacts: (typeof contacts.$inferSelect)[],
  rawDays: unknown
): Promise<{
  allowedContacts: (typeof contacts.$inferSelect)[];
  skippedCooldownCount: number;
  cooldownDays: number;
}> {
  const parsed = Number(rawDays);
  const cooldownDays =
    Number.isFinite(parsed) && parsed > 0 ? Math.min(90, Math.floor(parsed)) : 0;
  if (!cooldownDays || eligibleContacts.length === 0) {
    return { allowedContacts: eligibleContacts, skippedCooldownCount: 0, cooldownDays: 0 };
  }

  const cutoff = new Date(Date.now() - cooldownDays * 24 * 60 * 60 * 1000);
  const recentRows = await db
    .select({
      contactId: campaignRecipients.contactId,
      status: campaignRecipients.status,
    })
    .from(campaignRecipients)
    .innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
    .where(
      and(
        eq(campaigns.userId, userId),
        eq(campaigns.channel, channel),
        gte(campaignRecipients.updatedAt, cutoff)
      )
    );

  const recentSet = new Set(
    recentRows
      .filter((r) => r.contactId && r.status !== 'queued')
      .map((r) => r.contactId as number)
  );

  const allowedContacts = eligibleContacts.filter((c) => !recentSet.has(c.id));
  return {
    allowedContacts,
    skippedCooldownCount: eligibleContacts.length - allowedContacts.length,
    cooldownDays,
  };
}

function sanitizeIntegration(row: typeof integrations.$inferSelect | undefined) {
  if (!row) {
    return {
      whatsappConnected: false,
      whatsappMode: 'demo',
      whatsappBusinessAccountId: '',
      whatsappPhoneNumberId: '',
      whatsappDisplayPhone: '',
      hasWhatsappToken: false,
      emailConnected: false,
      emailMode: 'demo',
      emailProvider: 'gmail_smtp',
      emailFromAddress: '',
      emailFromName: '',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpUser: '',
      hasSmtpPass: false,
      hasEmailApiKey: false,
    };
  }
  return {
    whatsappConnected: row.whatsappConnected,
    whatsappMode: row.whatsappMode,
    whatsappBusinessAccountId: row.whatsappBusinessAccountId || '',
    whatsappPhoneNumberId: row.whatsappPhoneNumberId || '',
    whatsappDisplayPhone: row.whatsappDisplayPhone || '',
    hasWhatsappToken: Boolean(row.whatsappAccessToken),
    emailConnected: row.emailConnected,
    emailMode: row.emailMode,
    emailProvider: row.emailProvider,
    emailFromAddress: row.emailFromAddress || '',
    emailFromName: row.emailFromName || '',
    smtpHost: row.smtpHost || 'smtp.gmail.com',
    smtpPort: row.smtpPort || 465,
    smtpUser: row.smtpUser || '',
    hasSmtpPass: Boolean(row.smtpPass),
    hasEmailApiKey: Boolean(row.emailApiKey),
  };
}

// Health check (verifies Cloud SQL connectivity for production readiness probes)
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      database: 'connected',
      uptimeSeconds: Math.round(process.uptime()),
    });
  } catch (error) {
    console.error('Health check database failure:', error);
    res.status(503).json({ status: 'degraded', database: 'unavailable' });
  }
});

// Public One-Click Unsubscribe Endpoint
app.get('/api/unsubscribe', async (req, res) => {
  const contactId = Number(req.query.cid);
  const userId = Number(req.query.u);
  if (!contactId || !userId) {
    return res.status(400).send('Invalid unsubscribe link.');
  }
  await markContactUnsubscribed(contactId, userId, 'email');
  await db.insert(auditLogs).values({
    userId,
    action: 'contact_unsubscribed',
    channel: 'email',
    details: `Contact #${contactId} unsubscribed via email footer link.`,
  });
  res.send(`<!doctype html><html><head><title>Unsubscribed — ConnectFlow</title></head><body style="font-family:sans-serif;max-width:480px;margin:80px auto;padding:24px;color:#1e293b;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin-top:0;">You have been unsubscribed</h2><p style="color:#475569;line-height:1.6;">Your email address has been removed from future marketing campaigns and added to our suppression list.</p></body></html>`);
});

// Public WhatsApp Business Cloud API Webhook
app.get('/api/webhooks/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || 'connectflow_verify_token';
  if (mode === 'subscribe' && token === expectedToken) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post('/api/webhooks/whatsapp', async (req: any, res) => {
  try {
    const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
    if (appSecret) {
      const sigHeader = String(req.headers['x-hub-signature-256'] || '');
      const rawBuf: Buffer = Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.from(JSON.stringify(req.body || {}));
      const expectedSig =
        'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBuf).digest('hex');
      const sigBuf = Buffer.from(sigHeader, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return res.status(401).json({ error: 'Invalid webhook signature' });
      }
    }

    const entries = req.body?.entry || [];
    for (const entry of entries) {
      const changes = entry?.changes || [];
      for (const change of changes) {
        const value = change?.value || {};
        const statuses = value?.statuses || [];
        for (const st of statuses) {
          const msgId = st.id;
          const nextState = st.status; // 'sent' | 'delivered' | 'read' | 'failed'
          if (!msgId || !nextState) continue;
          const [rec] = await db
            .select()
            .from(campaignRecipients)
            .where(eq(campaignRecipients.providerMessageId, msgId))
            .limit(1);

          if (rec) {
            await db
              .update(campaignRecipients)
              .set({
                status: nextState,
                errorMessage: st.errors?.[0]?.title || rec.errorMessage,
                updatedAt: new Date(),
              })
              .where(eq(campaignRecipients.id, rec.id));

            // Recompute campaign aggregates
            const allRecs = await db
              .select()
              .from(campaignRecipients)
              .where(eq(campaignRecipients.campaignId, rec.campaignId));

            const deliveredCount = allRecs.filter((r) => r.status === 'delivered' || r.status === 'read').length;
            const readCount = allRecs.filter((r) => r.status === 'read').length;
            const failedCount = allRecs.filter((r) => r.status === 'failed').length;
            await db
              .update(campaigns)
              .set({ deliveredCount, readCount, failedCount })
              .where(eq(campaigns.id, rec.campaignId));
          }
        }

        // Handle incoming STOP opt-out message
        const incoming = value?.messages || [];
        for (const msg of incoming) {
          const textBody = String(msg?.text?.body || '').trim().toUpperCase();
          if (textBody === 'STOP' || textBody === 'UNSUBSCRIBE') {
            const fromPhone = normalizePhoneE164(String(msg.from || ''));
            if (fromPhone) {
              await db
                .update(contacts)
                .set({ whatsappOptIn: false, whatsappOptOutAt: new Date() })
                .where(eq(contacts.phone, fromPhone));
            }
          }
        }
      }
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('WhatsApp webhook error:', err);
    res.sendStatus(500);
  }
});

// Public Email Delivery & Bounce Webhook (Resend / SMTP Relay Events)
app.post('/api/webhooks/email', async (req, res) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];
    for (const evt of events) {
      const rawType = String(evt?.type || evt?.event || evt?.status || '').toLowerCase();
      const data = evt?.data || evt;
      const msgId = String(data?.email_id || data?.messageId || data?.id || '').trim();
      if (!msgId) continue;

      let nextStatus: 'delivered' | 'bounced' | 'failed' | null = null;
      if (rawType.includes('delivered')) nextStatus = 'delivered';
      else if (rawType.includes('bounced') || rawType.includes('complained') || rawType.includes('complaint')) {
        nextStatus = 'bounced';
      } else if (rawType.includes('failed')) {
        nextStatus = 'failed';
      }
      if (!nextStatus) continue;

      const [rec] = await db
        .select()
        .from(campaignRecipients)
        .where(eq(campaignRecipients.providerMessageId, msgId))
        .limit(1);

      if (!rec) continue;

      const errorReason =
        data?.bounce?.message ||
        data?.error ||
        (nextStatus === 'bounced' ? `Email ${rawType || 'bounced'}` : null);

      await db
        .update(campaignRecipients)
        .set({
          status: nextStatus,
          errorMessage: errorReason || rec.errorMessage,
          updatedAt: new Date(),
        })
        .where(eq(campaignRecipients.id, rec.id));

      if (nextStatus === 'bounced' && rec.contactId) {
        const [camp] = await db
          .select({ userId: campaigns.userId })
          .from(campaigns)
          .where(eq(campaigns.id, rec.campaignId))
          .limit(1);
        if (camp) {
          await markContactUnsubscribed(rec.contactId, camp.userId, 'email');
          await db.insert(auditLogs).values({
            userId: camp.userId,
            action: 'email_bounced_suppressed',
            channel: 'email',
            details: `Auto-suppressed ${rec.destination} after bounce/complaint webhook (${rawType}).`,
          });
        }
      }

      const allRecs = await db
        .select()
        .from(campaignRecipients)
        .where(eq(campaignRecipients.campaignId, rec.campaignId));

      const deliveredCount = allRecs.filter((r) => ['delivered', 'read'].includes(r.status)).length;
      const bouncedCount = allRecs.filter((r) => r.status === 'bounced').length;
      const failedCount = allRecs.filter((r) => r.status === 'failed').length;

      await db
        .update(campaigns)
        .set({ deliveredCount, bouncedCount, failedCount })
        .where(eq(campaigns.id, rec.campaignId));
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('Email webhook error:', err);
    res.sendStatus(500);
  }
});

// Authenticated: Simulate Provider Webhook Delivery / Bounce / STOP Event
app.post('/api/webhooks/simulate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const recipientId = parsePositiveId(req.body.recipientId);
    const event = String(req.body.event || '');
    const customError = req.body.errorMessage ? String(req.body.errorMessage).trim() : '';

    if (!recipientId || !['delivered', 'read', 'failed', 'bounced', 'whatsapp_stop'].includes(event)) {
      return res.status(400).json({ error: 'Valid recipientId and webhook event are required.' });
    }

    const [joined] = await db
      .select({
        recipient: campaignRecipients,
        campaign: campaigns,
      })
      .from(campaignRecipients)
      .innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
      .where(and(eq(campaignRecipients.id, recipientId), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!joined) {
      return res.status(404).json({ error: 'Recipient record not found.' });
    }

    const { recipient: rec, campaign } = joined;

    let nextStatus = rec.status;
    let nextError: string | null = rec.errorMessage;
    if (event === 'delivered') {
      nextStatus = 'delivered';
      nextError = null;
    } else if (event === 'read') {
      nextStatus = 'read';
      nextError = null;
    } else if (event === 'failed') {
      nextStatus = 'failed';
      nextError = customError || 'Simulated delivery error: carrier rejected message';
    } else if (event === 'bounced') {
      nextStatus = 'bounced';
      nextError = customError || '550 5.1.1 Mailbox unavailable (simulated bounce)';
      if (rec.contactId) {
        await markContactUnsubscribed(rec.contactId, dbUser.id, 'email');
      }
    } else if (event === 'whatsapp_stop') {
      nextStatus = rec.status === 'queued' ? 'delivered' : rec.status;
      if (rec.contactId) {
        await markContactUnsubscribed(rec.contactId, dbUser.id, 'whatsapp');
      }
    }

    const [updatedRecipient] = await db
      .update(campaignRecipients)
      .set({
        status: nextStatus,
        errorMessage: nextError,
        updatedAt: new Date(),
      })
      .where(eq(campaignRecipients.id, rec.id))
      .returning();

    const allRecs = await db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, campaign.id));

    const sentCount = allRecs.filter((r) => ['sent', 'delivered', 'read'].includes(r.status)).length;
    const deliveredCount = allRecs.filter((r) => ['delivered', 'read'].includes(r.status)).length;
    const readCount = allRecs.filter((r) => r.status === 'read').length;
    const bouncedCount = allRecs.filter((r) => r.status === 'bounced').length;
    const failedCount = allRecs.filter((r) => r.status === 'failed').length;

    const [updatedCampaign] = await db
      .update(campaigns)
      .set({ sentCount, deliveredCount, readCount, bouncedCount, failedCount })
      .where(eq(campaigns.id, campaign.id))
      .returning();

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'webhook_simulated',
      channel: campaign.channel,
      details: `Simulated ${event.toUpperCase()} webhook on "${campaign.name}" for ${rec.destination}.`,
    });

    res.json({ campaign: updatedCampaign, recipient: updatedRecipient });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Webhook simulation failed' });
  }
});

// Authenticated: Recent Dispatched Recipients (for webhook simulation console)
app.get('/api/recipients/recent', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rows = await db
      .select({
        id: campaignRecipients.id,
        campaignId: campaigns.id,
        campaignName: campaigns.name,
        channel: campaigns.channel,
        contactName: campaignRecipients.contactName,
        destination: campaignRecipients.destination,
        status: campaignRecipients.status,
        providerMessageId: campaignRecipients.providerMessageId,
        updatedAt: campaignRecipients.updatedAt,
      })
      .from(campaignRecipients)
      .innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
      .where(eq(campaigns.userId, dbUser.id))
      .orderBy(desc(campaignRecipients.updatedAt))
      .limit(15);

    res.json({ recipients: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch recent recipients' });
  }
});

// Authenticated User Profile & Preferences
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const [[integration], todaySent] = await Promise.all([
      db
        .select()
        .from(integrations)
        .where(eq(integrations.userId, dbUser.id))
        .limit(1),
      getTodaySentCount(dbUser.id),
    ]);

    res.json({
      user: dbUser,
      integrations: sanitizeIntegration(integration),
      quota: {
        todaySent,
        dailyLimit: dbUser.dailySendLimit,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load profile' });
  }
});

app.patch('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      displayName,
      companyName,
      notifyCampaignComplete,
      notifyDeliveryFailures,
      dailySendLimit,
    } = req.body;

    const updated = await db
      .update(users)
      .set({
        ...(displayName !== undefined ? { displayName: String(displayName).trim() } : {}),
        ...(companyName !== undefined ? { companyName: String(companyName).trim() } : {}),
        ...(notifyCampaignComplete !== undefined ? { notifyCampaignComplete: Boolean(notifyCampaignComplete) } : {}),
        ...(notifyDeliveryFailures !== undefined ? { notifyDeliveryFailures: Boolean(notifyDeliveryFailures) } : {}),
        ...(dailySendLimit !== undefined
          ? { dailySendLimit: Math.max(10, Math.min(10000, Number(dailySendLimit) || 500)) }
          : {}),
      })
      .where(eq(users.id, dbUser.id))
      .returning();

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'settings_updated',
      details: 'Updated workspace profile and notification preferences.',
    });

    res.json({ user: updated[0] });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update profile' });
  }
});

// Integrations: WhatsApp Business API & Email Provider
app.get('/api/integrations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const [integration] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    res.json({ integrations: sanitizeIntegration(integration) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load integrations' });
  }
});

app.put('/api/integrations/whatsapp', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      mode,
      businessAccountId,
      phoneNumberId,
      displayPhone,
      accessToken,
      disconnect,
    } = req.body;

    if (disconnect) {
      const updated = await db
        .update(integrations)
        .set({
          whatsappConnected: false,
          whatsappMode: 'demo',
          whatsappAccessToken: null,
          updatedAt: new Date(),
        })
        .where(eq(integrations.userId, dbUser.id))
        .returning();

      await db.insert(auditLogs).values({
        userId: dbUser.id,
        action: 'whatsapp_disconnected',
        channel: 'whatsapp',
        details: 'Disconnected WhatsApp Business API credentials.',
      });

      return res.json({ integrations: sanitizeIntegration(updated[0]) });
    }

    const nextMode = mode === 'live' ? 'live' : 'demo';
    if (nextMode === 'live' && (!phoneNumberId || (!accessToken && !req.body.keepExistingToken))) {
      const [existing] = await db
        .select()
        .from(integrations)
        .where(eq(integrations.userId, dbUser.id))
        .limit(1);
      if (!existing?.whatsappAccessToken && !accessToken) {
        return res.status(400).json({
          error: 'Phone Number ID and Permanent Access Token are required for Live WhatsApp Cloud API mode.',
        });
      }
    }

    const [existing] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    const updated = await db
      .update(integrations)
      .set({
        whatsappConnected: true,
        whatsappMode: nextMode,
        whatsappBusinessAccountId: businessAccountId ?? existing?.whatsappBusinessAccountId ?? null,
        whatsappPhoneNumberId: phoneNumberId ?? existing?.whatsappPhoneNumberId ?? null,
        whatsappDisplayPhone: displayPhone ?? existing?.whatsappDisplayPhone ?? null,
        ...(accessToken ? { whatsappAccessToken: String(accessToken).trim() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(integrations.userId, dbUser.id))
      .returning();

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'whatsapp_connected',
      channel: 'whatsapp',
      details: `Configured WhatsApp Business in ${nextMode.toUpperCase()} mode.`,
    });

    res.json({ integrations: sanitizeIntegration(updated[0]) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update WhatsApp settings' });
  }
});

app.put('/api/integrations/email', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      mode,
      provider,
      fromAddress,
      fromName,
      smtpHost,
      smtpPort,
      smtpUser,
      smtpPass,
      apiKey,
      disconnect,
    } = req.body;

    if (disconnect) {
      const updated = await db
        .update(integrations)
        .set({
          emailConnected: false,
          emailMode: 'demo',
          smtpPass: null,
          emailApiKey: null,
          updatedAt: new Date(),
        })
        .where(eq(integrations.userId, dbUser.id))
        .returning();

      await db.insert(auditLogs).values({
        userId: dbUser.id,
        action: 'email_disconnected',
        channel: 'email',
        details: 'Disconnected email provider credentials.',
      });

      return res.json({ integrations: sanitizeIntegration(updated[0]) });
    }

    if (!fromAddress || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(fromAddress).trim())) {
      return res.status(400).json({ error: 'Please enter a valid sender email address.' });
    }

    const nextMode = mode === 'live' ? 'live' : 'demo';
    const nextProvider = provider || 'gmail_smtp';
    const [existing] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    if (nextMode === 'live') {
      if (nextProvider === 'resend') {
        if (!apiKey && !existing?.emailApiKey) {
          return res.status(400).json({ error: 'Resend API Key is required for Live Resend mode.' });
        }
      } else {
        const finalHost = smtpHost || existing?.smtpHost || (nextProvider === 'gmail_smtp' ? 'smtp.gmail.com' : '');
        const finalUser = smtpUser || fromAddress;
        if (!finalHost || !finalUser || (!smtpPass && !existing?.smtpPass)) {
          return res.status(400).json({
            error: 'SMTP Host, Username, and App Password / SMTP Password are required for Live SMTP mode.',
          });
        }
        if (!isSafeExternalSmtpHost(String(finalHost))) {
          return res.status(400).json({ error: 'Please provide a valid public SMTP server hostname.' });
        }
      }
    }

    const updated = await db
      .update(integrations)
      .set({
        emailConnected: true,
        emailMode: nextMode,
        emailProvider: nextProvider,
        emailFromAddress: String(fromAddress).trim(),
        emailFromName: fromName ? String(fromName).trim() : dbUser.displayName,
        smtpHost:
          smtpHost ||
          (nextProvider === 'gmail_smtp' ? 'smtp.gmail.com' : existing?.smtpHost || null),
        smtpPort: Number(smtpPort) || (nextProvider === 'gmail_smtp' ? 465 : existing?.smtpPort || 587),
        smtpUser: smtpUser || String(fromAddress).trim(),
        ...(smtpPass ? { smtpPass: String(smtpPass).trim() } : {}),
        ...(apiKey ? { emailApiKey: String(apiKey).trim() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(integrations.userId, dbUser.id))
      .returning();

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'email_connected',
      channel: 'email',
      details: `Connected sender email ${fromAddress} (${nextProvider}, ${nextMode.toUpperCase()} mode).`,
    });

    res.json({ integrations: sanitizeIntegration(updated[0]) });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update email connection' });
  }
});

// Dashboard Summary
app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    await processDueScheduledCampaigns(dbUser.id, getAppBaseUrl(req));

    const rangeParam = req.query.range === '7d' ? '7d' : req.query.range === '30d' ? '30d' : 'all';
    const rangeCutoff =
      rangeParam === '7d'
        ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
        : rangeParam === '30d'
          ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
          : null;

    const userContacts = await db
      .select()
      .from(contacts)
      .where(eq(contacts.userId, dbUser.id));

    const allUserCampaigns = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.userId, dbUser.id))
      .orderBy(desc(campaigns.createdAt));

    const userCampaigns = rangeCutoff
      ? allUserCampaigns.filter((c) => new Date(c.createdAt) >= rangeCutoff)
      : allUserCampaigns;

    const recentLogs = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, dbUser.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(8);

    const whatsappSent = userCampaigns
      .filter((c) => c.channel === 'whatsapp')
      .reduce((acc, c) => acc + c.sentCount, 0);

    const emailsSent = userCampaigns
      .filter((c) => c.channel === 'email')
      .reduce((acc, c) => acc + c.sentCount, 0);

    const successfulDeliveries = userCampaigns.reduce(
      (acc, c) => acc + Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount),
      0
    );

    const failedMessages = userCampaigns.reduce(
      (acc, c) => acc + c.failedCount + c.bouncedCount,
      0
    );

    const waCampaigns = userCampaigns.filter((c) => c.channel === 'whatsapp');
    const emailCampaigns = userCampaigns.filter((c) => c.channel === 'email');

    const whatsappDelivered = waCampaigns.reduce(
      (acc, c) => acc + Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount),
      0
    );
    const emailDelivered = emailCampaigns.reduce(
      (acc, c) => acc + Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount),
      0
    );

    // Build Daily Send Trend buckets (7 days for 7d, 14 days for 30d/all)
    const trendDays = rangeParam === '7d' ? 7 : 14;
    const trendMap = new Map<
      string,
      { date: string; label: string; whatsappSent: number; emailSent: number; delivered: number; failed: number }
    >();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = trendDays - 1; i >= 0; i--) {
      const d = new Date(today.getTime() - i * 24 * 60 * 60 * 1000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      trendMap.set(iso, { date: iso, label, whatsappSent: 0, emailSent: 0, delivered: 0, failed: 0 });
    }
    for (const c of userCampaigns) {
      const iso = new Date(c.createdAt).toISOString().slice(0, 10);
      const bucket = trendMap.get(iso);
      if (!bucket) continue;
      if (c.channel === 'whatsapp') {
        bucket.whatsappSent += c.sentCount;
      } else {
        bucket.emailSent += c.sentCount;
      }
      bucket.delivered += Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount);
      bucket.failed += c.failedCount + c.bouncedCount;
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todaySent = allUserCampaigns
      .filter((c) => new Date(c.createdAt) >= startOfToday)
      .reduce((acc, c) => acc + c.sentCount, 0);

    res.json({
      range: rangeParam,
      stats: {
        totalContacts: userContacts.length,
        whatsappOptedIn: userContacts.filter((c) => c.whatsappOptIn && !c.whatsappOptOutAt).length,
        emailOptedIn: userContacts.filter((c) => c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt).length,
        whatsappSent,
        emailsSent,
        successfulDeliveries,
        failedMessages,
      },
      channelBreakdown: {
        whatsappDelivered,
        emailDelivered,
        scheduledCount: userCampaigns.filter((c) => c.status === 'scheduled' || c.status === 'paused').length,
        suppressedCount: userContacts.filter((c) => c.suppressedEmail || Boolean(c.emailUnsubscribedAt)).length,
        whatsappOptOutCount: userContacts.filter((c) => Boolean(c.whatsappOptOutAt)).length,
      },
      quota: {
        todaySent,
        dailyLimit: dbUser.dailySendLimit,
      },
      dailyTrend: Array.from(trendMap.values()),
      recentCampaigns: userCampaigns.slice(0, 8),
      recentActivity: recentLogs,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load dashboard' });
  }
});

// Test Channel Connection (Live API / SMTP verification)
app.post('/api/integrations/test-connection', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const channel = req.body.channel === 'email' ? 'email' : 'whatsapp';
    const [integration] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    if (channel === 'whatsapp') {
      if (!integration?.whatsappConnected || integration.whatsappMode !== 'live') {
        return res.json({
          ok: true,
          mode: 'demo',
          details: 'Demo Mode active — WhatsApp dispatches are safely simulated.',
        });
      }
      if (!integration.whatsappPhoneNumberId || !integration.whatsappAccessToken) {
        return res.status(400).json({ error: 'Missing WhatsApp Phone Number ID or Access Token.' });
      }
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/${integration.whatsappPhoneNumberId}?fields=display_phone_number,verified_name`,
        { headers: { Authorization: `Bearer ${integration.whatsappAccessToken}` } }
      );
      const data: any = await resp.json();
      if (!resp.ok) {
        return res.status(400).json({
          error: data?.error?.message || `Meta Graph API returned HTTP ${resp.status}`,
        });
      }
      return res.json({
        ok: true,
        mode: 'live',
        details: `Verified Meta number: ${data.display_phone_number || integration.whatsappPhoneNumberId}${data.verified_name ? ` (${data.verified_name})` : ''}`,
      });
    }

    // Email verification
    if (!integration?.emailConnected) {
      return res.status(400).json({ error: 'Email sender not configured yet.' });
    }
    if (integration.emailMode !== 'live') {
      return res.json({
        ok: true,
        mode: 'demo',
        details: `Demo Mode active for sender ${integration.emailFromAddress}.`,
      });
    }
    if (integration.emailProvider === 'resend') {
      if (!integration.emailApiKey) {
        return res.status(400).json({ error: 'Missing Resend API key.' });
      }
      const resp = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${integration.emailApiKey}` },
      });
      if (!resp.ok) {
        return res.status(400).json({ error: `Resend API verification failed (${resp.status})` });
      }
      return res.json({
        ok: true,
        mode: 'live',
        details: `Resend API key verified for ${integration.emailFromAddress}.`,
      });
    }

    const port = integration.smtpPort || 465;
    const transporter = nodemailer.createTransport({
      host: integration.smtpHost || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: {
        user: integration.smtpUser || integration.emailFromAddress || '',
        pass: integration.smtpPass || '',
      },
    });
    await transporter.verify();
    return res.json({
      ok: true,
      mode: 'live',
      details: `SMTP handshake verified on ${integration.smtpHost || 'smtp.gmail.com'}:${port}.`,
    });
  } catch (error: any) {
    res.status(400).json({ error: error.message || 'Connection test failed' });
  }
});

// Contact Groups
app.get('/api/groups', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rows = await db
      .select()
      .from(contactGroups)
      .where(eq(contactGroups.userId, dbUser.id));
    res.json({ groups: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch groups' });
  }
});

app.post('/api/groups', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const name = String(req.body.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'Group name is required' });
    }
    const [created] = await db
      .insert(contactGroups)
      .values({
        userId: dbUser.id,
        name,
        description: req.body.description ? String(req.body.description).trim() : null,
        isDefault: false,
      })
      .returning();

    res.status(201).json({ group: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to create group' });
  }
});

app.delete('/api/groups/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid group ID' });
    await db
      .delete(contactGroups)
      .where(and(eq(contactGroups.id, id), eq(contactGroups.userId, dbUser.id)));
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to delete group' });
  }
});

// Create a reusable Contact Group directly from selected/filtered contact IDs
app.post('/api/groups/from-contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const name = String(req.body.name || '').trim();
    const description = req.body.description ? String(req.body.description).trim() : null;
    const ids: number[] = Array.isArray(req.body.contactIds)
      ? Array.from(
          new Set(
            req.body.contactIds
              .map((id: unknown) => parsePositiveId(id))
              .filter((id: number | null): id is number => Boolean(id))
          )
        )
      : [];

    if (!name) {
      return res.status(400).json({ error: 'Group name is required.' });
    }
    if (!ids.length) {
      return res.status(400).json({ error: 'Select at least one contact to save into this group.' });
    }

    const ownedContacts = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));

    if (!ownedContacts.length) {
      return res.status(404).json({ error: 'No matching contacts found.' });
    }

    const [createdGroup] = await db
      .insert(contactGroups)
      .values({
        userId: dbUser.id,
        name,
        description,
        isDefault: false,
      })
      .returning();

    for (const c of ownedContacts) {
      const nextGroups = Array.from(new Set([...(c.groupIds || []), createdGroup.id]));
      await db
        .update(contacts)
        .set({ groupIds: nextGroups })
        .where(and(eq(contacts.id, c.id), eq(contacts.userId, dbUser.id)));
    }

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'segment_group_created',
      details: `Saved "${name}" group with ${ownedContacts.length} contact(s).`,
    });

    res.status(201).json({ group: createdGroup, assignedCount: ownedContacts.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to save segment group' });
  }
});

// Contacts CRUD + Import
app.get('/api/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const [rows, outreachRows] = await Promise.all([
      db
        .select()
        .from(contacts)
        .where(eq(contacts.userId, dbUser.id))
        .orderBy(desc(contacts.createdAt)),
      db
        .select({
          contactId: campaignRecipients.contactId,
          updatedAt: campaignRecipients.updatedAt,
          status: campaignRecipients.status,
        })
        .from(campaignRecipients)
        .innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
        .where(eq(campaigns.userId, dbUser.id)),
    ]);

    const telemetry = new Map<number, { lastContactedAt: Date | null; messagesSent: number }>();
    for (const r of outreachRows) {
      if (!r.contactId || r.status === 'queued') continue;
      const existing = telemetry.get(r.contactId);
      const dt = r.updatedAt ? new Date(r.updatedAt) : null;
      if (!existing) {
        telemetry.set(r.contactId, { lastContactedAt: dt, messagesSent: 1 });
      } else {
        existing.messagesSent += 1;
        if (dt && (!existing.lastContactedAt || dt > existing.lastContactedAt)) {
          existing.lastContactedAt = dt;
        }
      }
    }

    const enriched = rows.map((c) => {
      const stats = telemetry.get(c.id);
      return {
        ...c,
        lastContactedAt: stats?.lastContactedAt ? stats.lastContactedAt.toISOString() : null,
        messagesSent: stats?.messagesSent || 0,
      };
    });

    res.json({ contacts: enriched });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch contacts' });
  }
});

app.post('/api/contacts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const name = String(req.body.name || '').trim();
    const phone = req.body.phone ? normalizePhoneE164(String(req.body.phone)) : null;
    const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;

    if (!name) {
      return res.status(400).json({ error: 'Contact name is required' });
    }
    if (!phone && !email) {
      return res.status(400).json({ error: 'Provide at least a phone number or email address' });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Invalid email address format' });
    }

    const tags = Array.isArray(req.body.tags)
      ? req.body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
      : [];
    const groupIds = Array.isArray(req.body.groupIds)
      ? req.body.groupIds.map((id: unknown) => Number(id)).filter(Boolean)
      : [];

    const [created] = await db
      .insert(contacts)
      .values({
        userId: dbUser.id,
        name,
        phone: phone || null,
        email: email || null,
        tags,
        groupIds,
        whatsappOptIn: Boolean(req.body.whatsappOptIn),
        emailOptIn: Boolean(req.body.emailOptIn),
        source: 'manual',
      })
      .returning();

    res.status(201).json({ contact: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to create contact' });
  }
});

app.get('/api/contacts/:id/history', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid contact ID' });

    const [contactRow] = await db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.userId, dbUser.id)))
      .limit(1);

    if (!contactRow) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    const rows = await db
      .select({
        id: campaignRecipients.id,
        campaignId: campaigns.id,
        campaignName: campaigns.name,
        channel: campaigns.channel,
        executionMode: campaigns.executionMode,
        destination: campaignRecipients.destination,
        status: campaignRecipients.status,
        renderedBody: campaignRecipients.renderedBody,
        providerMessageId: campaignRecipients.providerMessageId,
        errorMessage: campaignRecipients.errorMessage,
        updatedAt: campaignRecipients.updatedAt,
      })
      .from(campaignRecipients)
      .innerJoin(campaigns, eq(campaignRecipients.campaignId, campaigns.id))
      .where(and(eq(campaignRecipients.contactId, id), eq(campaigns.userId, dbUser.id)))
      .orderBy(desc(campaignRecipients.updatedAt))
      .limit(25);

    res.json({ history: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load contact outreach history' });
  }
});

app.patch('/api/contacts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid contact ID' });
    const {
      name,
      phone,
      email,
      tags,
      groupIds,
      whatsappOptIn,
      emailOptIn,
      suppressedEmail,
    } = req.body;

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
      return res.status(400).json({ error: 'Invalid email address format' });
    }

    const updated = await db
      .update(contacts)
      .set({
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(phone !== undefined ? { phone: phone ? normalizePhoneE164(String(phone)) : null } : {}),
        ...(email !== undefined ? { email: email ? String(email).trim().toLowerCase() : null } : {}),
        ...(Array.isArray(tags) ? { tags: tags.map((t: unknown) => String(t).trim()).filter(Boolean) } : {}),
        ...(Array.isArray(groupIds) ? { groupIds: groupIds.map((g: unknown) => Number(g)).filter(Boolean) } : {}),
        ...(whatsappOptIn !== undefined
          ? {
              whatsappOptIn: Boolean(whatsappOptIn),
              whatsappOptOutAt: Boolean(whatsappOptIn) ? null : new Date(),
            }
          : {}),
        ...(emailOptIn !== undefined
          ? {
              emailOptIn: Boolean(emailOptIn),
              emailUnsubscribedAt: Boolean(emailOptIn) ? null : new Date(),
              ...(Boolean(emailOptIn) ? { suppressedEmail: false } : {}),
            }
          : {}),
        ...(suppressedEmail !== undefined ? { suppressedEmail: Boolean(suppressedEmail) } : {}),
      })
      .where(and(eq(contacts.id, id), eq(contacts.userId, dbUser.id)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Contact not found' });
    }
    res.json({ contact: updated[0] });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update contact' });
  }
});

app.delete('/api/contacts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid contact ID' });
    await db
      .delete(contacts)
      .where(and(eq(contacts.id, id), eq(contacts.userId, dbUser.id)));
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to delete contact' });
  }
});

app.post('/api/contacts/import', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rows: any[] = Array.isArray(req.body.contacts) ? req.body.contacts : [];
    const source = req.body.source === 'excel' ? 'excel' : 'csv';
    const skipDuplicates = req.body.skipDuplicates !== false;
    const defaultGroupIds = Array.isArray(req.body.groupIds)
      ? req.body.groupIds.map((id: unknown) => Number(id)).filter(Boolean)
      : [];

    if (!rows.length) {
      return res.status(400).json({ error: 'No contacts found in file' });
    }

    const existingContacts = await db
      .select({ phone: contacts.phone, email: contacts.email })
      .from(contacts)
      .where(eq(contacts.userId, dbUser.id));

    const existingPhones = new Set(
      existingContacts.map((c) => (c.phone ? normalizePhoneE164(c.phone) : '')).filter(Boolean)
    );
    const existingEmails = new Set(
      existingContacts.map((c) => (c.email ? c.email.trim().toLowerCase() : '')).filter(Boolean)
    );

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validRecords: (typeof contacts.$inferInsert)[] = [];
    let skipped = 0;
    let duplicateCount = 0;

    for (const r of rows) {
      const name = String(r.name || '').trim();
      const phone = r.phone ? normalizePhoneE164(String(r.phone)) : null;
      const email = r.email ? String(r.email).trim().toLowerCase() : null;
      if (!name || (!phone && !email)) {
        skipped++;
        continue;
      }
      if (email && !emailRegex.test(email)) {
        skipped++;
        continue;
      }

      if (skipDuplicates) {
        const isDupPhone = Boolean(phone && existingPhones.has(phone));
        const isDupEmail = Boolean(email && existingEmails.has(email));
        if (isDupPhone || isDupEmail) {
          duplicateCount++;
          continue;
        }
        if (phone) existingPhones.add(phone);
        if (email) existingEmails.add(email);
      }

      const tags = Array.isArray(r.tags)
        ? r.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : String(r.tags || '')
            .split(/[,;|]/)
            .map((t) => t.trim())
            .filter(Boolean);

      // Important: Do NOT automatically treat imported contacts as opted-in recipients!
      validRecords.push({
        userId: dbUser.id,
        name,
        phone: phone || null,
        email: email || null,
        tags,
        groupIds: defaultGroupIds,
        whatsappOptIn: false,
        emailOptIn: false,
        source,
      });
    }

    if (!validRecords.length) {
      return res.status(400).json({
        error:
          duplicateCount > 0
            ? `All ${duplicateCount} matching contacts already exist in your workspace.`
            : 'No valid contact rows could be imported. Ensure each row has a name and valid phone or email.',
      });
    }

    const inserted = await db.insert(contacts).values(validRecords).returning();

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'contacts_imported',
      details: `Imported ${inserted.length} contacts via ${source.toUpperCase()} (${duplicateCount} duplicate(s), ${skipped} invalid skipped). Consent defaulted to opted-out.`,
    });

    res.status(201).json({
      importedCount: inserted.length,
      skippedCount: skipped,
      duplicateCount,
      contacts: inserted,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to import contacts' });
  }
});

app.post('/api/contacts/bulk-action', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const ids: number[] = Array.isArray(req.body.ids)
      ? req.body.ids.map((id: unknown) => Number(id)).filter(Boolean)
      : [];
    const action = String(req.body.action || '');
    const groupId = req.body.groupId ? Number(req.body.groupId) : null;
    const tag = req.body.tag ? String(req.body.tag).trim() : '';

    if (!ids.length) {
      return res.status(400).json({ error: 'Select at least one contact.' });
    }

    if (action === 'delete') {
      await db
        .delete(contacts)
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
      return res.json({ ok: true, updatedCount: ids.length });
    }

    if (action === 'whatsapp_opt_in') {
      await db
        .update(contacts)
        .set({ whatsappOptIn: true, whatsappOptOutAt: null })
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
    } else if (action === 'whatsapp_opt_out') {
      await db
        .update(contacts)
        .set({ whatsappOptIn: false, whatsappOptOutAt: new Date() })
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
    } else if (action === 'email_opt_in') {
      await db
        .update(contacts)
        .set({ emailOptIn: true, emailUnsubscribedAt: null, suppressedEmail: false })
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
    } else if (action === 'email_opt_out') {
      await db
        .update(contacts)
        .set({ emailOptIn: false, emailUnsubscribedAt: new Date() })
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
    } else if (action === 'unsuppress_email') {
      await db
        .update(contacts)
        .set({ suppressedEmail: false, emailUnsubscribedAt: null })
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
    } else if (action === 'add_group' && groupId) {
      const targetRows = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
      for (const row of targetRows) {
        const nextGroups = Array.from(new Set([...(row.groupIds || []), groupId]));
        await db
          .update(contacts)
          .set({ groupIds: nextGroups })
          .where(eq(contacts.id, row.id));
      }
    } else if (action === 'add_tag' && tag) {
      const targetRows = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));
      for (const row of targetRows) {
        const nextTags = Array.from(new Set([...(row.tags || []), tag]));
        await db
          .update(contacts)
          .set({ tags: nextTags })
          .where(eq(contacts.id, row.id));
      }
    } else {
      return res.status(400).json({ error: 'Unsupported bulk action.' });
    }

    const refreshed = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));

    res.json({ ok: true, contacts: refreshed });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Bulk action failed' });
  }
});

// Merge Duplicate Contacts & Preserve Outreach History
app.post('/api/contacts/merge', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const primaryId = parsePositiveId(req.body.primaryId);
    const duplicateIds: number[] = Array.isArray(req.body.duplicateIds)
      ? Array.from(
          new Set(
            req.body.duplicateIds
              .map((id: unknown) => parsePositiveId(id))
              .filter((id: number | null): id is number => Boolean(id) && id !== primaryId)
          )
        )
      : [];

    if (!primaryId || duplicateIds.length === 0) {
      return res.status(400).json({ error: 'Provide a primary contact ID and at least one duplicate ID.' });
    }

    const allIds = [primaryId, ...duplicateIds];
    const rows = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, allIds)));

    const primary = rows.find((r) => r.id === primaryId);
    const dupes = rows.filter((r) => duplicateIds.includes(r.id));

    if (!primary || dupes.length === 0) {
      return res.status(404).json({ error: 'Matching contacts not found in workspace.' });
    }

    const mergedTags = Array.from(
      new Set([
        ...(primary.tags || []),
        ...dupes.flatMap((d) => d.tags || []),
      ])
    );
    const mergedGroupIds = Array.from(
      new Set([
        ...(primary.groupIds || []),
        ...dupes.flatMap((d) => d.groupIds || []),
      ])
    );

    const anyWaOptOut = [primary, ...dupes].find((c) => c.whatsappOptOutAt)?.whatsappOptOutAt || null;
    const anyEmailUnsub = [primary, ...dupes].find((c) => c.emailUnsubscribedAt)?.emailUnsubscribedAt || null;
    const anySuppressedEmail = [primary, ...dupes].some((c) => c.suppressedEmail);

    const nextPhone = primary.phone || dupes.find((d) => Boolean(d.phone))?.phone || null;
    const nextEmail = primary.email || dupes.find((d) => Boolean(d.email))?.email || null;
    const nextWaOptIn = anyWaOptOut ? false : [primary, ...dupes].some((c) => c.whatsappOptIn);
    const nextEmailOptIn =
      anySuppressedEmail || anyEmailUnsub ? false : [primary, ...dupes].some((c) => c.emailOptIn);

    const [updatedPrimary] = await db
      .update(contacts)
      .set({
        phone: nextPhone,
        email: nextEmail,
        tags: mergedTags,
        groupIds: mergedGroupIds,
        whatsappOptIn: nextWaOptIn,
        emailOptIn: nextEmailOptIn,
        whatsappOptOutAt: anyWaOptOut,
        emailUnsubscribedAt: anyEmailUnsub,
        suppressedEmail: anySuppressedEmail,
      })
      .where(and(eq(contacts.id, primary.id), eq(contacts.userId, dbUser.id)))
      .returning();

    const dupeIdList = dupes.map((d) => d.id);
    await db
      .update(campaignRecipients)
      .set({ contactId: primary.id })
      .where(inArray(campaignRecipients.contactId, dupeIdList));

    await db
      .delete(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, dupeIdList)));

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'contacts_merged',
      details: `Merged ${dupeIdList.length} duplicate contact(s) into "${updatedPrimary.name}".`,
    });

    res.json({ contact: updatedPrimary, mergedCount: dupeIdList.length });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Contact merge failed' });
  }
});

app.get('/api/search', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const q = String(req.query.q || '').trim().toLowerCase();
    if (!q) {
      return res.json({ contacts: [], campaigns: [], templates: [] });
    }
    const [allContacts, allCampaigns, allTemplates] = await Promise.all([
      db.select().from(contacts).where(eq(contacts.userId, dbUser.id)),
      db.select().from(campaigns).where(eq(campaigns.userId, dbUser.id)).orderBy(desc(campaigns.createdAt)),
      db.select().from(templates).where(eq(templates.userId, dbUser.id)),
    ]);

    res.json({
      contacts: allContacts
        .filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (c.email || '').toLowerCase().includes(q) ||
            (c.phone || '').toLowerCase().includes(q)
        )
        .slice(0, 5),
      campaigns: allCampaigns
        .filter((c) => c.name.toLowerCase().includes(q))
        .slice(0, 5),
      templates: allTemplates
        .filter((t) => t.name.toLowerCase().includes(q))
        .slice(0, 5),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Search failed' });
  }
});

// Templates CRUD
app.get('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rows = await db
      .select()
      .from(templates)
      .where(eq(templates.userId, dbUser.id))
      .orderBy(desc(templates.updatedAt));
    res.json({ templates: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch templates' });
  }
});

app.post('/api/templates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      name,
      channel,
      templateCategory,
      metaTemplateName,
      metaLanguage,
      metaApprovalStatus,
      subject,
      body,
    } = req.body;

    if (!name || !channel || !body) {
      return res.status(400).json({ error: 'Name, channel, and message body are required' });
    }

    const [created] = await db
      .insert(templates)
      .values({
        userId: dbUser.id,
        name: String(name).trim(),
        channel: channel === 'email' ? 'email' : 'whatsapp',
        templateCategory:
          channel === 'whatsapp' && templateCategory === 'whatsapp_approved'
            ? 'whatsapp_approved'
            : 'draft',
        metaTemplateName: metaTemplateName ? String(metaTemplateName).trim() : null,
        metaLanguage: metaLanguage ? String(metaLanguage).trim() : 'en_US',
        metaApprovalStatus: metaApprovalStatus || (templateCategory === 'whatsapp_approved' ? 'approved' : 'draft'),
        subject: subject ? String(subject).trim() : null,
        body: String(body),
      })
      .returning();

    res.status(201).json({ template: created });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to save template' });
  }
});

app.patch('/api/templates/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid template ID' });
    const {
      name,
      templateCategory,
      metaTemplateName,
      metaLanguage,
      metaApprovalStatus,
      subject,
      body,
    } = req.body;

    const updated = await db
      .update(templates)
      .set({
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(templateCategory !== undefined ? { templateCategory } : {}),
        ...(metaTemplateName !== undefined ? { metaTemplateName } : {}),
        ...(metaLanguage !== undefined ? { metaLanguage } : {}),
        ...(metaApprovalStatus !== undefined ? { metaApprovalStatus } : {}),
        ...(subject !== undefined ? { subject } : {}),
        ...(body !== undefined ? { body: String(body) } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(templates.id, id), eq(templates.userId, dbUser.id)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Template not found' });
    }
    res.json({ template: updated[0] });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update template' });
  }
});

app.delete('/api/templates/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid template ID' });
    await db
      .delete(templates)
      .where(and(eq(templates.id, id), eq(templates.userId, dbUser.id)));
    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to delete template' });
  }
});

// Campaigns + Test Sends
app.post('/api/campaigns/test-send', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const { channel, destination, subject, body, fromEmail, templateId, sampleContactId } = req.body;
    const [integration] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    let sampleCtx: { name: string; phone?: string | null; email?: string | null } = {
      name: dbUser.displayName || 'Test Recipient',
      phone: channel === 'whatsapp' ? String(destination || '') : undefined,
      email: channel === 'email' ? String(destination || '') : undefined,
    };

    const parsedSampleId = parsePositiveId(sampleContactId);
    if (parsedSampleId) {
      const [sampleRow] = await db
        .select()
        .from(contacts)
        .where(and(eq(contacts.id, parsedSampleId), eq(contacts.userId, dbUser.id)))
        .limit(1);
      if (sampleRow) {
        sampleCtx = {
          name: sampleRow.name,
          phone: sampleRow.phone || (channel === 'whatsapp' ? String(destination || '') : undefined),
          email: sampleRow.email || (channel === 'email' ? String(destination || '') : undefined),
        };
      }
    }

    if (channel === 'whatsapp') {
      let waMetaTemplate: typeof templates.$inferSelect | undefined;
      const parsedTemplateId = parsePositiveId(templateId);
      if (parsedTemplateId) {
        const [tpl] = await db
          .select()
          .from(templates)
          .where(and(eq(templates.id, parsedTemplateId), eq(templates.userId, dbUser.id)))
          .limit(1);
        if (tpl && tpl.templateCategory === 'whatsapp_approved' && tpl.metaTemplateName) {
          waMetaTemplate = tpl;
        }
      }

      const rawBody = String(body || '');
      const rendered = personalizeMessage(rawBody, sampleCtx);
      const templateParams = waMetaTemplate
        ? extractOrderedMetaTemplateParams(rawBody, sampleCtx).map((p) => p.value)
        : [];

      const result = await sendWhatsAppMessage({
        integration,
        toPhone: String(destination || ''),
        body: rendered,
        metaTemplateName: waMetaTemplate?.metaTemplateName || null,
        metaLanguage: waMetaTemplate?.metaLanguage || null,
        templateParams,
      });
      if (!result.success) {
        return res.status(400).json({ error: result.errorMessage || 'Test WhatsApp send failed' });
      }
      return res.json({
        ok: true,
        simulated: result.simulated,
        messageId: result.providerMessageId,
        usedTemplate: waMetaTemplate?.metaTemplateName || null,
      });
    }

    const sender = fromEmail || integration?.emailFromAddress;
    if (!sender) {
      return res.status(400).json({
        error: 'EMAIL_NOT_CONFIGURED',
        message: 'Please connect or provide a sender email address first.',
      });
    }

    const rendered = personalizeMessage(String(body || ''), sampleCtx);
    const result = await sendEmailMessage({
      integration,
      fromEmail: sender,
      toEmail: String(destination || ''),
      subject: personalizeMessage(String(subject || 'ConnectFlow Test Email'), sampleCtx),
      htmlBody: rendered,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.errorMessage || 'Test email send failed' });
    }
    return res.json({
      ok: true,
      simulated: result.simulated,
      messageId: result.providerMessageId,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Test send failed' });
  }
});

app.get('/api/campaigns', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    await processDueScheduledCampaigns(dbUser.id, getAppBaseUrl(req));
    const rows = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.userId, dbUser.id))
      .orderBy(desc(campaigns.createdAt));
    res.json({ campaigns: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch campaigns' });
  }
});

app.get('/api/campaigns/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });
    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const recipients = await db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, campaign.id));

    res.json({ campaign, recipients });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch campaign details' });
  }
});

// Analyze failed/bounced recipients eligible for automated cross-channel fallback
app.get('/api/campaigns/:id/fallback-candidates', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });

    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const targetChannel: 'whatsapp' | 'email' =
      campaign.channel === 'email' ? 'whatsapp' : 'email';

    const failedRows = await db
      .select()
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.campaignId, campaign.id),
          inArray(campaignRecipients.status, ['failed', 'bounced'])
        )
      );

    const contactIds = Array.from(
      new Set(failedRows.map((r) => r.contactId).filter((cid): cid is number => Boolean(cid)))
    );

    if (!contactIds.length) {
      return res.json({
        targetChannel,
        failedTotal: failedRows.length,
        eligibleCount: 0,
        eligibleContactIds: [],
        excludedCount: failedRows.length,
      });
    }

    const matchedContacts = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, contactIds)));

    const eligibleContactIds = matchedContacts
      .filter((c) => {
        if (targetChannel === 'whatsapp') {
          return c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone);
        }
        return c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email);
      })
      .map((c) => c.id);

    res.json({
      targetChannel,
      failedTotal: failedRows.length,
      eligibleCount: eligibleContactIds.length,
      eligibleContactIds,
      excludedCount: Math.max(0, failedRows.length - eligibleContactIds.length),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to analyze fallback candidates' });
  }
});

app.post('/api/campaigns', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      name,
      channel,
      fromEmail,
      subject,
      body,
      templateId,
      contactIds,
      scheduledAt,
      idempotencyKey,
      skipRecentlyContactedDays,
    } = req.body;

    if (!name || !channel || !body) {
      return res.status(400).json({ error: 'Campaign name, channel, and message body are required' });
    }

    if (idempotencyKey) {
      const existing = await db
        .select()
        .from(campaigns)
        .where(
          and(
            eq(campaigns.userId, dbUser.id),
            eq(campaigns.idempotencyKey, String(idempotencyKey))
          )
        )
        .limit(1);
      if (existing.length > 0) {
        return res.status(409).json({
          error: 'Duplicate campaign submission prevented.',
          campaign: existing[0],
        });
      }
    }

    const [integration] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    if (channel === 'email' && !fromEmail && !integration?.emailFromAddress) {
      return res.status(400).json({
        error: 'EMAIL_NOT_CONFIGURED',
        message: 'Connect a sender email address before sending an email campaign.',
      });
    }

    const ids: number[] = Array.isArray(contactIds)
      ? contactIds.map((id: unknown) => Number(id)).filter(Boolean)
      : [];

    if (!ids.length) {
      return res.status(400).json({ error: 'Select at least one opted-in recipient' });
    }

    const selectedContacts = await db
      .select()
      .from(contacts)
      .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)));

    const normalizedChannel: 'whatsapp' | 'email' = channel === 'email' ? 'email' : 'whatsapp';

    // Enforce strict per-channel opt-in and suppression list!
    const eligibleContacts = selectedContacts.filter((c) => {
      if (normalizedChannel === 'whatsapp') {
        return c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone);
      }
      return c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email);
    });

    if (!eligibleContacts.length) {
      return res.status(400).json({
        error: `None of the selected contacts are eligible or opted-in for ${normalizedChannel === 'whatsapp' ? 'WhatsApp' : 'Email'}.`,
      });
    }

    const { allowedContacts, skippedCooldownCount, cooldownDays } =
      await filterByChannelCooldown(
        dbUser.id,
        normalizedChannel,
        eligibleContacts,
        skipRecentlyContactedDays
      );

    if (!allowedContacts.length) {
      return res.status(400).json({
        error: `All ${eligibleContacts.length} selected contact(s) were already messaged via ${normalizedChannel === 'whatsapp' ? 'WhatsApp' : 'Email'} within the last ${cooldownDays} day(s).`,
      });
    }

    if (allowedContacts.length > dbUser.dailySendLimit) {
      return res.status(400).json({
        error: `Recipient count (${allowedContacts.length}) exceeds your configured daily limit (${dbUser.dailySendLimit}).`,
      });
    }

    const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);
    if (!isScheduled) {
      const todaySent = await getTodaySentCount(dbUser.id);
      if (todaySent + allowedContacts.length > dbUser.dailySendLimit) {
        const remaining = Math.max(0, dbUser.dailySendLimit - todaySent);
        return res.status(400).json({
          error: `Daily quota exceeded (${todaySent} already sent today; ${remaining} remaining of ${dbUser.dailySendLimit}). Schedule for tomorrow or raise your daily limit in Settings.`,
        });
      }
    }
    const executionMode =
      normalizedChannel === 'whatsapp'
        ? integration?.whatsappConnected && integration.whatsappMode === 'live'
          ? 'live'
          : 'demo'
        : integration?.emailConnected && integration.emailMode === 'live'
          ? 'live'
          : 'demo';

    const [created] = await db
      .insert(campaigns)
      .values({
        userId: dbUser.id,
        name: String(name).trim(),
        channel: normalizedChannel,
        fromEmail:
          normalizedChannel === 'email'
            ? String(fromEmail || integration?.emailFromAddress || dbUser.email).trim()
            : null,
        subject: normalizedChannel === 'email' ? String(subject || 'Update from ConnectFlow') : null,
        body: String(body),
        templateId: templateId ? Number(templateId) : null,
        executionMode,
        status: isScheduled ? 'scheduled' : 'sending',
        scheduledAt: isScheduled ? new Date(scheduledAt) : null,
        totalRecipients: allowedContacts.length,
        idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
      })
      .returning();

    await db.insert(campaignRecipients).values(
      allowedContacts.map((c) => ({
        campaignId: created.id,
        contactId: c.id,
        contactName: c.name,
        destination: normalizedChannel === 'whatsapp' ? c.phone! : c.email!,
        renderedBody: personalizeMessage(String(body), c),
        status: 'queued',
        isSimulated: executionMode === 'demo',
      }))
    );

    if (skippedCooldownCount > 0) {
      await db.insert(auditLogs).values({
        userId: dbUser.id,
        action: 'cooldown_applied',
        channel: normalizedChannel,
        details: `Excluded ${skippedCooldownCount} recently contacted recipient(s) (${cooldownDays}d frequency cap) from "${created.name}".`,
      });
    }

    const appBaseUrl = getAppBaseUrl(req);
    if (isScheduled) {
      await db.insert(auditLogs).values({
        userId: dbUser.id,
        action: 'campaign_scheduled',
        channel: created.channel,
        details: `Scheduled "${created.name}" for ${allowedContacts.length} recipients at ${new Date(scheduledAt).toLocaleString()}.`,
      });
      const delayMs = new Date(scheduledAt).getTime() - Date.now();
      if (delayMs > 0 && delayMs < 24 * 60 * 60 * 1000) {
        setTimeout(() => {
          void executeCampaignById(created.id, appBaseUrl);
        }, delayMs);
      }
      return res.status(201).json({ campaign: created, skippedCooldownCount });
    }

    await executeCampaignById(created.id, appBaseUrl);
    const [completed] = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.id, created.id))
      .limit(1);

    res.status(201).json({ campaign: completed || created, skippedCooldownCount });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to create campaign' });
  }
});

// A/B Split Campaign Dispatch
app.post('/api/campaigns/ab-split', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const {
      name,
      channel,
      fromEmail,
      variantA,
      variantB,
      splitPercent = 50,
      contactIds,
      scheduledAt,
      skipRecentlyContactedDays,
    } = req.body;

    if (!name || !channel || !variantA?.body || !variantB?.body) {
      return res.status(400).json({
        error: 'Campaign name, channel, and message content for both Variant A and Variant B are required.',
      });
    }

    const [integration] = await db
      .select()
      .from(integrations)
      .where(eq(integrations.userId, dbUser.id))
      .limit(1);

    const normalizedChannel: 'whatsapp' | 'email' = channel === 'email' ? 'email' : 'whatsapp';

    if (normalizedChannel === 'email' && !fromEmail && !integration?.emailFromAddress) {
      return res.status(400).json({
        error: 'EMAIL_NOT_CONFIGURED',
        message: 'Connect a sender email address before sending an email campaign.',
      });
    }

    const ids: number[] = Array.isArray(contactIds)
      ? contactIds.map((id: unknown) => Number(id)).filter(Boolean)
      : [];

    const selectedContacts = ids.length
      ? await db
          .select()
          .from(contacts)
          .where(and(eq(contacts.userId, dbUser.id), inArray(contacts.id, ids)))
      : [];

    const eligibleContacts = selectedContacts.filter((c) => {
      if (normalizedChannel === 'whatsapp') {
        return c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone);
      }
      return c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email);
    });

    const { allowedContacts, skippedCooldownCount, cooldownDays } =
      await filterByChannelCooldown(
        dbUser.id,
        normalizedChannel,
        eligibleContacts,
        skipRecentlyContactedDays
      );

    if (allowedContacts.length < 2) {
      return res.status(400).json({
        error:
          skippedCooldownCount > 0
            ? `After applying the ${cooldownDays}-day cooldown cap, fewer than 2 opted-in recipients remain (${allowedContacts.length}).`
            : 'Select at least 2 opted-in recipients to run an A/B split campaign.',
      });
    }

    if (allowedContacts.length > dbUser.dailySendLimit) {
      return res.status(400).json({
        error: `Recipient count (${allowedContacts.length}) exceeds your configured daily limit (${dbUser.dailySendLimit}).`,
      });
    }

    const isScheduled = Boolean(scheduledAt && new Date(scheduledAt).getTime() > Date.now() + 5000);
    if (!isScheduled) {
      const todaySent = await getTodaySentCount(dbUser.id);
      if (todaySent + allowedContacts.length > dbUser.dailySendLimit) {
        const remaining = Math.max(0, dbUser.dailySendLimit - todaySent);
        return res.status(400).json({
          error: `Daily quota exceeded (${todaySent} already sent today; ${remaining} remaining of ${dbUser.dailySendLimit}). Schedule for tomorrow or raise your daily limit in Settings.`,
        });
      }
    }

    // Deterministic unbiased shuffle before splitting
    const poolContacts = [...allowedContacts];
    for (let i = poolContacts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [poolContacts[i], poolContacts[j]] = [poolContacts[j], poolContacts[i]];
    }

    const pct = Math.max(10, Math.min(90, Number(splitPercent) || 50));
    const countA = Math.max(
      1,
      Math.min(poolContacts.length - 1, Math.round((poolContacts.length * pct) / 100))
    );
    const groupA = poolContacts.slice(0, countA);
    const groupB = poolContacts.slice(countA);

    const executionMode =
      normalizedChannel === 'whatsapp'
        ? integration?.whatsappConnected && integration.whatsappMode === 'live'
          ? 'live'
          : 'demo'
        : integration?.emailConnected && integration.emailMode === 'live'
          ? 'live'
          : 'demo';

    const resolvedFromEmail =
      normalizedChannel === 'email'
        ? String(fromEmail || integration?.emailFromAddress || dbUser.email).trim()
        : null;
    const appBaseUrl = getAppBaseUrl(req);

    const createVariant = async (
      suffix: string,
      variantSubject: string | undefined,
      variantBody: string,
      subset: typeof eligibleContacts
    ) => {
      const [created] = await db
        .insert(campaigns)
        .values({
          userId: dbUser.id,
          name: `${String(name).trim()} · ${suffix}`,
          channel: normalizedChannel,
          fromEmail: resolvedFromEmail,
          subject:
            normalizedChannel === 'email'
              ? String(variantSubject || 'Update from ConnectFlow')
              : null,
          body: String(variantBody),
          executionMode,
          status: isScheduled ? 'scheduled' : 'sending',
          scheduledAt: isScheduled ? new Date(scheduledAt) : null,
          totalRecipients: subset.length,
        })
        .returning();

      await db.insert(campaignRecipients).values(
        subset.map((c) => ({
          campaignId: created.id,
          contactId: c.id,
          contactName: c.name,
          destination: normalizedChannel === 'whatsapp' ? c.phone! : c.email!,
          renderedBody: personalizeMessage(String(variantBody), c),
          status: 'queued',
          isSimulated: executionMode === 'demo',
        }))
      );

      if (isScheduled) {
        const delayMs = new Date(scheduledAt).getTime() - Date.now();
        if (delayMs > 0 && delayMs < 24 * 60 * 60 * 1000) {
          setTimeout(() => {
            void executeCampaignById(created.id, appBaseUrl);
          }, delayMs);
        }
        return created;
      }

      await executeCampaignById(created.id, appBaseUrl);
      const [done] = await db
        .select()
        .from(campaigns)
        .where(eq(campaigns.id, created.id))
        .limit(1);
      return done || created;
    };

    const [campaignA, campaignB] = await Promise.all([
      createVariant('Variant A', variantA.subject, variantA.body, groupA),
      createVariant('Variant B', variantB.subject, variantB.body, groupB),
    ]);

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'ab_test_launched',
      channel: normalizedChannel,
      details: `Launched A/B split "${String(name).trim()}" (${groupA.length} A / ${groupB.length} B recipients${skippedCooldownCount > 0 ? `, ${skippedCooldownCount} excluded by ${cooldownDays}d cooldown` : ''}).`,
    });

    res.status(201).json({ variantA: campaignA, variantB: campaignB, skippedCooldownCount });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to launch A/B split campaign' });
  }
});

app.post('/api/campaigns/:id/duplicate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });
    const [orig] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!orig) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const origRecipients = await db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, orig.id));

    const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const [dup] = await db
      .insert(campaigns)
      .values({
        userId: dbUser.id,
        name: `${orig.name} (Copy)`,
        channel: orig.channel,
        fromEmail: orig.fromEmail,
        subject: orig.subject,
        body: orig.body,
        templateId: orig.templateId,
        executionMode: orig.executionMode,
        status: 'scheduled',
        scheduledAt: futureDate,
        totalRecipients: origRecipients.length,
      })
      .returning();

    if (origRecipients.length > 0) {
      await db.insert(campaignRecipients).values(
        origRecipients.map((r) => ({
          campaignId: dup.id,
          contactId: r.contactId,
          contactName: r.contactName,
          destination: r.destination,
          renderedBody: r.renderedBody,
          status: 'queued',
          isSimulated: dup.executionMode === 'demo',
        }))
      );
    }

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'campaign_duplicated',
      channel: dup.channel,
      details: `Duplicated "${orig.name}" as "${dup.name}" (scheduled for review).`,
    });

    res.status(201).json({ campaign: dup });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to duplicate campaign' });
  }
});

app.post('/api/campaigns/:id/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });
    const nextStatus = req.body.status;
    if (!['paused', 'scheduled', 'cancelled', 'run_now'].includes(nextStatus)) {
      return res.status(400).json({ error: 'Invalid status transition' });
    }

    if (nextStatus === 'run_now') {
      const [owned] = await db
        .select({ id: campaigns.id })
        .from(campaigns)
        .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
        .limit(1);
      if (!owned) {
        return res.status(404).json({ error: 'Campaign not found' });
      }
      await executeCampaignById(id, getAppBaseUrl(req));
      const [updated] = await db
        .select()
        .from(campaigns)
        .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
        .limit(1);
      return res.json({ campaign: updated });
    }

    const updated = await db
      .update(campaigns)
      .set({ status: nextStatus })
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .returning();

    if (!updated.length) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: `campaign_${nextStatus}`,
      channel: updated[0].channel,
      details: `Updated "${updated[0].name}" status to ${nextStatus}.`,
    });

    res.json({ campaign: updated[0] });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update campaign status' });
  }
});

// Edit or reschedule a scheduled/paused campaign before dispatch
app.patch('/api/campaigns/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });

    const [existing] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!existing) {
      return res.status(404).json({ error: 'Campaign not found' });
    }
    if (existing.status !== 'scheduled' && existing.status !== 'paused') {
      return res.status(400).json({
        error: 'Only scheduled or paused campaigns can be edited or rescheduled.',
      });
    }

    const nextName = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    const nextSubject =
      existing.channel === 'email' && req.body.subject !== undefined
        ? String(req.body.subject).trim()
        : existing.subject;
    const nextBody = req.body.body !== undefined ? String(req.body.body) : existing.body;
    const nextScheduledAt =
      req.body.scheduledAt !== undefined ? new Date(req.body.scheduledAt) : existing.scheduledAt;

    if (!nextName || !nextBody.trim()) {
      return res.status(400).json({ error: 'Campaign name and body are required.' });
    }
    if (!nextScheduledAt || Number.isNaN(nextScheduledAt.getTime())) {
      return res.status(400).json({ error: 'Provide a valid scheduled date and time.' });
    }

    const [updated] = await db
      .update(campaigns)
      .set({
        name: nextName,
        subject: nextSubject,
        body: nextBody,
        scheduledAt: nextScheduledAt,
      })
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .returning();

    if (req.body.body !== undefined) {
      const queuedRecipients = await db
        .select()
        .from(campaignRecipients)
        .where(and(eq(campaignRecipients.campaignId, id), eq(campaignRecipients.status, 'queued')));
      for (const rec of queuedRecipients) {
        const rendered = personalizeMessage(nextBody, {
          name: rec.contactName,
          phone: existing.channel === 'whatsapp' ? rec.destination : undefined,
          email: existing.channel === 'email' ? rec.destination : undefined,
        });
        await db
          .update(campaignRecipients)
          .set({ renderedBody: rendered, updatedAt: new Date() })
          .where(eq(campaignRecipients.id, rec.id));
      }
    }

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'campaign_rescheduled',
      channel: existing.channel,
      details: `Updated schedule for "${nextName}" to ${nextScheduledAt.toLocaleString()}.`,
    });

    res.json({ campaign: updated });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to update scheduled campaign' });
  }
});

app.delete('/api/campaigns/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });

    const deleted = await db
      .delete(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .returning({ id: campaigns.id, name: campaigns.name, channel: campaigns.channel });

    if (!deleted.length) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'campaign_deleted',
      channel: deleted[0].channel,
      details: `Deleted campaign "${deleted[0].name}".`,
    });

    res.json({ ok: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to delete campaign' });
  }
});

// Retry only failed / bounced recipients on an existing campaign
app.post('/api/campaigns/:id/retry-failed', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });
    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const retryRows = await db
      .select()
      .from(campaignRecipients)
      .where(
        and(
          eq(campaignRecipients.campaignId, id),
          inArray(campaignRecipients.status, ['failed', 'bounced'])
        )
      );

    if (!retryRows.length) {
      return res.status(400).json({ error: 'No failed or bounced recipients to retry.' });
    }

    await db
      .update(campaignRecipients)
      .set({ status: 'queued', errorMessage: null, updatedAt: new Date() })
      .where(
        and(
          eq(campaignRecipients.campaignId, id),
          inArray(campaignRecipients.status, ['failed', 'bounced'])
        )
      );

    await db
      .update(campaigns)
      .set({ status: 'sending' })
      .where(eq(campaigns.id, id));

    await executeCampaignById(id, getAppBaseUrl(req));

    const [updatedCampaign] = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.id, id))
      .limit(1);

    const updatedRecipients = await db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, id));

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'campaign_retried',
      channel: campaign.channel,
      details: `Retried ${retryRows.length} failed/bounced recipient(s) on "${campaign.name}".`,
    });

    res.json({ campaign: updatedCampaign, recipients: updatedRecipients });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Retry failed' });
  }
});

// Recalculate campaign delivery counters directly from recipient telemetry
app.post('/api/campaigns/:id/refresh-stats', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const id = parsePositiveId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid campaign ID' });

    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .limit(1);

    if (!campaign) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const allRecs = await db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.campaignId, id));

    const sentCount = allRecs.filter((r) => r.status !== 'queued').length;
    const deliveredCount = allRecs.filter(
      (r) => r.status === 'delivered' || r.status === 'read'
    ).length;
    const readCount = allRecs.filter((r) => r.status === 'read').length;
    const bouncedCount = allRecs.filter((r) => r.status === 'bounced').length;
    const failedCount = allRecs.filter((r) => r.status === 'failed').length;

    const [updatedCampaign] = await db
      .update(campaigns)
      .set({
        sentCount,
        deliveredCount,
        readCount,
        bouncedCount,
        failedCount,
      })
      .where(and(eq(campaigns.id, id), eq(campaigns.userId, dbUser.id)))
      .returning();

    res.json({ campaign: updatedCampaign, recipients: allRecs });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to recalculate stats' });
  }
});

app.get('/api/audit-logs', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rows = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, dbUser.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);
    res.json({ logs: rows });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to fetch audit logs' });
  }
});

// Compliance & Suppression List Summary
app.get('/api/compliance/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const allContacts = await db
      .select()
      .from(contacts)
      .where(eq(contacts.userId, dbUser.id))
      .orderBy(desc(contacts.createdAt));

    const suppressedContacts = allContacts
      .filter(
        (c) => c.suppressedEmail || Boolean(c.emailUnsubscribedAt) || Boolean(c.whatsappOptOutAt)
      )
      .map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        email: c.email,
        suppressedEmail: c.suppressedEmail,
        emailUnsubscribedAt: c.emailUnsubscribedAt,
        whatsappOptOutAt: c.whatsappOptOutAt,
      }));

    res.json({
      totalContacts: allContacts.length,
      whatsappReady: allContacts.filter((c) => c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone)).length,
      emailReady: allContacts.filter((c) => c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email)).length,
      suppressedCount: suppressedContacts.length,
      suppressedContacts,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to load compliance summary' });
  }
});

// Downloadable Compliance & Consent Snapshot (excludes all provider secrets)
app.get('/api/compliance/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const [allContacts, logs] = await Promise.all([
      db
        .select({
          id: contacts.id,
          name: contacts.name,
          phone: contacts.phone,
          email: contacts.email,
          whatsappOptIn: contacts.whatsappOptIn,
          emailOptIn: contacts.emailOptIn,
          suppressedEmail: contacts.suppressedEmail,
          emailUnsubscribedAt: contacts.emailUnsubscribedAt,
          whatsappOptOutAt: contacts.whatsappOptOutAt,
          source: contacts.source,
          createdAt: contacts.createdAt,
        })
        .from(contacts)
        .where(eq(contacts.userId, dbUser.id))
        .orderBy(desc(contacts.createdAt)),
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          channel: auditLogs.channel,
          details: auditLogs.details,
          createdAt: auditLogs.createdAt,
        })
        .from(auditLogs)
        .where(eq(auditLogs.userId, dbUser.id))
        .orderBy(desc(auditLogs.createdAt))
        .limit(200),
    ]);

    const suppressedContacts = allContacts.filter(
      (c) => c.suppressedEmail || Boolean(c.emailUnsubscribedAt) || Boolean(c.whatsappOptOutAt)
    );

    await db.insert(auditLogs).values({
      userId: dbUser.id,
      action: 'compliance_exported',
      channel: null,
      details: `Exported compliance snapshot (${allContacts.length} contacts, ${suppressedContacts.length} suppressed, ${logs.length} audit events).`,
    });

    res.json({
      exportedAt: new Date().toISOString(),
      workspace: {
        email: dbUser.email,
        displayName: dbUser.displayName,
        companyName: dbUser.companyName,
        dailySendLimit: dbUser.dailySendLimit,
      },
      summary: {
        totalContacts: allContacts.length,
        whatsappOptedIn: allContacts.filter((c) => c.whatsappOptIn && !c.whatsappOptOutAt && Boolean(c.phone)).length,
        emailOptedIn: allContacts.filter((c) => c.emailOptIn && !c.suppressedEmail && !c.emailUnsubscribedAt && Boolean(c.email)).length,
        suppressedCount: suppressedContacts.length,
      },
      suppressedContacts,
      recentAuditLogs: logs,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to export compliance report' });
  }
});

// Delivery & Template Performance Insights
app.get('/api/analytics/delivery-insights', requireAuth, async (req: AuthRequest, res) => {
  try {
    const dbUser = await resolveDbUser(req);
    const rawDays = String(req.query.days || 'all').toLowerCase();
    const allowedDays = new Set(['7', '30', '90']);
    const daysNum = allowedDays.has(rawDays) ? Number(rawDays) : null;
    const cutoff = daysNum ? new Date(Date.now() - daysNum * 24 * 60 * 60 * 1000) : null;

    const campaignWhere = cutoff
      ? and(eq(campaigns.userId, dbUser.id), gte(campaigns.createdAt, cutoff))
      : eq(campaigns.userId, dbUser.id);

    const [userCampaigns, userTemplates] = await Promise.all([
      db
        .select()
        .from(campaigns)
        .where(campaignWhere)
        .orderBy(desc(campaigns.createdAt)),
      db
        .select({
          id: templates.id,
          name: templates.name,
          channel: templates.channel,
          templateCategory: templates.templateCategory,
        })
        .from(templates)
        .where(eq(templates.userId, dbUser.id)),
    ]);

    const campaignIds = userCampaigns.map((c) => c.id);
    const campaignChannelById = new Map(userCampaigns.map((c) => [c.id, c.channel]));

    const issueRecipients =
      campaignIds.length > 0
        ? await db
            .select({
              campaignId: campaignRecipients.campaignId,
              status: campaignRecipients.status,
              errorMessage: campaignRecipients.errorMessage,
            })
            .from(campaignRecipients)
            .where(
              and(
                inArray(campaignRecipients.campaignId, campaignIds),
                inArray(campaignRecipients.status, ['failed', 'bounced'])
              )
            )
        : [];

    // Failure reason breakdown
    const reasonMap = new Map<string, { reason: string; channel: 'whatsapp' | 'email'; count: number }>();
    for (const row of issueRecipients) {
      const ch = (campaignChannelById.get(row.campaignId) === 'email' ? 'email' : 'whatsapp') as
        | 'whatsapp'
        | 'email';
      const cleaned = (row.errorMessage || (row.status === 'bounced' ? 'Recipient address bounced' : 'Unknown provider error'))
        .trim()
        .slice(0, 120);
      const key = `${ch}::${cleaned.toLowerCase()}`;
      const existing = reasonMap.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        reasonMap.set(key, { reason: cleaned, channel: ch, count: 1 });
      }
    }
    const failureReasons = Array.from(reasonMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    // Template performance leaderboard
    const templateMetaById = new Map(userTemplates.map((t) => [t.id, t]));
    const tplStatsMap = new Map<
      number,
      {
        templateId: number;
        name: string;
        channel: 'whatsapp' | 'email';
        templateCategory: string;
        campaignsCount: number;
        totalSent: number;
        deliveredCount: number;
        readCount: number;
        issuesCount: number;
      }
    >();

    for (const c of userCampaigns) {
      if (!c.templateId) continue;
      const meta = templateMetaById.get(c.templateId);
      if (!meta) continue;
      const entry = tplStatsMap.get(c.templateId) || {
        templateId: c.templateId,
        name: meta.name,
        channel: (meta.channel === 'email' ? 'email' : 'whatsapp') as 'whatsapp' | 'email',
        templateCategory: meta.templateCategory,
        campaignsCount: 0,
        totalSent: 0,
        deliveredCount: 0,
        readCount: 0,
        issuesCount: 0,
      };
      entry.campaignsCount += 1;
      entry.totalSent += c.sentCount;
      entry.deliveredCount += Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount);
      entry.readCount += c.readCount;
      entry.issuesCount += c.failedCount + c.bouncedCount;
      tplStatsMap.set(c.templateId, entry);
    }

    const templatePerformance = Array.from(tplStatsMap.values())
      .map((item) => ({
        ...item,
        deliveryRate: item.totalSent > 0 ? Math.min(100, Math.round((item.deliveredCount / item.totalSent) * 100)) : 0,
        readRate: item.totalSent > 0 ? Math.min(100, Math.round((item.readCount / item.totalSent) * 100)) : 0,
      }))
      .sort((a, b) => b.campaignsCount - a.campaignsCount || b.deliveryRate - a.deliveryRate);

    // Hourly send-window performance (0-23 UTC)
    const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      campaignsCount: 0,
      sent: 0,
      delivered: 0,
      read: 0,
      issues: 0,
    }));

    for (const c of userCampaigns) {
      if (c.sentCount <= 0) continue;
      const refDate = c.completedAt ? new Date(c.completedAt) : new Date(c.createdAt);
      const hr = refDate.getUTCHours();
      const b = hourBuckets[hr];
      if (!b) continue;
      b.campaignsCount += 1;
      b.sent += c.sentCount;
      b.delivered += Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount);
      b.read += c.readCount;
      b.issues += c.failedCount + c.bouncedCount;
    }

    const hourlyPerformance = hourBuckets.map((b) => ({
      ...b,
      deliveryRate: b.sent > 0 ? Math.min(100, Math.round((b.delivered / b.sent) * 100)) : 0,
      readRate: b.sent > 0 ? Math.min(100, Math.round((b.read / b.sent) * 100)) : 0,
    }));

    const activeHours = hourlyPerformance.filter((h) => h.sent > 0);
    const bestHour =
      activeHours.length > 0
        ? [...activeHours].sort(
            (a, b) => b.deliveryRate - a.deliveryRate || b.readRate - a.readRate || b.sent - a.sent
          )[0]
        : null;

    const totalSent = userCampaigns.reduce((acc, c) => acc + c.sentCount, 0);
    const deliveredCount = userCampaigns.reduce(
      (acc, c) => acc + Math.max(c.deliveredCount, c.sentCount - c.failedCount - c.bouncedCount),
      0
    );
    const readCount = userCampaigns.reduce((acc, c) => acc + c.readCount, 0);
    const bouncedCount = userCampaigns.reduce((acc, c) => acc + c.bouncedCount, 0);
    const failedCount = userCampaigns.reduce((acc, c) => acc + c.failedCount, 0);

    res.json({
      days: daysNum ? String(daysNum) : 'all',
      summary: {
        totalCampaigns: userCampaigns.length,
        totalSent,
        deliveredCount,
        readCount,
        bouncedCount,
        failedCount,
        deliveryRate: totalSent > 0 ? Math.min(100, Math.round((deliveredCount / totalSent) * 100)) : 0,
        readRate: totalSent > 0 ? Math.min(100, Math.round((readCount / totalSent) * 100)) : 0,
      },
      bestHour,
      templatePerformance,
      failureReasons,
      hourlyPerformance,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || 'Failed to compute delivery insights' });
  }
});

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtml = path.join(distPath, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      console.warn('Warning: dist/index.html not found. Run "npm run build" before starting in production.');
    }
    app.use(express.static(distPath, { maxAge: '1d', index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`ConnectFlow server listening on http://0.0.0.0:${PORT} (${process.env.NODE_ENV || 'development'})`);
  });

  const schedulerBaseUrl = process.env.APP_URL || `http://127.0.0.1:${PORT}`;
  const schedulerInterval = setInterval(() => {
    void processAllDueScheduledCampaigns(schedulerBaseUrl);
  }, 30000);
  schedulerInterval.unref();

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down ConnectFlow server...`);
    clearInterval(schedulerInterval);
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
