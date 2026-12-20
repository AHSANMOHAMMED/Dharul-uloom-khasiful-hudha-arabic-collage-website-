import { createClient } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabaseClient';
import { getSiteOrgSlug } from './siteOrg';
import { TtlCache, withRetry } from './resilience';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || import.meta.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const STAFF_ROLE_OPTIONS = [
  { value: 'tutor', en: 'Tutor / Teacher', ar: 'معلم' },
  { value: 'treasurer', en: 'Treasurer', ar: 'أمين الصندوق' },
  { value: 'accountant', en: 'Accountant', ar: 'محاسب' },
  { value: 'hr_manager', en: 'HR Manager', ar: 'مدير الموارد البشرية' },
  { value: 'admissions_officer', en: 'Admissions Officer', ar: 'مسؤول القبول' },
  { value: 'exam_officer', en: 'Exam Officer', ar: 'مسؤول الامتحانات' },
  { value: 'librarian', en: 'Librarian', ar: 'أمين المكتبة' },
  { value: 'warden', en: 'Hostel Warden', ar: 'مشرف السكن' },
  { value: 'counselor', en: 'Counselor', ar: 'المرشد' },
  { value: 'it_officer', en: 'IT Officer', ar: 'مسؤول تقنية المعلومات' },
  { value: 'store_manager', en: 'Store Manager', ar: 'مدير المخزن' },
  { value: 'vice_principal', en: 'Vice Principal', ar: 'نائب المدير' },
  { value: 'principal', en: 'Principal', ar: 'المدير' },
  { value: 'admin', en: 'Admin (Principal-only)', ar: 'مسؤول النظام (للمدير فقط)' },
];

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

/**
 * Create a Parent or Staff account directly from Admin/Principal console
 * without signing out the active administrator session.
 */
export async function createOrgUserAccount({
  username,
  fullName,
  email,
  password,
  accountType = 'parent',
  phone = '',
  assignedTutorRole = 'none',
  extraRoles = [],
  isApproved = true,
  canAssignTasks = false,
}) {
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    throw new Error('Supabase is not configured');
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(username || fullName || '').trim();
  if (!cleanName) throw new Error('Full name / username is required');
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Valid email is required');
  if (!password || password.length < 6) throw new Error('Password must be at least 6 characters');
  if (!['parent', 'staff', 'tutor', 'student'].includes(accountType)) {
    throw new Error('Invalid account type');
  }

  const ephemeral = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const orgSlug = await getSiteOrgSlug();
  const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: cleanName,
        account_type: accountType,
        phone: phone?.trim() || null,
        org_slug: orgSlug,
      },
    },
  });
  if (signUpErr) throw signUpErr;
  const createdUserId = signUpData?.user?.id;
  if (!createdUserId) {
    throw new Error('Account creation did not return a user ID');
  }

  const { data, error } = await supabase.rpc('admin_finalize_created_user', {
    p_user_id: createdUserId,
    p_account_type: accountType,
    p_full_name: cleanName,
    p_phone: phone?.trim() || null,
    p_assigned_tutor_role: assignedTutorRole || 'none',
    p_extra_roles: extraRoles || [],
    p_is_approved: Boolean(isApproved),
    p_can_assign_tasks: Boolean(canAssignTasks),
  });
  if (error) throw error;
  return data;
}

/** Update multi-role assignment for a staff member (DB enforces Principal-only for 'admin'). */
export async function setStaffRoles(profileId, { assignedTutorRole = null, extraRoles = null, grantAdmin = null } = {}) {
  const { data, error } = await supabase.rpc('set_staff_roles', {
    p_profile_id: profileId,
    p_assigned_tutor_role: assignedTutorRole,
    p_extra_roles: extraRoles,
    p_grant_admin: grantAdmin,
  });
  if (error) throw error;
  return data;
}

/** Grant or revoke task-assignment permission (can_assign_tasks) for a staff member. */
export async function setTaskAssignmentAuth(profileId, canAssign) {
  const { data, error } = await supabase.rpc('set_task_assignment_auth', {
    p_profile_id: profileId,
    p_can_assign: Boolean(canAssign),
  });
  if (error) throw error;
  return data;
}

