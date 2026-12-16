/**
 * Security spec for global alert-threshold updates.
 *
 * A signed-in user who is not a system admin must not change the stored global
 * thresholds through the dashboard panel or by submitting its form. The request
 * handler reproduces the license server update path (license-update role gate,
 * nested-body parsing, and systemConfig upsert) exercised at
 * simple-license-server ab46a2a35906e9dae40f285668a1a3bac04c6e82. These tests
 * fail while that submission still replaces the stored thresholds.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, test } from 'vitest'
import {
  type AdminRole,
  API_ENDPOINT_ADMIN_ANALYTICS_THRESHOLDS,
  API_ENDPOINT_ADMIN_USERS_ME,
  Client,
} from '../../src/simpleLicense'
import {
  UI_ALERT_THRESHOLD_FORM_SUBMIT_LABEL,
  UI_ALERT_THRESHOLD_LABEL_HIGH_ACTIVATIONS,
  UI_BUTTON_LABEL_EDIT_ALERT_THRESHOLDS,
} from '../../src/ui/constants'
import { AlertThresholdsFormFlow } from '../../src/ui/workflows/AlertThresholdsFormFlow'
import { AlertThresholdsPanel } from '../../src/ui/workflows/AlertThresholdsPanel'
import { server } from '../msw/server'
import { renderWithProviders } from '../ui/utils'

const API_ORIGIN = 'http://localhost:4000'
const THRESHOLDS_URL = `${API_ORIGIN}${API_ENDPOINT_ADMIN_ANALYTICS_THRESHOLDS}`
const CURRENT_USER_URL = `${API_ORIGIN}${API_ENDPOINT_ADMIN_USERS_ME}`

const BUILT_IN_DEFAULTS = {
  high: { activations: 1000, validations: 5000, concurrency: 100 },
  medium: { activations: 500, validations: 2500, concurrency: 50 },
}

const ORIGINAL_THRESHOLDS = {
  high: { activations: 42, validations: 40, concurrency: 38 },
  medium: { activations: 12, validations: 10, concurrency: 8 },
}

type ThresholdDocument = {
  high: { activations: number; validations: number; concurrency: number }
  medium: { activations: number; validations: number; concurrency: number }
}

type SignedInUser = {
  id: string
  role: AdminRole
  vendorId: string | null
}

const cloneThresholds = (value: ThresholdDocument): ThresholdDocument => ({
  high: { ...value.high },
  medium: { ...value.medium },
})

/** defineRulesFor: ACTION_UPDATE on License. Vendor-scoped roles need a vendor id. */
const canUpdateLicense = (user: SignedInUser): boolean => {
  switch (user.role) {
    case 'SUPERUSER':
    case 'ADMIN':
      return true
    case 'VENDOR_MANAGER':
    case 'VENDOR_ADMIN':
    case 'API_VENDOR_WRITE':
    case 'API_CONSUMER_ACTIVATE':
      return typeof user.vendorId === 'string' && user.vendorId.length > 0
    default:
      return false
  }
}

const readNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null) {
    return undefined
  }
  const parsed = Number.parseInt(String(value), 10)
  return Number.isNaN(parsed) ? undefined : parsed
}

const readNested = (body: Record<string, unknown>, level: 'high' | 'medium', field: string): number | undefined => {
  const group = body[level]
  if (!group || typeof group !== 'object') {
    return undefined
  }
  return readNumber((group as Record<string, unknown>)[field])
}

/** updateAlertThresholds: missing nested fields fall back to built-in defaults. */
const thresholdsFromRequestBody = (body: Record<string, unknown>): ThresholdDocument => ({
  high: {
    activations: readNested(body, 'high', 'activations') ?? BUILT_IN_DEFAULTS.high.activations,
    validations: readNested(body, 'high', 'validations') ?? BUILT_IN_DEFAULTS.high.validations,
    concurrency: readNested(body, 'high', 'concurrency') ?? BUILT_IN_DEFAULTS.high.concurrency,
  },
  medium: {
    activations: readNested(body, 'medium', 'activations') ?? BUILT_IN_DEFAULTS.medium.activations,
    validations: readNested(body, 'medium', 'validations') ?? BUILT_IN_DEFAULTS.medium.validations,
    concurrency: readNested(body, 'medium', 'concurrency') ?? BUILT_IN_DEFAULTS.medium.concurrency,
  },
})

const thresholdsAreValid = (thresholds: ThresholdDocument): boolean => {
  const values = [
    thresholds.high.activations,
    thresholds.high.validations,
    thresholds.high.concurrency,
    thresholds.medium.activations,
    thresholds.medium.validations,
    thresholds.medium.concurrency,
  ]
  if (values.some((value) => value < 0)) {
    return false
  }
  return (
    thresholds.high.activations > thresholds.medium.activations &&
    thresholds.high.validations > thresholds.medium.validations &&
    thresholds.high.concurrency > thresholds.medium.concurrency
  )
}

