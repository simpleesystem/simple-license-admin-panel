import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { NOTIFICATION_EVENT_TOAST, NOTIFICATION_VARIANT_ERROR } from '../../../src/app/constants'
import {
  UI_RELEASE_ACTION_DOWNLOAD,
  UI_RELEASE_ACTION_PROMOTE,
  UI_RELEASE_ACTION_REPAIR_MISSING,
  UI_RELEASE_DOWNLOAD_ERROR_GENERIC,
  UI_RELEASE_DOWNLOAD_ERROR_MISSING,
  UI_RELEASE_PROMOTE_ERROR_MISSING,
} from '../../../src/ui/constants'
import { ReleaseRowActions } from '../../../src/ui/workflows/ReleaseRowActions'

const usePromoteReleaseMock = vi.hoisted(() => vi.fn())
const useDeleteReleaseMock = vi.hoisted(() => vi.fn())
const notificationBusEmitMock = vi.hoisted(() => vi.fn())

vi.mock('../../../src/simpleLicense/hooks', () => ({
  usePromoteRelease: usePromoteReleaseMock,
  useDeleteRelease: useDeleteReleaseMock,
}))

vi.mock('../../../src/notifications/useNotificationBus', () => ({
  useNotificationBus: () => ({
    emit: notificationBusEmitMock,
  }),
}))

const mockMutation = () => ({
  mutate: vi.fn(),
  isPending: false,
})

const createMockClient = () => ({
  getToken: vi.fn(() => 'token-1'),
  prepareReleaseMaintenance: vi.fn(async () => ({
    id: crypto.randomUUID(),
    expected: {
      rowId: 'release-1',
      revision: 1,
      state: 'READY',
      objectBindingFingerprint: 'a'.repeat(64),
      liveProtectionEpoch: null,
    },
    scopeFingerprint: 'b'.repeat(64),
  })),
})

