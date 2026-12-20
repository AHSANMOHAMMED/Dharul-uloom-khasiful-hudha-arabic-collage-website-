import { describe, expect, it, vi, beforeEach } from 'vitest';

const rpcMock = vi.fn();

vi.mock('../lib/supabaseClient', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: (...args) => rpcMock(...args),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
        order: async () => ({ data: [], error: null }),
      }),
    }),
  },
}));

describe('college branch & student admin APIs', () => {
  beforeEach(() => {
    rpcMock.mockReset();
  });

  it('lists branches for the active college', async () => {
    const rows = [
      { org_id: 'c1', parent_org_id: null, name_en: 'Main College', code: 'MAIN', is_acting: false },
      { org_id: 'b1', parent_org_id: 'c1', name_en: 'Kandy Branch', code: 'KND', is_acting: true },
    ];
    rpcMock.mockResolvedValueOnce({ data: rows, error: null });
    const { listCollegeBranches } = await import('../lib/orgApi');
    const res = await listCollegeBranches();
    expect(rpcMock).toHaveBeenCalledWith('college_list_branches', { p_college: null });
    expect(res).toEqual(rows);
  });

  it('creates a branch under the caller college with normalised parameters', async () => {
    rpcMock.mockResolvedValueOnce({
      data: { org_id: 'b2', parent_org_id: 'c1', code: 'GLL', name_en: 'Galle Branch' },
      error: null,
    });
    const { createCollegeBranch } = await import('../lib/orgApi');
    const res = await createCollegeBranch({
      nameEn: '  Galle Branch ',
      nameAr: 'فرع غالي',
      code: 'gll',
      adminEmail: 'Admin@Galle.LK ',
      maxStudents: 250,
    });
    expect(rpcMock).toHaveBeenCalledWith('college_create_branch', {
      p_name_en: 'Galle Branch',
      p_name_ar: 'فرع غالي',
      p_code: 'GLL',
      p_admin_email: 'admin@galle.lk',
      p_max_students: 250,
      p_parent: null,
    });
    expect(res.org_id).toBe('b2');
  });

  it('updates branch status and capacity via college_update_branch', async () => {
    rpcMock.mockResolvedValueOnce({
      data: { org_id: 'b1', status: 'suspended', max_students: 300 },
      error: null,
    });
    const { updateCollegeBranch } = await import('../lib/orgApi');
    const res = await updateCollegeBranch('b1', {
      nameEn: 'Kandy North',
      status: 'suspended',
      maxStudents: 300,
    });
    expect(rpcMock).toHaveBeenCalledWith('college_update_branch', {
      p_branch_id: 'b1',
      p_name_en: 'Kandy North',
      p_name_ar: null,
      p_status: 'suspended',
      p_max_students: 300,
    });
    expect(res.status).toBe('suspended');
  });
});
