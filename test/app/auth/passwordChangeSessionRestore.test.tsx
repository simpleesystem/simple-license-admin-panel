import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  API_ENDPOINT_ADMIN_USERS_ME,
  API_ENDPOINT_ADMIN_USERS_ME_PASSWORD,
  API_ENDPOINT_AUTH_ACCESS_BOOTSTRAP,
  API_ENDPOINT_AUTH_LOGIN,
  API_ENDPOINT_AUTH_REFRESH,
  ERROR_CODE_MUST_CHANGE_PASSWORD,
} from '@/simpleLicense'

import { AppProviders } from '../../../src/app/AppProviders'
import { derivePermissionsFromUser } from '../../../src/app/auth/permissions'
import { useAuth } from '../../../src/app/auth/useAuth'
import { useAppStore } from '../../../src/app/state/store'
import { ChangePasswordFlow } from '../../../src/ui/auth/ChangePasswordFlow'
import { server } from '../../msw/server'

const API_ORIGIN = 'http://localhost:4000'
const SESSION_TOKEN = 'session-access-token'
const ACCOUNT = {
  id: 'operator-1',
  username: 'operator',
  email: 'operator@example.com',
  role: 'ADMIN' as const,
}

type AccountRecord = {
  id: string
  username: string
  email: string
  role: 'ADMIN'
  passwordResetRequired?: boolean
  password_reset_required?: boolean
}

const resetStore = () => {
  const dispatch = useAppStore.getState().dispatch
  useAppStore.setState({
    user: null,
    permissions: derivePermissionsFromUser(null),
    data: {},
    surface: { errors: {}, lastScope: null, loading: {} },
    navigationIntent: null,
    dispatch,
  })
}

const SessionHarness = ({ showPasswordForm = false }: { showPasswordForm?: boolean }) => {
  const { login, isAuthenticated, currentUser } = useAuth()
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          login({ username: ACCOUNT.username, password: 'temporary-password' }).catch(() => {})
        }}
      >
        sign-in
      </button>
      <div data-testid="authenticated">{isAuthenticated ? 'yes' : 'no'}</div>
      <div data-testid="session-role">{isAuthenticated ? (currentUser?.role ?? '') : ''}</div>
      <div data-testid="account-email">{currentUser?.email ?? ''}</div>
      {isAuthenticated ? <div data-testid="admin-shell">{currentUser?.role ?? ''}</div> : null}
      {showPasswordForm ? <ChangePasswordFlow /> : null}
    </div>
  )
}

const installTransport = (options: {
  refresh: { ok: false } | { ok: true; mustChangePassword?: boolean }
  profile: { status: 'ready'; user: AccountRecord; mustChangePassword?: boolean } | { status: 'forbidden' }
  onPasswordChange?: (body: Record<string, unknown>) => void
  onProfile?: () => void
}) => {
  server.use(
    http.post(`*${API_ENDPOINT_AUTH_ACCESS_BOOTSTRAP}`, () => {
      return HttpResponse.json({ success: false }, { status: 401 })
    }),
    http.post(`${API_ORIGIN}${API_ENDPOINT_AUTH_REFRESH}`, () => {
      if (!options.refresh.ok) {
        return HttpResponse.json({ success: false }, { status: 401 })
      }
      return HttpResponse.json({
        success: true,
        token: SESSION_TOKEN,
        ...(options.refresh.mustChangePassword ? { must_change_password: true } : {}),
      })
    }),
    http.post(`${API_ORIGIN}${API_ENDPOINT_AUTH_LOGIN}`, () => {
      return HttpResponse.json({
        success: true,
        token: SESSION_TOKEN,
        token_type: 'Bearer',
        expires_in: 3600,
        must_change_password: true,
        user: { ...ACCOUNT },
      })
    }),
    http.get(`${API_ORIGIN}${API_ENDPOINT_ADMIN_USERS_ME}`, () => {
      options.onProfile?.()
      if (options.profile.status === 'forbidden') {
        return HttpResponse.json(
          {
            success: false,
            error: {
              code: ERROR_CODE_MUST_CHANGE_PASSWORD,
              message: 'Password change required',
            },
          },
          { status: 403 }
        )
      }
      return HttpResponse.json({
        success: true,
        data: {
          user: options.profile.user,
          ...(options.profile.mustChangePassword ? { must_change_password: true } : {}),
        },
      })
    }),
    http.patch(`${API_ORIGIN}${API_ENDPOINT_ADMIN_USERS_ME_PASSWORD}`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      options.onPasswordChange?.(body)
      return HttpResponse.json({
        success: true,
        data: {
          success: true,
          token: SESSION_TOKEN,
          user: { ...ACCOUNT },
        },
      })
    })
  )
}

const renderSession = async (showPasswordForm = false) => {
  await act(async () => {
    render(
      <AppProviders>
        <SessionHarness showPasswordForm={showPasswordForm} />
      </AppProviders>
    )
  })
  await screen.findByRole('button', { name: 'sign-in' })
}