describe('ReleaseRowActions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    usePromoteReleaseMock.mockReturnValue(mockMutation())
    useDeleteReleaseMock.mockReturnValue(mockMutation())
    vi.stubGlobal('fetch', vi.fn())
  })

  test('shows missing-file toast when download returns not found', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({
        success: false,
        error: { message: 'Release file not found' },
      }),
    } as Response)

    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={false}
        allowDelete={false}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: `${UI_RELEASE_ACTION_DOWNLOAD} 1.0.0` }))

    await waitFor(() =>
      expect(notificationBusEmitMock).toHaveBeenCalledWith(NOTIFICATION_EVENT_TOAST, {
        titleKey: UI_RELEASE_DOWNLOAD_ERROR_GENERIC,
        message: UI_RELEASE_DOWNLOAD_ERROR_MISSING,
        variant: NOTIFICATION_VARIANT_ERROR,
      })
    )
  })

  test('downloads file when backend returns success', async () => {
    const blobValue = new Blob(['zip'])
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      blob: async () => blobValue,
    } as Response)
    const createObjectUrlMock = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const revokeObjectUrlMock = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const appendChildSpy = vi.spyOn(document.body, 'appendChild')
    const removeChildSpy = vi.spyOn(document.body, 'removeChild')

    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={false}
        allowDelete={false}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: `${UI_RELEASE_ACTION_DOWNLOAD} 1.0.0` }))

    await waitFor(() => expect(createObjectUrlMock).toHaveBeenCalledWith(blobValue))
    expect(appendChildSpy).toHaveBeenCalled()
    expect(removeChildSpy).toHaveBeenCalled()
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:test')
    expect(notificationBusEmitMock).not.toHaveBeenCalled()
  })

  test('shows missing-file toast when promote fails due to missing artifact', async () => {
    const promoteMutation = {
      mutate: vi.fn((_releaseId: string, callbacks?: { onError?: (error: Error) => void }) => {
        callbacks?.onError?.(new Error('Release file is missing'))
      }),
      isPending: false,
    }
    usePromoteReleaseMock.mockReturnValue(promoteMutation)
    useDeleteReleaseMock.mockReturnValue(mockMutation())

    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        release={{
          id: 'release-1',
          slug: 'synthetic',
          version: '1.0.0',
          fileName: 'release.zip',
          sizeBytes: 8,
          isPrerelease: false,
          isPromoted: false,
          createdAt: new Date().toISOString(),
        }}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={true}
        allowDelete={false}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: `${UI_RELEASE_ACTION_PROMOTE} 1.0.0` }))
    const dialog = await screen.findByRole('dialog')
    const confirmButton = within(dialog)
      .getAllByRole('button')
      .find((button) => button.textContent?.trim() === UI_RELEASE_ACTION_PROMOTE)
    expect(confirmButton).toBeDefined()
    fireEvent.click(confirmButton as HTMLButtonElement)

    await waitFor(() =>
      expect(notificationBusEmitMock).toHaveBeenCalledWith(NOTIFICATION_EVENT_TOAST, {
        titleKey: UI_RELEASE_DOWNLOAD_ERROR_GENERIC,
        message: UI_RELEASE_PROMOTE_ERROR_MISSING,
        variant: NOTIFICATION_VARIANT_ERROR,
      })
    )
  })

  test('does not call a bound ready release a missing artifact', () => {
    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        release={{
          id: 'release-1',
          slug: 'synthetic',
          version: '1.0.0',
          fileName: 'release.zip',
          sizeBytes: 8,
          isPrerelease: false,
          isPromoted: false,
          createdAt: new Date().toISOString(),
          publicationState: 'READY',
          publicationOperationId: '3a69381a-6809-4002-a104-4fc6e5c28b90',
          objectBindingFingerprint: 'a'.repeat(64),
        }}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={true}
        allowDelete={false}
      />
    )

    expect(screen.queryByText(UI_RELEASE_ACTION_REPAIR_MISSING)).toBeNull()
  })

  test('offers repair when a ready release has no bound artifact', () => {
    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        release={{
          id: 'release-1',
          slug: 'synthetic',
          version: '1.0.0',
          fileName: 'release.zip',
          sizeBytes: 8,
          isPrerelease: false,
          isPromoted: false,
          createdAt: new Date().toISOString(),
          publicationState: 'READY',
          publicationOperationId: '3a69381a-6809-4002-a104-4fc6e5c28b90',
          objectBindingFingerprint: null,
        }}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={true}
        allowDelete={false}
      />
    )

    expect(screen.getAllByText(UI_RELEASE_ACTION_REPAIR_MISSING).length).toBeGreaterThan(0)
  })

  test('offers repair after a bound release download reports the file missing', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({
        success: false,
        error: { message: 'Release file not found' },
      }),
    } as Response)

    render(
      <ReleaseRowActions
        client={createMockClient() as never}
        release={{
          id: 'release-1',
          slug: 'synthetic',
          version: '1.0.0',
          fileName: 'release.zip',
          sizeBytes: 8,
          isPrerelease: false,
          isPromoted: false,
          createdAt: new Date().toISOString(),
          publicationState: 'READY',
          publicationOperationId: '3a69381a-6809-4002-a104-4fc6e5c28b90',
          objectBindingFingerprint: 'a'.repeat(64),
        }}
        productId="product-1"
        releaseId="release-1"
        releaseVersion="1.0.0"
        releaseFileName="release.zip"
        downloadUrl="https://example.com/download"
        isPromoted={false}
        allowPromote={true}
        allowDelete={false}
      />
    )

    expect(screen.queryByText(UI_RELEASE_ACTION_REPAIR_MISSING)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: `${UI_RELEASE_ACTION_DOWNLOAD} 1.0.0` }))

    await waitFor(() => expect(screen.getAllByText(UI_RELEASE_ACTION_REPAIR_MISSING).length).toBeGreaterThan(0))
  })
})
