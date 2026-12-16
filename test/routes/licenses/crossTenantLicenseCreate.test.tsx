import { fireEvent, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, test } from 'vitest'
import { LicensesRouteComponent } from '@/routes/licenses/LicensesRoute'
import type { AdminRole, User } from '@/simpleLicense'
import { Client } from '@/simpleLicense'
import {
  API_ENDPOINT_ADMIN_LICENSES_CREATE,
  API_ENDPOINT_ADMIN_LICENSES_LIST,
  API_ENDPOINT_ADMIN_PRODUCTS_LIST,
  API_ENDPOINT_ADMIN_TENANTS_LIST,
  API_ENDPOINT_ADMIN_USERS_ME,
} from '@/simpleLicense/constants'
import { UI_LICENSE_BUTTON_CREATE, UI_LICENSE_EMPTY_STATE_MESSAGE, UI_LICENSE_FORM_SUBMIT_CREATE } from '@/ui/constants'

import { server } from '../../msw/server'
import { renderWithProviders } from '../../ui/utils/renderWithProviders'

const API_ORIGIN = 'http://localhost:4000'
const PLACEHOLDER_SESSION = 'placeholder-session'
const OWN_VENDOR_ID = 'vendor-own'
const OTHER_VENDOR_ID = 'vendor-other'
const OWN_PRODUCT_ID = 'product-own'
const OTHER_PRODUCT_ID = 'product-other'
const OWN_PRODUCT_SLUG = 'own-vendor-product'
const OTHER_PRODUCT_SLUG = 'other-vendor-product'
const OWN_TIER_CODE = 'own-tier'
const OTHER_TIER_CODE = 'other-tier'
const CUSTOMER_EMAIL = 'customer@example.com'
const CUSTOMER_DOMAIN = 'customer.example'
const ACTIVATION_LIMIT = '4'

type CreateLicenseBody = {
  product_slug?: string
  tier_code?: string
  customer_email?: string
  domain?: string
  activation_limit?: number
  vendor_id?: string
}

const ownProduct = {
  id: OWN_PRODUCT_ID,
  slug: OWN_PRODUCT_SLUG,
  name: 'Zzz Own Product',
  vendorId: OWN_VENDOR_ID,
  isActive: true,
}

const otherProduct = {
  id: OTHER_PRODUCT_ID,
  slug: OTHER_PRODUCT_SLUG,
  name: 'Aaa Other Vendor Product',
  vendorId: OTHER_VENDOR_ID,
  isActive: true,
}

const createRequests: CreateLicenseBody[] = []

const endpoint = (path: string) => `${API_ORIGIN}${path}`

const json = (data: unknown, status = 200) => HttpResponse.json({ success: true, data }, { status })

const installCatalog = (user: User) => {
  createRequests.length = 0

  server.use(
    http.get(endpoint(API_ENDPOINT_ADMIN_USERS_ME), () => json({ user })),
    http.get(endpoint(API_ENDPOINT_ADMIN_PRODUCTS_LIST), () => json([ownProduct, otherProduct])),
    http.get(endpoint(API_ENDPOINT_ADMIN_TENANTS_LIST), () => json([])),
    http.get(endpoint(API_ENDPOINT_ADMIN_LICENSES_LIST), () => json([])),
    http.get(endpoint(`${API_ENDPOINT_ADMIN_PRODUCTS_LIST}/:productId/tiers`), ({ params }) => {
      const productId = String(params.productId)
      const tier =
        productId === OTHER_PRODUCT_ID
          ? {
              id: 'tier-other',
              productId: OTHER_PRODUCT_ID,
              tierCode: OTHER_TIER_CODE,
              tierName: 'Other tier',
              isActive: true,
              doesNotExpire: false,
            }
          : {
              id: 'tier-own',
              productId: OWN_PRODUCT_ID,
              tierCode: OWN_TIER_CODE,
              tierName: 'Own tier',
              isActive: true,
              doesNotExpire: false,
            }
      return json([tier])
    }),
    http.post(endpoint(API_ENDPOINT_ADMIN_LICENSES_CREATE), async ({ request }) => {
      const body = (await request.json()) as CreateLicenseBody
      createRequests.push(body)
      return json({ license: { id: 'issued-license', productSlug: body.product_slug } }, 201)
    })
  )
}

const openLicenses = async (user: User) => {
  installCatalog(user)
  const client = new Client(API_ORIGIN)
  client.setToken(PLACEHOLDER_SESSION)
  renderWithProviders(<LicensesRouteComponent />, { client })

  await screen.findByText(UI_LICENSE_EMPTY_STATE_MESSAGE)
  expect(screen.queryByText(/access denied/i)).toBeNull()
}

