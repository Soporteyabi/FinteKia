import { Request, Response, NextFunction } from 'express';
import {
  ErpRole,
  resolveAuthoritativeUserByTokenIdentity,
  verifySessionToken,
} from '../lib/authService.ts';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  name: string;
  role: ErpRole;
  cargo: string;
  allowedCompanyIds: string[];
  companyRoles: Record<string, ErpRole>;
  authProvider: 'session_jwt';
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No autorizado: falta token de autenticación.' });
  }

  const token = authHeader.split('Bearer ')[1]?.trim();
  if (!token) {
    return res.status(401).json({ error: 'No autorizado: token vacío.' });
  }

  // Verificar token de sesión firmado por el servidor FinteKia (HS256 + expiración)
  const sessionPayload = verifySessionToken(token);
  if (!sessionPayload) {
    return res.status(401).json({ error: 'No autorizado: sesión inválida o expirada.' });
  }

  try {
    const dbUser = await resolveAuthoritativeUserByTokenIdentity({
      uid: sessionPayload.uid,
      email: sessionPayload.email,
      name: sessionPayload.name,
    });

    if (!dbUser) {
      return res.status(403).json({ error: 'Cuenta inactiva, eliminada o no autorizada.' });
    }

    req.user = {
      uid: dbUser.uid,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
      cargo: dbUser.cargo,
      allowedCompanyIds: dbUser.allowedCompanyIds,
      companyRoles: dbUser.companyRoles,
      authProvider: 'session_jwt',
    };
    return next();
  } catch (err) {
    console.error('Error verificando usuario de sesión en BD:', err);
    return res.status(500).json({ error: 'Error validando sesión contra PostgreSQL.' });
  }
};

export const requireRole = (allowedRoles: ErpRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Sesión requerida.' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Acceso denegado: el rol '${req.user.role}' no tiene permisos para esta operación.`,
      });
    }

    return next();
  };
};

export function resolveEffectiveCompanyRole(
  user: AuthenticatedUser,
  companyId?: string
): ErpRole | null {
  if (!companyId) {
    return user.role;
  }
  if (user.companyRoles && user.companyRoles[companyId]) {
    return user.companyRoles[companyId];
  }
  if (user.role === 'Admin' && (!user.allowedCompanyIds || user.allowedCompanyIds.length === 0)) {
    return 'Admin';
  }
  if (user.allowedCompanyIds.includes(companyId)) {
    return user.role;
  }
  return null;
}
