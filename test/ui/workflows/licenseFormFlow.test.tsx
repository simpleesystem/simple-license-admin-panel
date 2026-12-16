import { faker } from '@faker-js/faker'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import type { User } from '../../../src/simpleLicense'
import { UI_LICENSE_FORM_SUBMIT_CREATE, UI_LICENSE_FORM_SUBMIT_UPDATE } from '../../../src/ui/constants'
import type { UiSelectOption } from '../../../src/ui/types'
import { LicenseFormFlow } from '../../../src/ui/workflows/LicenseFormFlow'

const useCreateLicenseMock = vi.hoisted(() => vi.fn())
const useUpdateLicenseMock = vi.hoisted(() => vi.fn())

vi.mock('@/simpleLicense', async () => {
  const actual = await vi.importActual<typeof import('@/simpleLicense')>('@/simpleLicense')
  return {
    ...actual,
    useCreateLicense: useCreateLicenseMock,
    useUpdateLicense: useUpdateLicenseMock,
  }
})

const productOptions: readonly UiSelectOption[] = [
  { value: faker.string.alphanumeric(8), label: faker.commerce.productName() },
]

const tierOptions: readonly UiSelectOption[] = [
  { value: faker.string.alphanumeric(8), label: faker.commerce.productAdjective() },
]

const listedSelection = { product_slug: productOptions[0].value, tier_code: tierOptions[0].value }

const mockMutation = () => ({
  mutateAsync: vi.fn(async () => ({
    license: { id: faker.string.uuid() },
  })),
  isPending: false,
})

describe('LicenseFormFlow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  test('submits create flow via create mutation and closes modal', async () => {
    const createMutation = mockMutation()
    const updateMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(updateMutation)
    const onClose = vi.fn()

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="create"
        show={true}
        onClose={onClose}
        submitLabel={UI_LICENSE_FORM_SUBMIT_CREATE}
        tierOptions={tierOptions}
        productOptions={productOptions}
        defaultValues={listedSelection}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_CREATE }))

    await waitFor(() => {
      expect(createMutation.mutateAsync).toHaveBeenCalled()
    })
    expect(onClose).toHaveBeenCalled()
  })

  test('submits update flow using provided license id', async () => {
    const createMutation = mockMutation()
    const updateMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(updateMutation)

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="update"
        show={true}
        licenseKey="license-1"
        onClose={vi.fn()}
        submitLabel={UI_LICENSE_FORM_SUBMIT_UPDATE}
        tierOptions={tierOptions}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_UPDATE }))

    await waitFor(() => {
      expect(updateMutation.mutateAsync).toHaveBeenCalledWith({
        id: 'license-1',
        data: expect.any(Object),
      })
    })
  })

  test('uses default labels and triggers onCompleted for create', async () => {
    const createMutation = mockMutation()
    const updateMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(updateMutation)
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="create"
        show={true}
        onClose={onClose}
        onCompleted={onCompleted}
        tierOptions={tierOptions}
        productOptions={productOptions}
        defaultValues={listedSelection}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_CREATE }))

    await waitFor(() => expect(createMutation.mutateAsync).toHaveBeenCalled())
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  test('uses default labels and triggers onCompleted for update', async () => {
    const createMutation = mockMutation()
    const updateMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(updateMutation)
    const onCompleted = vi.fn()
    const onClose = vi.fn()

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="update"
        show={true}
        licenseId="license-2"
        onClose={onClose}
        onCompleted={onCompleted}
        tierOptions={tierOptions}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_UPDATE }))

    await waitFor(() => expect(updateMutation.mutateAsync).toHaveBeenCalled())
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  test.each([
    { name: 'a product outside the offered options', values: { ...listedSelection, product_slug: 'unlisted-product' } },
    { name: 'a tier outside the offered options', values: { ...listedSelection, tier_code: 'unlisted-tier' } },
  ])('refuses to create a license for $name', async ({ values }) => {
    const createMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(mockMutation())
    const onClose = vi.fn()

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="create"
        show={true}
        onClose={onClose}
        tierOptions={tierOptions}
        productOptions={productOptions}
        defaultValues={values}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_CREATE }))

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  test.each([
    { role: 'VENDOR_MANAGER', vendorId: null },
    { role: 'VENDOR_ADMIN', vendorId: '' },
  ])('refuses to create a license for $role without a vendor id', async ({ role, vendorId }) => {
    const createMutation = mockMutation()
    useCreateLicenseMock.mockReturnValue(createMutation)
    useUpdateLicenseMock.mockReturnValue(mockMutation())

    const { getByRole } = render(
      <LicenseFormFlow
        client={{} as never}
        mode="create"
        show={true}
        onClose={vi.fn()}
        currentUser={{ id: 'u', username: 'u', email: 'u@example.com', role, vendorId } as User}
        tierOptions={tierOptions}
        productOptions={productOptions}
        defaultValues={listedSelection}
      />
    )

    fireEvent.click(getByRole('button', { name: UI_LICENSE_FORM_SUBMIT_CREATE }))

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(createMutation.mutateAsync).not.toHaveBeenCalled()
  })
})
