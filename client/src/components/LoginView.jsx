import { useEffect, useState } from 'react'
import { getAuthStatus, getGoogleLoginUrl } from '../lib/api.js'
import { useAuth } from '../lib/authContext.js'

const AUTH_ERROR_MESSAGES = {
  google_no_configurado:
    'El inicio de sesión con Google todavía no está configurado en el servidor. Usá email y contraseña o configurá GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET.',
  google_cancelado: 'Cancelaste el inicio de sesión con Google.',
  google_estado_invalido:
    'La sesión con Google expiró o no es válida. Intentá nuevamente.',
  google_usuario_desactivado:
    'Tu usuario está desactivado. Contactá a un administrador.',
  google_cuenta_vinculada: 'Ese email ya está vinculado a otra cuenta de Google.',
  google_sin_codigo: 'Google no devolvió un código de autorización. Intentá nuevamente.',
  google_auth: 'No se pudo completar el inicio de sesión con Google. Intentá nuevamente.',
}

function messageFromCode(code) {
  if (!code) return ''
  return AUTH_ERROR_MESSAGES[code] ?? 'No se pudo iniciar sesión. Intentá nuevamente.'
}

function GoogleIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.71-.06-1.4-.18-2.07H12v3.92h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.32 2.98-7.38Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.97-.9 6.62-2.42l-3.24-2.5c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.6-4.12H3.06v2.58A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.4 13.92a6.02 6.02 0 0 1 0-3.84V7.5H3.06a10 10 0 0 0 0 9l3.34-2.58Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.96c1.47 0 2.79.5 3.83 1.5l2.87-2.87A9.62 9.62 0 0 0 12 2a10 10 0 0 0-8.94 5.5l3.34 2.58C7.2 7.72 9.4 5.96 12 5.96Z"
      />
    </svg>
  )
}

function LoginView() {
  const { login, register } = useAuth()
  const [status, setStatus] = useState({
    loading: true,
    hasUsers: true,
    registrationOpen: false,
    googleEnabled: false,
  })
  const [statusError, setStatusError] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [mode, setMode] = useState(null)
  const [error, setError] = useState(() =>
    messageFromCode(new URLSearchParams(window.location.search).get('authError')),
  )
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let active = true
    getAuthStatus()
      .then((result) => {
        if (!active) return
        setStatus({
          loading: false,
          hasUsers: Boolean(result.hasUsers),
          registrationOpen: Boolean(result.registrationOpen),
          googleEnabled: Boolean(result.googleEnabled),
        })
      })
      .catch((err) => {
        if (!active) return
        setStatus({
          loading: false,
          hasUsers: true,
          registrationOpen: false,
          googleEnabled: false,
        })
        setStatusError(err?.message || 'No se pudo consultar el estado del servidor.')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  const isRegister =
    status.registrationOpen &&
    (mode === null ? !status.hasUsers : mode === 'register')

  function switchMode(nextMode) {
    setMode(nextMode)
    setError('')
    setConfirmPassword('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting || status.loading) return
    setError('')

    if (isRegister) {
      if (!name.trim()) {
        setError('Ingresá tu nombre.')
        return
      }
      if (password !== confirmPassword) {
        setError('Las contraseñas no coinciden.')
        return
      }
    }

    setSubmitting(true)
    try {
      if (isRegister) {
        await register({ name, email, password })
      } else {
        await login({ email, password })
      }
    } catch (err) {
      setError(err?.message || 'No se pudo iniciar sesión.')
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4 text-slate-800">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-violet-600 text-sm font-bold text-white">
            VS
          </div>
          <div className="leading-tight">
            <p className="text-base font-semibold text-slate-900">Vinoteca Sakura</p>
            <p className="text-xs text-slate-500">Panel operativo</p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              {isRegister ? 'Crear cuenta' : 'Iniciar sesión'}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {isRegister
                ? 'Completá tus datos para crear tu cuenta y empezar a usar el panel.'
                : 'Ingresá con tu email y contraseña o con tu cuenta de Google.'}
            </p>
          </div>

          {status.loading ? (
            <p className="mt-6 text-center text-sm text-slate-500">
              Verificando configuración...
            </p>
          ) : (
            <>
              {statusError && (
                <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {statusError}
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                className="mt-5 space-y-4"
              >
                {isRegister && (
                  <div>
                    <label
                      htmlFor="login-name"
                      className="text-sm font-medium text-slate-700"
                    >
                      Nombre
                    </label>
                    <input
                      id="login-name"
                      type="text"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      maxLength={120}
                      placeholder="Ej. Lucas Pérez"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="login-email"
                    className="text-sm font-medium text-slate-700"
                  >
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    required
                    placeholder="nombre@vinotecasakura.com"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="text-sm font-medium text-slate-700"
                  >
                    Contraseña
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    required
                    minLength={isRegister ? 8 : undefined}
                    placeholder={isRegister ? 'Mínimo 8 caracteres' : 'Tu contraseña'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                  />
                </div>

                {isRegister && (
                  <div>
                    <label
                      htmlFor="login-password-confirm"
                      className="text-sm font-medium text-slate-700"
                    >
                      Repetir contraseña
                    </label>
                    <input
                      id="login-password-confirm"
                      type="password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="Repetí la contraseña"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                    />
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
                >
                  {submitting
                    ? isRegister
                      ? 'Creando cuenta...'
                      : 'Ingresando...'
                    : isRegister
                      ? 'Crear cuenta'
                      : 'Iniciar sesión'}
                </button>
              </form>

              {!isRegister && (
                <>
                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-slate-200" />
                    <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
                      o
                    </span>
                    <span className="h-px flex-1 bg-slate-200" />
                  </div>

                  {status.googleEnabled ? (
                    <a
                      href={getGoogleLoginUrl()}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      <GoogleIcon />
                      Continuar con Google
                    </a>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled
                        className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-400"
                      >
                        <GoogleIcon />
                        Continuar con Google
                      </button>
                      <p className="text-center text-xs text-slate-400">
                        Para habilitar Google, configurá GOOGLE_CLIENT_ID y
                        GOOGLE_CLIENT_SECRET en server/.env.
                      </p>
                    </div>
                  )}
                </>
              )}

              <p className="mt-5 text-center text-xs text-slate-400">
                {isRegister ? (
                  <>
                    ¿Ya tenés cuenta?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      className="font-semibold text-violet-600 hover:text-violet-700"
                    >
                      Iniciá sesión
                    </button>
                  </>
                ) : (
                  <>
                    ¿No tenés cuenta?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      className="font-semibold text-violet-600 hover:text-violet-700"
                    >
                      Creá una
                    </button>
                  </>
                )}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default LoginView
