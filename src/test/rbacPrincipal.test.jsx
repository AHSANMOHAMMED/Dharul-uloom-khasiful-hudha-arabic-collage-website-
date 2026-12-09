import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let mockAuth = {};

vi.mock('../context/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

vi.mock('../lib/orgApi', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listOrgMembers: vi.fn().mockResolvedValue([
      {
        id: 'u-staff-1',
        full_name: 'Ustadh Zayd',
        email: 'zayd@college.org',
        account_type: 'staff',
        role: 'user',
        is_approved: true,
        assigned_tutor_role: 'treasurer',
        extra_roles: ['tutor', 'treasurer'],
        can_assign_tasks: true,
      },
      {
        id: 'u-parent-1',
        full_name: 'Parent Amina',
        email: 'amina@example.com',
        account_type: 'parent',
        role: 'user',
        is_approved: false,
        assigned_tutor_role: 'none',
        extra_roles: [],
        can_assign_tasks: false,
      },
    ]),
    listPrincipalAuditLogs: vi.fn().mockResolvedValue({
      rows: [
        {
          id: 1,
          table_name: 'profiles',
          record_id: 'u-staff-1',
          action: 'UPDATE',
          actor_id: 'u-principal',
          actor_role: 'principal',
          changed_fields: ['extra_roles', 'can_assign_tasks'],
          old_data: { extra_roles: ['tutor'], can_assign_tasks: false },
          new_data: { extra_roles: ['tutor', 'treasurer', 'admin'], can_assign_tasks: true },
          created_at: '2026-12-09T10:00:00Z',
        },
      ],
      hasMore: false,
    }),
  };
});

vi.mock('../lib/erp/financeApi', () => ({
  profilesMap: vi.fn().mockResolvedValue({
    'u-principal': { id: 'u-principal', full_name: 'Principal Karim' },
  }),
}));

import UserRolesPanel from '../components/admin/UserRolesPanel';
import PrincipalAuditPanel from '../components/erp/governance/PrincipalAuditPanel';
import { STAFF_ROLE_OPTIONS } from '../lib/orgApi';

describe('RBAC, Principal-only Admin role, and Audit Log', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('includes tutor, treasurer, principal, and admin in STAFF_ROLE_OPTIONS', () => {
    const vals = STAFF_ROLE_OPTIONS.map((o) => o.value);
    expect(vals).toContain('tutor');
    expect(vals).toContain('treasurer');
    expect(vals).toContain('principal');
    expect(vals).toContain('admin');
  });

  it('locks admin role badge for non-Principal Admin in UserRolesPanel', async () => {
    mockAuth = { isAdmin: true, isPrincipal: false, isSuperAdmin: false };
    render(
      <MemoryRouter>
        <UserRolesPanel />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Admin role: Principal-only/i)).toBeTruthy();
    expect(await screen.findByText('Parent Amina')).toBeTruthy();
    expect(await screen.findByText('Ustadh Zayd')).toBeTruthy();
  });

  it('unlocks admin role assignment for Principal in UserRolesPanel', async () => {
    mockAuth = { isAdmin: true, isPrincipal: true, isSuperAdmin: false };
    render(
      <MemoryRouter>
        <UserRolesPanel />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Ustadh Zayd')).toBeTruthy();
    expect(screen.queryByText(/Admin role: Principal-only/i)).toBeNull();
  });

  it('renders PrincipalAuditPanel with role and task auth audit entries', async () => {
    mockAuth = { isPrincipal: true, isAdmin: false };
    render(
      <MemoryRouter>
        <PrincipalAuditPanel />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Principal Karim')).toBeTruthy();
    expect((await screen.findAllByText(/Task Auth/i)).length).toBeGreaterThan(0);
  });
});
