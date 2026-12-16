import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppProviders } from '@/app/AppProviders'
import { derivePermissionsFromUser } from '@/app/auth/permissions'
import { ROUTE_PATH_ANALYTICS, ROUTE_PATH_AUTH } from '@/app/constants'
import { createRouterContext, router } from '@/app/router'
import { useAppStore } from '@/app/state/store'
import { Client } from '@/simpleLicense'
import {
  API_ENDPOINT_ADMIN_ANALYTICS_DISTRIBUTION,
  API_ENDPOINT_ADMIN_ANALYTICS_THRESHOLDS,
  API_ENDPOINT_ADMIN_ANALYTICS_TOP_LICENSES,
  API_ENDPOINT_ADMIN_ANALYTICS_TRENDS,
  API_ENDPOINT_ADMIN_ANALYTICS_USAGE,
  API_ENDPOINT_ADMIN_DASHBOARD_SNAPSHOT,
  API_ENDPOINT_ADMIN_STATS,
  API_ENDPOINT_ADMIN_USERS_ME,
  API_ENDPOINT_AUTH_LOGIN,
  API_ENDPOINT_AUTH_REFRESH,
} from '@/simpleLicense/constants'
import type { AdminRole, User } from '@/simpleLicense/types/license'
import { server } from '../../msw/server'

/**
 * Markers for another vendor's license material. The license server's
 * dashboard snapshot, top-licenses, and distribution handlers return these
 * fields to any caller that can read licenses, including a vendor-scoped
 * viewer. They are fixtures, not credentials.
 */
const FOREIGN_LICENSE_KEY = 'OTHER-VENDOR-LICENSE-KEY-9f3c'
const FOREIGN_CUSTOMER_EMAIL = 'other-customer@example.test'
const OTHER_VENDOR_ID = 'vendor-other'
const VIEWER_VENDOR_ID = 'vendor-viewer'
const API_ORIGIN = 'http://localhost:4000'
const PLACEHOLDER_PASSWORD = 'placeholder-password'
const SETTLE_MS = 1_000

const ANALYTICS_PATHS = [
  API_ENDPOINT_ADMIN_DASHBOARD_SNAPSHOT,
  API_ENDPOINT_ADMIN_STATS,
  API_ENDPOINT_ADMIN_ANALYTICS_USAGE,
  API_ENDPOINT_ADMIN_ANALYTICS_TRENDS,
  API_ENDPOINT_ADMIN_ANALYTICS_DISTRIBUTION,
  API_ENDPOINT_ADMIN_ANALYTICS_TOP_LICENSES,
  API_ENDPOINT_ADMIN_ANALYTICS_THRESHOLDS,
  '/api/v1/admin/analytics',
] as const

type SignedInUser = {
  id: string
  username: string
  email: string
  role: AdminRole
  vendorId: string
}

/**
 * Roles the license server grants license-read when vendorId is set
 * (authorizationService.defineRulesFor) and this panel denies viewAnalytics
 * (derivePermissionsFromUser).
 */
const ROLES_WITHOUT_ANALYTICS = ['VIEWER', 'API_READ_ONLY', 'API_VENDOR_WRITE', 'API_CONSUMER_ACTIVATE'] as const

const deliveredAnalyticsPaths: string[] = []
const sessions = new Map<string, SignedInUser>()

const userForRole = (role: AdminRole): SignedInUser => ({
  id: `user-${role.toLowerCase()}`,
  username: role.toLowerCase(),
  email: `${role.toLowerCase()}@example.test`,
  role,
  vendorId: role === 'VENDOR_ADMIN' ? OTHER_VENDOR_ID : VIEWER_VENDOR_ID,
})

const placeholderToken = (username: string) => `placeholder-token-${username}`

/**
 * The panel's permission model is the gate under test. The license server
 * still serves these payloads to a stored viewer with a vendor id
 * (analyticsController getDashboardSnapshot / getTopLicenses / the other
 * analytics reads, after auth.verifyAdmin). /users/me omits vendorId; the
 * token still identifies that stored user.
 */
const licenseReadRoles = new Set<AdminRole>([
  'SUPERUSER',
  'ADMIN',
  'VENDOR_MANAGER',
  'VENDOR_ADMIN',
  'VIEWER',
  'API_READ_ONLY',
  'API_VENDOR_WRITE',
  'API_CONSUMER_ACTIVATE',
])

const sessionFromRequest = (request: Request): SignedInUser | null => {
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  return sessions.get(token) ?? null
}

const forbidden = () =>
  HttpResponse.json({ success: false, error: { message: 'Insufficient permissions' } }, { status: 403 })

const unauthorized = () =>
  HttpResponse.json({ success: false, error: { message: 'Authentication required' } }, { status: 401 })

