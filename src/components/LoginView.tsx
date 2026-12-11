import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';

interface LoginViewProps {
  onSuccessLogin?: () => void;
}

export default function LoginView({ onSuccessLogin }: LoginViewProps) {
  const { signInWithEmail, signUpWithEmail, bootstrapAdmin, requiresSetup } = useAuth();

  const [activeTab, setActiveTab] = useState<'signin' | 'signup' | 'setup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // Sign up fields (sin selector de privilegios Admin)
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupConfirm, setSignupConfirm] = useState('');

  // First-run Admin setup fields
  const [setupName, setSetupName] = useState('Washington Quiñones');
  const [setupEmail, setSetupEmail] = useState('quinoneswash70@gmail.com');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  useEffect(() => {
    if (requiresSetup) {
      setActiveTab('setup');
    } else if (activeTab === 'setup') {
      setActiveTab('signin');
    }
  }, [requiresSetup, activeTab]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.warning('Por favor ingrese su correo electrónico y contraseña.', 'Campos Requeridos');
      return;
    }

    setLoading(true);
    try {
      const res = await signInWithEmail(email, password);
      if (res.success) {
        toast.success('Sesión verificada correctamente.', 'Ingreso Autorizado');
        if (onSuccessLogin) onSuccessLogin();
      } else {
        toast.error(res.error || 'No se pudo iniciar sesión.', 'Error de Autenticación');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error al autenticar usuario.', 'Fallo de Ingreso');
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signupName.trim() || !signupEmail.trim() || !signupPassword) {
      toast.warning('Por favor complete todos los datos obligatorios.', 'Campos Obligatorios');
      return;
    }
    if (signupPassword.length < 8) {
      toast.warning('La contraseña debe tener al menos 8 caracteres.', 'Contraseña Débil');
      return;
    }
    if (signupPassword !== signupConfirm) {
      toast.warning('Las contraseñas no coinciden.', 'Verificación');
      return;
    }

    setLoading(true);
    try {
      const res = await signUpWithEmail(signupName, signupEmail, signupPassword);
      if (res.success) {
        toast.success(`Usuario ${signupName} registrado con éxito.`, 'Cuenta Creada');
        if (onSuccessLogin) onSuccessLogin();
      } else {
        toast.error(res.error || 'No se pudo crear la cuenta.', 'Error en Registro');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Fallo al registrar usuario.', 'Error');
    } finally {
      setLoading(false);
    }
  };

  const handleSetupAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupName.trim() || !setupEmail.trim() || !setupPassword) {
      toast.warning('Complete todos los campos del administrador.', 'Campos Obligatorios');
      return;
    }
    if (setupPassword.length < 8) {
      toast.warning('La contraseña de administrador debe tener al menos 8 caracteres.', 'Contraseña Débil');
      return;
    }
    if (setupPassword !== setupConfirm) {
      toast.warning('Las contraseñas no coinciden.', 'Verificación');
      return;
    }

    setLoading(true);
    try {
      const res = await bootstrapAdmin(setupName, setupEmail, setupPassword);
      if (res.success) {
        toast.success('Contraseña de Administrador configurada y sesión iniciada.', 'Seguridad Activada');
        if (onSuccessLogin) onSuccessLogin();
      } else {
        toast.error(res.error || 'No se pudo completar la configuración inicial.', 'Error');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error configurando administrador.', 'Error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-slate-950 flex flex-col justify-center items-center p-4 sm:p-6 lg:p-8 relative overflow-hidden font-sans text-slate-100">
      {/* Background Ambient Glows */}
      <div className="absolute -top-40 -left-40 w-96 h-96 bg-blue-600/20 rounded-full blur-[128px] pointer-events-none"></div>
      <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-indigo-600/20 rounded-full blur-[128px] pointer-events-none"></div>
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-sky-500/5 rounded-full blur-[140px] pointer-events-none"></div>

      {/* Main Container */}
      <div className="w-full max-w-5xl z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch my-auto">
        {/* Left / Info Column: Branding */}
        <div className="lg:col-span-5 bg-gradient-to-br from-slate-900/90 via-slate-900/80 to-indigo-950/40 border border-slate-800 rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-2xl backdrop-blur-xl space-y-6">
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-sky-400 flex items-center justify-center shadow-lg shadow-blue-500/30">
                  <i className="ri-building-4-line text-white text-xl"></i>
                </div>
                <div>
                  <h1 className="text-xl font-extrabold text-white tracking-tight flex items-center gap-1.5">
                    <span>FinteKia</span>
                    <span className="text-sky-400 font-mono text-sm uppercase px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/20">ERP</span>
                  </h1>
                  <p className="text-[11px] text-slate-400 font-medium">Plataforma Empresarial &amp; DIAN</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-950/80 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span>Acceso Protegido</span>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <h2 className="text-2xl font-black text-white leading-tight">
                Sistema Integral de Gestión y Facturación Electrónica
              </h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Control de inventarios, libro diario PUC, nómina, manufactura con BOM/KOH y gestión empresarial con verificación de identidad en servidor.
              </p>
            </div>

            <div className="space-y-2.5 pt-2">
              <div className="flex items-center gap-2.5 text-xs text-slate-200">
                <div className="w-5 h-5 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
                  <i className="ri-shield-check-line text-xs"></i>
                </div>
                <span>Sesiones firmadas y tokens con expiración</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-200">
                <div className="w-5 h-5 rounded-lg bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center justify-center shrink-0">
                  <i className="ri-database-2-line text-xs"></i>
                </div>
                <span>Base de Datos PostgreSQL con verificación de usuario</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-200">
                <div className="w-5 h-5 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
                  <i className="ri-lock-password-line text-xs"></i>
                </div>
                <span>Credenciales cifradas con scrypt en servidor</span>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-bold text-slate-400 uppercase tracking-wider">Seguridad Activa</span>
              <span className="text-emerald-400 font-mono font-bold flex items-center gap-1">
                <i className="ri-lock-2-fill"></i> Render + Supabase RBAC
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-normal">
              El acceso sin contraseña y los cambios de rol locales fueron deshabilitados. Ingresa con tu cuenta verificada en PostgreSQL / Supabase.
            </p>
          </div>
        </div>

        {/* Right Column: Login Card & Form */}
        <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl backdrop-blur-xl flex flex-col justify-between space-y-6">
          <div className="space-y-5">
            {/* Tabs Switcher */}
            <div className="flex items-center p-1 rounded-2xl bg-slate-950 border border-slate-800">
              {requiresSetup && (
                <button
                  type="button"
                  onClick={() => setActiveTab('setup')}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                    activeTab === 'setup'
                      ? 'bg-amber-500 text-slate-950 shadow-md'
                      : 'text-amber-400 hover:text-amber-300'
                  }`}
                  id="tab-btn-setup"
                >
                  <i className="ri-shield-keyhole-line"></i>
                  <span>Configurar Admin</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('signin')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  activeTab === 'signin'
                    ? 'bg-blue-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
                id="tab-btn-signin"
              >
                <i className="ri-user-shared-line"></i>
                <span>Iniciar Sesión</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('signup')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                  activeTab === 'signup'
                    ? 'bg-blue-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
                id="tab-btn-signup"
              >
                <i className="ri-user-add-line"></i>
                <span>Crear Cuenta</span>
              </button>
            </div>

            {/* TAB SETUP: CONFIGURACIÓN INICIAL DEL ADMINISTRADOR */}
            {activeTab === 'setup' && requiresSetup && (
              <form onSubmit={handleSetupAdmin} className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1">
                  <p className="font-extrabold flex items-center gap-1.5 text-amber-300">
                    <i className="ri-shield-star-line text-base"></i>
                    Configuración Inicial Única de Administrador
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    Define por primera vez la contraseña segura del Administrador principal. Este formulario se bloqueará automáticamente una vez completado.
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-200 block">Nombre Completo:</label>
                  <input
                    type="text"
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-200 block">Correo del Administrador:</label>
                  <input
                    type="email"
                    value={setupEmail}
                    onChange={(e) => setSetupEmail(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-200 block">Nueva Contraseña (mín. 8):</label>
                    <input
                      type="password"
                      value={setupPassword}
                      onChange={(e) => setSetupPassword(e.target.value)}
                      placeholder="••••••••"
                      minLength={8}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-200 block">Confirmar Contraseña:</label>
                    <input
                      type="password"
                      value={setupConfirm}
                      onChange={(e) => setSetupConfirm(e.target.value)}
                      placeholder="••••••••"
                      minLength={8}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-amber-500 font-medium"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-all"
                  id="btn-submit-setup-admin"
                >
                  <i className="ri-shield-check-line text-base"></i>
                  <span>{loading ? 'Guardando...' : 'Activar Contraseña de Administrador'}</span>
                </button>
              </form>
            )}

            {/* TAB 1: INICIAR SESIÓN */}
            {activeTab === 'signin' && (
              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-200 block" htmlFor="input-login-email">
                    Correo Electrónico:
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                      <i className="ri-mail-line text-sm"></i>
                    </div>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="correo@empresa.com"
                      autoComplete="email"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-3.5 py-2.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium transition-colors"
                      required
                      id="input-login-email"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-200 block" htmlFor="input-login-password">
                    Contraseña:
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-500">
                      <i className="ri-lock-2-line text-sm"></i>
                    </div>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-10 py-2.5 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium transition-colors"
                      required
                      id="input-login-password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-500 hover:text-slate-300 cursor-pointer"
                      title={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                    >
                      <i className={showPassword ? 'ri-eye-off-line' : 'ri-eye-line'}></i>
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3.5 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-sky-500 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs uppercase tracking-wider shadow-lg shadow-blue-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all"
                  id="btn-submit-login"
                >
                  {loading ? (
                    <>
                      <i className="ri-loader-4-line animate-spin text-base"></i>
                      <span>Verificando credenciales...</span>
                    </>
                  ) : (
                    <>
                      <i className="ri-login-circle-line text-base"></i>
                      <span>Ingresar al ERP</span>
                    </>
                  )}
                </button>
              </form>
            )}

            {/* TAB 2: CREAR CUENTA NUEVA */}
            {activeTab === 'signup' && (
              <form onSubmit={handleSignUp} className="space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300 block">Nombre Completo:</label>
                  <input
                    type="text"
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="Nombre y Apellido"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium"
                    required
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-300 block">Correo Electrónico:</label>
                  <input
                    type="email"
                    value={signupEmail}
                    onChange={(e) => setSignupEmail(e.target.value)}
                    placeholder="usuario@empresa.com"
                    autoComplete="email"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-300 block">Contraseña (mín. 8):</label>
                    <input
                      type="password"
                      value={signupPassword}
                      onChange={(e) => setSignupPassword(e.target.value)}
                      placeholder="••••••••"
                      minLength={8}
                      autoComplete="new-password"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium"
                      required
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-300 block">Confirmar Contraseña:</label>
                    <input
                      type="password"
                      value={signupConfirm}
                      onChange={(e) => setSignupConfirm(e.target.value)}
                      placeholder="••••••••"
                      minLength={8}
                      autoComplete="new-password"
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 font-medium"
                      required
                    />
                  </div>
                </div>

                <p className="text-[11px] text-slate-400">
                  Las cuentas nuevas se crean con perfil estándar. Un Administrador puede ajustar roles desde el panel de usuarios.
                </p>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-extrabold text-xs shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-2 cursor-pointer transition-all mt-2"
                >
                  <i className="ri-user-add-line"></i>
                  <span>Registrar Usuario y Acceder</span>
                </button>
              </form>
            )}
          </div>

          {/* Footer security badges */}
          <div className="pt-2 border-t border-slate-800/60 flex flex-wrap items-center justify-between text-[10px] text-slate-500 gap-2">
            <span className="flex items-center gap-1">
              <i className="ri-shield-keyhole-line text-emerald-400"></i>
              <span>Sesión en Memoria Verificada</span>
            </span>
            <span>FinteKia ERP</span>
            <span className="font-mono text-slate-400">Scrypt + HS256 / Render &amp; Supabase</span>
          </div>
        </div>
      </div>
    </div>
  );
}
