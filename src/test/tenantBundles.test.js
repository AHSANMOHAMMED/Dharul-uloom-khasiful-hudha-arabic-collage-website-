import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TENANT_BUNDLES,
  TENANT_MODULE_BUNDLES,
  bundlesToFeatureMap,
  codeFromName,
  featureMapToBundles,
  slugifyCollegeName,
} from '../lib/tenant';
import { getTenantBadgeStyle } from '../lib/roleTheme';

describe('tenant module bundles & helpers', () => {
  it('expands bundle toggles into flat feature flags', () => {
    const map = bundlesToFeatureMap({
      ...DEFAULT_TENANT_BUNDLES,
      hr: false,
      finance: false,
    });
    expect(map.erp).toBe(true);
    expect(map.library).toBe(true);
    expect(map.erp_hr).toBe(false);
    expect(map.erp_payroll).toBe(false);
    expect(map.erp_fees).toBe(false);
    expect(map.payments).toBe(false);
  });

  it('derives bundle state back from flat feature flags', () => {
    const map = bundlesToFeatureMap({
      ...DEFAULT_TENANT_BUNDLES,
      crm: false,
      library: false,
    });
    const derived = featureMapToBundles(map);
    expect(derived.crm).toBe(false);
    expect(derived.library).toBe(false);
    expect(derived.erp).toBe(true);
    expect(TENANT_MODULE_BUNDLES.length).toBeGreaterThanOrEqual(6);
  });

  it('generates valid slugs and short codes from college names', () => {
    expect(slugifyCollegeName('Al Noor Arabic College')).toBe('al-noor-arabic-college');
    expect(codeFromName('Al Noor Arabic College')).toBe('ANAC');
    expect(codeFromName('Darussalam')).toBe('DARU');
  });

  it('builds tenant badge inline style only for valid hex colors', () => {
    expect(getTenantBadgeStyle({ primaryColor: '#1E3A5F' })).toEqual({
      backgroundColor: '#1E3A5F',
      color: '#ffffff',
      borderColor: 'transparent',
    });
    expect(getTenantBadgeStyle({ primaryColor: 'not-a-color' })).toBeUndefined();
  });
});
