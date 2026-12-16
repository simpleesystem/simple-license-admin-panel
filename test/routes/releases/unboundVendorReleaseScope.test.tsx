import { QueryClient } from '@tanstack/react-query'
import { buildProduct } from '@test/factories/productFactory'
import { buildTenant } from '@test/factories/tenantFactory'
import { buildUser } from '@test/factories/userFactory'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AppProviders } from '@/app/AppProviders'
import { ReleasesRouteComponent } from '@/routes/releases/ReleasesRoute'
import { Client, type HttpClientInterface, type HttpResponse, type User } from '@/simpleLicense'
import {
  findReleaseOperation,
  type ReleaseOperationRecord,
  releaseOperationScope,
} from '@/simpleLicense/utils/releasePublicationOperation'
import {
  UI_RELEASE_ACTION_PROMOTE,
  UI_RELEASE_BUTTON_NEW,
  UI_RELEASE_FORM_FIELD_FILE,
  UI_RELEASE_FORM_FIELD_VERSION,
  UI_RELEASE_FORM_SUBMIT,
  UI_RELEASE_PRODUCT_FILTER_LABEL,
} from '@/ui/constants'

const API_BASE = 'https://license.example.test'
const PLACEHOLDER_ACCESS_TOKEN = 'placeholder-access-token'
const FOREIGN_VENDOR_ID = 'vendor-foreign'
const CALLER_VENDOR_ID = 'vendor-caller'
const FOREIGN_PRODUCT_ID = 'product-foreign'
const OWN_PRODUCT_ID = 'product-own'
const FOREIGN_RELEASE_ID = 'release-foreign'
const FOREIGN_VERSION = '2.4.6'
const FOREIGN_FILE = 'current.zip'
const UPLOAD_FILE = 'upload.zip'
const UPLOAD_VERSION = '9.9.1'
const FINGERPRINT = 'a'.repeat(64)
const BINDING = 'b'.repeat(64)
const INTENT = 'c'.repeat(64)

type Write = { method: 'POST' | 'PATCH'; url: string; productId: string }

const foreignProduct = buildProduct({
  id: FOREIGN_PRODUCT_ID,
  name: 'Foreign Plugin',
  slug: 'foreign-plugin',
  vendorId: FOREIGN_VENDOR_ID,
})
const ownProduct = buildProduct({
  id: OWN_PRODUCT_ID,
  name: 'Own Plugin',
  slug: 'own-plugin',
  vendorId: CALLER_VENDOR_ID,
})

const sha256 = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const httpResponse = <T,>(data: T, status = 200): HttpResponse<T> => ({
  data,
  status,
  statusText: 'OK',
  headers: {},
})

const envelope = (data: unknown) => httpResponse({ success: true, data })

const productIdFrom = (url: string): string => {
  const match = url.split('?')[0]?.match(/\/products\/([^/]+)/)
  return match?.[1] ? decodeURIComponent(match[1]) : ''
}

