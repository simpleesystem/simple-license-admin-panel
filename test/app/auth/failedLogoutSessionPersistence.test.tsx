import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import axios from 'axios'
import { http, passthrough } from 'msw'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { useApiClient } from '@/api/apiContext'
import { AppProviders } from '@/app/AppProviders'
import { useAuth } from '@/app/auth/useAuth'
import { Client } from '@/simpleLicense'
import {
  API_ENDPOINT_ADMIN_LICENSES_LIST,
  API_ENDPOINT_ADMIN_PRODUCTS_LIST,
  API_ENDPOINT_ADMIN_USERS_LIST,
  API_ENDPOINT_ADMIN_USERS_ME,
  API_ENDPOINT_AUTH_ACCESS_BOOTSTRAP,
  API_ENDPOINT_AUTH_LOGIN,
  API_ENDPOINT_AUTH_LOGOUT,
  API_ENDPOINT_AUTH_REFRESH,
} from '@/simpleLicense/constants'
import { server as mockServer } from '../../msw/server'

const OPERATOR_ID = 'operator-1'
const OPERATOR_USERNAME = 'operator'
const PLACEHOLDER_PASSWORD = 'placeholder-password'
const LICENSE_ID = 'license-record'
const DIRECTORY_USER_ID = 'directory-user'
const RELEASE_ID = 'release-record'
const PRODUCT_ID = 'product-1'
const REFRESH_COOKIE_NAME = 'refresh_session'
const REFRESH_COOKIE_VALUE = 'placeholder-refresh-cookie'
const HARNESS_RESET_PATH = '/__harness/reset'

const page = new URL(window.location.href)
const pageOrigin = page.origin

type LogoutOutcome = 'clear-cookie' | 'drop' | 'http-error' | 'error-and-clear-cookie'

const harness = {
  logoutOutcome: 'clear-cookie' as LogoutOutcome,
  refreshAccepted: false,
  liveTokens: new Set<string>(),
  issuedTokens: 0,
}

const operator = {
  id: OPERATOR_ID,
  username: OPERATOR_USERNAME,
  email: 'operator@example.com',
  role: 'ADMIN',
  passwordResetRequired: false,
}

const json = (response: ServerResponse, status: number, body: unknown, setCookie?: string) => {
  const payload = JSON.stringify(body)
  const headers: Record<string, string | string[]> = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload).toString(),
  }
  if (setCookie) {
    headers['Set-Cookie'] = setCookie
  }
  response.writeHead(status, headers)
  response.end(payload)
}

const refreshCookie = () => `${REFRESH_COOKIE_NAME}=${REFRESH_COOKIE_VALUE}; HttpOnly; Path=/; SameSite=Lax`

const clearRefreshCookie = () => `${REFRESH_COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`

const requestHasRefreshCookie = (request: IncomingMessage): boolean => {
  const header = request.headers.cookie ?? ''
  return header.split(';').some((part) => part.trim() === `${REFRESH_COOKIE_NAME}=${REFRESH_COOKIE_VALUE}`)
}

const bearerToken = (request: IncomingMessage): string | null => {
  const header = request.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return null
  }
  const token = header.slice('Bearer '.length)
  return harness.liveTokens.has(token) ? token : null
}

const issueToken = (): string => {
  harness.issuedTokens += 1
  const token = `placeholder-access-${harness.issuedTokens}`
  harness.liveTokens.add(token)
  return token
}

const resetHarness = () => {
  harness.logoutOutcome = 'clear-cookie'
  harness.refreshAccepted = false
  harness.liveTokens.clear()
}

