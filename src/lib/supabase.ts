import { createClient } from '@supabase/supabase-js';
import { apiFetch } from '../utils/apiClient.ts';

// Supabase project credentials for irncymdscgeucoacwzfg
export const SUPABASE_URL = ((import.meta as any).env?.VITE_SUPABASE_URL as string) || 'https://irncymdscgeucoacwzfg.supabase.co';
export const SUPABASE_ANON_KEY = ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY as string) || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlybmN5bWRzY2dldWNvYWN3emZnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE1NTY4MjQsImV4cCI6MjEwNzEzMjgyNH0.7H0wXKnYtxx_DGQy3n-S6Kh95GBKhUSAiVRERUzVbE8';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/**
 * Health check / test connection with PostgreSQL backend & Supabase endpoint
 */
export async function testSupabaseConnection() {
  try {
    const start = performance.now();
    const dbRes = await apiFetch('/api/db/health');
    const latency = Math.round(performance.now() - start);

    if (!dbRes.ok) {
      const errBody = await dbRes.json().catch(() => ({}));
      return {
        success: false,
        error: errBody.error || 'No autorizado o sin conexión con PostgreSQL.',
        latency,
      };
    }

    const dbHealth = await dbRes.json();

    // Check Supabase REST gateway reachability without exposing table rows to anon
    let supabaseGatewayOk = false;
    try {
      const ping = await fetch(`${SUPABASE_URL}/rest/v1/`, {
        headers: { apikey: SUPABASE_ANON_KEY },
      });
      supabaseGatewayOk = ping.ok || ping.status === 401 || ping.status === 403;
    } catch {
      supabaseGatewayOk = false;
    }

    return {
      success: true,
      count: dbHealth.companiesCount ?? 0,
      tablesCount: dbHealth.tablesCount ?? 0,
      rlsEnabledCount: dbHealth.rlsEnabledCount ?? 0,
      supabaseGatewayOk,
      latency,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'Error de conexión a PostgreSQL / Supabase',
      latency: 0,
    };
  }
}