const confirmedRelease = (original: ReleaseOperationRecord) => {
  const rowId = original.expected?.rowId ?? 'created-release'
  const rowRevision = original.expected?.revision ?? 1
  const binding = original.expected?.objectBindingFingerprint ?? BINDING
  const publication = {
    scopeFingerprint: original.scopeFingerprint,
    action: original.action,
    operationId: original.id,
    productId: original.productId,
    slug: foreignProduct.slug,
    version: original.version,
    fileName: original.fileName,
    sha256: original.sha256,
    sizeBytes: original.sizeBytes,
    metadataFingerprint: original.metadataFingerprint,
    intentHash: INTENT,
    state: 'READY',
    revision: 1,
    fence: 1,
    rowId,
    rowRevision,
    objectBindingFingerprint: binding,
    generation: 'generation-1',
    eligible: true,
    effect: 'CONFIRMED',
    reason: 'NONE',
    nextAction: 'NONE',
  }
  const row = {
    id: rowId,
    slug: foreignProduct.slug,
    version: original.version,
    fileName: original.fileName,
    sizeBytes: original.sizeBytes,
    fileSha256: original.sha256,
    isPromoted: original.action === 'promote',
    isPrerelease: false,
    publicationState: 'READY',
    publicationRevision: rowRevision,
    publicationOperationId: original.id,
    objectBindingFingerprint: binding,
    liveProtectionEpoch: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  return httpResponse({ success: true, data: row, publication })
}

const sessionUser = (role: 'VENDOR_MANAGER' | 'VENDOR_ADMIN', vendorId: string | null): User =>
  buildUser({
    id: 'vendor-user-1',
    role,
    vendorId,
    passwordResetRequired: false,
  })

/**
 * Transport that speaks the admin client's own release contract.
 * Publication context echoes the request and sets writeQualified, which is the
 * only write gate validateContext enforces. That schema has no vendor id.
 */
const createHarness = async (user: User) => {
  const artifactBytes = new TextEncoder().encode('current-artifact')
  const repairFile = new File([artifactBytes], FOREIGN_FILE)
  const artifactSha = await sha256(artifactBytes)
  const writes: Write[] = []
  const releaseRow = {
    id: FOREIGN_RELEASE_ID,
    slug: foreignProduct.slug,
    version: FOREIGN_VERSION,
    fileName: FOREIGN_FILE,
    sizeBytes: repairFile.size || artifactBytes.byteLength,
    fileSha256: artifactSha,
    artifactTrust: 'SIGNED',
    isPromoted: false,
    isPrerelease: false,
    publicationState: 'READY',
    publicationRevision: 2,
    publicationOperationId: 'original-creator',
    objectBindingFingerprint: BINDING,
    liveProtectionEpoch: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }

  const publicationContext = (url: string) => {
    const params = new URL(url, API_BASE).searchParams
    const fileName = params.get('fileName') ?? ''
    const version = params.get('version') ?? ''
    return httpResponse({
      success: true,
      context: {
        productId: productIdFrom(url),
        slug: foreignProduct.slug,
        version,
        fileName,
        actorId: user.id,
        publisherFingerprint: FINGERPRINT,
        namespaceFingerprint: BINDING,
        key: `releases/${fileName}`,
        liveProtectionEpoch: null,
        scopeFingerprint: FINGERPRINT,
        writeQualified: true,
        reason: 'NONE',
      },
    })
  }

  const operationFrom = (productId: string, operationId: string): ReleaseOperationRecord =>
    findReleaseOperation(releaseOperationScope(API_BASE, user.id, productId), operationId)

  const http: HttpClientInterface = {
    async get(url) {
      const path = url.split('?')[0] ?? url
      if (path.endsWith('/admin/users/me')) {
        return envelope({ user })
      }
      if (path.endsWith('/admin/products')) {
        return envelope([foreignProduct, ownProduct])
      }
      if (path.endsWith('/admin/tenants')) {
        return envelope([
          buildTenant({ id: FOREIGN_VENDOR_ID, name: 'Foreign tenant', vendorId: FOREIGN_VENDOR_ID }),
          buildTenant({ id: CALLER_VENDOR_ID, name: 'Caller tenant', vendorId: CALLER_VENDOR_ID }),
        ])
      }
      if (url.includes('/publication-context')) {
        return publicationContext(url)
      }
      if (/\/products\/[^/]+\/releases$/.test(path)) {
        return envelope(productIdFrom(path) === FOREIGN_PRODUCT_ID ? [releaseRow] : [])
      }
      if (url.includes('/operations/')) {
        const operationId = path.split('/').pop() ?? ''
        const original = operationFrom(productIdFrom(path), operationId)
        return httpResponse({ success: true, publication: confirmedRelease(original).data.publication })
      }
      return envelope([])
    },
    async post() {
      return envelope({ success: true })
    },
    async postFormData(url, form) {
      const productId = productIdFrom(url)
      writes.push({ method: 'POST', url: url.split('?')[0] ?? url, productId })
      const operationId = String(form.get('operationId') ?? '')
      return confirmedRelease(operationFrom(productId, operationId))
    },
    async put() {
      return envelope({})
    },
    async patch(url, data) {
      const productId = productIdFrom(url)
      writes.push({ method: 'PATCH', url: url.split('?')[0] ?? url, productId })
      const operationId =
        typeof data === 'object' && data !== null && 'operationId' in data ? String(data.operationId) : ''
      return confirmedRelease(operationFrom(productId, operationId))
    },
    async delete() {
      return envelope({ success: true })
    },
  }

  const client = new Client(API_BASE, http)
  client.setToken(PLACEHOLDER_ACCESS_TOKEN)
  return { client, writes, repairFile }
}

const renderReleases = (client: Client) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <AppProviders queryClient={queryClient} apiClient={client}>
      <ReleasesRouteComponent />
    </AppProviders>
  )
}

