import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import Button from 'react-bootstrap/Button'
import Nav from 'react-bootstrap/Nav'
import { NotificationBannerProvider } from '../../notifications/ToastProvider'
import { ChangePasswordForm } from '../../ui/auth/ChangePasswordForm'
import {
  UI_BUTTON_VARIANT_OUTLINE_SECONDARY,
  UI_BUTTON_VARIANT_SECONDARY,
  UI_CLASS_HEADER_ACTIONS,
  UI_CLASS_HEADER_ACTIONS_BREAK_GLASS,
  UI_CLASS_HEADER_NAV_LINK,
  UI_CLASS_HEADER_USER_CONTEXT,
  UI_CLASS_HEADER_USER_CONTEXT_BREAK_GLASS,
  UI_CLASS_HEADER_USER_IDENTITY,
  UI_CLASS_HEADER_USER_LABEL,
  UI_CLASS_PANEL_ACTION_BUTTON,
  UI_CLASS_TOP_NAV_BREAK_GLASS,
  UI_HEADER_ACTION_CHANGE_PASSWORD,
  UI_HEADER_ACTION_SIGN_OUT,
  UI_HEADER_MODAL_TITLE_CHANGE_PASSWORD,
  UI_HEADER_USER_CONTEXT_BREAK_GLASS_SUPERUSER,
  UI_HEADER_USER_CONTEXT_FALLBACK_ROLE,
  UI_HEADER_USER_CONTEXT_PREFIX,
  UI_MODAL_SIZE_LG,
  UI_SIZE_SMALL,
  UI_TEST_ID_HEADER,
  UI_TEST_ID_HEADER_ACTIONS,
  UI_TEST_ID_HEADER_NAV,
  UI_USER_ROLE_SUPERUSER,
} from '../../ui/constants'
import { UI_NAV_LABEL_DASHBOARD } from '../../ui/navigation/navConstants'
import { TopNavBar } from '../../ui/navigation/TopNavBar'
import { ModalDialog } from '../../ui/overlay/ModalDialog'
import { composeClassNames } from '../../ui/utils/classNames'
import { useAuth } from '../auth/useAuth'
import { usePermissions } from '../auth/useAuthorization'
import { isApiUser } from '../auth/userUtils'
import { APP_BRAND_NAME } from '../constants'
import type { PrimaryNavItem } from '../navigation/primaryNav'
import { buildPrimaryNavigation } from '../navigation/primaryNav'

export function PersistentHeader() {
  const { currentUser, isAuthenticated, logout } = useAuth()
  const permissions = usePermissions()
  const routerState = useRouterState({ select: (state) => state.location })
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const navigate = useNavigate()

  const isPasswordResetGateActive = currentUser?.passwordResetRequired ?? false
  const isBreakGlassSession = currentUser?.role === UI_USER_ROLE_SUPERUSER
  const headerShouldRenderActions = isAuthenticated || isPasswordResetGateActive

  const navItems = useMemo(() => {
    if (!isAuthenticated || isPasswordResetGateActive) {
      return []
    }
    return buildPrimaryNavigation({
      permissions,
      currentUser,
      currentPath: routerState.pathname,
    })
  }, [currentUser, isAuthenticated, permissions, routerState.pathname, isPasswordResetGateActive])

  const showChangePasswordAction = isAuthenticated && !isPasswordResetGateActive && !isApiUser(currentUser)

  const handleChangePasswordSuccess = () => {
    setShowPasswordModal(false)
  }

  const handleLogout = async () => {
    const signedOut = await logout()
    if (signedOut) {
      navigate({ to: '/auth', replace: true })
    }
  }

  return (
    <>
      <TopNavBar
        testId={UI_TEST_ID_HEADER}
        brand={APP_BRAND_NAME}
        className={isBreakGlassSession ? UI_CLASS_TOP_NAV_BREAK_GLASS : undefined}
        navigation={renderNavigation(navItems)}
        actions={
          headerShouldRenderActions
            ? renderUserActions({
                userLabel: isPasswordResetGateActive
                  ? UI_HEADER_MODAL_TITLE_CHANGE_PASSWORD
                  : (currentUser?.email ?? currentUser?.username ?? UI_NAV_LABEL_DASHBOARD),
                userRole: currentUser?.role,
                isBreakGlassSession,
                showChangePasswordAction: !isPasswordResetGateActive && showChangePasswordAction,
                onChangePassword: () => setShowPasswordModal(true),
                onLogout: handleLogout,
              })
            : undefined
        }
      />
      <NotificationBannerProvider />

      <ModalDialog
        show={showPasswordModal}
        onClose={() => setShowPasswordModal(false)}
        title={UI_HEADER_MODAL_TITLE_CHANGE_PASSWORD}
        size={UI_MODAL_SIZE_LG}
        body={
          <div className="p-3">
            <ChangePasswordForm onSuccess={handleChangePasswordSuccess} />
          </div>
        }
      />
    </>
  )
}

