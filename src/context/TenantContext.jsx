import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import { applyTenantBranding, fetchActiveTenant } from '../lib/tenant';

const TenantContext = createContext({
  tenant: null,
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
  const [loading, setLoading] = useState(true);

  const refreshTenant = useCallback(async () => {
    try {
      const org = await fetchActiveTenant(user?.orgId || null);
      setTenant(org);
      applyTenantBranding(org?.branding || {});
    } catch {
      setTenant(null);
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
    () => ({ tenant, branding, loading, refreshTenant }),
    [tenant, branding, loading, refreshTenant]
  );

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}
