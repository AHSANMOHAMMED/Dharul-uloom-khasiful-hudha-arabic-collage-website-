import { describe, expect, it } from 'vitest';
import { getCaps, homeRouteFor, isFeatureOn, staffRoles, announcementVisible } from '../../mobile/lib/roles.js';
import { ROLE_SHORTCUTS, multiHatRoles, primaryDuty, staffTabsFor } from '../../mobile/lib/rolePortals.js';

const approvedStaff = (extra_roles = [], overrides = {}) => ({
  role: 'user',
  account_type: 'staff',
  is_approved: true,
  assigned_tutor_role: 'none',
  extra_roles,
  ...overrides,
});

describe('mobile role capabilities & navigation parity', () => {
  it('routes every supported role to its expected home portal', () => {
    expect(homeRouteFor(null)).toBe('/login');
    expect(homeRouteFor({ role: 'super_admin', is_approved: true })).toBe('/platform');
    expect(homeRouteFor({ role: 'admin', is_approved: true })).toBe('/admin');
    expect(homeRouteFor({ role: 'librarian', account_type: 'user', is_approved: true })).toBe('/staff');
    expect(homeRouteFor({ role: 'librarian', account_type: 'user', is_approved: false })).toBe('/pending');
    expect(homeRouteFor({ role: 'user', account_type: 'student', is_approved: true })).toBe('/student');
    expect(homeRouteFor({ role: 'user', account_type: 'parent', is_approved: true })).toBe('/parent');
    expect(homeRouteFor({ role: 'user', account_type: 'tutor', is_approved: true })).toBe('/staff');
    expect(homeRouteFor({ role: 'user', account_type: 'staff', is_approved: true })).toBe('/staff');
    expect(homeRouteFor({ role: 'user', account_type: 'staff', is_approved: false })).toBe('/pending');
  });

  it('grants full platform/admin caps to super_admin and admin', () => {
    const sa = getCaps({ role: 'super_admin', is_approved: true });
    expect(sa.isSuperAdmin).toBe(true);
    expect(sa.isAdmin).toBe(true);
    expect(sa.isPrincipal).toBe(true);
    expect(sa.canManageUsers).toBe(true);
    expect(sa.canViewDashboard).toBe(true);

    const admin = getCaps({ role: 'admin', is_approved: true });
    expect(admin.isSuperAdmin).toBe(false);
    expect(admin.isAdmin).toBe(true);
    expect(admin.isFinanceViewer).toBe(true);
    expect(admin.isAcademicAdmin).toBe(true);
    expect(admin.isHr).toBe(true);
    expect(admin.isAdmissions).toBe(true);
    expect(admin.isHostelStaff).toBe(true);
    expect(admin.isWelfareStaff).toBe(true);
    expect(admin.isDocumentAdmin).toBe(true);
    expect(admin.canManageUsers).toBe(true);
  });

  it('maps leadership roles (principal, vice_principal) accurately', () => {
    const principal = getCaps(approvedStaff(['principal']));
    expect(principal.isPrincipal).toBe(true);
    expect(principal.isGovernance).toBe(true);
    expect(principal.isFinanceViewer).toBe(true);
    expect(principal.isAcademicAdmin).toBe(true);
    expect(principal.isAdmissions).toBe(true);
    expect(principal.isHostelStaff).toBe(true);
    expect(principal.isWelfareStaff).toBe(true);
    expect(principal.isDocumentAdmin).toBe(true);
    expect(principal.canManageUsers).toBe(true);
    expect(principal.canViewAuditLog).toBe(true);
    expect(principal.canViewDashboard).toBe(true);

    const vp = getCaps(approvedStaff(['vice_principal']));
    expect(vp.isVicePrincipal).toBe(true);
    expect(vp.isPrincipal).toBe(false);
    expect(vp.isGovernance).toBe(true);
    expect(vp.isFinanceViewer).toBe(true);
    expect(vp.isAcademicAdmin).toBe(true);
    expect(vp.canManageUsers).toBe(false);
    expect(vp.canViewAuditLog).toBe(true);
  });

  it('maps finance roles (treasurer, accountant) consistently', () => {
    const treasurer = getCaps(approvedStaff(['treasurer']));
    expect(treasurer.isTreasurer).toBe(true);
    expect(treasurer.isFinanceStaff).toBe(true);
    expect(treasurer.isFinanceViewer).toBe(true);
    expect(treasurer.isAccountant).toBe(false);
    expect(treasurer.canViewAuditLog).toBe(true);
    expect(treasurer.canViewFinanceAnalytics).toBe(true);

    const accountant = getCaps(approvedStaff(['accountant']));
    expect(accountant.isAccountant).toBe(true);
    expect(accountant.isFinanceStaff).toBe(true);
    expect(accountant.isFinanceViewer).toBe(true);
    expect(accountant.canViewAuditLog).toBe(true);
  });

  it('maps specialist duty roles (hr_manager, admissions_officer, warden, counselor, exam_officer, it_officer, librarian)', () => {
    const hr = getCaps(approvedStaff(['hr_manager']));
    expect(hr.isHr).toBe(true);
    expect(hr.canViewDashboard).toBe(true);
    expect(hr.canViewAcademicAnalytics).toBe(true);

    const adm = getCaps(approvedStaff(['admissions_officer']));
    expect(adm.isAdmissions).toBe(true);
    expect(adm.canViewAcademicAnalytics).toBe(true);

    const warden = getCaps(approvedStaff(['warden']));
    expect(warden.isWarden).toBe(true);
    expect(warden.isHostelStaff).toBe(true);
    expect(warden.isWelfareStaff).toBe(true);

    const counselor = getCaps(approvedStaff(['counselor']));
    expect(counselor.isCounselor).toBe(true);
    expect(counselor.isWelfareStaff).toBe(true);
    expect(counselor.isHostelStaff).toBe(false);

    const exam = getCaps(approvedStaff(['exam_officer']));
    expect(exam.isExamOfficer).toBe(true);
    expect(exam.isAcademicAdmin).toBe(true);
    expect(exam.canViewDashboard).toBe(true);

    const it = getCaps(approvedStaff(['it_officer']));
    expect(it.isItOfficer).toBe(true);
    expect(it.isDocumentAdmin).toBe(true);

    const lib = getCaps({ role: 'librarian', account_type: 'user', is_approved: true });
    expect(lib.isLibrarian).toBe(true);
    expect(lib.isEmployee).toBe(true);
  });

  it('maps tutor, general staff, student, and parent roles accurately', () => {
    const tutor = getCaps({ role: 'user', account_type: 'tutor', is_approved: true });
    expect(tutor.isTutor).toBe(true);
    expect(tutor.canMarkAttendance).toBe(true);
    expect(tutor.canReviewStudentLeave).toBe(true);
    expect(tutor.canViewDashboard).toBe(false);

    const staffTutor = getCaps(approvedStaff(['tutor']));
    expect(staffTutor.isTutor).toBe(true);
    expect(staffTutor.canMarkAttendance).toBe(true);

    const staff = getCaps(approvedStaff([]));
    expect(staff.isEmployee).toBe(true);
    expect(staff.isFeeStaff).toBe(true);
    expect(staff.isTutor).toBe(false);
    expect(staff.canMarkAttendance).toBe(false);

    const student = getCaps({ role: 'user', account_type: 'student', is_approved: true });
    expect(student.isEmployee).toBe(false);
    expect(student.isFeeStaff).toBe(false);

    const parent = getCaps({ role: 'user', account_type: 'parent', is_approved: true });
    expect(parent.isEmployee).toBe(false);
  });

  it('de-duplicates and merges assigned, extra, and active duty roles', () => {
    expect(staffRoles({
      assigned_tutor_role: 'warden',
      extra_roles: ['warden', 'counselor'],
    }, ['treasurer', 'counselor'])).toEqual(['warden', 'counselor', 'treasurer']);

    const tutorWithDuty = getCaps({
      role: 'user',
      account_type: 'tutor',
      is_approved: true,
      assigned_tutor_role: 'none',
      extra_roles: [],
    }, ['treasurer']);
    expect(tutorWithDuty.isFinanceStaff).toBe(true);
    expect(tutorWithDuty.isFinanceViewer).toBe(true);
  });

  it('provides role-appropriate tabs, shortcuts, and multi-hat switcher including activeDutyCodes', () => {
    const itProfile = approvedStaff(['it_officer']);
    expect(primaryDuty(itProfile)).toBe('it_officer');
    const itPortal = staffTabsFor(itProfile);
    expect(itPortal.shortcuts.map((s) => s.href)).toContain('/exams');
    expect(multiHatRoles(itProfile)).toEqual([{ key: 'it_officer', labelKey: 'role.it_officer' }]);

    const dutyProfile = approvedStaff([]);
    expect(primaryDuty(dutyProfile, ['warden'])).toBe('warden');
    expect(staffTabsFor(dutyProfile, ['warden']).shortcuts.map((s) => s.href)).toContain('/hostel');
    expect(multiHatRoles(dutyProfile, ['warden'])).toEqual([{ key: 'warden', labelKey: 'role.warden' }]);

    const plainStaff = staffTabsFor(approvedStaff([]));
    expect(plainStaff.duty).toBe('staff');
    expect(plainStaff.shortcuts.map((s) => s.href)).toContain('/receive-payment');
    expect(plainStaff.shortcuts.map((s) => s.href)).not.toContain('/tutor-lms');

    // Every staff/duty role has configured shortcuts
    for (const r of [
      'principal', 'vice_principal', 'treasurer', 'accountant', 'hr_manager',
      'admissions_officer', 'warden', 'counselor', 'exam_officer', 'it_officer',
      'librarian', 'tutor', 'staff',
    ]) {
      expect(ROLE_SHORTCUTS[r]?.length).toBeGreaterThan(0);
    }
  });

  it('filters shortcuts and tabs when feature flags disable a module', () => {
    const features = { erp_fees: false, self_service: false, erp_accounting: true };
    expect(isFeatureOn(features, 'erp_fees')).toBe(false);
    expect(isFeatureOn(features, 'erp_accounting')).toBe(true);
    expect(isFeatureOn(features, 'unknown_key')).toBe(true);

    const acc = staffTabsFor(approvedStaff(['accountant']), [], (k) => isFeatureOn(features, k));
    const hrTab = acc.tabs.find((t) => t.name === 'hr');
    expect(hrTab.hidden).toBe(true);
    const hrefs = acc.shortcuts.map((s) => s.href);
    expect(hrefs).not.toContain('/finance');
    expect(hrefs).toContain('/accounting');
  });

  it('filters announcements by account and staff audience', () => {
    const profile = { role: 'staff', account_type: 'staff', is_approved: true, extra_roles: ['hr_manager'] };
    expect(announcementVisible({ target_roles: ['staff'] }, profile)).toBe(true);
    expect(announcementVisible({ target_roles: ['hr_manager'] }, profile)).toBe(true);
    expect(announcementVisible({ target_roles: ['student'] }, profile)).toBe(false);
  });
});