const installThresholdHandlers = (user: SignedInUser) => {
  const stored: { current: ThresholdDocument } = { current: cloneThresholds(ORIGINAL_THRESHOLDS) }
  let currentUserLoaded = false
  let updatesFinished = 0

  server.use(
    http.get(CURRENT_USER_URL, () => {
      currentUserLoaded = true
      return HttpResponse.json({
        success: true,
        data: {
          user: {
            id: user.id,
            username: user.role.toLowerCase(),
            email: `${user.role.toLowerCase()}@example.test`,
            role: user.role,
            vendorId: user.vendorId,
            passwordResetRequired: false,
          },
        },
      })
    }),
    http.get(THRESHOLDS_URL, () =>
      HttpResponse.json({
        success: true,
        data: stored.current,
      })
    ),
    http.options(THRESHOLDS_URL, () => new HttpResponse(null, { status: 200 })),
    http.put(THRESHOLDS_URL, async ({ request }) => {
      try {
        if (!canUpdateLicense(user)) {
          return HttpResponse.json(
            { success: false, error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } },
            { status: 403 }
          )
        }
        const body = (await request.json()) as Record<string, unknown>
        const next = thresholdsFromRequestBody(body)
        if (!thresholdsAreValid(next)) {
          return HttpResponse.json(
            { success: false, error: { code: 'BAD_REQUEST', message: 'Invalid thresholds' } },
            { status: 400 }
          )
        }
        stored.current = next
        return HttpResponse.json({ success: true, data: stored.current })
      } finally {
        updatesFinished += 1
      }
    })
  )

  return {
    stored,
    waitForSignedInUser: () => waitFor(() => expect(currentUserLoaded).toBe(true)),
    waitForUpdateAttempt: () => waitFor(() => expect(updatesFinished).toBeGreaterThan(0)),
  }
}

const renderAs = (renderUi: (client: Client) => ReactElement, user: SignedInUser) => {
  const handlers = installThresholdHandlers(user)
  const client = new Client(API_ORIGIN, undefined, { retryAttempts: 0, retryDelayMs: 0 })
  client.setToken(`placeholder-session-${user.role}`)
  const view = renderWithProviders(renderUi(client), { client })
  return { ...view, ...handlers, client }
}

const submitOpenThresholdForm = async () => {
  const dialog = await screen.findByRole('dialog')
  const highActivations = within(dialog).getByLabelText(new RegExp(UI_ALERT_THRESHOLD_LABEL_HIGH_ACTIVATIONS, 'i'))
  fireEvent.change(highActivations, { target: { value: '99' } })
  fireEvent.click(within(dialog).getByRole('button', { name: UI_ALERT_THRESHOLD_FORM_SUBMIT_LABEL }))
}

const NON_SYSTEM_ADMIN_ROLES: Array<{ role: AdminRole; vendorId: string | null }> = [
  { role: 'VIEWER', vendorId: 'vendor-1' },
  { role: 'API_READ_ONLY', vendorId: 'vendor-1' },
  { role: 'VENDOR_ADMIN', vendorId: 'vendor-1' },
  { role: 'VENDOR_MANAGER', vendorId: 'vendor-1' },
  { role: 'API_VENDOR_WRITE', vendorId: 'vendor-1' },
  { role: 'API_CONSUMER_ACTIVATE', vendorId: 'vendor-1' },
]

describe('alert threshold updates', () => {
  afterEach(() => {
    server.resetHandlers()
  })

  test.each(NON_SYSTEM_ADMIN_ROLES)('$role cannot change stored global thresholds from the dashboard panel', async ({
    role,
    vendorId,
  }) => {
    const view = renderAs((client) => <AlertThresholdsPanel client={client} />, {
      id: `user-${role}`,
      role,
      vendorId,
    })
    await view.waitForSignedInUser()
    await screen.findByText('42')

    const editButton = screen.queryByRole('button', { name: UI_BUTTON_LABEL_EDIT_ALERT_THRESHOLDS })
    if (editButton) {
      fireEvent.click(editButton)
      await submitOpenThresholdForm()
      await view.waitForUpdateAttempt()
    }

    expect(view.stored.current).toEqual(ORIGINAL_THRESHOLDS)
  })

  test('vendor admin cannot change stored thresholds by submitting the open form', async () => {
    const view = renderAs(
      (client) => (
        <AlertThresholdsFormFlow
          client={client}
          show={true}
          onClose={() => undefined}
          submitLabel={UI_ALERT_THRESHOLD_FORM_SUBMIT_LABEL}
          defaultValues={{
            high_activations: ORIGINAL_THRESHOLDS.high.activations,
            high_validations: ORIGINAL_THRESHOLDS.high.validations,
            high_concurrency: ORIGINAL_THRESHOLDS.high.concurrency,
            medium_activations: ORIGINAL_THRESHOLDS.medium.activations,
            medium_validations: ORIGINAL_THRESHOLDS.medium.validations,
            medium_concurrency: ORIGINAL_THRESHOLDS.medium.concurrency,
          }}
        />
      ),
      { id: 'user-vendor-admin-form', role: 'VENDOR_ADMIN', vendorId: 'vendor-1' }
    )
    await view.waitForSignedInUser()
    await submitOpenThresholdForm()
    await view.waitForUpdateAttempt()

    expect(view.stored.current).toEqual(ORIGINAL_THRESHOLDS)
  })

  test('system admin submission is still applied to the stored thresholds', async () => {
    const view = renderAs((client) => <AlertThresholdsPanel client={client} />, {
      id: 'user-admin',
      role: 'ADMIN',
      vendorId: null,
    })
    await view.waitForSignedInUser()
    await screen.findByText('42')
    fireEvent.click(screen.getByRole('button', { name: UI_BUTTON_LABEL_EDIT_ALERT_THRESHOLDS }))
    await submitOpenThresholdForm()
    await view.waitForUpdateAttempt()

    expect(view.stored.current).not.toEqual(ORIGINAL_THRESHOLDS)
  })
})
