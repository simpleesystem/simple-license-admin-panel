import type { License, LicenseActivation, Product, Tenant, User } from '@/simpleLicense'
import { isSystemAdminUser, isVendorScopedUser } from './userUtils'

export type PermissionKey =
  | 'viewDashboard'
  | 'manageLicenses'
  | 'manageProducts'
  | 'manageTenants'
  | 'manageUsers'
  | 'viewAnalytics'
  | 'changePassword'

export const PERMISSION_KEYS: PermissionKey[] = [
  'viewDashboard',
  'manageLicenses',
  'manageProducts',
  'manageTenants',
  'manageUsers',
  'viewAnalytics',
  'changePassword',
]

export type Permissions = Record<PermissionKey, boolean>

export function createPermissionSet(overrides: Partial<Permissions> = {}): Permissions {
  const defaults: Permissions = {
    viewDashboard: false,
    manageLicenses: false,
    manageProducts: false,
    manageTenants: false,
    manageUsers: false,
    viewAnalytics: false,
    changePassword: false,
  }
  return { ...defaults, ...overrides }
}

export function derivePermissionsFromUser(user: User | null): Permissions {
  if (!user) {
    return {
      viewDashboard: false,
      manageLicenses: false,
      manageProducts: false,
      manageTenants: false,
      manageUsers: false,
      viewAnalytics: false,
      changePassword: false,
    }
  }

  const role = user.role
  const isSuperUser = role === 'SUPERUSER'
  const isAdmin = role === 'ADMIN'
  const isVendorManager = role === 'VENDOR_MANAGER'
  const isVendorAdmin = role === 'VENDOR_ADMIN'

  return {
    viewDashboard: true,
    manageLicenses: isSuperUser || isAdmin || isVendorManager || isVendorAdmin, // VIEWER has read-only access
    manageProducts: isSuperUser || isAdmin || isVendorManager || isVendorAdmin,
    manageTenants: isSuperUser || isAdmin,
    manageUsers: isSuperUser || isAdmin || isVendorManager,
    viewAnalytics: isSuperUser || isAdmin || isVendorManager || isVendorAdmin, // VIEWER has read-only access, no analytics
    changePassword: user.passwordResetRequired ?? false,
  }
}

// Re-export user utils for convenience/compatibility
export { isVendorScopedUser }

// Permission Helpers

export const hasPermission = (permissions: Permissions, key: PermissionKey): boolean => {
  return permissions[key]
}

export const canViewLicenses = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  return perms.manageLicenses
}

export const canViewProducts = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  // Allow vendor-scoped users (including VIEWERs) to see their vendor's products
  return perms.manageProducts || isVendorScopedUser(user)
}

export const canViewTenants = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  return perms.manageTenants || isVendorScopedUser(user)
}

export const canViewUsers = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  return perms.manageUsers
}

export const canViewActivations = (user: User | null): boolean => {
  return canViewLicenses(user)
}

// Resource Actions

export const canSuspendTenant = (user: User | null, tenant?: Tenant): boolean => {
  if (!user) {
    return false
  }
  if (user.role === 'VIEWER' || user.role === 'API_READ_ONLY') {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (tenant && isVendorScopedUser(user)) {
    return user.vendorId === tenant.vendorId
  }
  return false
}

export const canUpdateTenant = (user: User | null, tenant?: Tenant): boolean => {
  if (!user) {
    return false
  }
  if (user.role === 'VIEWER' || user.role === 'API_READ_ONLY') {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (tenant && isVendorScopedUser(user)) {
    return user.vendorId === tenant.vendorId
  }
  return false
}

export const canCreateUser = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  return perms.manageUsers
}

export const canDeleteUser = (user: User | null, targetUser?: User): boolean => {
  if (!user) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  // Vendors can delete their own users? Assuming yes for now if scoped
  if (targetUser && isVendorScopedUser(user)) {
    return user.vendorId === targetUser.vendorId
  }
  return false
}

export const canUpdateUser = (user: User | null, targetUser?: User): boolean => {
  if (!user) {
    return false
  }
  // Users can update themselves (profile) - handled separately usually, but for admin actions:
  if (isSystemAdminUser(user)) {
    return true
  }
  if (targetUser && isVendorScopedUser(user)) {
    return user.vendorId === targetUser.vendorId
  }
  return false
}

export const canCreateLicense = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageLicenses) {
    return false
  }
  // Without a vendor id the product catalog cannot be narrowed to the caller's vendor.
  return isSystemAdminUser(user) || isVendorScopedUser(user)
}