const handleRequest = (request: IncomingMessage, response: ServerResponse) => {
  const path = new URL(request.url ?? '/', pageOrigin).pathname
  const method = request.method ?? 'GET'

  if (method === 'POST' && path === HARNESS_RESET_PATH) {
    resetHarness()
    json(response, 200, { success: true }, clearRefreshCookie())
    return
  }

  if (method === 'POST' && path === API_ENDPOINT_AUTH_ACCESS_BOOTSTRAP) {
    json(response, 404, {
      success: false,
      error: { code: 'NOT_FOUND', message: 'Access bootstrap is not configured' },
    })
    return
  }

  if (method === 'POST' && path === API_ENDPOINT_AUTH_LOGIN) {
    const token = issueToken()
    harness.refreshAccepted = true
    json(
      response,
      200,
      {
        success: true,
        token,
        expires_in: 3600,
        user: operator,
      },
      refreshCookie()
    )
    return
  }

  if (method === 'POST' && path === API_ENDPOINT_AUTH_LOGOUT) {
    if (harness.logoutOutcome === 'drop') {
      request.socket.destroy()
      return
    }
    if (harness.logoutOutcome === 'http-error') {
      json(response, 500, {
        success: false,
        error: { code: 'SERVER_ERROR', message: 'Logout failed' },
      })
      return
    }
    harness.refreshAccepted = false
    harness.liveTokens.clear()
    json(
      response,
      harness.logoutOutcome === 'error-and-clear-cookie' ? 500 : 200,
      { success: true },
      clearRefreshCookie()
    )
    return
  }

  if (method === 'POST' && path === API_ENDPOINT_AUTH_REFRESH) {
    if (!harness.refreshAccepted || !requestHasRefreshCookie(request)) {
      json(response, 401, {
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Refresh cookie missing' },
      })
      return
    }
    json(response, 200, { success: true, token: issueToken() })
    return
  }

  if (!bearerToken(request)) {
    json(response, 401, {
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Admin session required' },
    })
    return
  }

  if (method === 'GET' && path === API_ENDPOINT_ADMIN_USERS_ME) {
    json(response, 200, { success: true, data: { user: operator } })
    return
  }

  if (method === 'GET' && path === API_ENDPOINT_ADMIN_USERS_LIST) {
    json(response, 200, {
      success: true,
      data: {
        data: [{ id: DIRECTORY_USER_ID, username: 'directory-user', email: 'directory@example.com', role: 'ADMIN' }],
        pagination: { page: 1, limit: 1, total: 1, totalPages: 1 },
      },
    })
    return
  }

  if (method === 'GET' && path === API_ENDPOINT_ADMIN_LICENSES_LIST) {
    json(response, 200, {
      success: true,
      data: {
        data: [{ id: LICENSE_ID }],
        pagination: { page: 1, limit: 1, total: 1, totalPages: 1 },
      },
    })
    return
  }

  if (method === 'GET' && path === `${API_ENDPOINT_ADMIN_PRODUCTS_LIST}/${PRODUCT_ID}/releases`) {
    json(response, 200, {
      success: true,
      data: [{ id: RELEASE_ID, slug: 'plugin', version: '1.0.0', fileName: 'plugin.zip' }],
    })
    return
  }

  json(response, 404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } })
}

let httpServer: Server

const createPanelClient = () =>
  new Client(pageOrigin, undefined, {
    accessBootstrapBaseUrl: pageOrigin,
    retryAttempts: 0,
    retryDelayMs: 0,
    timeoutSeconds: 3,
  })

const SessionProbe = () => {
  const { currentUser, isAuthenticated, login, logout } = useAuth()
  const client = useApiClient()

  return (
    <div>
      <div data-testid="session-state">{isAuthenticated ? 'signed-in' : 'signed-out'}</div>
      <div data-testid="operator-id">{currentUser?.id ?? ''}</div>
      <button
        type="button"
        onClick={() => {
          void login({ username: OPERATOR_USERNAME, password: PLACEHOLDER_PASSWORD }).catch(() => undefined)
        }}
      >
        sign-in
      </button>
      <button
        type="button"
        onClick={() => {
          void logout()
        }}
      >
        sign-out
      </button>
      <button
        type="button"
        data-testid="read-admin"
        onClick={() => {
          void readAdminRecords(client)
            .then((snapshot) => {
              const node = document.querySelector('[data-testid="admin-read"]')
              if (node) {
                node.textContent = snapshot
              }
            })
            .catch(() => {
              const node = document.querySelector('[data-testid="admin-read"]')
              if (node) {
                node.textContent = 'denied'
              }
            })
        }}
      >
        read-admin
      </button>
      <div data-testid="admin-read" />
    </div>
  )
}

const readAdminRecords = async (client: Client): Promise<string> => {
  const profile = await client.getCurrentUser()
  const licenses = await client.listLicenses()
  const users = await client.listUsers()
  const releases = await client.listReleases(PRODUCT_ID)
  return JSON.stringify({ profile, licenses, users, releases })
}

