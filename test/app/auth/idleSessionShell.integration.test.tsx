/**
 * Security spec: a signed-in admin shell must end the operator session after
 * the configured idle limit. Ending the session means the refresh cookie can
 * no longer mint an access token, and the previous operator's profile is not
 * returned. The shell must keep that operator signed in until the logout
 * request that invalidates the cookie has succeeded.
 *
 * These tests fail while the idle timer is not part of the running shell.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppProviders } from '@/app/AppProviders'
import {
  ROUTE_PATH_AUDIT,
  ROUTE_PATH_DASHBOARD,
  ROUTE_PATH_HEALTH,
  ROUTE_PATH_LICENSES,
  ROUTE_PATH_PRODUCTS,
  ROUTE_PATH_RELEASES,
  ROUTE_PATH_ROOT,
  ROUTE_PATH_TENANTS,
  ROUTE_PATH_USERS,
  SESSION_IDLE_TIMEOUT_MS,
} from '@/app/constants'
import { router } from '@/app/router'
import { Client } from '@/simpleLicense'
import {
  API_ENDPOINT_ADMIN_USERS_ME,
  API_ENDPOINT_AUTH_LOGOUT,
  API_ENDPOINT_AUTH_REFRESH,
  HEADER_AUTHORIZATION,
  HEADER_BEARER_PREFIX,
} from '@/simpleLicense/constants'
import { UI_TEST_ID_HEADER_NAV } from '@/ui/constants'
import {
  UI_NAV_ID_AUDIT,
  UI_NAV_ID_DASHBOARD,
  UI_NAV_ID_HEALTH,
  UI_NAV_ID_LICENSES,
  UI_NAV_ID_PRODUCTS,
  UI_NAV_ID_RELEASES,
  UI_NAV_ID_TENANTS,
  UI_NAV_ID_USERS,
} from '@/ui/navigation/navConstants'
import { buildUser } from '../../factories/userFactory'
import { server } from '../../msw/server'

const API_BASE_URL = 'http://localhost:4000'
const SIGN_IN_USERNAME_LABEL = 'Username'

const ADMIN_SURFACES = [
  { path: ROUTE_PATH_DASHBOARD, navId: UI_NAV_ID_DASHBOARD },
  { path: ROUTE_PATH_LICENSES, navId: UI_NAV_ID_LICENSES },
  { path: ROUTE_PATH_PRODUCTS, navId: UI_NAV_ID_PRODUCTS },
  { path: ROUTE_PATH_RELEASES, navId: UI_NAV_ID_RELEASES },
  { path: ROUTE_PATH_TENANTS, navId: UI_NAV_ID_TENANTS },
  { path: ROUTE_PATH_USERS, navId: UI_NAV_ID_USERS },
  { path: ROUTE_PATH_HEALTH, navId: UI_NAV_ID_HEALTH },
  { path: ROUTE_PATH_AUDIT, navId: UI_NAV_ID_AUDIT },
] as const

type IdleSession = {
  refreshCookieAccepted: boolean
  accessToken: string
  accessExpired: boolean
  refreshCount: number
  logoutWaiters: Array<() => void>
  releaseLogouts: () => void
}

const createIdleSession = (): IdleSession => {
  const session: IdleSession = {
    refreshCookieAccepted: true,
    accessToken: '',
    accessExpired: false,
    refreshCount: 0,
    logoutWaiters: [],
    releaseLogouts: () => {
      session.refreshCookieAccepted = false
      const waiters = session.logoutWaiters.splice(0)
      for (const resolve of waiters) {
        resolve()
      }
    },
  }
  return session
}

const bearerToken = (request: Request): string => {
  const header = request.headers.get(HEADER_AUTHORIZATION) ?? ''
  return header.startsWith(HEADER_BEARER_PREFIX) ? header.slice(HEADER_BEARER_PREFIX.length) : ''
}

const installSessionHandlers = (session: IdleSession, operator: ReturnType<typeof buildUser>) => {
  server.use(
    http.post(`${API_BASE_URL}${API_ENDPOINT_AUTH_REFRESH}`, () => {
      if (!session.refreshCookieAccepted) {
        return HttpResponse.json({ success: false }, { status: 401 })
      }
      session.refreshCount += 1
      session.accessToken = `placeholder-access-${session.refreshCount}`
      session.accessExpired = false
      return HttpResponse.json({ success: true, token: session.accessToken })
    }),
    http.post(`${API_BASE_URL}${API_ENDPOINT_AUTH_LOGOUT}`, async () => {
      await new Promise<void>((resolve) => {
        session.logoutWaiters.push(resolve)
      })
      return HttpResponse.json({ success: true })
    }),
    http.get(`${API_BASE_URL}${API_ENDPOINT_ADMIN_USERS_ME}`, ({ request }) => {
      const presented = bearerToken(request)
      if (session.accessExpired || presented.length === 0 || presented !== session.accessToken) {
        return HttpResponse.json({ success: false }, { status: 401 })
      }
      return HttpResponse.json({ success: true, data: { user: operator } })
    })
  )
}

const readOperatorId = async (client: Client): Promise<string | null> => {
  try {
    const profile = await client.getCurrentUser()
    const userId = profile.user?.id
    return typeof userId === 'string' && userId.length > 0 ? userId : null
  } catch {
    return null
  }
}

const renderAuthenticatedShell = async (client: Client, operatorEmail: string): Promise<void> => {
  render(
    <StrictMode>
      <AppProviders apiClient={client} />
    </StrictMode>
  )
  expect(await screen.findByText(operatorEmail)).toBeInTheDocument()
}

const openAdminSurface = async (path: string, navId: string): Promise<void> => {
  await act(async () => {
    await router.navigate({ to: path })
  })
  const navItem = await screen.findByTestId(`${UI_TEST_ID_HEADER_NAV}-item-${navId}`)
  expect(navItem).toHaveAttribute('aria-current', 'page')
}

const settleIdle = async (client: Client, session: IdleSession, elapsedMs: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(elapsedMs)
  for (let attempt = 0; attempt < 20 && session.logoutWaiters.length === 0; attempt += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }

  if (session.logoutWaiters.length === 0) {
    return
  }

  // The operator stays signed in until the logout request that drops the
  // refresh cookie has actually succeeded.
  expect(client.getToken()).toEqual(expect.any(String))
  expect(screen.queryByLabelText(SIGN_IN_USERNAME_LABEL)).not.toBeInTheDocument()
  session.releaseLogouts()
  await act(async () => {
    await Promise.resolve()
  })
}

const expireAccessAndReadOperator = async (client: Client, session: IdleSession): Promise<string | null> => {
  session.accessExpired = true
  return readOperatorId(client)
}

describe('authenticated shell idle session', () => {
  let session: IdleSession
  let operator: ReturnType<typeof buildUser>
  let client: Client

  beforeEach(async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    session = createIdleSession()
    operator = buildUser({ role: 'SUPERUSER', passwordResetRequired: false })
    installSessionHandlers(session, operator)
    client = new Client(API_BASE_URL)
    window.history.pushState({}, '', ROUTE_PATH_ROOT)
    await renderAuthenticatedShell(client, operator.email)
  })

  afterEach(async () => {
    session.releaseLogouts()
    cleanup()
    vi.useRealTimers()
    window.history.pushState({}, '', ROUTE_PATH_ROOT)
    try {
      await router.navigate({ to: ROUTE_PATH_ROOT, replace: true })
    } catch {
      // The root route redirects until the next test mounts a session.
    }
  })

  it.each(ADMIN_SURFACES)('ends the previous operator session after the idle limit on $path', async ({
    path,
    navId,
  }) => {
    await openAdminSurface(path, navId)

    await settleIdle(client, session, SESSION_IDLE_TIMEOUT_MS + 1)

    const operatorId = await expireAccessAndReadOperator(client, session)
    expect(operatorId).not.toBe(operator.id)
  }, 20_000)

  it('keeps renewing the session when the operator is still active, then stops after a full idle period', async () => {
    await vi.advanceTimersByTimeAsync(1_500)
    for (const eventName of ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'] as const) {
      window.dispatchEvent(new Event(eventName))
    }

    await settleIdle(client, session, SESSION_IDLE_TIMEOUT_MS - 1_000)
    expect(await expireAccessAndReadOperator(client, session)).toBe(operator.id)

    await settleIdle(client, session, SESSION_IDLE_TIMEOUT_MS + 1)
    expect(await expireAccessAndReadOperator(client, session)).not.toBe(operator.id)
  }, 20_000)
})
