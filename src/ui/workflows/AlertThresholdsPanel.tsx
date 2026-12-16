import { useMemo, useState } from 'react'
import Button from 'react-bootstrap/Button'
import type { Client } from '@/simpleLicense'
import { useAlertThresholds } from '@/simpleLicense'
import { useAuth } from '../../app/auth/useAuth'
import { isSystemAdminUser } from '../../app/auth/userUtils'

import {
  UI_ALERT_THRESHOLD_FORM_SUBMIT_LABEL,
  UI_ALERT_THRESHOLD_LABEL_HIGH_ACTIVATIONS,
  UI_ALERT_THRESHOLD_LABEL_HIGH_CONCURRENCY,
  UI_ALERT_THRESHOLD_LABEL_HIGH_VALIDATIONS,
  UI_ALERT_THRESHOLD_LABEL_MEDIUM_ACTIVATIONS,
  UI_ALERT_THRESHOLD_LABEL_MEDIUM_CONCURRENCY,
  UI_ALERT_THRESHOLD_LABEL_MEDIUM_VALIDATIONS,
  UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_ACTIVATIONS,
  UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_CONCURRENCY,
  UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_VALIDATIONS,
  UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_ACTIVATIONS,
  UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_CONCURRENCY,
  UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_VALIDATIONS,
  UI_ALERT_VARIANT_DANGER,
  UI_ALERT_VARIANT_INFO,
  UI_ALERT_VARIANT_WARNING,
  UI_ANALYTICS_ALERT_THRESHOLDS_DESCRIPTION,
  UI_ANALYTICS_ALERT_THRESHOLDS_EMPTY_STATE,
  UI_ANALYTICS_ALERT_THRESHOLDS_ERROR_BODY,
  UI_ANALYTICS_ALERT_THRESHOLDS_ERROR_TITLE,
  UI_ANALYTICS_ALERT_THRESHOLDS_LOADING_BODY,
  UI_ANALYTICS_ALERT_THRESHOLDS_LOADING_TITLE,
  UI_ANALYTICS_ALERT_THRESHOLDS_TITLE,
  UI_BUTTON_LABEL_EDIT_ALERT_THRESHOLDS,
  UI_BUTTON_VARIANT_OUTLINE,
  UI_CLASS_PANEL_ACTION_BUTTON,
  UI_STACK_GAP_SMALL,
  UI_VALUE_PLACEHOLDER,
} from '../constants'
import { SummaryList } from '../data/SummaryList'
import { InlineAlert } from '../feedback/InlineAlert'
import { InlineStatusGate } from '../feedback/InlineStatusGate'
import { PanelHeader } from '../layout/PanelHeader'
import { Stack } from '../layout/Stack'
import type { UiSummaryCardItem } from '../types'
import { AlertThresholdsFormFlow } from './AlertThresholdsFormFlow'

type AlertThresholdsPanelProps = {
  client: Client
  title?: string
  onUpdated?: () => void
}

const formatValue = (value?: number | null) => {
  if (typeof value !== 'number') {
    return UI_VALUE_PLACEHOLDER
  }
  return value.toLocaleString()
}

