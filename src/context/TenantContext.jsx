import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import { applyTenantBranding, fetchActiveTenant } from '../lib/tenant';

const TenantContext = createContext({
  tenant: null,
  parentTenant: null,
  branding: {},
  loading: false,
  refreshTenant: async () => {},
});

// eslint-disable-next-line react-refresh/only-export-components
export function useTenant() {
  return useContext(TenantContext);
}

export function TenantProvider({ children }) {
  const { user, loading: authLoading } = useAuth();
  const [tenant, setTenant] = useState(null);
  const [parentTenant, setParentTenant] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshTenant = useCallback(async () => {
    try {
      const org = await fetchActiveTenant(user?.orgId || null);
      setTenant(org);
      // A branch belongs to a college: load the parent for the workspace label.
      setParentTenant(org?.parent_org_id ? await fetchActiveTenant(org.parent_org_id) : null);
      applyTenantBranding(org?.branding || {});
    } catch {
      setTenant(null);
      setParentTenant(null);
    } finally {
      setLoading(false);
    }
  }, [user?.orgId]);

  useEffect(() => {
    if (authLoading) return;
    setLoading(true);
    refreshTenant();
  }, [authLoading, refreshTenant]);

  const branding = useMemo(() => tenant?.branding || {}, [tenant]);

  const value = useMemo(
    () => ({ tenant, parentTenant, branding, loading, refreshTenant }),
    [tenant, parentTenant, branding, loading, refreshTenant]
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}
