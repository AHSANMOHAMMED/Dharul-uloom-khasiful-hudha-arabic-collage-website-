/**
 * Helpers for the college → branch hierarchy.
 *
 * Platform RPCs return `org_id`; direct `organizations` rows use `id`, so the
 * helpers accept either shape. A top-level institution has no `parent_org_id`;
 * a branch points at its college.
 */

export const orgIdOf = (org) => org?.org_id || org?.id || '';

const nameOf = (org) => String(org?.name_en || org?.slug || '');

/** Split flat organization rows into colleges with their branches. */
export function splitOrgHierarchy(organizations = []) {
  const orgs = organizations.filter(Boolean);
  const colleges = orgs
    .filter((o) => !o.parent_org_id)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));

  const groups = colleges.map((college) => ({
    college,
    branches: orgs
      .filter((o) => o.parent_org_id && o.parent_org_id === orgIdOf(college))
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b))),
  }));

  const known = new Set(groups.flatMap(({ college, branches }) => [
    orgIdOf(college),
    ...branches.map(orgIdOf),
  ]));
  const orphans = orgs.filter((o) => o.parent_org_id && !known.has(orgIdOf(o)));

  return { groups, orphans };
}

/** Colleges first, each followed by its branches. */
export function flattenOrgHierarchy(organizations = []) {
  const { groups, orphans } = splitOrgHierarchy(organizations);
  return [
    ...groups.flatMap(({ college, branches }) => [
      { ...college, is_branch: false },
      ...branches.map((branch) => ({
        ...branch,
        is_branch: true,
        parent_name: branch.parent_name || college.name_en,
      })),
    ]),
    ...orphans.map((branch) => ({ ...branch, is_branch: true })),
  ];
}

/** Quick lookup by organization id. */
export function orgMapById(organizations = []) {
  const map = new Map();
  for (const org of organizations) {
    const id = orgIdOf(org);
    if (id) map.set(id, org);
  }
  return map;
}