export function AlertThresholdsPanel({
  client,
  title = UI_ANALYTICS_ALERT_THRESHOLDS_TITLE,
  onUpdated,
}: AlertThresholdsPanelProps) {
  const { user } = useAuth()
  const canUpdate = isSystemAdminUser(user)
  const [showModal, setShowModal] = useState(false)
  const thresholdsQuery = useAlertThresholds(client, { retry: false })

  const summaryItems = useMemo<UiSummaryCardItem[]>(() => {
    const thresholds = thresholdsQuery.data
    if (!thresholds?.high || !thresholds?.medium) {
      return []
    }

    return [
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_ACTIVATIONS,
        label: UI_ALERT_THRESHOLD_LABEL_HIGH_ACTIVATIONS,
        value: formatValue(thresholds.high.activations),
      },
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_VALIDATIONS,
        label: UI_ALERT_THRESHOLD_LABEL_HIGH_VALIDATIONS,
        value: formatValue(thresholds.high.validations),
      },
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_HIGH_CONCURRENCY,
        label: UI_ALERT_THRESHOLD_LABEL_HIGH_CONCURRENCY,
        value: formatValue(thresholds.high.concurrency),
      },
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_ACTIVATIONS,
        label: UI_ALERT_THRESHOLD_LABEL_MEDIUM_ACTIVATIONS,
        value: formatValue(thresholds.medium.activations),
      },
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_VALIDATIONS,
        label: UI_ALERT_THRESHOLD_LABEL_MEDIUM_VALIDATIONS,
        value: formatValue(thresholds.medium.validations),
      },
      {
        id: UI_ALERT_THRESHOLD_SUMMARY_ID_MEDIUM_CONCURRENCY,
        label: UI_ALERT_THRESHOLD_LABEL_MEDIUM_CONCURRENCY,
        value: formatValue(thresholds.medium.concurrency),
      },
    ]
  }, [thresholdsQuery.data])

  const handleSuccess = async () => {
    await thresholdsQuery.refetch()
    setShowModal(false)
    onUpdated?.()
  }

  const isLoading = thresholdsQuery.isLoading
  const hasError = thresholdsQuery.isError

  return (
    <Stack direction="column" gap={UI_STACK_GAP_SMALL}>
      <PanelHeader
        title={title}
        description={UI_ANALYTICS_ALERT_THRESHOLDS_DESCRIPTION}
        actions={
          canUpdate ? (
            <Button
              variant={UI_BUTTON_VARIANT_OUTLINE}
              className={UI_CLASS_PANEL_ACTION_BUTTON}
              onClick={() => setShowModal(true)}
            >
              {UI_BUTTON_LABEL_EDIT_ALERT_THRESHOLDS}
            </Button>
          ) : undefined
        }
      />

      <InlineStatusGate
        isLoading={isLoading}
        isError={hasError}
        loadingTitle={UI_ANALYTICS_ALERT_THRESHOLDS_LOADING_TITLE}
        loadingMessage={UI_ANALYTICS_ALERT_THRESHOLDS_LOADING_BODY}
        errorTitle={UI_ANALYTICS_ALERT_THRESHOLDS_ERROR_TITLE}
        errorMessage={UI_ANALYTICS_ALERT_THRESHOLDS_ERROR_BODY}
        loadingVariant={UI_ALERT_VARIANT_INFO}
        errorVariant={UI_ALERT_VARIANT_DANGER}
      >
        {summaryItems.length === 0 ? (
          <InlineAlert variant={UI_ALERT_VARIANT_WARNING} title={UI_ANALYTICS_ALERT_THRESHOLDS_TITLE}>
            {UI_ANALYTICS_ALERT_THRESHOLDS_EMPTY_STATE}
          </InlineAlert>
        ) : (
          <SummaryList items={summaryItems} />
        )}
      </InlineStatusGate>

      {canUpdate ? (
        <AlertThresholdsFormFlow
          client={client}
          show={showModal}
          onClose={() => setShowModal(false)}
          submitLabel={UI_ALERT_THRESHOLD_FORM_SUBMIT_LABEL}
          pendingLabel={UI_ANALYTICS_ALERT_THRESHOLDS_LOADING_BODY}
          defaultValues={{
            high_activations: thresholdsQuery.data?.high.activations,
            high_validations: thresholdsQuery.data?.high.validations,
            high_concurrency: thresholdsQuery.data?.high.concurrency,
            medium_activations: thresholdsQuery.data?.medium.activations,
            medium_validations: thresholdsQuery.data?.medium.validations,
            medium_concurrency: thresholdsQuery.data?.medium.concurrency,
          }}
          onSuccess={handleSuccess}
        />
      ) : null}
    </Stack>
  )
}
