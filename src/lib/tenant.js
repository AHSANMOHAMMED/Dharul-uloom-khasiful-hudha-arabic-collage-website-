import { supabase, isSupabaseConfigured } from './supabaseClient';
import { getSiteOrg } from './siteOrg';

/**
 * Multi-tenant college module bundles.
 * Super Admin toggles these when creating or configuring a college tenant so
 * each college only sees its enabled modules.
 */
export const TENANT_MODULE_BUNDLES = [
  {
    id: 'erp',
    label_en: 'Campus ERP Core',
    label_ar: 'نواة نظام الإدارة (ERP)',
    description_en: 'Overview, analytics, reports, tasks, duties, documents & audit',
    description_ar: 'نظرة عامة، التحليلات، التقارير، المهام، المسؤوليات، المستندات والتدقيق',
    icon: 'domain',
    features: [
      'erp', 'erp_dashboard', 'erp_analytics', 'erp_reports', 'erp_import',
      'erp_documents', 'erp_tasks', 'erp_duties', 'erp_activities', 'erp_mashoora', 'erp_audit',
    ],
  },
  {
    id: 'hr',
    label_en: 'HR & Payroll',
    label_ar: 'الموارد البشرية والرواتب',
    description_en: 'Staff directory, leave management, attendance & payroll runs',
    description_ar: 'ملفات الموظفين، الإجازات، الحضور والرواتب',
    icon: 'badge',
    features: ['erp_hr', 'erp_payroll'],
  },
  {
    id: 'crm',
    label_en: 'Admissions & CRM',
    label_ar: 'القبول وإدارة المتقدمين (CRM)',
    description_en: 'Public admissions form, inquiry pipeline & applicant tracking',
    description_ar: 'نموذج القبول، مسار الطلبات ومتابعة المتقدمين',
    icon: 'filter_alt',
    features: ['admissions_form', 'erp_admissions', 'erp_crm'],
  },
  {
    id: 'academics',
    label_en: 'Students & Academics',
    label_ar: 'الطلاب والأكاديميات',
    description_en: 'Student/Parent/Staff portals, exams, certificates, hostel & welfare',
    description_ar: 'بوابات الطلاب والأولياء، الاختبارات، الشهادات، السكن والرعاية',
    icon: 'school',
    features: [
      'student_portal', 'parent_portal', 'staff_portal', 'erp_students',
      'erp_academics', 'erp_certificates', 'erp_hostel', 'erp_welfare', 'erp_inventory',
    ],
  },
  {
    id: 'library',
    label_en: 'Maktaba / Digital Library',
    label_ar: 'المكتبة الرقمية (الشاملة)',
    description_en: 'Digital library catalog, Shamela reader & Arabic-Tamil dictionary',
    description_ar: 'فهرس الكتب الرقمية، قارئ الشاملة والقاموس العربي-التاميلي',
    icon: 'local_library',
    features: ['library', 'library_reader', 'erp_library'],
  },
  {
    id: 'finance',
    label_en: 'Finance & Fees',
    label_ar: 'المالية والرسوم',
    description_en: 'Monthly fees, PayHere payments, ledger, cheques, expenses & donations',
    description_ar: 'الرسوم الشهرية، الدفع الإلكتروني، المحاسبة، الشيكات، المصروفات والتبرعات',
    icon: 'account_balance',
    features: [
      'payments', 'erp_fees', 'erp_finance_hub', 'erp_accounting', 'erp_cheques',
      'erp_expenses', 'erp_donations', 'erp_pettycash', 'erp_billing_jobs', 'erp_quotations',
    ],
  },
  {
    id: 'communications',
    label_en: 'Messaging & Workspace',
    label_ar: 'الرسائل ومساحة العمل',
    description_en: 'In-app messaging, self-service, task board & mobile app access',
    description_ar: 'الرسائل الداخلية، الخدمة الذاتية، لوحة المهام وتطبيق الجوال',
    icon: 'forum',
    features: ['public_site', 'registrations', 'messaging', 'mobile_app', 'tasks', 'self_service', 'duties'],
  },
];

export const DEFAULT_TENANT_BUNDLES = {
  erp: true,
  hr: true,
  crm: true,
  academics: true,
  library: true,
  finance: true,
  communications: true,
};

/** Expand bundle toggles { erp: true, hr: false, ... } into a flat feature map. */
export function bundlesToFeatureMap(bundleState = {}) {
  const out = {};
  for (const bundle of TENANT_MODULE_BUNDLES) {
    const on = bundleState[bundle.id] !== false;
    for (const key of bundle.features) {
      out[key] = on;
    }
  }
  return out;
}

/** Derive bundle booleans from a flat feature map (e.g. org.settings.features). */
export function featureMapToBundles(features = {}) {
  const out = {};
  for (const bundle of TENANT_MODULE_BUNDLES) {
    const anyExplicitOff = bundle.features.every((k) => features[k] === false);
    out[bundle.id] = !anyExplicitOff;
  }
  return out;
}

/** Generate a valid tenant slug (3-41 chars, lowercase alphanumeric + hyphens). */
export function slugifyCollegeName(name = '') {
  const cleaned = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (cleaned.length >= 3) return cleaned;
  return cleaned ? `${cleaned}-college`.slice(0, 40) : '';
}

/** Generate a 2-6 character uppercase short code from a college name. */
export function codeFromName(name = '') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w.replace(/[^a-zA-Z0-9]/g, '')[0] || '')
      .join('')
      .toUpperCase()
      .slice(0, 6);
  }
  return String(name).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
}

/** Fetch active tenant organization: prefers user's orgId, falls back to siteOrg. */
export async function fetchActiveTenant(orgId = null) {
  if (!isSupabaseConfigured) return null;
  if (orgId) {
    const { data, error } = await supabase
      .from('organizations')
      .select('id, slug, code, name_en, name_ar, branding, settings, plan, status, parent_org_id')
      .eq('id', orgId)
      .maybeSingle();
    if (!error && data) return data;
  }
  return getSiteOrg();
}

/** Apply tenant primary/accent branding colors as CSS variables on :root. */
export function applyTenantBranding(branding = {}) {
  if (typeof document === 'undefined' || !branding) return;
  const root = document.documentElement;
  if (branding.primaryColor && /^#[0-9a-fA-F]{3,8}$/.test(branding.primaryColor)) {
    root.style.setProperty('--tenant-primary', branding.primaryColor);
  } else {
    root.style.removeProperty('--tenant-primary');
  }
  if (branding.accentColor && /^#[0-9a-fA-F]{3,8}$/.test(branding.accentColor)) {
    root.style.setProperty('--tenant-accent', branding.accentColor);
  } else {
    root.style.removeProperty('--tenant-accent');
  }
}
