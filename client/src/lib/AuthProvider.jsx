import { useCallback, useEffect, useState } from 'react'
import {
  getCurrentUser,
  login as loginApi,
  logout as logoutApi,
  register as registerApi,
  updateProfile as updateProfileApi,
} from './api.js'
import { AuthContext } from './authContext.js'

export default function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    getCurrentUser()
      .then((current) => {
        if (active) setUser(current)
      })
      .catch(() => {
        if (active) setUser(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const handleUnauthorized = () => {
      setUser(null)
    }
    window.addEventListener('sakura:unauthorized', handleUnauthorized)
    return () => {
      window.removeEventListener('sakura:unauthorized', handleUnauthorized)
    }
  }, [])

  const refresh = useCallback(async () => {
    try {
      const current = await getCurrentUser()
      setUser(current)
      return current
    } catch {
      setUser(null)
      return null
    }
  }, [])

  const login = useCallback(async (payload) => {
    const current = await loginApi(payload)
    setUser(current)
    return current
  }, [])

  const register = useCallback(async (payload) => {
    const current = await registerApi(payload)
    setUser(current)
    return current
  }, [])

  const logout = useCallback(async () => {
    try {
      await logoutApi()
    } catch {
      // Aunque el servidor no responda, cerramos la sesión en la UI.
    } finally {
      setUser(null)
    }
  }, [])

  const updateProfile = useCallback(async (payload) => {
    const current = await updateProfileApi(payload)
    setUser(current)
    return current
  }, [])

  return (
    <AuthContext.Provider
      value={{ user, loading, refresh, login, register, logout, updateProfile }}
    >
      {children}
    </AuthContext.Provider>
  )
}
