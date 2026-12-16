/**
 * SessionManager - Monitors user activity and manages session timeouts
 * Shows warnings and logs out users after idle periods
 */

import { useCallback, useEffect, useRef } from 'react'
import { useTracking } from '@/app/analytics/trackingContext'
import {
  I18N_KEY_SESSION_EXPIRED_TITLE,
  I18N_KEY_SESSION_WARNING_TITLE,
  NOTIFICATION_EVENT_TOAST,
  SESSION_IDLE_LOGOUT_RETRY_MS,
  SESSION_IDLE_TIMEOUT_MS,
  SESSION_IDLE_WARNING_MS,
  TRACKING_EVENT_SESSION_TIMEOUT,
  TRACKING_EVENT_SESSION_WARNING,
} from '@/app/constants'
import { useNotificationBus } from '@/notifications/useNotificationBus'
import { useAuth } from './useAuth'

const ACTIVITY_EVENTS = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'] as const

// Module scoped because AuthProvider unmounts its children while logout is in flight,
// so a failed idle logout must still be retried by the next SessionManager instance.
let idleLogoutPending = false

export function SessionManager(): null {
  const { isAuthenticated, logout } = useAuth()
  const notificationBus = useNotificationBus()
  const tracking = useTracking()

  const warningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastActivityRef = useRef<number>(0)
  const warningShownRef = useRef<boolean>(false)
  const isAuthenticatedRef = useRef(isAuthenticated)

  // Keep ref in sync after render; never update ref during render (react-hooks/refs)
  useEffect(() => {
    isAuthenticatedRef.current = isAuthenticated
  }, [isAuthenticated])

  // Initialize lastActivityRef in useEffect to avoid calling Date.now() during render
  useEffect(() => {
    lastActivityRef.current = Date.now()
  }, [])

  const clearTimers = useCallback(() => {
    if (warningTimerRef.current) {
      clearTimeout(warningTimerRef.current)
      warningTimerRef.current = null
    }
    if (timeoutTimerRef.current) {
      clearTimeout(timeoutTimerRef.current)
      timeoutTimerRef.current = null
    }
  }, [])

  const resetTimers = useCallback(() => {
    clearTimers()
    lastActivityRef.current = Date.now()
    warningShownRef.current = false
  }, [clearTimers])

  const expireSession = useCallback(() => {
    if (!isAuthenticatedRef.current) {
      return
    }
    clearTimers()
    if (!idleLogoutPending) {
      idleLogoutPending = true
      notificationBus.emit(NOTIFICATION_EVENT_TOAST, {
        titleKey: I18N_KEY_SESSION_EXPIRED_TITLE,
        variant: 'error',
      })
      tracking.track(TRACKING_EVENT_SESSION_TIMEOUT)
    }
    // The UI only signs out once the server has invalidated the refresh cookie.
    void logout({ requireServerAck: true })
  }, [clearTimers, logout, notificationBus, tracking])

  const setupTimers = useCallback(() => {
    if (!isAuthenticated) {
      return
    }

    resetTimers()

    // Set up warning timer - use ref inside callback to avoid stale closure
    warningTimerRef.current = setTimeout(() => {
      if (isAuthenticatedRef.current && !warningShownRef.current) {
        notificationBus.emit(NOTIFICATION_EVENT_TOAST, {
          titleKey: I18N_KEY_SESSION_WARNING_TITLE,
          variant: 'warning',
        })
        tracking.track(TRACKING_EVENT_SESSION_WARNING)
        warningShownRef.current = true
      }
    }, SESSION_IDLE_WARNING_MS)

    timeoutTimerRef.current = setTimeout(expireSession, SESSION_IDLE_TIMEOUT_MS)
  }, [isAuthenticated, notificationBus, tracking, resetTimers, expireSession])

  useEffect(() => {
    if (!isAuthenticated) {
      idleLogoutPending = false
      resetTimers()
      return
    }

    if (idleLogoutPending) {
      // Activity must not cancel an idle logout that has not been acknowledged yet.
      timeoutTimerRef.current = setTimeout(expireSession, SESSION_IDLE_LOGOUT_RETRY_MS)
      return clearTimers
    }

    setupTimers()

    // Timers can fire late or not at all while the device sleeps or the tab is throttled,
    // so the wall clock decides whether the idle limit has already passed.
    const hasIdleLimitElapsed = () => Date.now() - lastActivityRef.current >= SESSION_IDLE_TIMEOUT_MS

    const handleActivity = () => {
      if (hasIdleLimitElapsed()) {
        expireSession()
        return
      }
      const timeSinceLastActivity = Date.now() - lastActivityRef.current
      // Only reset if significant time has passed (avoid resetting on every tiny movement)
      if (timeSinceLastActivity > 1000) {
        setupTimers()
      }
    }

    const handleVisibilityChange = () => {
      if (hasIdleLimitElapsed()) {
        expireSession()
      }
    }

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, handleActivity, { passive: true })
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, handleActivity)
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      resetTimers()
    }
  }, [isAuthenticated, resetTimers, setupTimers, clearTimers, expireSession])

  return null
}