const renderNavigation = (items: PrimaryNavItem[]) => {
  if (items.length === 0) {
    return null
  }

  return (
    <>
      {items.map((item) => (
        <Nav.Link
          as={Link}
          key={item.id}
          to={item.href}
          className={UI_CLASS_HEADER_NAV_LINK}
          active={item.active}
          data-testid={`${UI_TEST_ID_HEADER_NAV}-item-${item.id}`}
        >
          {item.label}
        </Nav.Link>
      ))}
    </>
  )
}

type UserActionsProps = {
  userLabel: string
  userRole?: string
  isBreakGlassSession: boolean
  showChangePasswordAction: boolean
  onChangePassword: () => void
  onLogout: () => void
}

const renderUserActions = ({
  userLabel,
  userRole,
  isBreakGlassSession,
  showChangePasswordAction,
  onChangePassword,
  onLogout,
}: UserActionsProps) => {
  const normalizedRole = formatRoleLabel(userRole)
  const userContextLabel = isBreakGlassSession
    ? UI_HEADER_USER_CONTEXT_BREAK_GLASS_SUPERUSER
    : `${UI_HEADER_USER_CONTEXT_PREFIX} ${normalizedRole}`
  return (
    <div
      className={composeClassNames(UI_CLASS_HEADER_ACTIONS, isBreakGlassSession && UI_CLASS_HEADER_ACTIONS_BREAK_GLASS)}
      data-testid={UI_TEST_ID_HEADER_ACTIONS}
    >
      <div className={UI_CLASS_HEADER_USER_LABEL} title={`${userContextLabel} (${userLabel})`}>
        <span
          className={composeClassNames(
            UI_CLASS_HEADER_USER_CONTEXT,
            isBreakGlassSession && UI_CLASS_HEADER_USER_CONTEXT_BREAK_GLASS
          )}
        >
          {userContextLabel}
        </span>
        <span className={UI_CLASS_HEADER_USER_IDENTITY}>{userLabel}</span>
      </div>
      {showChangePasswordAction ? (
        <Button
          variant={UI_BUTTON_VARIANT_OUTLINE_SECONDARY}
          size={UI_SIZE_SMALL}
          onClick={onChangePassword}
          className={UI_CLASS_PANEL_ACTION_BUTTON}
        >
          {UI_HEADER_ACTION_CHANGE_PASSWORD}
        </Button>
      ) : null}
      <Button
        variant={UI_BUTTON_VARIANT_SECONDARY}
        size={UI_SIZE_SMALL}
        onClick={onLogout}
        className={UI_CLASS_PANEL_ACTION_BUTTON}
      >
        {UI_HEADER_ACTION_SIGN_OUT}
      </Button>
    </div>
  )
}

const formatRoleLabel = (role: string | undefined): string => {
  if (typeof role !== 'string' || role.trim().length === 0) {
    return UI_HEADER_USER_CONTEXT_FALLBACK_ROLE
  }

  return role
    .toLowerCase()
    .split('_')
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ')
}
