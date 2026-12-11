-- ==============================================================================
-- FINTEKIA ERP - MIGRACIÓN FASE D: ENDURECIMIENTO RLS + TABLA RBAC COMPANY_USERS
-- Archivo: 20261211000000_harden_rls_and_rbac.sql
-- Proyecto Supabase: irncymdscgeucoacwzfg
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.company_users (
  id SERIAL PRIMARY KEY,
  user_uid TEXT NOT NULL REFERENCES public.users(uid) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'Vendedor',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  CONSTRAINT uq_company_users_uid_company UNIQUE (user_uid, company_id)
);

CREATE INDEX IF NOT EXISTS idx_company_users_uid ON public.company_users(user_uid);
CREATE INDEX IF NOT EXISTS idx_company_users_company ON public.company_users(company_id);

-- Habilitar RLS en todas las tablas
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terceros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Eliminar políticas abiertas heredadas
DROP POLICY IF EXISTS "Permitir lectura publica a companies" ON public.companies;
DROP POLICY IF EXISTS "Permitir escritura autorizada a companies" ON public.companies;
DROP POLICY IF EXISTS "Permitir acceso a users" ON public.users;
DROP POLICY IF EXISTS "Permitir acceso a terceros" ON public.terceros;
DROP POLICY IF EXISTS "Permitir acceso a products" ON public.products;
DROP POLICY IF EXISTS "Permitir acceso a vouchers" ON public.vouchers;
DROP POLICY IF EXISTS "Permitir acceso a inventory" ON public.inventory;
DROP POLICY IF EXISTS "Permitir acceso a bank_accounts" ON public.bank_accounts;
DROP POLICY IF EXISTS "Permitir acceso a app_settings" ON public.app_settings;

-- Bloquear acceso directo anónimo o autenticado vía PostgREST público
REVOKE ALL ON TABLE public.companies FROM anon, authenticated;
REVOKE ALL ON TABLE public.users FROM anon, authenticated;
REVOKE ALL ON TABLE public.company_users FROM anon, authenticated;
REVOKE ALL ON TABLE public.terceros FROM anon, authenticated;
REVOKE ALL ON TABLE public.products FROM anon, authenticated;
REVOKE ALL ON TABLE public.vouchers FROM anon, authenticated;
REVOKE ALL ON TABLE public.inventory FROM anon, authenticated;
REVOKE ALL ON TABLE public.bank_accounts FROM anon, authenticated;
REVOKE ALL ON TABLE public.app_settings FROM anon, authenticated;

-- Acceso exclusivo para backend (service_role / conexión PostgreSQL del servidor Express)
DROP POLICY IF EXISTS "service_role_only_companies" ON public.companies;
CREATE POLICY "service_role_only_companies" ON public.companies FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_users" ON public.users;
CREATE POLICY "service_role_only_users" ON public.users FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_company_users" ON public.company_users;
CREATE POLICY "service_role_only_company_users" ON public.company_users FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_terceros" ON public.terceros;
CREATE POLICY "service_role_only_terceros" ON public.terceros FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_products" ON public.products;
CREATE POLICY "service_role_only_products" ON public.products FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_vouchers" ON public.vouchers;
CREATE POLICY "service_role_only_vouchers" ON public.vouchers FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_inventory" ON public.inventory;
CREATE POLICY "service_role_only_inventory" ON public.inventory FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_bank_accounts" ON public.bank_accounts;
CREATE POLICY "service_role_only_bank_accounts" ON public.bank_accounts FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "service_role_only_app_settings" ON public.app_settings;
CREATE POLICY "service_role_only_app_settings" ON public.app_settings FOR ALL TO service_role USING (true) WITH CHECK (true);
