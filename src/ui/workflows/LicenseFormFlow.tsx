import type { ReactNode } from 'react'
import type { Client, CreateLicenseRequest, UpdateLicenseRequest, User } from '@/simpleLicense'
import { useCreateLicense, useUpdateLicense } from '@/simpleLicense'
import { canCreateLicense } from '../../app/auth/permissions'
import type { MutationAdapter } from '../actions/mutationActions'
import {
  UI_LICENSE_FORM_ERROR_CREATE_NOT_ALLOWED,
  UI_LICENSE_FORM_ERROR_PRODUCT_NOT_ALLOWED,
  UI_LICENSE_FORM_ERROR_TIER_NOT_ALLOWED,
  UI_LICENSE_FORM_PENDING_CREATE,
  UI_LICENSE_FORM_PENDING_UPDATE,
  UI_LICENSE_FORM_SUBMIT_CREATE,
  UI_LICENSE_FORM_SUBMIT_UPDATE,
} from '../constants'
import type { FormBlueprint } from '../formBuilder/blueprint'
import { FormModalWithMutation } from '../formBuilder/FormModalWithMutation'
import { createLicenseBlueprint } from '../formBuilder/factories'
import type { UiSelectOption } from '../types'
import { parseMetadataInput, wrapMutationAdapter } from './mutationHelpers'

type LicenseFormFlowBaseProps = {
  client: Client
  show: boolean
  onClose: () => void
  submitLabel?: ReactNode
  pendingLabel?: ReactNode
  tierOptions?: readonly UiSelectOption[]
  licenseVendorId?: string | null
  onCompleted?: () => void
}

type LicenseFormCreateProps = LicenseFormFlowBaseProps & {
  mode: 'create'
  productOptions?: readonly UiSelectOption[]
  currentUser?: User | null
  defaultValues?: Partial<CreateLicenseRequest>
}

type LicenseFormUpdateProps = LicenseFormFlowBaseProps & {
  mode: 'update'
  licenseKey: string
  defaultValues?: Partial<UpdateLicenseRequest>
}

export type LicenseFormFlowProps = LicenseFormCreateProps | LicenseFormUpdateProps

const baseCreateDefaults: CreateLicenseRequest = {
  customer_email: '',
  product_slug: '',
  tier_code: '',
  domain: '',
  activation_limit: undefined,
  expires_days: undefined,
  metadata: {},
}

const baseUpdateDefaults: UpdateLicenseRequest = {
  customer_email: undefined,
  tier_code: undefined,
  activation_limit: undefined,
  expires_days: undefined,
  metadata: undefined,
}

type FormValuesCreate = Omit<CreateLicenseRequest, 'metadata'> & { metadata: string }
type FormValuesUpdate = Omit<UpdateLicenseRequest, 'metadata'> & { metadata: string }

// Helper to convert empty strings to null/undefined
const sanitizeNumber = (value: number | string | null | undefined): number | undefined => {
  if (value === '' || value === null) {
    return undefined
  }
  if (value === undefined) {
    return undefined
  }
  const num = Number(value)
  return Number.isNaN(num) ? undefined : num
}

