// Client-side mirror of the SQL role helpers in 0015_security_tenancy.sql & 0092_multi_role_principal_audit_task_auth.sql.
// These only decide what UI to show — RLS on the server is the real gate.

const LEADERSHIP = ['principal', 'vice_principal'];

export function staffRoles(profile, activeDutyCodes = []) {
  if (!profile) return [];
  const roles = [...(profile.extra_roles || []), ...(activeDutyCodes || [])];
  if (profile.assigned_tutor_role && profile.assigned_tutor_role !== 'none') roles.unshift(profile.assigned_tutor_role);
  return [...new Set(roles)];
}

export function getCaps(profile, activeDutyCodes = []) {
  const p = profile || {};
  const isSuperAdmin = p.role === 'super_admin';
  const isRoleAdmin = p.role === 'admin' || isSuperAdmin;
  const isLibrarianRole = p.role === 'librarian' && !!p.is_approved;
  const isEmployeeAccount =
    ((p.account_type === 'tutor' || p.account_type === 'staff') && !!p.is_approved) ||
    isRoleAdmin ||
    isLibrarianRole;
  const roles = isEmployeeAccount ? staffRoles(p, activeDutyCodes) : [];
  const has = (list) => roles.some((r) => list.includes(r));

  const isPrincipal = isSuperAdmin || has(['principal']);
  const isVicePrincipal = has(['vice_principal']);
  const isAdmin = isRoleAdmin || has(['admin']);
  const isTutor = (p.account_type === 'tutor' && !!p.is_approved) || has(['tutor']);
  const isLibrarian = isAdmin || isLibrarianRole || has(['librarian']);
  const isTreasurer = has(['treasurer']);
  const isFinanceStaff = isAdmin || has(['treasurer', 'accountant']);
  const isFinanceViewer = isFinanceStaff || has(LEADERSHIP);
  const isFeeStaff = isFinanceStaff || (p.account_type === 'staff' && !!p.is_approved);
  const isExamOfficer = has(['exam_officer']);
  const isAcademicAdmin = isAdmin || has([...LEADERSHIP, 'exam_officer']);
  const isHr = isAdmin || has(['hr_manager']);
  // Mirrors is_governance_admin(): assigns duties / tasks, marks tasks done.
  const isGovernance = isAdmin || has(LEADERSHIP);
  // Mirrors can_assign_tasks() from 0092: governance admins OR staff with can_assign_tasks = true.
  const canAssignTasks = isGovernance || (isEmployeeAccount && Boolean(p.can_assign_tasks));
  // Mirrors is_accountant(): reverses receipts.
  const isAccountant = isAdmin || has(['accountant']);
  // Mirrors is_admissions_staff().
  const isAdmissions = isAdmin || has(['admissions_officer', ...LEADERSHIP]);
  const isWarden = has(['warden']);
  const isCounselor = has(['counselor']);
  const isHostelStaff = isAdmin || has(['warden', ...LEADERSHIP]);
  const isWelfareStaff = isAdmin || has(['counselor', 'warden', ...LEADERSHIP]);
  const isItOfficer = has(['it_officer']);
  const isDocumentAdmin = isAdmin || has([...LEADERSHIP, 'it_officer']);
  // academic_analytics(): academic admin, admin, admissions or HR.
  const canViewAcademicAnalytics = isAcademicAdmin || isAdmissions || isHr;
  const canManageUsers = isAdmin || isPrincipal;
  const canViewAuditLog = isAdmin || isPrincipal || has(['vice_principal', 'accountant', 'treasurer']);

  return {
    isSuperAdmin,
    isPrincipal,
    isVicePrincipal,
    isAdmin,
    isEmployee: isAdmin || isEmployeeAccount,
    isTutor,
    isLibrarian,
    roles,
    isTreasurer,
    isFinanceStaff,
    isFinanceViewer,
    isFeeStaff,
    isExamOfficer,
    isAcademicAdmin,
    isHr,
    isGovernance,
    canAssignTasks,
    isAccountant,
    isAdmissions,
    isWarden,
    isCounselor,
    isHostelStaff,
    isWelfareStaff,
    isItOfficer,
    isDocumentAdmin,
    canManageUsers,
    canViewAuditLog,
    canViewFinanceAnalytics: isFinanceViewer,
    canViewAcademicAnalytics,
    canViewAnalytics: isFinanceViewer || canViewAcademicAnalytics,
    // Mirrors attendance / leave_requests write policies (is_tutor() or is_staff()).
    canMarkAttendance: isTutor || isAdmin,
    canReviewStudentLeave: isTutor || isAdmin,
    canViewDashboard: isAdmin || isFinanceViewer || isAcademicAdmin || isHr,
  };
}

export function isFeatureOn(features, key) {
  if (!key) return true;
  if (!features || typeof features !== 'object') return true;
  if (Object.prototype.hasOwnProperty.call(features, key)) return Boolean(features[key]);
  return true;
}

// Which portal a profile lands on.
export function homeRouteFor(profile) {
  if (!profile) return '/login';
  // Platform operator uses a dedicated console (web /platform; mobile lite screen).
  if (profile.role === 'super_admin') return '/platform';
  if (profile.role === 'admin') return '/admin';
  if (profile.role === 'librarian') return profile.is_approved ? '/staff' : '/pending';
  const type = profile.account_type;
  if (type === 'student' || type === 'parent' || type === 'tutor' || type === 'staff') {
    if (!profile.is_approved) return '/pending';
    if (type === 'student') return '/student';
    if (type === 'parent') return '/parent';
    return '/staff';
  }
  return '/pending';
}

export function accountLabelKey(profile) {
  if (!profile) return 'account.guest';
  if (profile.role === 'admin' || profile.role === 'super_admin') return 'account.admin';
  return `account.${profile.account_type || 'guest'}`;
}

// Announcement audience filter: empty target_roles = everyone.
export function announcementVisible(a, profile) {
  const targets = a?.target_roles || [];
  if (!targets.length) return true;
  if (!profile) return false;
  if (profile.role === 'admin' || profile.role === 'super_admin') return true;
  return targets.includes(profile.account_type) || staffRoles(profile).some((r) => targets.includes(r));
}