/** List all organization profiles for Admin/Principal user & role management. */
export async function listOrgMembers() {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, phone, account_type, role, is_approved, assigned_tutor_role, extra_roles, can_assign_tasks, class_number, index_number, created_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

/** Fetch Principal / Admin audit trail with optional category filter. */
export async function listPrincipalAuditLogs({ table = '', action = '', from = '', to = '', limit = 50, offset = 0 } = {}) {
  if (!isSupabaseConfigured) return { rows: [], hasMore: false };
  let q = supabase
    .from('audit_logs')
    .select('id, table_name, record_id, action, actor_id, actor_role, changed_fields, old_data, new_data, created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(offset, offset + limit);

  if (table) q = q.eq('table_name', table);
  if (action) q = q.eq('action', action);
  if (from) q = q.gte('created_at', `${from}T00:00:00`);
  if (to) q = q.lte('created_at', `${to}T23:59:59.999`);

  const { data, error } = await q;
  if (error) throw error;
  const rows = data ?? [];
  return {
    rows: rows.slice(0, limit),
    hasMore: rows.length > limit,
  };
}

/** List the caller's college and its branches (for college admin/principal or super_admin). */
export async function listCollegeBranches(collegeId = null) {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase.rpc('college_list_branches', {
    p_college: collegeId || null,
  });
  if (error) throw error;
  return data ?? [];
}

/** Create a branch under the caller's college (or p_parent for super_admin). */
export async function createCollegeBranch({
  nameEn,
  nameAr = '',
  code = '',
  adminEmail = '',
  maxStudents = null,
  parentId = null,
}) {
  const { data, error } = await supabase.rpc('college_create_branch', {
    p_name_en: String(nameEn || '').trim(),
    p_name_ar: String(nameAr || '').trim() || null,
    p_code: String(code || '').trim().toUpperCase() || null,
    p_admin_email: String(adminEmail || '').trim().toLowerCase() || null,
    p_max_students: maxStudents ? Number(maxStudents) : null,
    p_parent: parentId || null,
  });
  if (error) throw error;
  orgCache.clear();
  return data;
}

/** Update a branch's name, Arabic name, status, or student cap. */
export async function updateCollegeBranch(branchId, { nameEn = null, nameAr = null, status = null, maxStudents = null } = {}) {
  const { data, error } = await supabase.rpc('college_update_branch', {
    p_branch_id: branchId,
    p_name_en: nameEn !== null ? String(nameEn).trim() : null,
    p_name_ar: nameAr !== null ? String(nameAr).trim() : null,
    p_status: status || null,
    p_max_students: maxStudents ? Number(maxStudents) : null,
  });
  if (error) throw error;
  orgCache.clear();
  return data;
}

/** Fetch organizations.settings keyed by org ID for branch/college display name and SMS masking. */
export async function listOrganizationSettings(orgIds = []) {
  if (!isSupabaseConfigured || !Array.isArray(orgIds) || orgIds.length === 0) return {};
  const uniqueIds = [...new Set(orgIds.filter(Boolean))];
  if (uniqueIds.length === 0) return {};
  const { data, error } = await supabase
    .from('organizations')
    .select('id, settings')
    .in('id', uniqueIds);
  if (error) throw error;
  const map = {};
  for (const row of data ?? []) {
    map[row.id] = row.settings || {};
  }
  return map;
}

/**
 * Update an organization's (college or branch) SMS display name (short_name) and
 * SMS sender mask (sms_sender_id) in organizations.settings.
 * For non-super-admin college admins editing another branch, temporarily scopes
 * acting_org_id to the target org so RLS permits the update, then restores it.
 */
export async function updateOrganizationSmsSettings(
  orgId,
  { shortName, smsSenderId } = {},
  { currentEffectiveOrgId = null, currentActingOrgId = null, isSuperAdmin = false } = {},
) {
  if (!isSupabaseConfigured) throw new Error('Supabase is not configured');
  if (!orgId) throw new Error('Organization ID is required');

  const cleanShortName = shortName !== undefined ? (String(shortName || '').trim() || null) : undefined;
  const cleanSenderId = smsSenderId !== undefined ? (String(smsSenderId || '').trim().toUpperCase() || null) : undefined;
  if (cleanSenderId && cleanSenderId.length > 11) {
    throw new Error('SMS sender ID must be at most 11 characters');
  }

  const { data: orgRow, error: readErr } = await supabase
    .from('organizations')
    .select('id, settings')
    .eq('id', orgId)
    .single();
  if (readErr) throw readErr;

  const nextSettings = { ...(orgRow?.settings || {}) };
  if (cleanShortName !== undefined) {
    if (cleanShortName) nextSettings.short_name = cleanShortName;
    else delete nextSettings.short_name;
  }
  if (cleanSenderId !== undefined) {
    if (cleanSenderId) nextSettings.sms_sender_id = cleanSenderId;
    else delete nextSettings.sms_sender_id;
  }

  const needsScopeSwitch = !isSuperAdmin && currentEffectiveOrgId !== orgId;
  let switched = false;
  try {
    if (needsScopeSwitch) {
      const { error: switchErr } = await supabase.rpc('set_acting_org', { p_org: orgId });
      if (switchErr) throw switchErr;
      switched = true;
    }
    const { data: updated, error: updateErr } = await supabase
      .from('organizations')
      .update({ settings: nextSettings })
      .eq('id', orgId)
      .select('id, settings')
      .maybeSingle();
    if (updateErr) throw updateErr;
    if (!updated) {
      throw new Error('Only a college administrator or super admin can update SMS settings for this branch');
    }
    orgCache.clear();
    return updated;
  } finally {
    if (switched) {
      try {
        await supabase.rpc('set_acting_org', { p_org: currentActingOrgId || null });
      } catch {
        // Ignore restore errors; caller refreshes user/tenant state.
      }
    }
  }
}