describe('forced password change survives session restore and profile reload', () => {
  beforeEach(() => {
    resetStore()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  afterEach(() => {
    cleanup()
    resetStore()
    window.localStorage.clear()
    window.sessionStorage.clear()
  })

  const expectAdminSessionBlocked = () => {
    expect(screen.getByTestId('authenticated')).toHaveTextContent('no')
    expect(screen.getByTestId('session-role')).toHaveTextContent('')
    expect(screen.queryByTestId('admin-shell')).not.toBeInTheDocument()
  }

  const expectAdminSessionOpen = () => {
    expect(screen.getByTestId('authenticated')).toHaveTextContent('yes')
    expect(screen.getByTestId('session-role')).toHaveTextContent('ADMIN')
    expect(screen.getByTestId('admin-shell')).toBeInTheDocument()
  }

  it('keeps the admin session closed when a reloaded profile omits the reset flag', async () => {
    const user = userEvent.setup()
    installTransport({
      refresh: { ok: false },
      profile: { status: 'ready', user: { ...ACCOUNT } },
    })
    await renderSession()
    await user.click(screen.getByRole('button', { name: 'sign-in' }))
    await waitFor(() => {
      expect(screen.getByTestId('account-email')).toHaveTextContent(ACCOUNT.email)
      expectAdminSessionBlocked()
    })

    window.localStorage.clear()
    window.sessionStorage.clear()
    cleanup()
    resetStore()

    installTransport({
      refresh: { ok: true },
      profile: { status: 'ready', user: { ...ACCOUNT } },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })

  it('keeps the admin session closed when refresh carries the login reset flag and the profile user does not', async () => {
    installTransport({
      refresh: { ok: true, mustChangePassword: true },
      profile: { status: 'ready', user: { ...ACCOUNT, passwordResetRequired: false } },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })

  it('keeps the admin session closed when the current-user payload carries the login reset flag beside the user', async () => {
    installTransport({
      refresh: { ok: true },
      profile: { status: 'ready', user: { ...ACCOUNT }, mustChangePassword: true },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })

  it('keeps the admin session closed when an email change reloads a profile that clears the reset flag', async () => {
    const user = userEvent.setup()
    let submittedNewPassword = false
    let profileReads = 0
    installTransport({
      refresh: { ok: false },
      profile: { status: 'ready', user: { ...ACCOUNT, passwordResetRequired: false } },
      onPasswordChange: (body) => {
        submittedNewPassword = typeof body.new_password === 'string' && body.new_password.length > 0
      },
      onProfile: () => {
        profileReads += 1
      },
    })
    await renderSession(true)
    await user.click(screen.getByRole('button', { name: 'sign-in' }))
    await waitFor(() => {
      expect(screen.getByTestId('account-email')).toHaveTextContent(ACCOUNT.email)
    })
    const email = await screen.findByLabelText('Email address')
    await user.clear(email)
    await user.type(email, 'operator.updated@example.com')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(profileReads).toBeGreaterThan(0)
      expect(submittedNewPassword).toBe(false)
      expect(screen.queryByRole('button', { name: 'Saving…' })).not.toBeInTheDocument()
    })
    expectAdminSessionBlocked()
  })

  it('opens the admin session after a password change replaces the temporary credential', async () => {
    const user = userEvent.setup()
    let passwordUpdated = false
    installTransport({
      refresh: { ok: false },
      profile: { status: 'ready', user: { ...ACCOUNT, passwordResetRequired: true } },
      onPasswordChange: (body) => {
        passwordUpdated = typeof body.new_password === 'string' && body.new_password.length > 0
      },
    })
    server.use(
      http.get(`${API_ORIGIN}${API_ENDPOINT_ADMIN_USERS_ME}`, () => {
        return HttpResponse.json({
          success: true,
          data: {
            user: {
              ...ACCOUNT,
              passwordResetRequired: !passwordUpdated,
            },
          },
        })
      })
    )
    await renderSession(true)
    await user.click(screen.getByRole('button', { name: 'sign-in' }))
    await waitFor(() => {
      expect(screen.getByTestId('account-email')).toHaveTextContent(ACCOUNT.email)
      expect(screen.getByTestId('authenticated')).toHaveTextContent('no')
    })
    await screen.findByLabelText('Current password')
    await user.type(screen.getByLabelText('Current password'), 'temporary-password')
    await user.type(screen.getByLabelText('New password'), 'replacement-password')
    await user.type(screen.getByLabelText('Confirm new password'), 'replacement-password')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(passwordUpdated).toBe(true)
      expectAdminSessionOpen()
    })
  })

  it('opens the admin session for a restored profile that explicitly does not require a password change', async () => {
    installTransport({
      refresh: { ok: true },
      profile: { status: 'ready', user: { ...ACCOUNT, passwordResetRequired: false } },
    })
    await renderSession()

    expectAdminSessionOpen()
  })

  it('keeps the admin session closed when the restored profile still requires a password change', async () => {
    installTransport({
      refresh: { ok: true },
      profile: { status: 'ready', user: { ...ACCOUNT, passwordResetRequired: true } },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })

  it('keeps the admin session closed when restoring a profile the server still forbids', async () => {
    installTransport({
      refresh: { ok: true },
      profile: { status: 'forbidden' },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })

  it('keeps the admin session closed when the restored user only reports the reset flag in snake case', async () => {
    installTransport({
      refresh: { ok: true },
      profile: {
        status: 'ready',
        user: { ...ACCOUNT, password_reset_required: true },
      },
    })
    await renderSession()

    expectAdminSessionBlocked()
  })
})