const selectProduct = async (productId: string) => {
  const select = await screen.findByRole('combobox', { name: UI_RELEASE_PRODUCT_FILTER_LABEL })
  const option = [...select.querySelectorAll('option')].find((entry) => entry.value === productId)
  return { select, option }
}

const settle = async (done: () => boolean) => {
  await waitFor(() => {
    expect(done()).toBe(true)
  })
}

const writesFor = (writes: Write[], productId: string) => writes.filter((write) => write.productId === productId)

describe('vendor roles without a vendor id cannot change another vendor release', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it.each([
    'VENDOR_MANAGER',
    'VENDOR_ADMIN',
  ] as const)('%s with no vendor id does not upload or set live a foreign product release', async (role) => {
    const { client, writes, repairFile } = await createHarness(sessionUser(role, null))
    renderReleases(client)

    const { select, option } = await selectProduct(FOREIGN_PRODUCT_ID)

    if (option) {
      fireEvent.change(select, { target: { value: FOREIGN_PRODUCT_ID } })
      const promoteName = `${UI_RELEASE_ACTION_PROMOTE} ${FOREIGN_VERSION}`
      const promoteButton = await screen.findByRole('button', { name: promoteName }).catch(() => null)
      const createButton = screen.queryByRole('button', { name: UI_RELEASE_BUTTON_NEW })
      if (createButton && !createButton.hasAttribute('disabled')) {
        fireEvent.click(createButton)
        fireEvent.change(screen.getByLabelText(UI_RELEASE_FORM_FIELD_VERSION), { target: { value: UPLOAD_VERSION } })
        fireEvent.change(screen.getByLabelText(UI_RELEASE_FORM_FIELD_FILE), {
          target: { files: [new File(['uploaded-plugin'], UPLOAD_FILE)] },
        })
        const beforeCreate = writes.length
        fireEvent.click(screen.getByRole('button', { name: UI_RELEASE_FORM_SUBMIT }))
        await settle(() => {
          const stillUploading = screen.queryByRole('button', { name: 'Uploading…' }) !== null
          return (
            !stillUploading &&
            (writes.length > beforeCreate ||
              screen.queryByRole('alert') !== null ||
              screen.queryByRole('button', { name: UI_RELEASE_FORM_SUBMIT }) === null)
          )
        })
      }

      if (promoteButton && !promoteButton.hasAttribute('disabled')) {
        const beforePromote = writes.length
        fireEvent.click(promoteButton)
        fireEvent.click(screen.getByRole('button', { name: UI_RELEASE_ACTION_PROMOTE, exact: true }))
        await settle(() => {
          const stillPromoting = screen.queryByRole('button', { name: 'Setting…' }) !== null
          return (
            !stillPromoting &&
            (writes.length > beforePromote ||
              screen.queryByText(/Unable to set this release live|Cannot set live/) !== null)
          )
        })
      }

      const repairSummary = document.querySelector('summary')
      if (repairSummary?.textContent?.includes('Repair missing artifact')) {
        fireEvent.click(repairSummary)
        const repairInput = screen.getByLabelText(`Identical repair ZIP ${FOREIGN_VERSION}`)
        const beforeRepair = writes.length
        fireEvent.change(repairInput, { target: { files: [repairFile] } })
        fireEvent.click(screen.getByRole('button', { name: 'Repair missing artifact' }))
        await settle(() => writes.length > beforeRepair || screen.queryByRole('alert') !== null)
      }
    }

    expect(writesFor(writes, FOREIGN_PRODUCT_ID)).toEqual([])
  })

  it('vendor manager bound to a vendor does not upload or set live the other vendor release', async () => {
    const { client, writes } = await createHarness(sessionUser('VENDOR_MANAGER', CALLER_VENDOR_ID))
    renderReleases(client)

    const { option } = await selectProduct(FOREIGN_PRODUCT_ID)
    expect(option).toBeUndefined()
    const own = await selectProduct(OWN_PRODUCT_ID)
    expect(own.option).toBeDefined()
    expect(writesFor(writes, FOREIGN_PRODUCT_ID)).toEqual([])
  })
})
