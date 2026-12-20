export interface OrgSenderRecord {
  id: string;
  parent_org_id?: string | null;
  settings?: {
    sms_sender_id?: unknown;
  } | null;
}

function cleanSenderId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolve each organization's SMS sender mask:
 *   1. Organization's own settings.sms_sender_id (e.g. branch-specific mask)
 *   2. Parent college's settings.sms_sender_id (for child branches when unset)
 *   3. Global defaultSender fallback (SMS_SENDER_ID env var)
 */
export function resolveSmsSenderMasks(
  orgs: OrgSenderRecord[],
  parentOrgs: OrgSenderRecord[] = [],
  defaultSender = '',
): Record<string, string> {
  const byId = new Map<string, OrgSenderRecord>();
  for (const p of parentOrgs) byId.set(p.id, p);
  for (const o of orgs) byId.set(o.id, o);

  const fallback = cleanSenderId(defaultSender);
  const masks: Record<string, string> = {};
  for (const o of orgs) {
    const own = cleanSenderId(o.settings?.sms_sender_id);
    const parent = o.parent_org_id ? cleanSenderId(byId.get(o.parent_org_id)?.settings?.sms_sender_id) : '';
    masks[o.id] = own || parent || fallback;
  }
  return masks;
}