export const canDeleteLicense = (user: User | null, license?: License): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageLicenses) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (license && isVendorScopedUser(user)) {
    return isLicenseOwnedByUser(user, license)
  }
  return false
}

export const canBatchSoftDeleteLicenses = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageLicenses) {
    return false
  }
  return isSystemAdminUser(user) || isVendorScopedUser(user)
}

export const canUpdateLicense = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return canViewLicenses(user) // simplified
}

export const canCreateProduct = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageProducts) {
    return false
  }
  // Only system admins can create products (similar to canCreateTenant)
  return isSystemAdminUser(user)
}

export const canDeleteEntitlement = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageProducts) {
    return false
  }

  // Only system admins can delete entitlements
  return isSystemAdminUser(user)
}

export const canUpdateEntitlement = (user: User | null, entitlement?: { vendorId?: string | null } | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageProducts) {
    return false
  }

  // Vendor scoping check
  if (isSystemAdminUser(user)) {
    return true
  }
  if (entitlement && isVendorScopedUser(user)) {
    return entitlement.vendorId === user.vendorId
  }
  return perms.manageProducts
}

export const canCreateEntitlement = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return isSystemAdminUser(user)
}

export const canDeleteProductTier = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return isSystemAdminUser(user)
}

export const canUpdateProductTier = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageProducts) {
    return false
  }
  return true
}

export const canCreateProductTier = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  if (!perms.manageProducts) {
    return false
  }
  // Only system admins can create product tiers (similar to canCreateProduct)
  return isSystemAdminUser(user)
}

export const canDeleteProduct = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return isSystemAdminUser(user)
}

export const canDeleteRelease = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return isSystemAdminUser(user)
}

export const canUpdateProduct = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  // VIEWERs can view but not update
  return perms.manageProducts
}

export const canCreateTenant = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const perms = derivePermissionsFromUser(user)
  return perms.manageTenants
}

// Ownership Checks

export const isLicenseOwnedByUser = (user: User | null, license: License | null): boolean => {
  if (!user || !license) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  // Check vendorId if available on license (extended type in tests)
  if (user.vendorId && 'vendorId' in license && license.vendorId) {
    return license.vendorId === user.vendorId
  }
  // If no vendor scoping, allow access
  if (!user.vendorId) {
    return true
  }
  return false
}

export const isProductOwnedByUser = (user: User | null, product: Product | null): boolean => {
  if (!user || !product) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (user.vendorId && product.vendorId) {
    return user.vendorId === product.vendorId
  }
  return false
}

export const isTenantOwnedByUser = (user: User | null, tenant: Tenant | null): boolean => {
  if (!user || !tenant) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (user.vendorId && tenant.vendorId) {
    return user.vendorId === tenant.vendorId
  }
  return false
}

export const isActivationOwnedByUser = (user: User | null, activation: LicenseActivation | null): boolean => {
  if (!user || !activation) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (user.vendorId && activation.vendorId) {
    return user.vendorId === activation.vendorId
  }
  return false
}

// These were referenced in UI components but missing from exports
export const canViewEntitlements = canViewProducts
export const canViewProductTiers = canViewProducts

// Tiers and entitlements are scoped to a vendor via the product they belong to. We
// only need to compare vendor ids, so accept any object with an optional vendorId
// rather than synthesising a fake Product just to satisfy isProductOwnedByUser.
type VendorScopedRecord = { vendorId?: string | null }

const isOwnedByVendor = (user: User | null, record: VendorScopedRecord | null): boolean => {
  if (!user || !record) {
    return false
  }
  if (isSystemAdminUser(user)) {
    return true
  }
  if (user.vendorId && record.vendorId) {
    return user.vendorId === record.vendorId
  }
  return false
}

export const isEntitlementOwnedByUser = (user: User | null, entitlement: VendorScopedRecord | null): boolean =>
  isOwnedByVendor(user, entitlement)

export const isProductTierOwnedByUser = (user: User | null, tier: VendorScopedRecord | null): boolean =>
  isOwnedByVendor(user, tier)
