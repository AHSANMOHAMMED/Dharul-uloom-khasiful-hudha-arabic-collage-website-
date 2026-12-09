/**
 * Official Modern Manuscript role chrome — one look for every portal.
 * Emerald = leadership / academic / campus; Brass = finance / treasury.
 */

export const ROLE_BADGE = {
  emerald: 'bg-[#E3F1EA] text-[#0B3B2E] border-[#0B3B2E]/20',
  brass: 'bg-[#FEF9EE] text-[#8A6A1F] border-[#C29A3A]/35',
  admin: 'bg-[#0B3B2E] text-white border-transparent',
};

export const PORTAL_ACCENT = {
  emerald: 'emerald',
  brass: 'gold',
};

export const TENANT_COLOR_PRESETS = [
  { name: 'Kashiful Emerald', primary: '#0B3B2E', accent: '#C29A3A' },
  { name: 'Royal Navy', primary: '#1E3A5F', accent: '#D4A843' },
  { name: 'Deep Teal', primary: '#0F4C5C', accent: '#E09F3E' },
  { name: 'Burgundy Manuscript', primary: '#5C1A2A', accent: '#C59B27' },
  { name: 'Olive Cedar', primary: '#2D4A22', accent: '#B8860B' },
];

/** Optional inline style override when a college tenant defines a custom primary color. */
export function getTenantBadgeStyle(branding) {
  const color = branding?.primaryColor;
  if (!color || !/^#[0-9a-fA-F]{3,8}$/.test(color)) return undefined;
  return { backgroundColor: color, color: '#ffffff', borderColor: 'transparent' };
}
