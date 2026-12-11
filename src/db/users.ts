import { db, pool } from './index.ts';
import { appSettings, companies, companyUsers, users } from './schema.ts';
import { and, count, eq } from 'drizzle-orm';

export interface CompanyAssignment {
  companyId: string;
  role: string;
  active: boolean;
}

const RBAC_COMPANY_USERS_FALLBACK_KEY = 'rbac_company_users_v1';
let hasNativeCompanyUsersTable: boolean | null = null;

async function detectCompanyUsersTable(): Promise<boolean> {
  if (hasNativeCompanyUsersTable === true) return true;
  try {
    const check = await pool.query("SELECT to_regclass('public.company_users') IS NOT NULL AS exists");
    if (check.rows[0]?.exists) {
      hasNativeCompanyUsersTable = true;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function loadFallbackAssignmentsMap(): Promise<Record<string, CompanyAssignment[]>> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, RBAC_COMPANY_USERS_FALLBACK_KEY));
  if (rows.length === 0 || !rows[0].value || typeof rows[0].value !== 'object') {
    return {};
  }
  return rows[0].value as Record<string, CompanyAssignment[]>;
}

async function saveFallbackAssignmentsMap(map: Record<string, CompanyAssignment[]>): Promise<void> {
  await db
    .insert(appSettings)
    .values({
      key: RBAC_COMPANY_USERS_FALLBACK_KEY,
      value: map,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        value: map,
        updatedAt: new Date(),
      },
    });
}

