export type ErpRole = 'Admin' | 'Contador' | 'Vendedor' | 'Operario';

export const VALID_ERP_ROLES: readonly ErpRole[] = [
  'Admin',
  'Contador',
  'Vendedor',
  'Operario',
] as const;

export function normalizeErpRole(role?: string | null): ErpRole {
  if (role === 'Admin' || role === 'Contador' || role === 'Vendedor' || role === 'Operario') {
    return role;
  }
  return 'Vendedor';
}

export const VIEW_ROLE_PERMISSIONS: Record<string, readonly ErpRole[]> = {
  dashboard: ['Admin', 'Contador', 'Vendedor'],
  facturacion: ['Admin', 'Contador', 'Vendedor'],
  pos: ['Admin', 'Contador', 'Vendedor'],
  terceros: ['Admin', 'Contador', 'Vendedor'],
  productos: ['Admin', 'Contador', 'Vendedor'],
  servicios_tech: ['Admin', 'Contador', 'Vendedor'],

  cartera: ['Admin', 'Contador'],
  compras: ['Admin', 'Contador'],
  bodegas: ['Admin', 'Contador'],
  inventario: ['Admin', 'Contador'],
  nomina: ['Admin', 'Contador'],
  comprobantes: ['Admin', 'Contador'],
  cierre_periodos: ['Admin', 'Contador'],
  bancos: ['Admin', 'Contador'],
  impuestos: ['Admin', 'Contador'],
  presupuestos: ['Admin', 'Contador'],
  mrp: ['Admin', 'Contador'],
  ai_advisor: ['Admin', 'Contador'],
  alanube_config: ['Admin', 'Contador'],
  alanube: ['Admin', 'Contador'],
  dian_habilitacion: ['Admin', 'Contador'],
  habilitacion: ['Admin', 'Contador'],
  empresa: ['Admin', 'Contador'],
  seguridad: ['Admin', 'Contador'],
  respaldos: ['Admin', 'Contador'],
  database: ['Admin', 'Contador'],

  ordenes_prod: ['Admin', 'Contador', 'Operario'],
  calidad: ['Admin', 'Contador', 'Operario'],

  // Exclusivo de Administrador
  usuarios: ['Admin'],
  users: ['Admin'],
};

export function canAccessView(role: string | undefined | null, viewId: string): boolean {
  const normalizedRole = normalizeErpRole(role);
  const allowed = VIEW_ROLE_PERMISSIONS[viewId];
  if (!allowed) {
    return normalizedRole === 'Admin';
  }
  return allowed.includes(normalizedRole);
}

export function getDefaultViewForRole(role: string | undefined | null): string {
  const normalizedRole = normalizeErpRole(role);
  if (normalizedRole === 'Operario') {
    return 'ordenes_prod';
  }
  return 'dashboard';
}

export function isRoleAuthorizedForCompany(
  role: ErpRole,
  allowedCompanyIds: string[] | undefined,
  companyId: string
): boolean {
  if (!allowedCompanyIds || allowedCompanyIds.length === 0) {
    return role === 'Admin';
  }
  return allowedCompanyIds.includes(companyId);
}
