import { supabase, isSupabaseConfigured } from './supabaseClient';
import { TtlCache, withRetry } from './resilience';

const orgCache = new TtlCache({ maxEntries: 20, defaultTtlMs: 120_000 });

/** Fetch a specific organization by UUID, or fall back to default org. */
export async function getOrganizationById(orgId) {
  if (!isSupabaseConfigured || !orgId) return null;
  return orgCache.getOrLoad(`org:${orgId}`, async () => {
    const { data, error } = await withRetry(() =>
      supabase.from('organizations').select('*').eq('id', orgId).maybeSingle(),
    );
    if (error) {
      console.error('[orgApi] getOrganizationById', error);
      return null;
    }
    return data;
  });
}

/** Single-college default org; resolves by orgId when provided for multi-tenant admins. */
export async function getDefaultOrganization(orgId = null) {
  if (!isSupabaseConfigured) return null;
  if (orgId) {
    const byId = await getOrganizationById(orgId);
    if (byId) return byId;
  }
  return orgCache.getOrLoad('default_org', async () => {
    const { data, error } = await withRetry(() =>
      supabase.from('organizations').select('*').eq('slug', 'kashiful-hudha').maybeSingle(),
    );
    if (error) {
      console.error('[orgApi] getDefaultOrganization', error);
      return null;
    }
    return data;
  });
}

export async function listOrganizations() {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase.from('organizations').select('*').order('name_en');
  if (error) return [];
  return data ?? [];
}

export async function updateOrganizationBranding(id, branding) {
  const { data, error } = await supabase
    .from('organizations')
    .update({ branding })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  orgCache.clear();
  return data;
}
