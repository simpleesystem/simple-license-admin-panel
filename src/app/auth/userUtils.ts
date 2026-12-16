import type { User } from '@/simpleLicense'

export const isSystemAdminUser = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  const role = user.role
  return role === 'SUPERUSER' || role === 'ADMIN'
}

export const isVendorRoleUser = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return user.role === 'VENDOR_MANAGER' || user.role === 'VENDOR_ADMIN'
}

// Vendor roles stay scoped even when their account has no vendor id; such an
// account owns nothing rather than everything.
export const isVendorScopedUser = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return isVendorRoleUser(user) || !!user.vendorId
}

export const isVendorBoundUser = (user: User | null): boolean => {
  if (!user) {
    return false
  }
  return !!user.vendorId
}

export const isApiUser = (user: User | null): boolean => {
  if (!user || !user.role) {
    return false
  }
  return user.role.startsWith('API_')
}