export function LicenseFormFlow(props: LicenseFormFlowProps) {
  const createMutation = useCreateLicense(props.client)
  const updateMutation = useUpdateLicense(props.client)

  if (props.mode === 'create') {
    const submitLabel = props.submitLabel ?? UI_LICENSE_FORM_SUBMIT_CREATE
    const pendingLabel = props.pendingLabel ?? UI_LICENSE_FORM_PENDING_CREATE
    const blueprint = createLicenseBlueprint('create', {
      productOptions: props.productOptions,
      tierOptions: props.tierOptions,
    }) as unknown as FormBlueprint<FormValuesCreate>

    // Submissions are bound to the options rendered for this caller; anything else is refused.
    const allowedProductSlugs = new Set((props.productOptions ?? []).map((option) => option.value).filter(Boolean))
    const allowedTierCodes = new Set((props.tierOptions ?? []).map((option) => option.value).filter(Boolean))
    const { currentUser } = props

    const metadataObj = props.defaultValues?.metadata ?? {}
    const metadataStr = Object.keys(metadataObj).length > 0 ? JSON.stringify(metadataObj, null, 2) : ''

    const defaultValues: FormValuesCreate = {
      ...baseCreateDefaults,
      ...props.defaultValues,
      metadata: metadataStr,
    }

    const adapter: MutationAdapter<FormValuesCreate> = {
      mutateAsync: async (values) => {
        if (currentUser !== undefined && !canCreateLicense(currentUser)) {
          throw new Error(UI_LICENSE_FORM_ERROR_CREATE_NOT_ALLOWED)
        }
        if (!allowedProductSlugs.has(values.product_slug)) {
          throw new Error(UI_LICENSE_FORM_ERROR_PRODUCT_NOT_ALLOWED)
        }
        if (!allowedTierCodes.has(values.tier_code)) {
          throw new Error(UI_LICENSE_FORM_ERROR_TIER_NOT_ALLOWED)
        }
        let metadata = {}
        if (values.metadata?.trim()) {
          try {
            metadata = JSON.parse(values.metadata.trim())
          } catch {
            throw new Error('Invalid metadata JSON format')
          }
        }
        const data: CreateLicenseRequest = {
          ...values,
          activation_limit: sanitizeNumber(values.activation_limit),
          expires_days: sanitizeNumber(values.expires_days),
          metadata,
        }
        return await createMutation.mutateAsync(data)
      },
      isPending: createMutation.isPending,
    }

    return (
      <FormModalWithMutation
        show={props.show}
        onClose={props.onClose}
        blueprint={blueprint}
        defaultValues={defaultValues}
        submitLabel={submitLabel}
        pendingLabel={pendingLabel}
        mutation={wrapMutationAdapter(adapter, {
          onClose: props.onClose,
          onCompleted: props.onCompleted,
          onSuccess: () => {
            // No custom action needed, completed covers refresh
          },
          onError: () => {
            // Error is logged, user will see toast notification from mutation
          },
        })}
      />
    )
  }

  const { licenseKey } = props
  const blueprint = createLicenseBlueprint('update', {
    tierOptions: props.tierOptions,
  }) as unknown as FormBlueprint<FormValuesUpdate>

  const defaultValues: FormValuesUpdate = {
    ...baseUpdateDefaults,
    ...props.defaultValues,
    metadata: props.defaultValues?.metadata ? JSON.stringify(props.defaultValues.metadata, null, 2) : '',
  }

  const adapter: MutationAdapter<FormValuesUpdate> = {
    mutateAsync: async (values) => {
      const data: UpdateLicenseRequest = {
        ...values,
        activation_limit: sanitizeNumber(values.activation_limit),
        expires_days: sanitizeNumber(values.expires_days),
        metadata: parseMetadataInput(values.metadata),
      }
      return await updateMutation.mutateAsync({
        id: licenseKey,
        data,
      })
    },
    isPending: updateMutation.isPending,
  }

  const submitLabel = props.submitLabel ?? UI_LICENSE_FORM_SUBMIT_UPDATE
  const pendingLabel = props.pendingLabel ?? UI_LICENSE_FORM_PENDING_UPDATE

  return (
    <FormModalWithMutation
      show={props.show}
      onClose={props.onClose}
      blueprint={blueprint}
      defaultValues={defaultValues}
      submitLabel={submitLabel}
      pendingLabel={pendingLabel}
      mutation={wrapMutationAdapter(adapter, {
        onClose: props.onClose,
        onCompleted: props.onCompleted,
        onSuccess: () => {
          // No custom action needed, completed covers refresh
        },
        onError: () => {
          // Optional: Handle error globally or locally
        },
      })}
    />
  )
}
