import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { appSettings } from '../db/schema.ts';
import {
  countActiveAdmins,
  deleteUserByUid,
  getOrCreateUser,
  getUserByEmail,
  getUserByUid,
  getUserCompanyAssignments,
  getUsersCount,
  getUsersWithCompanyAssignments,
  updateUserByUid,
  upsertCompanyUserAssignments,
} from '../db/users.ts';
import { ErpRole, normalizeErpRole, VALID_ERP_ROLES } from '../utils/rbac.ts';

export type { ErpRole };

export interface StoredCredentialRecord {
  uid: string;
  email: string;
  name: string;
  role: ErpRole;
  cargo: string;
  passwordHash: string;
  active: boolean;
  createdAt: string;
}

export interface SessionTokenPayload {
  uid: string;
  email: string;
  name: string;
  role: ErpRole;
  cargo: string;
  tokenType: 'fintekia_session';
  iat: number;
  exp: number;
}

export interface SanitizedUserProfile {
  id: string;
  uid: string;
  name: string;
  email: string;
  role: ErpRole;
  cargo: string;
  active: boolean;
  dateCreated: string;
  allowedCompanyIds: string[];
  hasPassword: boolean;
}

const AUTH_CREDENTIALS_KEY = 'auth_credentials_v1';
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 horas

// Secret de firma en memoria si no existe SESSION_SECRET en entorno
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SESSION_SECRET;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(email: string): boolean {
  return email.length > 0 && email.length <= 180 && EMAIL_REGEX.test(email);
}

export function isValidErpRole(value: unknown): value is ErpRole {
  return typeof value === 'string' && (VALID_ERP_ROLES as readonly string[]).includes(value);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;

  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signSessionToken(user: {
  uid: string;
  email: string;
  name: string;
  role: ErpRole;
  cargo: string;
}): { token: string; expiresAt: number } {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SECONDS;
  const payload: SessionTokenPayload = {
    uid: user.uid,
    email: user.email,
    name: user.name,
    role: user.role,
    cargo: user.cargo,
    tokenType: 'fintekia_session',
    iat: now,
    exp,
  };

  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest('base64url');

  return {
    token: `${signingInput}.${sigB64}`,
    expiresAt: exp * 1000,
  };
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(signingInput)
      .digest();
    const actualSig = Buffer.from(sigB64, 'base64url');

    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (payload.tokenType !== 'fintekia_session') return null;

    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= now) return null;
    if (!payload.uid || !payload.email || !payload.role) return null;

    return payload;
  } catch {
    return null;
  }
}

async function loadCredentialsMap(): Promise<Record<string, StoredCredentialRecord>> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, AUTH_CREDENTIALS_KEY));

  if (rows.length === 0 || !rows[0].value || typeof rows[0].value !== 'object') {
    return {};
  }
  return rows[0].value as Record<string, StoredCredentialRecord>;
}

