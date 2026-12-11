import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  clearMemoryAuthToken,
  setMemoryAuthToken,
} from '../utils/apiClient.ts';
import { ErpRole } from '../utils/rbac.ts';

export interface ERPUserSession {
  uid: string;
  name: string;
  email: string;
  role: ErpRole;
  cargo: string;
  allowedCompanyIds?: string[];
}

interface AuthContextType {
  erpUser: ERPUserSession | null;
  idToken: string | null;
  loading: boolean;
  isAuthenticated: boolean;
  requiresSetup: boolean;
  signInWithEmail: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  signUpWithEmail: (name: string, email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  bootstrapAdmin: (name: string, email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  refreshAuthStatus: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  erpUser: null,
  idToken: null,
  loading: false,
  isAuthenticated: false,
  requiresSetup: false,
  signInWithEmail: async () => ({ success: false }),
  signUpWithEmail: async () => ({ success: false }),
  bootstrapAdmin: async () => ({ success: false }),
  refreshAuthStatus: async () => {},
  signOutUser: async () => {},
});

const LEGACY_AUTH_STORAGE_KEY = 'fintekia_auth_session';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Seguridad: la sesión autenticada y el Bearer token permanecen exclusivamente en memoria JS
  const [erpUser, setErpUser] = useState<ERPUserSession | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [requiresSetup, setRequiresSetup] = useState(false);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = await res.json();
        setRequiresSetup(Boolean(data.requiresSetup));
      }
    } catch {
      // No cambiar estado si falla la red temporalmente
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
    } catch {
      // Ignorar si storage no está disponible
    }
    refreshAuthStatus();
  }, [refreshAuthStatus]);

  const applyAuthenticatedSession = (
    userPayload: {
      uid: string;
      name: string;
      email: string;
      role: ErpRole;
      cargo?: string;
      allowedCompanyIds?: string[];
    },
    token: string
  ) => {
    setMemoryAuthToken(token);
    setIdToken(token);
    setErpUser({
      uid: userPayload.uid,
      name: userPayload.name,
      email: userPayload.email,
      role: userPayload.role,
      cargo: userPayload.cargo || 'Usuario ERP',
      allowedCompanyIds: userPayload.allowedCompanyIds || [],
    });
  };

  const signInWithEmail = async (
    emailInput: string,
    pass: string
  ): Promise<{ success: boolean; error?: string }> => {
    setLoading(true);
    const email = emailInput.trim().toLowerCase();

    if (!email || !pass) {
      setLoading(false);
      return { success: false, error: 'Ingrese su correo electrónico y contraseña.' };
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: pass }),
      });

      const data = await res.json();
      if (res.ok && data?.success && data?.token && data?.user) {
        applyAuthenticatedSession(data.user, data.token);
        return { success: true };
      }

      return {
        success: false,
        error: data?.error || 'Correo electrónico o contraseña incorrectos.',
      };
    } catch {
      return {
        success: false,
        error: 'Error de conexión al validar credenciales con el servidor.',
      };
    } finally {
      setLoading(false);
    }
  };

  const signUpWithEmail = async (
    name: string,
    email: string,
    pass: string
  ): Promise<{ success: boolean; error?: string }> => {
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim().toLowerCase(), password: pass }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { success: false, error: data?.error || 'No se pudo completar el registro.' };
      }

      applyAuthenticatedSession(data.user, data.token);
      await refreshAuthStatus();
      return { success: true };
    } catch {
      return { success: false, error: 'Error de red al registrar la cuenta.' };
    } finally {
      setLoading(false);
    }
  };

  const bootstrapAdmin = async (
    name: string,
    email: string,
    pass: string
  ): Promise<{ success: boolean; error?: string }> => {
    setLoading(true);
    try {
      const res = await fetch('/api/auth/bootstrap-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim().toLowerCase(), password: pass }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success || !data?.token || !data?.user) {
        return { success: false, error: data?.error || 'No se pudo configurar el administrador.' };
      }

      applyAuthenticatedSession(data.user, data.token);
      setRequiresSetup(false);
      return { success: true };
    } catch {
      return { success: false, error: 'Error de red al configurar el administrador inicial.' };
    } finally {
      setLoading(false);
    }
  };

  const signOutUser = async () => {
    clearMemoryAuthToken();
    setErpUser(null);
    setIdToken(null);
    try {
      localStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
    } catch {
      // Ignorar
    }
  };

  const isAuthenticated = Boolean(erpUser && idToken);

  return (
    <AuthContext.Provider
      value={{
        erpUser,
        idToken,
        loading,
        isAuthenticated,
        requiresSetup,
        signInWithEmail,
        signUpWithEmail,
        bootstrapAdmin,
        refreshAuthStatus,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