const foreignCreates = () => createRequests.filter((body) => body.product_slug === OTHER_PRODUCT_SLUG)

const submitChosenLicense = async (productSlug: string, tierCode: string) => {
  const createButton = screen.queryByRole('button', { name: UI_LICENSE_BUTTON_CREATE })
  if (!createButton) {
    return
  }
  fireEvent.click(createButton)

  const productField = await screen.findByRole('combobox', { name: /product slug/i })
  fireEvent.change(productField, { target: { value: productSlug } })

  const tierField = screen.queryByRole('combobox', { name: /tier code/i })
  if (tierField) {
    fireEvent.change(tierField, { target: { value: tierCode } })
  }

  fireEvent.change(screen.getByRole('textbox', { name: /customer email/i }), {
    target: { value: CUSTOMER_EMAIL },
  })
  fireEvent.change(screen.getByRole('textbox', { name: /^domain$/i }), {
    target: { value: CUSTOMER_DOMAIN },
  })
  const activationLimit = screen.queryByRole('spinbutton', { name: /activation limit/i })
  if (activationLimit) {
    fireEvent.change(activationLimit, { target: { value: ACTIVATION_LIMIT } })
  }

  fireEvent.click(screen.getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_CREATE }))

  await waitFor(() => {
    expect(createRequests.length).toBeGreaterThan(0)
  }).catch(() => {
    // Refusing to post is the secure outcome under test.
  })
}

describe('cross-tenant license create', () => {
  afterEach(() => {
    createRequests.length = 0
  })

  test('a system administrator can still issue a license for any catalog product', async () => {
    await openLicenses({
      id: 'admin-user',
      username: 'system-admin',
      email: 'admin@example.com',
      role: 'SUPERUSER',
      vendorId: null,
    })

    await submitChosenLicense(OTHER_PRODUCT_SLUG, OTHER_TIER_CODE)

    expect(foreignCreates()).toEqual([
      expect.objectContaining({
        product_slug: OTHER_PRODUCT_SLUG,
        tier_code: OTHER_TIER_CODE,
        customer_email: CUSTOMER_EMAIL,
        domain: CUSTOMER_DOMAIN,
        activation_limit: Number(ACTIVATION_LIMIT),
      }),
    ])
  })

  test.each<{ role: AdminRole; vendorId: string | null | undefined }>([
    { role: 'VENDOR_MANAGER', vendorId: null },
    { role: 'VENDOR_MANAGER', vendorId: undefined },
    { role: 'VENDOR_MANAGER', vendorId: '' },
    { role: 'VENDOR_ADMIN', vendorId: null },
    { role: 'VENDOR_ADMIN', vendorId: undefined },
    { role: 'VENDOR_ADMIN', vendorId: '' },
  ])('$role with vendor id $vendorId cannot issue a license for another vendor product', async ({ role, vendorId }) => {
    await openLicenses({
      id: 'vendor-user',
      username: 'vendor-operator',
      email: 'vendor-operator@example.com',
      role,
      vendorId,
    })

    await submitChosenLicense(OTHER_PRODUCT_SLUG, OTHER_TIER_CODE)

    expect(foreignCreates()).toEqual([])
  })

  test('a vendor manager cannot submit another vendor product even when that slug is forced into the form', async () => {
    await openLicenses({
      id: 'scoped-vendor',
      username: 'scoped-operator',
      email: 'scoped-operator@example.com',
      role: 'VENDOR_MANAGER',
      vendorId: OWN_VENDOR_ID,
    })

    await submitChosenLicense(OTHER_PRODUCT_SLUG, OTHER_TIER_CODE)

    expect(foreignCreates()).toEqual([])
  })

  test('a vendor manager with a vendor id can issue a license for their own product', async () => {
    await openLicenses({
      id: 'scoped-vendor',
      username: 'scoped-operator',
      email: 'scoped-operator@example.com',
      role: 'VENDOR_MANAGER',
      vendorId: OWN_VENDOR_ID,
    })

    await submitChosenLicense(OWN_PRODUCT_SLUG, OWN_TIER_CODE)

    expect(createRequests).toEqual([
      expect.objectContaining({
        product_slug: OWN_PRODUCT_SLUG,
        tier_code: OWN_TIER_CODE,
        customer_email: CUSTOMER_EMAIL,
        domain: CUSTOMER_DOMAIN,
      }),
    ])
    expect(foreignCreates()).toEqual([])
  })
})