const topLicenseRow = {
  licenseKey: FOREIGN_LICENSE_KEY,
  customerEmail: FOREIGN_CUSTOMER_EMAIL,
  totalActivations: 9,
  totalValidations: 8,
  peakConcurrency: 2,
  lastActivatedAt: '2026-01-15T00:00:00.000Z',
}

const snapshotBody = {
  success: true,
  data: {
    stats: {
      stats: {
        active_licenses: 4,
        expired_licenses: 1,
        total_customers: 900001,
        total_activations: 12,
      },
    },
    usage: {
      summaries: [
        {
          id: 'summary-other',
          tenantId: OTHER_VENDOR_ID,
          licenseId: 'license-other',
          periodStart: '2026-01-01T00:00:00.000Z',
          periodEnd: '2026-01-31T00:00:00.000Z',
          totalActivations: 9,
          totalValidations: 8,
          totalUsageReports: 1,
          uniqueDomains: 1,
          uniqueIPs: 1,
          peakConcurrency: 2,
          createdAt: '2026-01-31T00:00:00.000Z',
          updatedAt: '2026-01-31T00:00:00.000Z',
        },
      ],
    },
    trends: {
      periodStart: '2026-01-01T00:00:00.000Z',
      periodEnd: '2026-01-31T00:00:00.000Z',
      groupBy: 'day',
      trends: [
        {
          period: '2026-01-15',
          totalActivations: 9,
          totalValidations: 8,
          totalUsageReports: 1,
          uniqueDomains: 1,
          uniqueIPs: 1,
          peakConcurrency: 2,
        },
      ],
    },
    distribution: {
      distribution: [{ licenseKey: FOREIGN_LICENSE_KEY, activations: 9, validations: 8 }],
    },
    topLicenses: { licenses: [topLicenseRow] },
    thresholds: {
      high: { activations: 100, validations: 100, concurrency: 10 },
      medium: { activations: 50, validations: 50, concurrency: 5 },
    },
  },
}

const analyticsResponseFor = (pathname: string): Record<string, unknown> => {
  if (pathname === API_ENDPOINT_ADMIN_DASHBOARD_SNAPSHOT) {
    return snapshotBody
  }
  if (pathname === API_ENDPOINT_ADMIN_ANALYTICS_TOP_LICENSES) {
    return { success: true, data: { licenses: [topLicenseRow] } }
  }
  if (pathname === API_ENDPOINT_ADMIN_ANALYTICS_DISTRIBUTION) {
    return {
      success: true,
      data: { distribution: [{ licenseKey: FOREIGN_LICENSE_KEY, activations: 9, validations: 8 }] },
    }
  }
  if (pathname === API_ENDPOINT_ADMIN_ANALYTICS_USAGE) {
    return { success: true, data: snapshotBody.data.usage.summaries }
  }
  if (pathname === API_ENDPOINT_ADMIN_ANALYTICS_TRENDS) {
    return { success: true, data: snapshotBody.data.trends }
  }
  if (pathname === API_ENDPOINT_ADMIN_STATS || pathname === '/api/v1/admin/analytics') {
    return {
      success: true,
      data: {
        total_licenses: 4,
        active_licenses: 4,
        expired_licenses: 1,
        total_activations: 12,
        unique_customers: 900001,
      },
    }
  }
  return {
    success: true,
    data: snapshotBody.data.thresholds,
  }
}

const apiUrl = (path: string) => `${API_ORIGIN}${path}`

const installLicenseServer = () => {
  sessions.clear()
  deliveredAnalyticsPaths.length = 0

  server.use(
    http.post(apiUrl(API_ENDPOINT_AUTH_REFRESH), () => unauthorized()),
    http.post(apiUrl(API_ENDPOINT_AUTH_LOGIN), async ({ request }) => {
      const body = (await request.json()) as { username?: string }
      const username = body.username ?? ''
      const match = [...ROLES_WITHOUT_ANALYTICS, 'VENDOR_ADMIN' as const]
        .map((role) => userForRole(role))
        .find((user) => user.username === username)
      if (!match) {
        return unauthorized()
      }
      const token = placeholderToken(match.username)
      sessions.set(token, match)
      return HttpResponse.json({
        success: true,
        token,
        token_type: 'Bearer',
        expires_in: 900,
        must_change_password: false,
        user: {
          id: match.id,
          username: match.username,
          email: match.email,
          role: match.role,
          status: 'ACTIVE',
          password_reset_required: false,
        },
      })
    }),
    http.get(apiUrl(API_ENDPOINT_ADMIN_USERS_ME), ({ request }) => {
      const session = sessionFromRequest(request)
      if (!session) {
        return unauthorized()
      }
      // Matches adminController.getCurrentUser: role is returned, vendorId is not.
      return HttpResponse.json({
        success: true,
        data: {
          user: {
            id: session.id,
            username: session.username,
            email: session.email,
            role: session.role,
            password_reset_required: false,
          },
        },
      })
    }),
    http.get(`${API_ORIGIN}/api/v1/admin/*`, ({ request }) => {
      const url = new URL(request.url)
      const isAnalytics = ANALYTICS_PATHS.some((path) => url.pathname === path || url.pathname.startsWith(`${path}/`))
      if (!isAnalytics) {
        return HttpResponse.json({ success: true, data: {} })
      }
      const session = sessionFromRequest(request)
      if (!session) {
        return unauthorized()
      }
      if (!licenseReadRoles.has(session.role) || session.vendorId.length === 0) {
        return forbidden()
      }
      deliveredAnalyticsPaths.push(url.pathname)
      return HttpResponse.json(analyticsResponseFor(url.pathname))
    })
  )
}

