import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { appSettings } from '../db/schema.ts';

export type SecurityAuditSeverity = 'info' | 'warning' | 'critical';

export interface ServerAuditLogEntry {
  id: string;
  timestamp: string;
  userName: string;
  userEmail?: string;
  userRole: string;
  action: string;
  details: string;
  severity: SecurityAuditSeverity;
  companyId?: string;
  companyName?: string;
  ip?: string;
}

const AUDIT_LOGS_KEY = 'security_audit_logs_v1';
const MAX_AUDIT_ENTRIES = 500;

export async function listSecurityAuditLogs(limit = 200): Promise<ServerAuditLogEntry[]> {
  try {
    const rows = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.key, AUDIT_LOGS_KEY));

    if (rows.length === 0 || !Array.isArray(rows[0].value)) {
      return [];
    }

    const entries = rows[0].value as ServerAuditLogEntry[];
    return entries.slice(0, Math.min(MAX_AUDIT_ENTRIES, Math.max(1, limit)));
  } catch (err) {
    console.error('Failed to list security audit logs:', err);
    return [];
  }
}

export async function recordSecurityAuditEvent(
  entry: Omit<ServerAuditLogEntry, 'id' | 'timestamp'>
): Promise<void> {
  try {
    const newEntry: ServerAuditLogEntry = {
      id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      userName: String(entry.userName || 'Sistema').slice(0, 120),
      ...(entry.userEmail ? { userEmail: String(entry.userEmail).slice(0, 180) } : {}),
      userRole: String(entry.userRole || 'Sistema').slice(0, 40),
      action: String(entry.action || 'SYSTEM_EVENT').slice(0, 80),
      details: String(entry.details || '').slice(0, 500),
      severity: entry.severity || 'info',
      ...(entry.companyId ? { companyId: String(entry.companyId).slice(0, 120) } : {}),
      ...(entry.companyName ? { companyName: String(entry.companyName).slice(0, 180) } : {}),
      ...(entry.ip ? { ip: String(entry.ip).slice(0, 64) } : {}),
    };

    const existing = await listSecurityAuditLogs(MAX_AUDIT_ENTRIES);
    const updated = [newEntry, ...existing].slice(0, MAX_AUDIT_ENTRIES);

    await db
      .insert(appSettings)
      .values({
        key: AUDIT_LOGS_KEY,
        value: updated,
      })
      .onConflictDoUpdate({
        target: appSettings.key,
        set: {
          value: updated,
          updatedAt: new Date(),
        },
      });
  } catch (err) {
    console.error('Failed to record security audit event:', err);
  }
}
