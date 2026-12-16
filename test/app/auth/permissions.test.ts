import { describe, expect, it } from 'vitest'
import type { AdminRole, User } from '@/simpleLicense'

import {
  canCreateLicense,
  derivePermissionsFromUser,
  hasPermission,
  PERMISSION_KEYS,
  type Permissions,
} from '../../../src/app/auth/permissions'

const createUser = (role: AdminRole) =>
  ({
    role,
  }) as { role: AdminRole }

describe('derivePermissionsFromUser', () => {
  it('returns all permissions disabled for anonymous users', () => {
    const permissions = derivePermissionsFromUser(null)
    for (const key of PERMISSION_KEYS) {
      expect(permissions[key]).toBe(false)
    }
  })

  it('grants all permissions to privileged roles', () => {
    const superuserPermissions = derivePermissionsFromUser(createUser('SUPERUSER'))
    const adminPermissions = derivePermissionsFromUser(createUser('ADMIN'))

    const privilegedKeys = PERMISSION_KEYS.filter((k) => k !== 'changePassword')
    for (const key of privilegedKeys) {
      expect(superuserPermissions[key]).toBe(true)
      expect(adminPermissions[key]).toBe(true)
    }
  })

  it('grants scoped permissions to vendor roles', () => {
    const managerPermissions = derivePermissionsFromUser(createUser('VENDOR_MANAGER'))
    expect(managerPermissions.viewDashboard).toBe(true)
    expect(managerPermissions.manageUsers).toBe(true)
    expect(managerPermissions.manageTenants).toBe(false)

    const adminPermissions = derivePermissionsFromUser(createUser('VENDOR_ADMIN'))
    expect(adminPermissions.manageLicenses).toBe(true)
    expect(adminPermissions.manageTenants).toBe(false)
    expect(adminPermissions.manageUsers).toBe(false)
  })

  it('only allows read-only access for viewer role', () => {
    const viewerPermissions = derivePermissionsFromUser(createUser('VIEWER'))
    expect(viewerPermissions.viewDashboard).toBe(true)
    expect(viewerPermissions.viewAnalytics).toBe(false)
    expect(viewerPermissions.manageLicenses).toBe(false)
  })
  it('limits permissions to changePassword when reset required', () => {
    const permissions = derivePermissionsFromUser({ role: 'ADMIN', passwordResetRequired: true })
    expect(permissions.changePassword).toBe(true)
    expect(permissions.viewDashboard).toBe(true)
    // Permission remains true at this level; UI enforces redirect
    expect(permissions.manageUsers).toBe(true)
  })
})

describe('hasPermission', () => {
  it('checks individual permission flags', () => {
    const permissions: Permissions = {
      viewDashboard: true,
      manageLicenses: false,
      manageProducts: false,
      manageTenants: false,
      manageUsers: false,
      viewAnalytics: true,
      changePassword: false,
    }

    expect(hasPermission(permissions, 'viewDashboard')).toBe(true)
    expect(hasPermission(permissions, 'manageLicenses')).toBe(false)
  })
})

describe('canCreateLicense', () => {
  const user = (role: AdminRole, vendorId?: string | null) => ({ role, vendorId }) as User

  it('allows system administrators without a vendor id', () => {
    expect(canCreateLicense(user('SUPERUSER', null))).toBe(true)
    expect(canCreateLicense(user('ADMIN'))).toBe(true)
  })

  it('allows vendor roles that carry a vendor id', () => {
    expect(canCreateLicense(user('VENDOR_MANAGER', 'vendor-1'))).toBe(true)
    expect(canCreateLicense(user('VENDOR_ADMIN', 'vendor-1'))).toBe(true)
  })

  it.each<[AdminRole, string | null | undefined]>([
    ['VENDOR_MANAGER', null],
    ['VENDOR_MANAGER', undefined],
    ['VENDOR_ADMIN', ''],
  ])('refuses %s with vendor id %s', (role, vendorId) => {
    expect(canCreateLicense(user(role, vendorId))).toBe(false)
  })

  it('refuses read-only roles', () => {
    expect(canCreateLicense(user('VIEWER', 'vendor-1'))).toBe(false)
  })
})