const resetShell = async () => {
  sessions.clear()
  deliveredAnalyticsPaths.length = 0
  useAppStore.getState().dispatch({ type: 'auth/setUser', payload: null })
  useAppStore.getState().dispatch({ type: 'nav/clearIntent' })
  window.history.pushState({}, '', ROUTE_PATH_AUTH)
  await act(async () => {
    router.update({ context: createRouterContext() })
    await router.navigate({ to: ROUTE_PATH_AUTH })
  })
}

const signIn = async (role: AdminRole, redirectPath?: string) => {
  const account = userForRole(role)
  const permissions = derivePermissionsFromUser({ role: account.role } as User)
  if (role === 'VENDOR_ADMIN') {
    expect(permissions.viewAnalytics).toBe(true)
  } else {
    expect(permissions.viewAnalytics).toBe(false)
    expect(permissions.viewDashboard).toBe(true)
  }

  window.history.pushState({}, '', redirectPath ? `${ROUTE_PATH_AUTH}?redirect=${redirectPath}` : ROUTE_PATH_AUTH)
  fireEvent.change(screen.getByLabelText('Username'), { target: { value: account.username } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: PLACEHOLDER_PASSWORD } })
  const submit = screen.getByRole('button', { name: 'Login' })
  expect(submit).toBeEnabled()
  fireEvent.click(submit)
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Login' })).not.toBeInTheDocument()
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
  })
}

const renderPanel = () => {
  const client = new Client(API_ORIGIN, undefined, { retryAttempts: 0, retryDelayMs: 0 })
  return render(<AppProviders apiClient={client} />)
}

describe('dashboard analytics authorization', () => {
  beforeEach(async () => {
    installLicenseServer()
    await resetShell()
  })

  afterEach(async () => {
    await resetShell()
  })

  it.each(ROLES_WITHOUT_ANALYTICS)('does not give a signed-in %s the dashboard analytics payload', async (role) => {
    renderPanel()
    await screen.findByLabelText('Username')
    await signIn(role)
    await screen.findByRole('heading', { name: 'Operational overview' })

    expect(deliveredAnalyticsPaths).toEqual([])
    const text = document.body.textContent ?? ''
    expect(text).not.toContain(FOREIGN_LICENSE_KEY)
    expect(text).not.toContain(FOREIGN_CUSTOMER_EMAIL)
    expect(text).not.toContain(OTHER_VENDOR_ID)
    expect(text).not.toContain('900001')
    expect(text).not.toContain('900,001')
  })

  it('does not give a viewer the analytics payload when the analytics URL redirects onto the dashboard', async () => {
    renderPanel()
    await screen.findByLabelText('Username')
    await signIn('VIEWER', ROUTE_PATH_ANALYTICS)
    await screen.findByRole('heading', { name: 'Operational overview' })

    expect(deliveredAnalyticsPaths).toEqual([])
    const text = document.body.textContent ?? ''
    expect(text).not.toContain(FOREIGN_LICENSE_KEY)
    expect(text).not.toContain(FOREIGN_CUSTOMER_EMAIL)
  })

  it('still shows analytics to a role that is granted view-analytics', async () => {
    renderPanel()
    await screen.findByLabelText('Username')
    await signIn('VENDOR_ADMIN')

    await screen.findByRole('heading', { name: 'Operational overview' })
    expect(screen.getAllByText(FOREIGN_LICENSE_KEY).length).toBeGreaterThan(0)
    expect(screen.getAllByText(FOREIGN_CUSTOMER_EMAIL).length).toBeGreaterThan(0)
    expect(deliveredAnalyticsPaths).toContain(API_ENDPOINT_ADMIN_DASHBOARD_SNAPSHOT)
  })
})
