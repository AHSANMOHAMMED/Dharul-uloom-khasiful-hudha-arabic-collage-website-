import { describe, expect, it } from 'vitest'
import { flattenOrgHierarchy, orgIdOf, orgMapById, resolveBranchScope, splitOrgHierarchy } from '../lib/orgHierarchy'

const college = { org_id: 'c1', name_en: 'Main College', slug: 'main' }
const branchB = { org_id: 'b2', name_en: 'B Branch', slug: 'main-b', parent_org_id: 'c1', parent_name: 'Main College' }
const branchA = { org_id: 'b1', name_en: 'A Branch', slug: 'main-a', parent_org_id: 'c1', parent_name: 'Main College' }
const secondCollege = { org_id: 'c2', name_en: 'Second College', slug: 'second' }

describe('orgHierarchy', () => {
  it('normalises platform and table row ids', () => {
    expect(orgIdOf({ org_id: 'x' })).toBe('x')
    expect(orgIdOf({ id: 'y' })).toBe('y')
    expect(orgIdOf(null)).toBe('')
  })

  it('groups branches under their college, sorted by name', () => {
    const { groups, orphans } = splitOrgHierarchy([branchB, secondCollege, branchA, college])
    expect(groups.map(({ college: c }) => c.org_id)).toEqual(['c1', 'c2'])
    expect(groups[0].branches.map((b) => b.org_id)).toEqual(['b1', 'b2'])
    expect(groups[1].branches).toEqual([])
    expect(orphans).toEqual([])
  })

  it('keeps a branch whose parent is missing visible', () => {
    const orphan = { org_id: 'o1', name_en: 'Orphan', parent_org_id: 'missing' }
    const { orphans } = splitOrgHierarchy([college, orphan])
    expect(orphans).toEqual([orphan])
  })

  it('flattens colleges before their branches and carries the parent name', () => {
    const flat = flattenOrgHierarchy([branchA, college, branchB, secondCollege])
    expect(flat.map((o) => o.org_id)).toEqual(['c1', 'b1', 'b2', 'c2'])
    expect(flat[1].is_branch).toBe(true)
    expect(flat[1].parent_name).toBe('Main College')
    expect(flat[0].is_branch).toBe(false)
  })

  it('builds a lookup map by id', () => {
    const map = orgMapById([college, branchA, { id: 't1', name_en: 'Table row' }])
    expect(map.get('c1')).toBe(college)
    expect(map.get('b1')).toBe(branchA)
    expect(map.get('t1').name_en).toBe('Table row')
  })

  it('resolves branch vs college-wide scope for multi-branch administration', () => {
    const all = [college, branchA, branchB, secondCollege]
    const collegeScope = resolveBranchScope(all, 'c1')
    expect(collegeScope.isBranchScoped).toBe(false)
    expect(collegeScope.parentCollege).toBe(college)
    expect(collegeScope.branches.map((b) => b.org_id)).toEqual(['b1', 'b2'])

    const branchScope = resolveBranchScope(all, 'b2')
    expect(branchScope.isBranchScoped).toBe(true)
    expect(branchScope.activeOrg).toBe(branchB)
    expect(branchScope.parentCollege).toBe(college)
    expect(branchScope.branches.map((b) => b.org_id)).toEqual(['b1', 'b2'])

    const missing = resolveBranchScope(all, 'unknown')
    expect(missing.activeOrg).toBeNull()
    expect(missing.isBranchScoped).toBe(false)
  })
})
