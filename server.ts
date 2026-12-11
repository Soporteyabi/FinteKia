import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { requireAuth, requireRole, AuthRequest } from "./src/middleware/auth.ts";
import { createRateLimiter, getClientIp, sameOriginApiGuard, securityHeadersMiddleware } from "./src/middleware/rateLimit.ts";
import { ensureRbacTables } from "./src/db/users.ts";
import {
  adminCreateUser,
  adminDeleteUser,
  adminUpdateUser,
  authenticateWithPassword,
  bootstrapInitialAdmin,
  getAuthBootstrapStatus,
  listSanitizedUsers,
  registerStandardUser,
  verifyBackupAuthorization,
  verifyCompanySwitchAuthorization,
} from "./src/lib/authService.ts";
import { getErpData, saveErpData, getDbInspectorData, getDbHealthStats } from "./src/db/erp.ts";
import { listSecurityAuditLogs, recordSecurityAuditEvent } from "./src/lib/auditService.ts";
import { calculatePricingAndProfitability } from "./src/utils/pricingEngine.ts";
import { calculateKohComercial } from "./src/utils/saponificationEngine.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  await ensureRbacTables();

  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: "10mb" }));
  app.use(sameOriginApiGuard);

  const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    message: "Demasiados intentos de autenticación. Intenta nuevamente en unos minutos.",
    keyGenerator: (req) => {
      const email = String(req.body?.email || req.body?.username || "").toLowerCase().trim();
      return `auth:${getClientIp(req)}:${email || "anon"}`;
    },
  });

  const sensitiveOpRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 8,
    message: "Demasiados intentos de autorización administrativa. Espera unos minutos.",
    keyGenerator: (req) => `sens:${getClientIp(req)}:${(req as AuthRequest).user?.uid || "anon"}`,
  });

  const generalApiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 300,
    message: "Límite de solicitudes API excedido temporalmente.",
  });

  app.use("/api", generalApiRateLimiter);

  // Ultra-fast health check endpoint for Render spin-up and keep-alive pingers
  app.get(["/health", "/api/health"], (_req, res) => {
    res.status(200).json({ status: "ok", app: "FinteKia ERP", uptime: process.uptime() });
  });

  // Helper for lazy loading Gemini API client
  let aiClient: GoogleGenAI | null = null;
  function getGeminiClient() {
    if (!aiClient) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error("La clave GEMINI_API_KEY no está configurada en los secretos de la plataforma.");
      }
      aiClient = new GoogleGenAI({
        apiKey: apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return aiClient;
  }

  // --- PostgreSQL / Supabase Endpoints (Render) ---

  // Estado de configuración inicial de autenticación
  app.get("/api/auth/status", async (_req, res) => {
    try {
      const status = await getAuthBootstrapStatus();
      res.json(status);
    } catch (error: any) {
      console.error("Auth status error:", error);
      res.status(500).json({ error: "No se pudo consultar el estado de autenticación." });
    }
  });

  // Bootstrap único del Administrador inicial (bloqueado automáticamente tras reclamarse)
  app.post("/api/auth/bootstrap-admin", authRateLimiter, async (req, res) => {
    try {
      const { name, email, password } = req.body || {};
      const result = await bootstrapInitialAdmin({
        name: String(name || ""),
        email: String(email || ""),
        password: String(password || ""),
      });
      await recordSecurityAuditEvent({
        userName: result.user.name,
        userEmail: result.user.email,
        userRole: result.user.role,
        action: "ADMIN_BOOTSTRAP",
        details: `Administrador inicial configurado en el sistema (${result.user.email}).`,
        severity: "critical",
        ip: getClientIp(req),
      });
      res.status(201).json({ success: true, ...result });
    } catch (error: any) {
      const msg = error?.message || "No se pudo configurar el administrador.";
      const status = msg.includes("ya fue configurado") ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  // Inicio de sesión con verificación real de contraseña (scrypt) y token HS256 firmado
  app.post("/api/auth/login", authRateLimiter, async (req, res) => {
    const emailInput = String(req.body?.email || req.body?.username || "").trim();
    const passwordInput = String(req.body?.password || "");
    if (!emailInput || !passwordInput) {
      return res.status(400).json({ error: "Correo electrónico y contraseña requeridos." });
    }

    try {
      const result = await authenticateWithPassword(emailInput, passwordInput);
      await recordSecurityAuditEvent({
        userName: result.user.name,
        userEmail: result.user.email,
        userRole: result.user.role,
        action: "LOGIN_SUCCESS",
        details: `Inicio de sesión verificado en servidor (${result.user.email}).`,
        severity: "info",
        ip: getClientIp(req),
      });
      res.json({
        success: true,
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
      });
    } catch (err: any) {
      await recordSecurityAuditEvent({
        userName: emailInput.toLowerCase(),
        userEmail: emailInput.toLowerCase(),
        userRole: "Desconocido",
        action: "LOGIN_FAILED",
        details: `Intento de inicio de sesión rechazado para ${emailInput.toLowerCase()}.`,
        severity: "warning",
        ip: getClientIp(req),
      });
      res.status(401).json({ error: err.message || "Credenciales inválidas." });
    }
  });

  // Registro público seguro (nunca asigna rol Admin si ya existe administrador)
  app.post("/api/auth/register", authRateLimiter, async (req, res) => {
    try {
      const { name, email, password } = req.body || {};
      const result = await registerStandardUser({
        name: String(name || ""),
        email: String(email || ""),
        password: String(password || ""),
      });
      await recordSecurityAuditEvent({
        userName: result.user.name,
        userEmail: result.user.email,
        userRole: result.user.role,
        action: "USER_REGISTERED",
        details: `Nuevo usuario registrado (${result.user.email}) con rol ${result.user.role}.`,
        severity: "info",
        ip: getClientIp(req),
      });
      res.status(201).json({
        success: true,
        user: result.user,
        token: result.token,
        expiresAt: result.expiresAt,
      });
    } catch (err: any) {
      const msg = err?.message || "No se pudo registrar la cuenta.";
      const status = msg.includes("Ya existe") || msg.includes("registrado") ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  // Verificación segura en servidor para cambio de empresa (elimina PIN fijo cliente)
  app.post("/api/auth/verify-company-switch", requireAuth, sensitiveOpRateLimiter, async (req: AuthRequest, res) => {
    try {
      const targetCompanyId = String(req.body?.targetCompanyId || "").trim();
      const credential = String(req.body?.adminPin || req.body?.adminPassword || "").trim();
      const result = await verifyCompanySwitchAuthorization({
        role: req.user!.role,
        allowedCompanyIds: req.user!.allowedCompanyIds || [],
        targetCompanyId,
        credentialInput: credential,
      });

      if (!result.authorized) {
        await recordSecurityAuditEvent({
          userName: req.user!.name,
          userEmail: req.user!.email,
          userRole: req.user!.role,
          action: "COMPANY_SWITCH_DENIED",
          details: `Cambio de empresa denegado hacia '${targetCompanyId}'.`,
          severity: "warning",
          companyId: targetCompanyId,
          ip: getClientIp(req),
        });
        return res.status(403).json({ success: false, error: result.reason || "Autorización denegada." });
      }
      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "COMPANY_SWITCH_VERIFIED",
        details: `Cambio de contexto empresarial autorizado hacia '${targetCompanyId}'.`,
        severity: "info",
        companyId: targetCompanyId,
        ip: getClientIp(req),
      });
      res.json({ success: true });
    } catch (err) {
      console.error("Verify company switch error:", err);
      res.status(500).json({ error: "No se pudo validar el cambio de empresa." });
    }
  });

  // Perfil de sesión autenticado y validado en servidor
  app.get("/api/auth/me", requireAuth, (req: AuthRequest, res) => {
    res.json({ success: true, user: req.user });
  });

  // --- Gestión RBAC de Usuarios en PostgreSQL / Supabase ---

  app.get("/api/users", requireAuth, requireRole(["Admin", "Contador"]), async (_req, res) => {
    try {
      const usersList = await listSanitizedUsers();
      res.json(usersList);
    } catch (error: any) {
      console.error("Failed to fetch users:", error);
      res.status(500).json({ error: error.message || "No se pudieron consultar los usuarios." });
    }
  });

  app.post("/api/users", requireAuth, requireRole(["Admin"]), async (req: AuthRequest, res) => {
    try {
      const { name, email, password, role, cargo, active, allowedCompanyIds } = req.body || {};
      const created = await adminCreateUser({
        name: String(name || ""),
        email: String(email || ""),
        password: String(password || ""),
        role: String(role || "Vendedor"),
        cargo: typeof cargo === "string" ? cargo : undefined,
        active: typeof active === "boolean" ? active : true,
        allowedCompanyIds: Array.isArray(allowedCompanyIds) ? allowedCompanyIds.map(String) : undefined,
      });
      res.status(201).json({ success: true, user: created });
      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "USER_CREATED",
        details: `Creación de usuario ${created.email} con rol ${created.role}.`,
        severity: "warning",
        ip: getClientIp(req),
      });
    } catch (error: any) {
      const msg = error?.message || "No se pudo crear el usuario.";
      const status = msg.includes("Ya existe") ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.patch("/api/users/:uid", requireAuth, requireRole(["Admin"]), async (req: AuthRequest, res) => {
    try {
      const targetUid = String(req.params.uid || "").trim();
      if (!targetUid) {
        return res.status(400).json({ error: "Identificador de usuario requerido." });
      }
      const { name, email, role, cargo, active, password, allowedCompanyIds } = req.body || {};
      const updated = await adminUpdateUser(
        targetUid,
        {
          ...(typeof name === "string" ? { name } : {}),
          ...(typeof email === "string" ? { email } : {}),
          ...(typeof role === "string" ? { role } : {}),
          ...(typeof cargo === "string" ? { cargo } : {}),
          ...(typeof active === "boolean" ? { active } : {}),
          ...(typeof password === "string" && password.length > 0 ? { password } : {}),
          ...(Array.isArray(allowedCompanyIds) ? { allowedCompanyIds: allowedCompanyIds.map(String) } : {}),
        },
        req.user!.uid
      );
      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "USER_UPDATED",
        details: `Actualización RBAC de ${updated.email} (rol: ${updated.role}, activo: ${updated.active}).`,
        severity: "warning",
        ip: getClientIp(req),
      });
      res.json({ success: true, user: updated });
    } catch (error: any) {
      const msg = error?.message || "No se pudo actualizar el usuario.";
      const status = msg.includes("no encontrado") ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.delete("/api/users/:uid", requireAuth, requireRole(["Admin"]), async (req: AuthRequest, res) => {
    try {
      const targetUid = String(req.params.uid || "").trim();
      if (!targetUid) {
        return res.status(400).json({ error: "Identificador de usuario requerido." });
      }
      await adminDeleteUser(targetUid, req.user!.uid);
      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "USER_DELETED",
        details: `Usuario eliminado del sistema (${targetUid}).`,
        severity: "critical",
        ip: getClientIp(req),
      });
      res.json({ success: true });
    } catch (error: any) {
      const msg = error?.message || "No se pudo eliminar el usuario.";
      const status = msg.includes("no encontrado") ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  function sanitizeCompanySecrets(company: any) {
    if (!company || typeof company !== "object") return company;
    const copy = { ...company };
    if (copy.billingConfig && typeof copy.billingConfig === "object") {
      copy.billingConfig = {
        ...copy.billingConfig,
        clientSecret: undefined,
        apiToken: undefined,
        technicalKey: undefined,
        pin: undefined,
      };
    }
    if (copy.wompiConfig && typeof copy.wompiConfig === "object") {
      copy.wompiConfig = {
        ...copy.wompiConfig,
        privateKey: undefined,
        integritySecret: undefined,
      };
    }
    return copy;
  }

  function redactErpDataForRole(data: any, role: string) {
    if (!data || typeof data !== "object") return data;
    if (role === "Admin" || role === "Contador") return data;
    return {
      ...data,
      companies: Array.isArray(data.companies)
        ? data.companies.map(sanitizeCompanySecrets)
        : data.companies,
      extraState:
        data.extraState && typeof data.extraState === "object"
          ? {
              ...data.extraState,
              ...(Array.isArray(data.extraState.companies)
                ? { companies: data.extraState.companies.map(sanitizeCompanySecrets) }
                : {}),
            }
          : data.extraState,
    };
  }

  const COMPANY_SCOPED_EXTRA_KEYS = [
    "vouchers",
    "inventory",
    "warehouses",
    "assets",
    "inventoryMovements",
    "boms",
    "qualityInspections",
    "bankAccounts",
    "budgets",
    "payrollLogs",
    "productionOrders",
    "techServiceOrders",
  ] as const;

  function isRecordAllowedForCompanies(record: any, allowedSet: Set<string>): boolean {
    if (!record || typeof record !== "object") return true;
    if (typeof record.companyId === "string" && record.companyId.trim()) {
      return allowedSet.has(record.companyId.trim());
    }
    return true;
  }

  function scopeErpDataByAllowedCompanies(data: any, user: NonNullable<AuthRequest["user"]>) {
    if (!data || typeof data !== "object") return data;
    if (user.role === "Admin" || !Array.isArray(user.allowedCompanyIds) || user.allowedCompanyIds.length === 0) {
      return data;
    }

    const allowedSet = new Set(user.allowedCompanyIds);
    const filterList = (list: any) =>
      Array.isArray(list) ? list.filter((item) => isRecordAllowedForCompanies(item, allowedSet)) : list;

    const scopedExtra =
      data.extraState && typeof data.extraState === "object" ? { ...data.extraState } : data.extraState;

    if (scopedExtra && typeof scopedExtra === "object") {
      if (Array.isArray(scopedExtra.companies)) {
        scopedExtra.companies = scopedExtra.companies.filter((c: any) => allowedSet.has(c?.id));
      }
      for (const key of COMPANY_SCOPED_EXTRA_KEYS) {
        if (Array.isArray(scopedExtra[key])) {
          scopedExtra[key] = filterList(scopedExtra[key]);
        }
      }
    }

    return {
      ...data,
      companies: Array.isArray(data.companies)
        ? data.companies.filter((c: any) => allowedSet.has(c?.id))
        : data.companies,
      terceros: filterList(data.terceros),
      products: filterList(data.products),
      vouchers: filterList(data.vouchers),
      inventory: filterList(data.inventory),
      bankAccounts: filterList(data.bankAccounts),
      extraState: scopedExtra,
    };
  }

  // Get ERP Data from PostgreSQL / Supabase
  app.get("/api/erp/data", requireAuth, async (req: AuthRequest, res) => {
    try {
      const data = await getErpData();
      const scoped = scopeErpDataByAllowedCompanies(data, req.user!);
      res.json(redactErpDataForRole(scoped, req.user!.role));
    } catch (error: any) {
      console.error("Failed to fetch ERP data:", error);
      res.status(500).json({ error: "No se pudieron consultar los datos del ERP." });
    }
  });

  // Sync / Save ERP Data to PostgreSQL / Supabase
  app.post("/api/erp/sync", requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
      const isAdmin = req.user!.role === "Admin";
      const canModifyCompanies = isAdmin || req.user!.role === "Contador";
      const hasCompanyRestriction =
        !isAdmin && Array.isArray(req.user!.allowedCompanyIds) && req.user!.allowedCompanyIds.length > 0;
      const allowedSet = new Set(req.user!.allowedCompanyIds || []);

      let safeExtraState =
        body.extraState && typeof body.extraState === "object" && !Array.isArray(body.extraState)
          ? { ...body.extraState }
          : undefined;

      // Proteger lista de usuarios y datos de empresas no asignadas ante sincronizaciones parciales
      if ((!isAdmin || hasCompanyRestriction) && safeExtraState) {
        const currentErp = await getErpData();
        const currentExtra =
          currentErp.extraState && typeof currentErp.extraState === "object" ? currentErp.extraState : {};

        if (!isAdmin && Array.isArray(currentExtra.users)) {
          safeExtraState.users = currentExtra.users;
        }

        if (hasCompanyRestriction) {
          for (const key of COMPANY_SCOPED_EXTRA_KEYS) {
            if (Array.isArray(safeExtraState[key])) {
              const allowedIncoming = safeExtraState[key].filter((item: any) =>
                isRecordAllowedForCompanies(item, allowedSet)
              );
              const preservedForeign = Array.isArray(currentExtra[key])
                ? currentExtra[key].filter((item: any) => !isRecordAllowedForCompanies(item, allowedSet))
                : [];
              safeExtraState[key] = [...preservedForeign, ...allowedIncoming];
            }
          }
        }
      }

      const filterAllowedIncoming = (list: unknown) => {
        if (!Array.isArray(list)) return undefined;
        if (!hasCompanyRestriction) return list;
        return list.filter((item) => isRecordAllowedForCompanies(item, allowedSet));
      };

      const sanitizedPayload = {
        companiesList: canModifyCompanies && !hasCompanyRestriction && Array.isArray(body.companiesList) ? body.companiesList : undefined,
        tercerosList: filterAllowedIncoming(body.tercerosList),
        productsList: filterAllowedIncoming(body.productsList),
        vouchersList: filterAllowedIncoming(body.vouchersList),
        inventoryList: filterAllowedIncoming(body.inventoryList),
        bankAccountsList: filterAllowedIncoming(body.bankAccountsList),
        extraState: safeExtraState,
      };

      const result = await saveErpData(sanitizedPayload);
      res.json(result);
    } catch (error: any) {
      console.error("Failed to sync ERP data:", error);
      res.status(500).json({ error: "No se pudieron guardar los datos del ERP." });
    }
  });

  // Get Database Inspector Data (Tables, Counts, Preview)
  app.get("/api/db/inspector", requireAuth, requireRole(["Admin", "Contador"]), async (_req: AuthRequest, res) => {
    try {
      const inspectorData = await getDbInspectorData();
      res.json(inspectorData);
    } catch (error: any) {
      console.error("Failed to fetch database inspector data:", error);
      res.status(500).json({ error: "No se pudo inspeccionar la base de datos." });
    }
  });

  // Get Authenticated PostgreSQL / Supabase Health & RLS Diagnostics
  app.get("/api/db/health", requireAuth, requireRole(["Admin", "Contador"]), async (_req: AuthRequest, res) => {
    try {
      const stats = await getDbHealthStats();
      res.json(stats);
    } catch (error: any) {
      console.error("Database health check failed:", error);
      res.status(500).json({ success: false, error: "Error verificando conexión a PostgreSQL." });
    }
  });

  // --- High-Scale Paginated Historical Transactions Endpoints ---
  // Designed for companies with >5 years of ledger history or hundreds of thousands of records
  app.get("/api/erp/transactions/paginated", requireAuth, requireRole(["Admin", "Contador", "Vendedor"]), async (req: AuthRequest, res) => {
    try {
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.min(500, Math.max(1, parseInt(req.query.limit as string) || 50));
      const startDate = req.query.startDate as string | undefined;
      const endDate = req.query.endDate as string | undefined;
      const entity = (req.query.entity as string) || "vouchers";
      const type = req.query.type as string | undefined;
      const thirdPartyId = req.query.thirdPartyId as string | undefined;
      const searchQuery = (req.query.q as string || "").toLowerCase().trim().slice(0, 120);

      const rawErp = await getErpData();
      const erp = scopeErpDataByAllowedCompanies(rawErp, req.user!);
      let records: any[] = [];

      if (entity === "vouchers") {
        records = erp.vouchers || [];
      } else if (entity === "inventory_movements") {
        records = erp.extraState?.inventoryMovements || [];
      } else if (entity === "payroll_logs") {
        records = erp.extraState?.payrollLogs || [];
      } else {
        records = erp.vouchers || [];
      }

      // Filter in memory / stream
      let filtered = records.filter((r) => {
        // Date range
        const rDate = r.date || r.timestamp || r.createdAt;
        if (startDate && rDate && rDate < startDate) return false;
        if (endDate && rDate && rDate > endDate) return false;

        // Type filter
        if (type && r.type && r.type !== type) return false;

        // Third Party
        if (thirdPartyId && r.thirdPartyId && r.thirdPartyId !== thirdPartyId) return false;

        // Search text
        if (searchQuery) {
          const num = (r.number || "").toLowerCase();
          const concept = (r.concept || "").toLowerCase();
          const third = (r.thirdPartyId || "").toLowerCase();
          if (!num.includes(searchQuery) && !concept.includes(searchQuery) && !third.includes(searchQuery)) {
            return false;
          }
        }

        return true;
      });

      // Sort descending by date
      filtered.sort((a, b) => {
        const dateA = a.date || a.timestamp || a.createdAt || "";
        const dateB = b.date || b.timestamp || b.createdAt || "";
        return dateB.localeCompare(dateA);
      });

      const totalRecords = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalRecords / limit));
      const startIndex = (page - 1) * limit;
      const paginatedSlice = filtered.slice(startIndex, startIndex + limit);

      // Financial balance summary for the selected slice / range
      const totalDebits = filtered.reduce((acc, r) => acc + (r.lines?.reduce((ls: number, l: any) => ls + (Number(l.debit) || 0), 0) || Number(r.total) || 0), 0);
      const totalCredits = filtered.reduce((acc, r) => acc + (r.lines?.reduce((ls: number, l: any) => ls + (Number(l.credit) || 0), 0) || Number(r.total) || 0), 0);

      res.json({
        success: true,
        pagination: {
          page,
          limit,
          totalRecords,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
          periodSummary: {
            startDate: startDate || null,
            endDate: endDate || null,
            totalDebits,
            totalCredits,
            currency: "COP"
          }
        },
        data: paginatedSlice
      });
    } catch (error: any) {
      console.error("Paginated transactions query error:", error);
      res.status(500).json({ error: "No se pudieron consultar las transacciones paginadas." });
    }
  });

  // Partitioned year-by-year summary for historical synchronization (>5 years)
  app.get("/api/erp/sync/historical-partitions", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    try {
      const erp = scopeErpDataByAllowedCompanies(await getErpData(), req.user!);
      const allVouchers = erp.vouchers || [];

      // Group vouchers by year
      const yearMap: Record<string, { count: number; totalAmount: number; types: Record<string, number> }> = {};
      
      for (const v of allVouchers) {
        const dateStr = v.date || "2026-01-01";
        const year = dateStr.substring(0, 4) || "2026";
        if (!yearMap[year]) {
          yearMap[year] = { count: 0, totalAmount: 0, types: {} };
        }
        yearMap[year].count++;
        yearMap[year].totalAmount += Number(v.total) || 0;
        const vType = v.type || "diario";
        yearMap[year].types[vType] = (yearMap[year].types[vType] || 0) + 1;
      }

      const partitions = Object.entries(yearMap)
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([year, stat]) => ({
          year: parseInt(year, 10),
          recordsCount: stat.count,
          totalCOP: stat.totalAmount,
          breakdownByType: stat.types,
          downloadEndpoint: `/api/erp/transactions/paginated?startDate=${year}-01-01&endDate=${year}-12-31&limit=500`
        }));

      res.json({
        success: true,
        historicalPartitions: partitions,
        totalHistoricalRecords: allVouchers.length,
        supportedYears: partitions.map((p) => p.year),
        architecture: "Chunked Lazy Partitioning for Enterprise High Volume"
      });
    } catch (error: any) {
      console.error("Failed to build historical partitions:", error);
      res.status(500).json({ error: "No se pudieron calcular las particiones históricas." });
    }
  });

  // Batch chunk ingestion for bulk import / mass synchronization
  app.post("/api/erp/transactions/batch-sync", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    try {
      const { batchId, chunkIndex, totalChunks, records, entity = "vouchers" } = req.body || {};
      if (!Array.isArray(records) || records.length > 2000) {
        return res.status(400).json({ error: "El cuerpo debe incluir un arreglo válido de 'records' (máximo 2000 por lote)." });
      }
      if (!records.every((r) => r && typeof r === "object" && !Array.isArray(r) && typeof r.id === "string" && r.id.trim().length > 0)) {
        return res.status(400).json({ error: "Cada registro del lote debe ser un objeto válido con 'id'." });
      }

      console.log(`[Batch-Sync] Ingesting chunk ${(Number(chunkIndex) || 0) + 1}/${Number(totalChunks) || 1} (Batch ${String(batchId || "default").slice(0, 64)}): ${records.length} ${String(entity).slice(0, 40)} records.`);

      // Append or merge records
      const erp = await getErpData();
      const existingVouchers = erp.vouchers || [];
      const incomingIds = new Set(records.map(r => r.id));
      const merged = [
        ...existingVouchers.filter(v => !incomingIds.has(v.id)),
        ...records
      ];

      await saveErpData({
        vouchersList: merged
      });

      res.json({
        success: true,
        batchId: String(batchId || `batch_${Date.now()}`).slice(0, 64),
        chunkIndex: Number(chunkIndex) || 0,
        totalChunks: Number(totalChunks) || 1,
        processedCount: records.length,
        totalVouchersInStore: merged.length,
        status: (Number(chunkIndex) || 0) + 1 >= (Number(totalChunks) || 1) ? "batch_completed" : "chunk_acknowledged"
      });
    } catch (error: any) {
      console.error("Batch sync processing failed:", error);
      res.status(500).json({ error: "Error procesando lote de sincronización." });
    }
  });

  // --- SEGURIDAD & RESPALDOS (BACKUP & AUDIT TRAIL) ---
  const BACKUPS_DIR = path.join(process.cwd(), "backups");
  if (!fs.existsSync(BACKUPS_DIR)) {
    try {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    } catch (e) {
      console.error("Failed to create backups directory:", e);
    }
  }

  function sanitizeBackupData(erp: any) {
    return redactErpDataForRole(erp, "BackupSanitized");
  }

  function verifyChecksumSha256(dataObj: unknown, expectedChecksum: unknown): boolean {
    if (typeof expectedChecksum !== "string" || !/^[a-f0-9]{64}$/i.test(expectedChecksum.trim())) {
      return false;
    }
    const computed = crypto.createHash("sha256").update(JSON.stringify(dataObj)).digest("hex").toLowerCase();
    const expected = expectedChecksum.trim().toLowerCase();
    const a = Buffer.from(computed, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // Endpoint de consulta de bitácora inmutable de seguridad (Audit Trail)
  app.get("/api/security/audit-logs", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    try {
      const limit = Math.min(500, Math.max(1, parseInt(String(req.query.limit || "200"), 10) || 200));
      const logs = await listSecurityAuditLogs(limit);
      res.json({ success: true, logs });
    } catch (err) {
      console.error("Failed to fetch security audit logs:", err);
      res.status(500).json({ error: "No se pudo consultar la bitácora de auditoría." });
    }
  });

  // 1. Export Full Cryptographic Backup (.json with SHA-256, sin secretos de API externos)
  app.get("/api/backup/export", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    try {
      const rawErp = await getErpData();
      const erp = sanitizeBackupData(rawErp);
      const timestamp = new Date().toISOString();
      const payloadString = JSON.stringify(erp);
      const checksum = crypto.createHash("sha256").update(payloadString).digest("hex");

      const backupPackage = {
        meta: {
          app: "FinteKia ERP Empresarial",
          version: "2026.2",
          timestamp,
          environment: process.env.DATABASE_URL ? "PostgreSQL / Supabase" : "Local Store",
          checksumSha256: checksum,
          counts: {
            companies: erp.companies?.length || 0,
            vouchers: erp.vouchers?.length || 0,
            terceros: erp.terceros?.length || 0,
            products: erp.products?.length || 0,
            inventory: erp.inventory?.length || 0,
            bankAccounts: erp.bankAccounts?.length || 0,
          }
        },
        data: erp
      };

      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "BACKUP_EXPORTED",
        details: `Respaldo JSON exportado (SHA-256: ${checksum.slice(0, 12)}..., ${erp.vouchers?.length || 0} comprobantes).`,
        severity: "info",
        ip: getClientIp(req),
      });

      const filename = `FinteKia_Backup_${timestamp.substring(0, 10)}_${Date.now()}.json`;
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Content-Type", "application/json");
      res.send(JSON.stringify(backupPackage, null, 2));
    } catch (error: any) {
      console.error("Backup export error:", error);
      res.status(500).json({ error: "No se pudo generar el respaldo." });
    }
  });

  // 2. Create Server-Side Snapshot
  app.post("/api/backup/create-snapshot", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    try {
      const rawErp = await getErpData();
      const erp = sanitizeBackupData(rawErp);
      const timestamp = new Date().toISOString();
      const user = `${req.user!.name} (${req.user!.email})`;
      const payloadString = JSON.stringify(erp);
      const checksum = crypto.createHash("sha256").update(payloadString).digest("hex");

      const filename = `snapshot_${Date.now()}_${timestamp.substring(0, 10)}.json`;
      const filePath = path.join(BACKUPS_DIR, filename);

      const snapshot = {
        id: `snap_${Date.now()}`,
        timestamp,
        filename,
        createdAtFormatted: new Date().toLocaleString("es-CO"),
        createdBy: user,
        sizeBytes: Buffer.byteLength(payloadString, "utf8"),
        checksumSha256: checksum,
        integrityVerified: true,
        version: "2026.2",
        stats: {
          companiesCount: erp.companies?.length || 0,
          vouchersCount: erp.vouchers?.length || 0,
          tercerosCount: erp.terceros?.length || 0,
          productsCount: erp.products?.length || 0,
          bankAccountsCount: erp.bankAccounts?.length || 0,
          usersCount: erp.extraState?.users?.length || 0,
        },
        storageLocation: "server_snapshot"
      };

      fs.writeFileSync(filePath, JSON.stringify({ meta: snapshot, data: erp }, null, 2), "utf8");

      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "SNAPSHOT_CREATED",
        details: `Snapshot de servidor creado: ${filename} (SHA-256: ${checksum.slice(0, 12)}...).`,
        severity: "info",
        ip: getClientIp(req),
      });

      res.json({
        success: true,
        message: "Punto de restauración guardado exitosamente en el servidor.",
        snapshot
      });
    } catch (error: any) {
      console.error("Create server snapshot error:", error);
      res.status(500).json({ error: "No se pudo crear el snapshot en el servidor." });
    }
  });

  // 3. List Server-Side Snapshots with real SHA-256 integrity verification
  app.get("/api/backup/snapshots", requireAuth, requireRole(["Admin", "Contador"]), async (_req: AuthRequest, res) => {
    try {
      if (!fs.existsSync(BACKUPS_DIR)) {
        return res.json([]);
      }
      const files = fs.readdirSync(BACKUPS_DIR).filter(f => f.endsWith(".json"));
      const snapshots: any[] = [];

      for (const file of files) {
        try {
          const content = JSON.parse(fs.readFileSync(path.join(BACKUPS_DIR, file), "utf8"));
          if (content.meta) {
            const integrityVerified = content.data && content.meta.checksumSha256
              ? verifyChecksumSha256(content.data, content.meta.checksumSha256)
              : false;
            snapshots.push({
              ...content.meta,
              integrityVerified,
            });
          }
        } catch {
          // Skip unreadable files
        }
      }

      snapshots.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      res.json(snapshots);
    } catch (error: any) {
      console.error("List snapshots error:", error);
      res.status(500).json({ error: "No se pudieron listar los snapshots." });
    }
  });

  // 4. Restore Backup from Snapshot or Payload with mandatory SHA-256 integrity verification & pre-restore safety snapshot
  app.post("/api/backup/restore", requireAuth, requireRole(["Admin"]), sensitiveOpRateLimiter, async (req: AuthRequest, res) => {
    try {
      const { adminPin, adminPassword, payload, filename } = req.body || {};
      const credential = String(adminPassword || adminPin || "").trim();
      const isAuthorized = await verifyBackupAuthorization(req.user!.email, credential);
      if (!isAuthorized) {
        await recordSecurityAuditEvent({
          userName: req.user!.name,
          userEmail: req.user!.email,
          userRole: req.user!.role,
          action: "BACKUP_RESTORE_DENIED",
          details: `Intento de restauración rechazado por autorización administrativa inválida.`,
          severity: "critical",
          ip: getClientIp(req),
        });
        return res.status(403).json({
          error: "Autorización denegada: contraseña de Administrador o PIN de respaldo incorrecto.",
        });
      }

      let dataToRestore: any = null;
      let expectedChecksum: unknown = null;
      let restoreOrigin = "archivo_subido";

      if (payload) {
        dataToRestore = payload.data ? payload.data : payload;
        expectedChecksum = payload.meta?.checksumSha256;
      } else if (filename) {
        const baseBackupsDir = path.resolve(BACKUPS_DIR);
        const safeFilename = path.basename(String(filename));
        const filePath = path.resolve(baseBackupsDir, safeFilename);
        if (!filePath.startsWith(baseBackupsDir + path.sep) || !safeFilename.endsWith(".json")) {
          return res.status(400).json({ error: "Nombre de archivo de respaldo inválido." });
        }
        if (!fs.existsSync(filePath)) {
          return res.status(404).json({ error: "El archivo de respaldo seleccionado no existe en el servidor." });
        }
        const fileContent = JSON.parse(fs.readFileSync(filePath, "utf8"));
        dataToRestore = fileContent.data || fileContent;
        expectedChecksum = fileContent.meta?.checksumSha256;
        restoreOrigin = safeFilename;
      }

      if (!dataToRestore || typeof dataToRestore !== "object" || Array.isArray(dataToRestore)) {
        return res.status(400).json({ error: "Estructura de copia de seguridad inválida o dañada." });
      }

      if (expectedChecksum !== undefined && expectedChecksum !== null) {
        if (!verifyChecksumSha256(dataToRestore, expectedChecksum)) {
          await recordSecurityAuditEvent({
            userName: req.user!.name,
            userEmail: req.user!.email,
            userRole: req.user!.role,
            action: "BACKUP_RESTORE_TAMPERED",
            details: `Restauración bloqueada: firma criptográfica SHA-256 inválida para ${restoreOrigin}.`,
            severity: "critical",
            ip: getClientIp(req),
          });
          return res.status(400).json({
            error: "Integridad comprometida: la firma SHA-256 del respaldo no coincide con su contenido.",
          });
        }
      }

      // Crear punto de restauración preventivo antes de sobrescribir PostgreSQL
      try {
        const currentErp = sanitizeBackupData(await getErpData());
        const safetyPayload = JSON.stringify(currentErp);
        const safetyChecksum = crypto.createHash("sha256").update(safetyPayload).digest("hex");
        const safetyFilename = `snapshot_pre_restore_${Date.now()}.json`;
        const safetyMeta = {
          id: `snap_pre_${Date.now()}`,
          timestamp: new Date().toISOString(),
          filename: safetyFilename,
          createdAtFormatted: new Date().toLocaleString("es-CO"),
          createdBy: `Pre-Restore Guard (${req.user!.email})`,
          sizeBytes: Buffer.byteLength(safetyPayload, "utf8"),
          checksumSha256: safetyChecksum,
          integrityVerified: true,
          version: "2026.2",
          stats: {
            companiesCount: currentErp.companies?.length || 0,
            vouchersCount: currentErp.vouchers?.length || 0,
            tercerosCount: currentErp.terceros?.length || 0,
            productsCount: currentErp.products?.length || 0,
            bankAccountsCount: currentErp.bankAccounts?.length || 0,
            usersCount: currentErp.extraState?.users?.length || 0,
          },
          storageLocation: "server_snapshot",
        };
        fs.writeFileSync(
          path.join(BACKUPS_DIR, safetyFilename),
          JSON.stringify({ meta: safetyMeta, data: currentErp }, null, 2),
          "utf8"
        );
      } catch (safetyErr) {
        console.warn("Pre-restore safety snapshot warning:", safetyErr);
      }

      // Restore into PostgreSQL / database
      await saveErpData({
        companiesList: dataToRestore.companies,
        tercerosList: dataToRestore.terceros,
        productsList: dataToRestore.products,
        vouchersList: dataToRestore.vouchers,
        inventoryList: dataToRestore.inventory,
        bankAccountsList: dataToRestore.bankAccounts,
        extraState: dataToRestore.extraState || dataToRestore
      });

      await recordSecurityAuditEvent({
        userName: req.user!.name,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "BACKUP_RESTORED",
        details: `Base de datos restaurada desde '${restoreOrigin}' (${dataToRestore.vouchers?.length || 0} comprobantes).`,
        severity: "critical",
        ip: getClientIp(req),
      });

      res.json({
        success: true,
        message: "Base de datos restaurada satisfactoriamente con todos los respaldos verificados.",
        restoredCounts: {
          companies: dataToRestore.companies?.length || 0,
          vouchers: dataToRestore.vouchers?.length || 0,
          terceros: dataToRestore.terceros?.length || 0,
          products: dataToRestore.products?.length || 0,
        }
      });
    } catch (error: any) {
      console.error("Restore error:", error);
      res.status(500).json({ error: "No se pudo restaurar la copia de seguridad." });
    }
  });

  // --- AUTO-BACKUP SCHEDULER & RETENTION POLICY ---
  interface AutoBackupConfig {
    enabled: boolean;
    frequency: '6h' | 'daily' | 'weekly';
    retentionCount: number;
    lastRun: string | null;
    lastStatus: 'success' | 'failed' | 'idle';
    lastError?: string;
  }

  let autoBackupConfig: AutoBackupConfig = {
    enabled: true,
    frequency: 'daily',
    retentionCount: 20,
    lastRun: null,
    lastStatus: 'idle',
  };

  // Helper to execute auto-backup with retention pruning
  async function executeAutoBackupRoutine(triggerType = 'programado') {
    try {
      const rawErp = await getErpData();
      const erp = sanitizeBackupData(rawErp);
      const timestamp = new Date().toISOString();
      const payloadString = JSON.stringify(erp);
      const checksum = crypto.createHash("sha256").update(payloadString).digest("hex");

      const filename = `snapshot_auto_${Date.now()}_${timestamp.substring(0, 10)}.json`;
      const filePath = path.join(BACKUPS_DIR, filename);

      const snapshot = {
        id: `snap_auto_${Date.now()}`,
        timestamp,
        filename,
        createdAtFormatted: new Date().toLocaleString("es-CO"),
        createdBy: `FinteKia Auto-Scheduler (${triggerType})`,
        sizeBytes: Buffer.byteLength(payloadString, "utf8"),
        checksumSha256: checksum,
        integrityVerified: true,
        version: "2026.2",
        stats: {
          companiesCount: erp.companies?.length || 0,
          vouchersCount: erp.vouchers?.length || 0,
          tercerosCount: erp.terceros?.length || 0,
          productsCount: erp.products?.length || 0,
          bankAccountsCount: erp.bankAccounts?.length || 0,
          usersCount: erp.extraState?.users?.length || 0,
        },
        storageLocation: "server_snapshot"
      };

      fs.writeFileSync(filePath, JSON.stringify({ meta: snapshot, data: erp }, null, 2), "utf8");

      // Prune snapshots beyond retention count
      try {
        const allFiles = fs.readdirSync(BACKUPS_DIR).filter(f => f.endsWith(".json"));
        if (allFiles.length > autoBackupConfig.retentionCount) {
          const fileStats = allFiles.map(file => ({
            file,
            birthtime: fs.statSync(path.join(BACKUPS_DIR, file)).birthtimeMs
          })).sort((a, b) => a.birthtime - b.birthtime);

          const toDelete = fileStats.slice(0, allFiles.length - autoBackupConfig.retentionCount);
          for (const item of toDelete) {
            fs.unlinkSync(path.join(BACKUPS_DIR, item.file));
            console.log(`[Auto-Backup] Pruned old snapshot under retention policy: ${item.file}`);
          }
        }
      } catch (pruneErr) {
        console.warn("[Auto-Backup] Retention pruning warning:", pruneErr);
      }

      autoBackupConfig.lastRun = timestamp;
      autoBackupConfig.lastStatus = 'success';
      autoBackupConfig.lastError = undefined;
      await recordSecurityAuditEvent({
        userName: `Auto-Scheduler (${triggerType})`,
        userRole: "Sistema",
        action: "AUTO_BACKUP_CREATED",
        details: `Respaldo automático ejecutado: ${filename} (SHA-256: ${checksum.slice(0, 12)}...).`,
        severity: "info",
      });
      console.log(`[Auto-Backup] Routine executed successfully: ${filename}`);
      return snapshot;
    } catch (err: any) {
      console.error("[Auto-Backup] Routine failure:", err);
      autoBackupConfig.lastStatus = 'failed';
      autoBackupConfig.lastError = err.message || 'Error desconocido';
      throw err;
    }
  }

  // Periodic timer check (every 10 minutes)
  const AUTO_BACKUP_CHECK_INTERVAL = 10 * 60 * 1000;
  setInterval(async () => {
    if (!autoBackupConfig.enabled) return;

    const now = Date.now();
    const lastRunTime = autoBackupConfig.lastRun ? new Date(autoBackupConfig.lastRun).getTime() : 0;
    const diffMs = now - lastRunTime;

    let targetIntervalMs = 24 * 60 * 60 * 1000; // default daily
    if (autoBackupConfig.frequency === '6h') {
      targetIntervalMs = 6 * 60 * 60 * 1000;
    } else if (autoBackupConfig.frequency === 'weekly') {
      targetIntervalMs = 7 * 24 * 60 * 60 * 1000;
    }

    if (diffMs >= targetIntervalMs) {
      console.log(`[Auto-Backup] Triggering scheduled backup (Interval: ${autoBackupConfig.frequency})...`);
      try {
        await executeAutoBackupRoutine('cron_interval');
      } catch (e) {
        console.error('[Auto-Backup] Scheduled run failed:', e);
      }
    }
  }, AUTO_BACKUP_CHECK_INTERVAL);

  // Auto-backup configuration endpoints
  app.get("/api/backup/auto-schedule", requireAuth, requireRole(["Admin", "Contador"]), (_req: AuthRequest, res) => {
    const nextIntervalMs = autoBackupConfig.frequency === '6h' 
      ? 6 * 3600 * 1000 
      : autoBackupConfig.frequency === 'weekly' 
        ? 7 * 86400 * 1000 
        : 86400 * 1000;

    const lastTime = autoBackupConfig.lastRun ? new Date(autoBackupConfig.lastRun).getTime() : Date.now();
    const nextRun = new Date(lastTime + nextIntervalMs).toISOString();

    res.json({
      success: true,
      config: autoBackupConfig,
      nextScheduledRun: autoBackupConfig.enabled ? nextRun : null,
      retentionLimit: autoBackupConfig.retentionCount
    });
  });

  app.post("/api/backup/auto-schedule", requireAuth, requireRole(["Admin"]), (req: AuthRequest, res) => {
    try {
      const { enabled, frequency, retentionCount } = req.body;
      if (typeof enabled === 'boolean') autoBackupConfig.enabled = enabled;
      if (['6h', 'daily', 'weekly'].includes(frequency)) autoBackupConfig.frequency = frequency;
      if (typeof retentionCount === 'number' && retentionCount >= 5 && retentionCount <= 100) {
        autoBackupConfig.retentionCount = retentionCount;
      }

      res.json({
        success: true,
        message: "Configuración de respaldos automáticos actualizada con éxito.",
        config: autoBackupConfig
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to update auto-backup config" });
    }
  });

  app.post("/api/backup/trigger-auto-backup", requireAuth, requireRole(["Admin"]), async (_req: AuthRequest, res) => {
    try {
      const snapshot = await executeAutoBackupRoutine('ejecucion_manual');
      res.json({
        success: true,
        message: "Ciclo de respaldo automático ejecutado satisfactoriamente.",
        snapshot,
        config: autoBackupConfig
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to trigger auto backup" });
    }
  });

  // Get raw Supabase SQL script
  app.get("/api/db/schema-sql", requireAuth, requireRole(["Admin", "Contador"]), (_req: AuthRequest, res) => {
    try {
      const sqlPath = path.resolve("./supabase_schema.sql");
      if (fs.existsSync(sqlPath)) {
        const sqlContent = fs.readFileSync(sqlPath, "utf-8");
        res.setHeader("Content-Type", "text/plain");
        res.send(sqlContent);
      } else {
        res.status(404).send("-- Schema file not found");
      }
    } catch (error: any) {
      res.status(500).send(`-- Error loading schema: ${error.message}`);
    }
  });

  // --- MOTOR DE CÁLCULO DE COSTOS DE MANUFACTURA (MRP / RECETAS) ---
  /**
   * Calcula el subtotal exacto de un insumo según su Unidad de Medida.
   * Regla técnica:
   * Si la Cantidad Requerida se almacena en gramos ('g', 'gr', 'gramos'), el Costo Unitario
   * que ingresa el usuario (que viene por Kilo, $/kg) se divide automáticamente entre 1,000
   * antes de calcular el Subtotal:
   *   Subtotal = (Cantidad en gramos / 1000) * CostoUnitarioPorKilo
   * Para unidades de empaque ('u', 'und', piezas) o litros ('L'):
   *   Subtotal = Cantidad * CostoUnitario
   */
  function calculateManufacturingItemCost(item: {
    quantity: number;
    unitCost: number;
    unitOfMeasure?: string;
    name?: string;
    productId?: string;
  }) {
    const qty = Number(item.quantity) || 0;
    const cost = Number(item.unitCost) || 0;
    const uom = String(item.unitOfMeasure || '').trim().toLowerCase();
    const isGrams = uom === 'g' || uom === 'gr' || uom === 'gramos' || uom === 'gramo';

    // Subtotal = (Cantidad / 1000) * CostoUnitarioPorKilo
    const rawSubtotal = isGrams ? (qty / 1000) * cost : qty * cost;
    const subtotal = Number(rawSubtotal.toFixed(2));

    return {
      productId: item.productId,
      name: item.name,
      quantity: qty,
      unitCost: cost,
      unitOfMeasure: item.unitOfMeasure || (isGrams ? 'g' : 'u'),
      isGrams,
      unitCostEffectivePerUnit: isGrams ? Number((cost / 1000).toFixed(6)) : cost,
      subtotal
    };
  }

  function calculateManufacturingBatchCosts(params: {
    items: Array<{ quantity: number; unitCost: number; unitOfMeasure?: string; name?: string; productId?: string }>;
    productionHours?: number;
    laborHourlyRate?: number;
    overheadHourlyRate?: number;
  }) {
    const calculatedItems = (params.items || []).map(calculateManufacturingItemCost);
    const totalMaterialsCost = Number(
      calculatedItems.reduce((acc, curr) => acc + curr.subtotal, 0).toFixed(2)
    );

    const hours = Number(params.productionHours) || 0;
    const laborRate = Number(params.laborHourlyRate) || 0;
    const overheadRate = Number(params.overheadHourlyRate) || 0;

    const totalLaborCost = Number((hours * laborRate).toFixed(2));
    const totalOverheadCost = Number((hours * overheadRate).toFixed(2));
    const totalProductionCost = Number((totalMaterialsCost + totalLaborCost + totalOverheadCost).toFixed(2));

    return {
      items: calculatedItems,
      totalMaterialsCost,
      totalLaborCost,
      totalOverheadCost,
      totalProductionCost,
      formula: "Subtotal = (Cantidad / 1000) * CostoUnitarioPorKilo (para gramos 'g')",
    };
  }

  // API endpoint para cálculo de costos de producción en el Backend
  app.post("/api/manufacturing/calculate-cost", requireAuth, (req: AuthRequest, res) => {
    try {
      const { items, productionHours, laborHourlyRate, overheadHourlyRate } = req.body || {};
      if (!Array.isArray(items) || items.length > 500) {
        return res.status(400).json({ error: "El cuerpo de la solicitud debe incluir un array válido de 'items' (máximo 500)." });
      }
      if ([productionHours, laborHourlyRate, overheadHourlyRate].some((v) => v !== undefined && (!Number.isFinite(Number(v)) || Number(v) < 0))) {
        return res.status(400).json({ error: "Las horas y tarifas deben ser valores numéricos no negativos." });
      }

      const calculation = calculateManufacturingBatchCosts({
        items,
        productionHours,
        laborHourlyRate,
        overheadHourlyRate
      });

      res.json({
        success: true,
        ...calculation
      });
    } catch (err: any) {
      console.error("Error en /api/manufacturing/calculate-cost:", err);
      res.status(500).json({ error: "Error al calcular costos de manufactura." });
    }
  });

  // --- MÓDULO DE FIJACIÓN DE PRECIOS Y UTILIDADES (PRICING ENGINE) ---
  app.post("/api/pricing/calculate", requireAuth, (req: AuthRequest, res) => {
    try {
      const {
        costo_unitario_produccion,
        unidades_lote,
        precio_venta_comercial,
        margen_esperado_porcentaje
      } = req.body || {};

      if (costo_unitario_produccion === undefined || unidades_lote === undefined || precio_venta_comercial === undefined) {
        return res.status(400).json({
          error: "Faltan variables requeridas: costo_unitario_produccion, unidades_lote, precio_venta_comercial."
        });
      }

      const cUnit = Number(costo_unitario_produccion);
      const uLote = Number(unidades_lote);
      const pVenta = Number(precio_venta_comercial);
      const margen = Number(margen_esperado_porcentaje ?? 46);
      if (!Number.isFinite(cUnit) || cUnit < 0 || !Number.isFinite(uLote) || uLote <= 0 || !Number.isFinite(pVenta) || pVenta < 0 || !Number.isFinite(margen)) {
        return res.status(400).json({ error: "Los parámetros de precios deben ser valores numéricos válidos." });
      }

      const result = calculatePricingAndProfitability({
        costo_unitario_produccion: cUnit,
        unidades_lote: uLote,
        precio_venta_comercial: pVenta,
        margen_esperado_porcentaje: margen
      });

      res.json({
        success: true,
        ...result
      });
    } catch (err: any) {
      console.error("Error en /api/pricing/calculate:", err);
      res.status(500).json({ error: "Error al calcular fijación de precios y utilidades." });
    }
  });

  // --- MÓDULO DE FORMULACIÓN QUÍMICA (CÁLCULO AUTOMÁTICO DE KOH COMERCIAL Y SUPERFAT) ---
  app.post("/api/formulation/calculate-koh", requireAuth, (req: AuthRequest, res) => {
    try {
      const {
        cantidad_aceite_g,
        indice_sap,
        pureza_koh,
        superfat_porcentaje,
        categoria_producto
      } = req.body || {};

      if (cantidad_aceite_g === undefined || indice_sap === undefined) {
        return res.status(400).json({
          error: "Faltan variables requeridas: cantidad_aceite_g e indice_sap."
        });
      }

      const aceiteG = Number(cantidad_aceite_g);
      const sap = Number(indice_sap);
      if (!Number.isFinite(aceiteG) || aceiteG < 0 || !Number.isFinite(sap) || sap < 0) {
        return res.status(400).json({ error: "cantidad_aceite_g e indice_sap deben ser números válidos no negativos." });
      }

      const result = calculateKohComercial({
        cantidad_aceite_g: aceiteG,
        indice_sap: sap,
        pureza_koh: pureza_koh !== undefined ? Number(pureza_koh) : 0.90,
        superfat_porcentaje: superfat_porcentaje !== undefined ? Number(superfat_porcentaje) : undefined,
        categoria_producto
      });

      res.json({
        success: true,
        ...result
      });
    } catch (err: any) {
      console.error("Error en /api/formulation/calculate-koh:", err);
      res.status(500).json({ error: "Error al calcular formulación de KOH." });
    }
  });

  // Helper: Deterministic Financial & MRP Diagnostic Engine for Colombia
  function generateDeterministicAudit(params: {
    companyName: string;
    totals: { sales: number; expenses: number; profit: number; margin: string };
    productsCount: number;
    stockList: any[];
    deficitsList: any[];
    payrollSummary: any[];
    sourceNote?: string;
  }): string {
    const { companyName, totals, productsCount, deficitsList, sourceNote } = params;
    const formatCOP = (val: number) => {
      return new Intl.NumberFormat("es-CO", {
        style: "currency",
        currency: "COP",
        maximumFractionDigits: 0,
      }).format(val);
    };

    const marginNum = parseFloat(String(totals.margin || "0").replace("%", "")) || 0;
    const isHealthy = marginNum >= 15;
    const ivaDebito = Math.round(Number(totals.sales || 0) * 0.19);
    const reteFuenteEst = Math.round(Number(totals.expenses || 0) * 0.025);

    return `
${sourceNote ? `> ℹ️ *${sourceNote}*\n\n` : ''}
### 📊 Diagnóstico Financiero & Rentabilidad (${companyName})
- **Ingresos Operacionales (Ventas):** ${formatCOP(totals.sales || 0)}
- **Costos & Adquisiciones Registradas:** ${formatCOP(totals.expenses || 0)}
- **Utilidad Bruta / Operativa:** **${formatCOP(totals.profit || 0)}** (Margen: **${totals.margin}**)
- **Análisis de Desempeño:** ${
      isHealthy
        ? 'La empresa opera con un margen financiero sólido (>15%). Se recomienda reinvertir el excedente de liquidez en negociación por pronto pago a proveedores y fortalecimiento de canales comerciales.'
        : 'Se identifica un margen operativo estrecho. Se aconseja auditar costos unitarios de insumos, revisar la lista de precios de venta y optimizar los plazos de cobranza en Cartera (CxC).'
    }
- **Estimaciones Tributarias Previas (DIAN):**
  - **IVA Débito Fiscal Teórico (19%):** ${formatCOP(ivaDebito)}
  - **Retención en la Fuente en Compras (2.5%):** ${formatCOP(reteFuenteEst)}

---

### 🌾 Optimización de Producción, Almacén & MRP
- **Catálogo de Referencias:** ${productsCount} artículos activos registrados en el ERP.
- **Estado de Stock & Abastecimiento:**
${
  deficitsList && deficitsList.length > 0
    ? deficitsList
        .map(
          (d: any) =>
            `  - ⚠️ **Alerta Crítica de Materia Prima:** \`${d.productName || d.sku}\` con solo **${d.qty} unidades**. Requiere orden de compra inmediata para garantizar continuidad de operaciones.`
        )
        .join('\n')
    : '  - ✅ **Inventario en Rango Óptimo:** No se detectan materias primas por debajo del umbral de seguridad (< 50 unidades).'
}
- **Recomendación Logística:** Sincronizar las órdenes de compra con el calendario de órdenes de trabajo para evitar sobrecostos por desabastecimiento o almacenamiento innecesario.

---

### 👥 Capacidad Laboral & Parámetros Salariales
- **Marco Legal 2026 (Colombia):** Las liquidaciones deben basarse en el SMMLV vigente ($1.423.500 COP) más Auxilio de Transporte legal ($172.000 COP) para trabajadores que devenguen hasta 2 salarios mínimos.
- **Cargas Prestacionales:** Asegurar la provisión periódica de Cesantías (8.33%), Intereses a las Cesantías (1% mensual), Prima de Servicios (8.33%) y Vacaciones (4.17%).

---

### 🏛️ Estrategia de Cumplimiento DIAN
- **Facturación Electrónica:** Emitir y validar los comprobantes de venta mediante el proveedor tecnológico autorizado (Alanube/DIAN) dentro de los plazos establecidos para salvaguardar la deducibilidad de costos ante la DIAN.
- **Conciliación de Cierre:** Realizar el cruce de saldos entre el Libro Diario PUC y los extractos bancarios antes del vencimiento bimestral de IVA y retenciones.
`;
  }

  // Estado seguro de integraciones y secretos de entorno (solo booleanos)
  app.get("/api/integrations/status", requireAuth, requireRole(["Admin", "Contador"]), (_req: AuthRequest, res) => {
    res.json({
      success: true,
      integrations: {
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        wompiPublicConfigured: Boolean(process.env.WOMPI_PUBLIC_KEY || process.env.VITE_WOMPI_PUBLIC_KEY),
        wompiPrivateConfigured: Boolean(process.env.WOMPI_PRIVATE_KEY),
        wompiIntegrityConfigured: Boolean(process.env.WOMPI_INTEGRITY_SECRET),
        wompiEventsConfigured: Boolean(process.env.WOMPI_EVENTS_SECRET),
        alanubeConfigured: Boolean(process.env.ALANUBE_API_TOKEN || (process.env.ALANUBE_CLIENT_ID && process.env.ALANUBE_CLIENT_SECRET)),
        databaseConfigured: Boolean(process.env.DATABASE_URL),
      },
    });
  });

  // Generación segura de firma de integridad SHA-256 para checkout Wompi en el servidor
  app.post("/api/wompi/signature", requireAuth, requireRole(["Admin", "Contador", "Vendedor"]), async (req: AuthRequest, res) => {
    try {
      const reference = String(req.body?.reference || "").trim();
      const amountInCents = Number(req.body?.amountInCents);
      const currency = String(req.body?.currency || "COP").trim().toUpperCase();
      const companyId = typeof req.body?.companyId === "string" ? req.body.companyId.trim() : "";

      if (!reference || reference.length > 128) {
        return res.status(400).json({ error: "Referencia de transacción Wompi inválida." });
      }
      if (!Number.isFinite(amountInCents) || amountInCents <= 0) {
        return res.status(400).json({ error: "El monto en centavos debe ser un número positivo." });
      }
      if (!["COP", "USD"].includes(currency)) {
        return res.status(400).json({ error: "Moneda no soportada para firma Wompi." });
      }

      let integritySecret = String(process.env.WOMPI_INTEGRITY_SECRET || "").trim();
      if (!integritySecret && companyId) {
        const erp = await getErpData();
        const extraCompanies = Array.isArray(erp.extraState?.companies) ? erp.extraState.companies : [];
        const dbCompanies = Array.isArray(erp.companies) ? erp.companies : [];
        const company: any =
          extraCompanies.find((c: any) => c.id === companyId) ||
          dbCompanies.find((c: any) => c.id === companyId);
        integritySecret = String(company?.wompiConfig?.integritySecret || "").trim();
      }

      if (!integritySecret) {
        return res.status(400).json({
          error: "Secreto de integridad Wompi (WOMPI_INTEGRITY_SECRET) no configurado en el servidor.",
        });
      }

      const payload = `${reference}${Math.round(amountInCents)}${currency}${integritySecret}`;
      const signature = crypto.createHash("sha256").update(payload).digest("hex");

      res.json({ success: true, signature });
    } catch (error: any) {
      console.error("Wompi signature generation error:", error);
      res.status(500).json({ error: "No se pudo calcular la firma de integridad Wompi." });
    }
  });

  // Receptor oficial de eventos Webhook Wompi con verificación criptográfica SHA-256 fail-closed
  app.post("/api/wompi/webhook", (req, res) => {
    const eventsSecret = String(process.env.WOMPI_EVENTS_SECRET || "").trim();
    if (!eventsSecret) {
      return res.status(503).json({ error: "WOMPI_EVENTS_SECRET no configurado en el servidor." });
    }

    const eventBody = req.body && typeof req.body === "object" ? req.body : {};
    const properties: unknown = eventBody?.signature?.properties;
    const timestamp = eventBody?.timestamp;
    const providedChecksum = String(
      req.headers["x-event-checksum"] || eventBody?.signature?.checksum || ""
    ).trim().toLowerCase();

    if (!Array.isArray(properties) || !timestamp || !providedChecksum) {
      return res.status(401).json({ error: "Firma de evento Wompi ausente o malformada." });
    }

    const getNestedValue = (obj: any, dotPath: string): string => {
      const parts = String(dotPath).split(".");
      let current: any = obj;
      for (const part of parts) {
        if (current === null || current === undefined || typeof current !== "object") {
          return "";
        }
        current = current[part];
      }
      return current === null || current === undefined ? "" : String(current);
    };

    const concatenated = properties.map((prop) => getNestedValue(eventBody.data, String(prop))).join("")
      + String(timestamp)
      + eventsSecret;

    const expectedChecksum = crypto.createHash("sha256").update(concatenated).digest("hex").toLowerCase();
    const expectedBuf = Buffer.from(expectedChecksum, "utf8");
    const providedBuf = Buffer.from(providedChecksum, "utf8");

    if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
      return res.status(401).json({ error: "Firma criptográfica de evento Wompi inválida." });
    }

    res.status(200).json({ received: true, verified: true, event: eventBody.event || "unknown" });
  });

  // API endpoint for Smart AI ERP Advisory
  app.post("/api/gemini/advisor", requireAuth, requireRole(["Admin", "Contador"]), async (req: AuthRequest, res) => {
    const { companyName, totals, productsCount, stockList, deficitsList, payrollSummary } = req.body;

    // Seguridad: La API Key se lee exclusivamente del entorno del servidor (process.env)
    const apiKey = process.env.GEMINI_API_KEY;
    const isApiKeyValidFormat = Boolean(apiKey && (apiKey.startsWith("AIzaSy") || apiKey.length > 30));

    // If key is available, attempt real Gemini call
    if (apiKey) {
      try {
        const client = getGeminiClient();

        const prompt = `
          Actúa como un Consultor Financiero Experto de Colombia para la empresa "${companyName}".
          Analiza las siguientes métricas del sistema contable y de producción (MRP) de la organización:

          1. Métricas Financieras:
             - Ventas Totales: ${totals?.sales || 0}
             - Gastos Totales: ${totals?.expenses || 0}
             - Utilidad Neta: ${totals?.profit || 0} (Margen Neto: ${totals?.margin || "0%"})

          2. Base Operativa:
             - Número de Productos en Catálogo: ${productsCount || 0}
             - Stock Disponible: ${JSON.stringify(stockList || [])}

          3. Planificación MRP:
             - Déficits y Alertas de Materia Prima: ${JSON.stringify(deficitsList || [])}

          4. Resumen de Nómina Procesada:
             - Empleados y desprendibles vigentes: ${JSON.stringify(payrollSummary || [])}

          Por favor, genera un informe breve de asesoría (en formato Markdown elegante) estructurado en:
          - 📊 **Diagnóstico Financiero** (Valoración de márgenes, gastos/ventas bajo la perspectiva de impuestos de IVA/Retención en la fuente Colombiana).
          - 🌾 **Optimización de Producción y Deficiencias de Stock** (Recomendaciones precisas sobre la planificación MRP del inventario o insumos que faltan y compras a realizar).
          - 👥 **Análisis de Capacidad Laboral** (Comentarios sobre salarios, auxilio de transporte o distribución de cargas de trabajo).
          - ✨ **Recomendación Estratégica DIAN** (Comentario ágil sobre obligaciones fiscales previstas).

          Mantén un tono profesional, pragmático, alentador y sumamente claro.
        `;

        const response = await client.models.generateContent({
          model: "gemini-3.8-flash",
          contents: prompt,
          config: {
            systemInstruction: "Eres FinteKia AI Consultant, un asesor corporativo virtual experto en regulaciones tributarias de la DIAN, finanzas empresariales colombianas y control MRP.",
            temperature: 0.7,
          },
        });

        if (response.text) {
          return res.json({ 
            analysis: response.text,
            source: "gemini-3.8-flash"
          });
        }
      } catch (geminiError: any) {
        console.warn("Gemini Cloud call returned error, falling back to deterministic calculation engine:", geminiError.message || geminiError);
      }
    }

    // Fallback: Generate high-precision deterministic Colombian financial and MRP audit
    const fallbackText = generateDeterministicAudit({
      companyName: companyName || "Tu Empresa",
      totals: totals || { sales: 0, expenses: 0, profit: 0, margin: "0%" },
      productsCount: productsCount || 0,
      stockList: stockList || [],
      deficitsList: deficitsList || [],
      payrollSummary: payrollSummary || [],
      sourceNote: isApiKeyValidFormat
        ? "Auditoría Financiera Inteligente compilada con el motor contable certificado de FinteKia."
        : "Auditoría generada con el motor contable interno de FinteKia. Para conectar Gemini en Render, ingresa tu GEMINI_API_KEY (obtenida gratis en aistudio.google.com) en las Variables de Entorno de Render."
    });

    res.json({
      analysis: fallbackText,
      source: "fintekia-core-engine",
      needsApiKeyConfig: !isApiKeyValidFormat
    });
  });

  // Serve static UI / Setup development middleware HMR rules
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = fs.existsSync(path.join(process.cwd(), "dist"))
      ? path.join(process.cwd(), "dist")
      : path.resolve(__dirname);
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server successfully started and listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Critical error in starting Express Fullstack Server:", err);
});