async function saveCredentialsMap(map: Record<string, StoredCredentialRecord>): Promise<void> {
  await db
    .insert(appSettings)
    .values({
      key: AUTH_CREDENTIALS_KEY,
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

function getConfiguredEnvAdminPassword(): string | null {
  const val = process.env.ADMIN_INITIAL_PASSWORD || process.env.ADMIN_PASSCODE || '';
  return val.trim().length >= 8 ? val.trim() : null;
}

export async function getAuthBootstrapStatus(): Promise<{
  initialized: boolean;
  requiresSetup: boolean;
}> {
  const creds = await loadCredentialsMap();
  const hasAdminCredential = Object.values(creds).some(
    (c) => c.role === 'Admin' && c.active !== false && Boolean(c.passwordHash)
  );
  const hasEnvPasscode = Boolean(getConfiguredEnvAdminPassword());

  return {
    initialized: hasAdminCredential || hasEnvPasscode,
    requiresSetup: !hasAdminCredential && !hasEnvPasscode,
  };
}

export async function bootstrapInitialAdmin(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{
  user: Omit<StoredCredentialRecord, 'passwordHash'> & { allowedCompanyIds: string[] };
  token: string;
  expiresAt: number;
}> {
  const email = params.email.toLowerCase().trim();
  const name = params.name.trim();
  const password = params.password;

  if (!isValidEmail(email)) {
    throw new Error('Ingrese un correo electrónico válido.');
  }
  if (!name || name.length < 2 || name.length > 120) {
    throw new Error('Ingrese un nombre de administrador válido (2 a 120 caracteres).');
  }
  if (!password || password.length < 8 || password.length > 256) {
    throw new Error('La contraseña debe tener entre 8 y 256 caracteres.');
  }

  const status = await getAuthBootstrapStatus();
  if (!status.requiresSetup) {
    throw new Error('El administrador inicial ya fue configurado.');
  }

  const creds = await loadCredentialsMap();
  const existingDbUser = await getUserByEmail(email);
  const uid = existingDbUser?.uid || `usr-admin-${crypto.randomUUID()}`;

  const record: StoredCredentialRecord = {
    uid,
    email,
    name: existingDbUser?.name || name,
    role: 'Admin',
    cargo: existingDbUser?.cargo || 'Administrador General',
    passwordHash: hashPassword(password),
    active: true,
    createdAt: new Date().toISOString(),
  };

  creds[email] = record;
  await saveCredentialsMap(creds);

  await getOrCreateUser(record.uid, record.email, record.name, 'Admin', record.cargo);
  const assignments = await getUserCompanyAssignments(record.uid);

  const { token, expiresAt } = signSessionToken(record);
  const { passwordHash: _omit, ...publicUser } = record;
  return {
    user: {
      ...publicUser,
      allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
    },
    token,
    expiresAt,
  };
}

export async function authenticateWithPassword(
  emailInput: string,
  passwordInput: string
): Promise<{
  user: Omit<StoredCredentialRecord, 'passwordHash'> & { allowedCompanyIds: string[] };
  token: string;
  expiresAt: number;
}> {
  const email = emailInput.toLowerCase().trim();
  const password = passwordInput || '';

  if (!email || !password) {
    throw new Error('Correo electrónico y contraseña requeridos.');
  }

  const creds = await loadCredentialsMap();
  const stored = creds[email];

  const envPass = getConfiguredEnvAdminPassword();
  const existingDbUser = await getUserByEmail(email);

  const envPassMatches = (() => {
    if (!envPass) return false;
    const a = Buffer.from(password, 'utf8');
    const b = Buffer.from(envPass, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  })();

  if (envPassMatches && existingDbUser?.role === 'Admin') {
    if (existingDbUser.active === false) {
      throw new Error('Esta cuenta se encuentra desactivada.');
    }
    const assignments = await getUserCompanyAssignments(existingDbUser.uid);
    const userPayload = {
      uid: existingDbUser.uid,
      email: existingDbUser.email,
      name: existingDbUser.name || email.split('@')[0],
      role: 'Admin' as ErpRole,
      cargo: existingDbUser.cargo || 'Administrador General',
      active: true,
      createdAt: existingDbUser.createdAt?.toISOString() || new Date().toISOString(),
      allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
    };
    const { token, expiresAt } = signSessionToken(userPayload);
    return { user: userPayload, token, expiresAt };
  }

  if (!stored || !verifyPassword(password, stored.passwordHash)) {
    throw new Error('Credenciales inválidas.');
  }

  if (stored.active === false || existingDbUser?.active === false) {
    throw new Error('Esta cuenta se encuentra bloqueada o inactiva.');
  }

  const resolvedUid = existingDbUser?.uid || stored.uid;
  const authoritativeRole = normalizeErpRole(existingDbUser?.role || stored.role);
  const assignments = await getUserCompanyAssignments(resolvedUid);

  const authoritativeUser = {
    uid: resolvedUid,
    email: stored.email,
    name: existingDbUser?.name || stored.name,
    role: authoritativeRole,
    cargo: existingDbUser?.cargo || stored.cargo,
    active: true,
    createdAt: stored.createdAt,
    allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
  };

  const { token, expiresAt } = signSessionToken(authoritativeUser);
  return { user: authoritativeUser, token, expiresAt };
}

export async function verifyBackupAuthorization(
  adminEmail: string,
  credentialInput: string
): Promise<boolean> {
  const secret = (credentialInput || '').trim();
  if (!secret) return false;

  const configuredPin = process.env.BACKUP_ADMIN_PIN?.trim() || '';
  if (configuredPin.length >= 4) {
    const a = Buffer.from(secret, 'utf8');
    const b = Buffer.from(configuredPin, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  const envAdminPass = getConfiguredEnvAdminPassword();
  if (envAdminPass) {
    const a = Buffer.from(secret, 'utf8');
    const b = Buffer.from(envAdminPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  const email = adminEmail.toLowerCase().trim();
  const creds = await loadCredentialsMap();
  const stored = creds[email];
  if (stored?.passwordHash && verifyPassword(secret, stored.passwordHash)) {
    return true;
  }

  return false;
}

export async function verifyCompanySwitchAuthorization(params: {
  role: ErpRole;
  allowedCompanyIds: string[];
  targetCompanyId: string;
  credentialInput?: string;
}): Promise<{ authorized: boolean; reason?: string }> {
  const { role, allowedCompanyIds, targetCompanyId, credentialInput } = params;
  if (!targetCompanyId || targetCompanyId.length > 120) {
    return { authorized: false, reason: 'Identificador de empresa destino inválido.' };
  }

  if (allowedCompanyIds.length > 0 && !allowedCompanyIds.includes(targetCompanyId) && role !== 'Admin') {
    return {
      authorized: false,
      reason: 'Acceso denegado: no tienes permisos asignados para esta empresa.',
    };
  }

  if (role === 'Admin' || allowedCompanyIds.includes(targetCompanyId)) {
    return { authorized: true };
  }

  const secret = (credentialInput || '').trim();
  if (!secret) {
    return {
      authorized: false,
      reason: 'Ingresa la clave o PIN de autorización de Administrador configurada en el servidor.',
    };
  }

  const configuredPin = process.env.BACKUP_ADMIN_PIN?.trim() || '';
  if (configuredPin.length >= 4) {
    const a = Buffer.from(secret, 'utf8');
    const b = Buffer.from(configuredPin, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { authorized: true };
    }
  }

  const envAdminPass = getConfiguredEnvAdminPassword();
  if (envAdminPass) {
    const a = Buffer.from(secret, 'utf8');
    const b = Buffer.from(envAdminPass, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { authorized: true };
    }
  }

  const creds = await loadCredentialsMap();
  for (const record of Object.values(creds)) {
    if (record.role === 'Admin' && record.active !== false && record.passwordHash) {
      if (verifyPassword(secret, record.passwordHash)) {
        return { authorized: true };
      }
    }
  }

  return {
    authorized: false,
    reason: 'Autorización inválida. Verifica la clave o PIN de Administrador.',
  };
}

export async function registerStandardUser(params: {
  name: string;
  email: string;
  password: string;
}): Promise<{
  user: Omit<StoredCredentialRecord, 'passwordHash'> & { allowedCompanyIds: string[] };
  token: string;
  expiresAt: number;
}> {
  const email = params.email.toLowerCase().trim();
  const name = params.name.trim();
  const password = params.password;

  if (!name || name.length < 2 || name.length > 120) {
    throw new Error('El nombre debe tener entre 2 y 120 caracteres.');
  }
  if (!isValidEmail(email)) {
    throw new Error('Ingrese un correo electrónico válido.');
  }
  if (!password || password.length < 8 || password.length > 256) {
    throw new Error('La contraseña debe tener entre 8 y 256 caracteres.');
  }

  const creds = await loadCredentialsMap();
  if (creds[email]) {
    throw new Error('Ya existe una cuenta registrada con este correo.');
  }

  const existingDbUser = await getUserByEmail(email);
  if (existingDbUser) {
    throw new Error('Este correo ya está registrado. Inicie sesión con su contraseña.');
  }

  // Seguridad: el registro público nunca otorga rol Admin si ya existe un usuario en el sistema
  const totalUsers = await getUsersCount();
  const role: ErpRole = totalUsers === 0 ? 'Admin' : 'Vendedor';
  const cargo = role === 'Admin' ? 'Administrador General' : 'Usuario Estándar ERP';
  const uid = `usr-${crypto.randomUUID()}`;

  const record: StoredCredentialRecord = {
    uid,
    email,
    name,
    role,
    cargo,
    passwordHash: hashPassword(password),
    active: true,
    createdAt: new Date().toISOString(),
  };

  creds[email] = record;
  await saveCredentialsMap(creds);
  await getOrCreateUser(uid, email, name, role, cargo);
  const assignments = await getUserCompanyAssignments(uid);

  const { token, expiresAt } = signSessionToken(record);
  const { passwordHash: _omit, ...publicUser } = record;
  return {
    user: {
      ...publicUser,
      allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
    },
    token,
    expiresAt,
  };
}

export async function resolveAuthoritativeUserByTokenIdentity(identity: {
  uid: string;
  email: string;
  name?: string;
}): Promise<{
  uid: string;
  email: string;
  name: string;
  role: ErpRole;
  cargo: string;
  active: boolean;
  allowedCompanyIds: string[];
  companyRoles: Record<string, ErpRole>;
} | null> {
  let dbUser = await getUserByUid(identity.uid);
  if (!dbUser && identity.email) {
    dbUser = await getUserByEmail(identity.email.toLowerCase().trim());
  }

  if (!dbUser || dbUser.active === false) {
    return null;
  }

  const assignments = await getUserCompanyAssignments(dbUser.uid);
  const companyRoles: Record<string, ErpRole> = {};
  const allowedCompanyIds: string[] = [];

  for (const a of assignments) {
    if (a.active) {
      allowedCompanyIds.push(a.companyId);
      companyRoles[a.companyId] = normalizeErpRole(a.role);
    }
  }

  return {
    uid: dbUser.uid,
    email: dbUser.email,
    name: dbUser.name || identity.name || dbUser.email.split('@')[0],
    role: normalizeErpRole(dbUser.role),
    cargo: dbUser.cargo || 'Usuario ERP',
    active: true,
    allowedCompanyIds,
    companyRoles,
  };
}

export async function listSanitizedUsers(): Promise<SanitizedUserProfile[]> {
  const [dbUsers, creds] = await Promise.all([
    getUsersWithCompanyAssignments(),
    loadCredentialsMap(),
  ]);

  return dbUsers.map((u) => {
    const emailLower = (u.email || '').toLowerCase().trim();
    const cred = creds[emailLower];
    return {
      id: u.uid,
      uid: u.uid,
      name: u.name || emailLower.split('@')[0] || 'Usuario ERP',
      email: u.email,
      role: normalizeErpRole(u.role),
      cargo: u.cargo || 'Usuario ERP',
      active: u.active !== false,
      dateCreated: u.createdAt
        ? new Date(u.createdAt).toISOString().substring(0, 10)
        : new Date().toISOString().substring(0, 10),
      allowedCompanyIds: u.allowedCompanyIds || [],
      hasPassword: Boolean(cred?.passwordHash),
    };
  });
}

export async function adminCreateUser(params: {
  name: string;
  email: string;
  password: string;
  role: string;
  cargo?: string;
  active?: boolean;
  allowedCompanyIds?: string[];
}): Promise<SanitizedUserProfile> {
  const name = (params.name || '').trim();
  const email = (params.email || '').toLowerCase().trim();
  const password = params.password || '';

  if (!name || name.length < 2 || name.length > 120) {
    throw new Error('El nombre completo debe tener entre 2 y 120 caracteres.');
  }
  if (!isValidEmail(email)) {
    throw new Error('Ingrese un correo electrónico válido.');
  }
  if (!password || password.length < 8 || password.length > 256) {
    throw new Error('La contraseña inicial debe tener entre 8 y 256 caracteres.');
  }
  if (!isValidErpRole(params.role)) {
    throw new Error('Rol RBAC inválido. Permitidos: Admin, Contador, Vendedor, Operario.');
  }

  const existingDbUser = await getUserByEmail(email);
  const creds = await loadCredentialsMap();
  if (existingDbUser || creds[email]) {
    throw new Error('Ya existe un usuario registrado con ese correo electrónico.');
  }

  const uid = `usr-${crypto.randomUUID()}`;
  const cargo = (params.cargo || '').trim() || (
    params.role === 'Admin'
      ? 'Administrador del Sistema'
      : params.role === 'Contador'
      ? 'Analista Contable'
      : params.role === 'Vendedor'
      ? 'Asesor Comercial'
      : 'Operador de Planta'
  );
  const active = params.active !== false;

  const createdUser = await getOrCreateUser(uid, email, name, params.role, cargo);
  if (!active) {
    await updateUserByUid(uid, { active: false });
  }
  if (params.allowedCompanyIds && params.allowedCompanyIds.length > 0) {
    await upsertCompanyUserAssignments(uid, params.role, params.allowedCompanyIds, active);
  }

  creds[email] = {
    uid,
    email,
    name,
    role: params.role,
    cargo,
    passwordHash: hashPassword(password),
    active,
    createdAt: new Date().toISOString(),
  };
  await saveCredentialsMap(creds);

  const assignments = await getUserCompanyAssignments(uid);
  return {
    id: createdUser.uid,
    uid: createdUser.uid,
    name,
    email,
    role: params.role,
    cargo,
    active,
    dateCreated: new Date().toISOString().substring(0, 10),
    allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
    hasPassword: true,
  };
}

export async function adminUpdateUser(
  targetUid: string,
  patch: {
    name?: string;
    email?: string;
    role?: string;
    cargo?: string;
    active?: boolean;
    password?: string;
    allowedCompanyIds?: string[];
  },
  actorUid: string
): Promise<SanitizedUserProfile> {
  const existing = await getUserByUid(targetUid);
  if (!existing) {
    throw new Error('Usuario no encontrado en la base de datos.');
  }

  if (patch.role !== undefined && !isValidErpRole(patch.role)) {
    throw new Error('Rol RBAC inválido.');
  }
  if (patch.password !== undefined && patch.password.length > 0 && (patch.password.length < 8 || patch.password.length > 256)) {
    throw new Error('La nueva contraseña debe tener entre 8 y 256 caracteres.');
  }

  const nextRole = patch.role !== undefined ? (patch.role as ErpRole) : normalizeErpRole(existing.role);
  const nextActive = patch.active !== undefined ? Boolean(patch.active) : existing.active !== false;

  if (targetUid === actorUid && !nextActive) {
    throw new Error('No puedes desactivar tu propia sesión de administrador.');
  }
  if (targetUid === actorUid && existing.role === 'Admin' && nextRole !== 'Admin') {
    throw new Error('No puedes degradar tu propio rol de Administrador.');
  }

  if (existing.role === 'Admin' && (nextRole !== 'Admin' || !nextActive)) {
    const adminCount = await countActiveAdmins();
    if (adminCount <= 1) {
      throw new Error('Debe existir al menos un Administrador activo en el sistema.');
    }
  }

  const nextEmail = patch.email !== undefined ? patch.email.toLowerCase().trim() : existing.email.toLowerCase().trim();
  if (!isValidEmail(nextEmail)) {
    throw new Error('Correo electrónico inválido.');
  }

  if (nextEmail !== existing.email.toLowerCase().trim()) {
    const conflict = await getUserByEmail(nextEmail);
    if (conflict && conflict.uid !== targetUid) {
      throw new Error('Ese correo electrónico ya pertenece a otro usuario.');
    }
  }

  const nextName = (patch.name !== undefined ? patch.name.trim() : (existing.name || nextEmail.split('@')[0])).slice(0, 120);
  const nextCargo = (patch.cargo !== undefined ? patch.cargo.trim() : (existing.cargo || 'Usuario ERP')).slice(0, 120);

  const updatedDb = await updateUserByUid(targetUid, {
    name: nextName,
    email: nextEmail,
    role: nextRole,
    cargo: nextCargo,
    active: nextActive,
  });

  if (!updatedDb) {
    throw new Error('No se pudo actualizar el usuario.');
  }

  if (patch.allowedCompanyIds !== undefined) {
    await upsertCompanyUserAssignments(targetUid, nextRole, patch.allowedCompanyIds, nextActive);
  } else {
    const existingAssignments = await getUserCompanyAssignments(targetUid);
    if (existingAssignments.length > 0) {
      await upsertCompanyUserAssignments(
        targetUid,
        nextRole,
        existingAssignments.map((a) => a.companyId),
        nextActive
      );
    }
  }

  const creds = await loadCredentialsMap();
  const oldEmail = existing.email.toLowerCase().trim();
  const existingCred = creds[oldEmail] || Object.values(creds).find((c) => c.uid === targetUid);

  if (oldEmail !== nextEmail && creds[oldEmail]) {
    delete creds[oldEmail];
  }

  if (existingCred || (patch.password && patch.password.length >= 8)) {
    creds[nextEmail] = {
      uid: targetUid,
      email: nextEmail,
      name: nextName,
      role: nextRole,
      cargo: nextCargo,
      passwordHash:
        patch.password && patch.password.length >= 8
          ? hashPassword(patch.password)
          : existingCred?.passwordHash || '',
      active: nextActive,
      createdAt: existingCred?.createdAt || new Date().toISOString(),
    };
    await saveCredentialsMap(creds);
  }

  const assignments = await getUserCompanyAssignments(targetUid);
  return {
    id: updatedDb.uid,
    uid: updatedDb.uid,
    name: updatedDb.name || nextName,
    email: updatedDb.email,
    role: normalizeErpRole(updatedDb.role),
    cargo: updatedDb.cargo || nextCargo,
    active: updatedDb.active !== false,
    dateCreated: updatedDb.createdAt
      ? new Date(updatedDb.createdAt).toISOString().substring(0, 10)
      : new Date().toISOString().substring(0, 10),
    allowedCompanyIds: assignments.filter((a) => a.active).map((a) => a.companyId),
    hasPassword: Boolean(creds[nextEmail]?.passwordHash),
  };
}

export async function adminDeleteUser(targetUid: string, actorUid: string): Promise<void> {
  if (targetUid === actorUid) {
    throw new Error('No puedes eliminar tu propio usuario mientras estás conectado.');
  }

  const existing = await getUserByUid(targetUid);
  if (!existing) {
    throw new Error('Usuario no encontrado.');
  }

  if (existing.role === 'Admin' && existing.active !== false) {
    const adminCount = await countActiveAdmins();
    if (adminCount <= 1) {
      throw new Error('No se puede eliminar el último Administrador activo del sistema.');
    }
  }

  await deleteUserByUid(targetUid);

  const creds = await loadCredentialsMap();
  const emailLower = existing.email.toLowerCase().trim();
  let changed = false;
  if (creds[emailLower]) {
    delete creds[emailLower];
    changed = true;
  }
  for (const [k, v] of Object.entries(creds)) {
    if (v.uid === targetUid) {
      delete creds[k];
      changed = true;
    }
  }
  if (changed) {
    await saveCredentialsMap(creds);
  }
}