const mountPanel = async (client: Client) => {
  let view: ReturnType<typeof render> | undefined
  await act(async () => {
    view = render(
      <AppProviders apiClient={client}>
        <SessionProbe />
      </AppProviders>
    )
  })
  await waitFor(() => {
    expect(screen.getByTestId('session-state')).toBeInTheDocument()
  })
  if (!view) {
    throw new Error('Expected the admin panel to render')
  }
  return view
}

const signIn = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'sign-in' }))
  await waitFor(() => {
    expect(screen.getByTestId('session-state')).toHaveTextContent('signed-in')
    expect(screen.getByTestId('operator-id')).toHaveTextContent(OPERATOR_ID)
  })
}

const signOutAndSettle = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'sign-out' }))
  await waitFor(() => {
    expect(screen.getByTestId('session-state')).toBeInTheDocument()
  })
}

const reloadPanel = async () => {
  cleanup()
  return mountPanel(createPanelClient())
}

const reloadRestoresAdminAccess = async (): Promise<boolean> => {
  await reloadPanel()
  if (screen.getByTestId('session-state').textContent !== 'signed-in') {
    return false
  }
  if (screen.getByTestId('operator-id').textContent !== OPERATOR_ID) {
    return false
  }
  fireEvent.click(screen.getByTestId('read-admin'))
  try {
    await waitFor(() => {
      const snapshot = screen.getByTestId('admin-read').textContent ?? ''
      expect(snapshot).toContain(OPERATOR_ID)
      expect(snapshot).toContain(LICENSE_ID)
      expect(snapshot).toContain(DIRECTORY_USER_ID)
      expect(snapshot).toContain(RELEASE_ID)
    })
    return true
  } catch {
    return false
  }
}

beforeAll(async () => {
  httpServer = createServer(handleRequest)
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(Number(page.port || 80), page.hostname, () => resolve())
  })
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    httpServer.close((error) => (error ? reject(error) : resolve()))
  })
})

beforeEach(async () => {
  resetHarness()
  mockServer.use(
    http.all(
      ({ request }) => new URL(request.url).origin === pageOrigin,
      () => passthrough()
    )
  )
  await axios.post(`${pageOrigin}${HARNESS_RESET_PATH}`, {}, { withCredentials: true })
  window.localStorage.clear()
})

it('restores an admin session from the refresh cookie on startup when sign-out was not attempted', async () => {
  await mountPanel(createPanelClient())
  await signIn()
  expect(document.cookie).not.toContain(REFRESH_COOKIE_NAME)

  const restored = await reloadRestoresAdminAccess()

  expect(restored).toBe(true)
})

it('does not restore the admin session after a sign-out response clears the refresh cookie', async () => {
  await mountPanel(createPanelClient())
  await signIn()
  harness.logoutOutcome = 'clear-cookie'
  await signOutAndSettle()
  const presentedSignedOut = screen.getByTestId('session-state').textContent === 'signed-out'

  const restored = await reloadRestoresAdminAccess()

  expect(presentedSignedOut).toBe(true)
  expect(restored).toBe(false)
})

it('does not restore the admin session when an error response clears the refresh cookie', async () => {
  await mountPanel(createPanelClient())
  await signIn()
  harness.logoutOutcome = 'error-and-clear-cookie'
  await signOutAndSettle()

  const restored = await reloadRestoresAdminAccess()

  expect(restored).toBe(false)
})

it('cannot delete the HttpOnly refresh cookie from document.cookie', async () => {
  await mountPanel(createPanelClient())
  await signIn()
  // The refresh cookie is HttpOnly, so a script write is the only deletion a page can attempt.
  // biome-ignore lint/suspicious/noDocumentCookie: this assertion is that the write does not remove the cookie
  document.cookie = `${REFRESH_COOKIE_NAME}=; Path=/; Max-Age=0`
  expect(document.cookie).not.toContain(REFRESH_COOKIE_NAME)

  const restored = await reloadRestoresAdminAccess()

  expect(restored).toBe(true)
})

it.each([
  'drop',
  'http-error',
] as const)('does not present sign-out as complete when logout %s leaves the refresh cookie able to reopen the admin session', async (outcome) => {
  await mountPanel(createPanelClient())
  await signIn()
  harness.logoutOutcome = outcome
  await signOutAndSettle()
  const presentedSignedOut = screen.getByTestId('session-state').textContent === 'signed-out'

  const restored = await reloadRestoresAdminAccess()

  expect({ presentedSignedOut, restored }).not.toEqual({ presentedSignedOut: true, restored: true })
})