export async function ensureRbacTables(): Promise<void> {
  try {
    let tableReady = await detectCompanyUsersTable();

    if (!tableReady) {
      try {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS company_users (
            id SERIAL PRIMARY KEY,
            user_uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            role TEXT NOT NULL DEFAULT 'Vendedor',
            active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMP DEFAULT NOW(),
            CONSTRAINT uq_company_users_uid_company UNIQUE (user_uid, company_id)
          );
          CREATE INDEX IF NOT EXISTS idx_company_users_uid ON company_users(user_uid);
          CREATE INDEX IF NOT EXISTS idx_company_users_company ON company_users(company_id);
        `);
        tableReady = true;
        hasNativeCompanyUsersTable = true;
      } catch {
        // Si el rol de PostgreSQL no tiene CREATE en schema public, usar respaldo en app_settings
        hasNativeCompanyUsersTable = false;
      }
    }

    if (tableReady) {
      const existingCountRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM company_users');
      const currentCount = Number(existingCountRes.rows[0]?.cnt || 0);
      if (currentCount === 0) {
        await pool.query(`
          INSERT INTO company_users (user_uid, company_id, role, active)
          SELECT u.uid, c.id, COALESCE(u.role, 'Vendedor'), COALESCE(u.active, true)
          FROM users u
          CROSS JOIN companies c
          ON CONFLICT (user_uid, company_id) DO NOTHING;
        `);
      }
      return;
    }

    // Seed no destructivo en app_settings si aún no hay asignaciones RBAC registradas
    const map = await loadFallbackAssignmentsMap();
    if (Object.keys(map).length === 0) {
      const [allUsers, allCompanies] = await Promise.all([
        db.select().from(users),
        db.select({ id: companies.id }).from(companies),
      ]);
      for (const u of allUsers) {
        map[u.uid] = allCompanies.map((c) => ({
          companyId: c.id,
          role: u.role || 'Vendedor',
          active: u.active !== false,
        }));
      }
      if (Object.keys(map).length > 0) {
        await saveFallbackAssignmentsMap(map);
      }
    }
  } catch (error) {
    console.error('Failed to ensure RBAC tables:', error);
  }
}

export async function getUserByUid(uid: string) {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid));
    return rows[0] || null;
  } catch (error) {
    console.error("Database query getUserByUid failed:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function getUserByEmail(email: string) {
  try {
    const normalized = email.toLowerCase().trim();
    const rows = await db.select().from(users).where(eq(users.email, normalized));
    return rows[0] || null;
  } catch (error) {
    console.error("Database query getUserByEmail failed:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function getUsersCount(): Promise<number> {
  try {
    const rows = await db.select({ value: count() }).from(users);
    return Number(rows[0]?.value || 0);
  } catch (error) {
    console.error("Database query getUsersCount failed:", error);
    return 0;
  }
}

export async function countActiveAdmins(): Promise<number> {
  try {
    const rows = await db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.role, 'Admin'), eq(users.active, true)));
    return Number(rows[0]?.value || 0);
  } catch (error) {
    console.error("Database query countActiveAdmins failed:", error);
    return 0;
  }
}

export async function getUserCompanyAssignments(userUid: string): Promise<CompanyAssignment[]> {
  try {
    if (await detectCompanyUsersTable()) {
      const rows = await db
        .select({
          companyId: companyUsers.companyId,
          role: companyUsers.role,
          active: companyUsers.active,
        })
        .from(companyUsers)
        .where(eq(companyUsers.userUid, userUid));
      return rows;
    }

    const map = await loadFallbackAssignmentsMap();
    return map[userUid] || [];
  } catch (error) {
    console.error("Database query getUserCompanyAssignments failed:", error);
    return [];
  }
}

export async function upsertCompanyUserAssignments(
  userUid: string,
  role: string,
  companyIds: string[] | undefined,
  active: boolean
): Promise<void> {
  try {
    let targetCompanyIds = (companyIds || []).filter(Boolean);
    if (targetCompanyIds.length === 0 && role === 'Admin') {
      const allCos = await db.select({ id: companies.id }).from(companies);
      targetCompanyIds = allCos.map((c) => c.id);
    }

    if (await detectCompanyUsersTable()) {
      await db.delete(companyUsers).where(eq(companyUsers.userUid, userUid));

      for (const companyId of targetCompanyIds) {
        await db
          .insert(companyUsers)
          .values({
            userUid,
            companyId,
            role,
            active,
          })
          .onConflictDoUpdate({
            target: [companyUsers.userUid, companyUsers.companyId],
            set: {
              role,
              active,
            },
          });
      }
      return;
    }

    const map = await loadFallbackAssignmentsMap();
    map[userUid] = targetCompanyIds.map((companyId) => ({
      companyId,
      role,
      active,
    }));
    await saveFallbackAssignmentsMap(map);
  } catch (error) {
    console.error("Database query upsertCompanyUserAssignments failed:", error);
  }
}

export async function getOrCreateUser(uid: string, email: string, name?: string, role?: string, cargo?: string) {
  try {
    const normalizedEmail = email.toLowerCase().trim();
    const assignedRole = role || 'Vendedor';
    const result = await db.insert(users)
      .values({
        uid,
        email: normalizedEmail,
        name: name || normalizedEmail.split('@')[0],
        role: assignedRole,
        cargo: cargo || 'Usuario ERP',
        active: true,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          ...(name ? { name } : {}),
        },
      })
      .returning();

    const userRow = result[0];
    if (userRow) {
      const existingAssignments = await getUserCompanyAssignments(userRow.uid);
      if (existingAssignments.length === 0) {
        const allCos = await db.select({ id: companies.id }).from(companies);
        const defaultIds = assignedRole === 'Admin'
          ? allCos.map((c) => c.id)
          : allCos.slice(0, 1).map((c) => c.id);
        if (defaultIds.length > 0) {
          await upsertCompanyUserAssignments(userRow.uid, userRow.role || assignedRole, defaultIds, true);
        }
      }
    }

    return userRow;
  } catch (error) {
    console.error("Database query getOrCreateUser failed:", error);
    throw new Error("Database operation failed. Please try again later.", { cause: error });
  }
}

export async function updateUserByUid(
  uid: string,
  patch: { name?: string; email?: string; role?: string; cargo?: string; active?: boolean }
) {
  try {
    const updateSet: Record<string, any> = {};
    if (patch.name !== undefined) updateSet.name = patch.name;
    if (patch.email !== undefined) updateSet.email = patch.email.toLowerCase().trim();
    if (patch.role !== undefined) updateSet.role = patch.role;
    if (patch.cargo !== undefined) updateSet.cargo = patch.cargo;
    if (patch.active !== undefined) updateSet.active = patch.active;

    const updated = await db
      .update(users)
      .set(updateSet)
      .where(eq(users.uid, uid))
      .returning();

    return updated[0] || null;
  } catch (error) {
    console.error("Database query updateUserByUid failed:", error);
    throw new Error("Database operation failed. Please try again later.", { cause: error });
  }
}

export async function deleteUserByUid(uid: string) {
  try {
    const deleted = await db.delete(users).where(eq(users.uid, uid)).returning();
    if (!(await detectCompanyUsersTable())) {
      const map = await loadFallbackAssignmentsMap();
      if (map[uid]) {
        delete map[uid];
        await saveFallbackAssignmentsMap(map);
      }
    }
    return deleted[0] || null;
  } catch (error) {
    console.error("Database query deleteUserByUid failed:", error);
    throw new Error("Database operation failed. Please try again later.", { cause: error });
  }
}

export async function getUsers() {
  try {
    return await db.select().from(users);
  } catch (error) {
    console.error("Database query getUsers failed:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}

export async function getUsersWithCompanyAssignments() {
  try {
    const allUsers = await db.select().from(users);

    if (await detectCompanyUsersTable()) {
      const allAssignments = await db.select().from(companyUsers);
      const assignmentsByUid = new Map<string, CompanyAssignment[]>();
      for (const row of allAssignments) {
        const list = assignmentsByUid.get(row.userUid) || [];
        list.push({
          companyId: row.companyId,
          role: row.role,
          active: row.active,
        });
        assignmentsByUid.set(row.userUid, list);
      }

      return allUsers.map((u) => {
        const assignments = assignmentsByUid.get(u.uid) || [];
        return {
          ...u,
          allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
          companyRoles: Object.fromEntries(assignments.map((a) => [a.companyId, a.role])),
        };
      });
    }

    const map = await loadFallbackAssignmentsMap();
    return allUsers.map((u) => {
      const assignments = map[u.uid] || [];
      return {
        ...u,
        allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
        companyRoles: Object.fromEntries(assignments.map((a) => [a.companyId, a.role])),
      };
    });
  } catch (error) {
    console.error("Database query getUsersWithCompanyAssignments failed:", error);
    throw new Error("Database query failed. Please try again later.", { cause: error });
  }
}
