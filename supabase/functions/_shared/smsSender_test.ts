import { assertEquals } from 'jsr:@std/assert@1';
import { resolveSmsSenderMasks } from './smsSender.ts';

Deno.test('branch uses its own sms_sender_id when configured', () => {
  const masks = resolveSmsSenderMasks(
    [
      { id: 'main', parent_org_id: null, settings: { sms_sender_id: 'DUKHBOYS' } },
      { id: 'ladies', parent_org_id: 'main', settings: { sms_sender_id: 'DUKHLADIES' } },
    ],
    [],
    'GLOBALMASK',
  );
  assertEquals(masks.main, 'DUKHBOYS');
  assertEquals(masks.ladies, 'DUKHLADIES');
});

Deno.test('branch falls back to parent sms_sender_id when its own is unset or blank', () => {
  const masks = resolveSmsSenderMasks(
    [
      { id: 'ladies', parent_org_id: 'main', settings: {} },
      { id: 'hifz', parent_org_id: 'main', settings: { sms_sender_id: '   ' } },
    ],
    [{ id: 'main', parent_org_id: null, settings: { sms_sender_id: 'DUKHMAIN' } }],
    'GLOBALMASK',
  );
  assertEquals(masks.ladies, 'DUKHMAIN');
  assertEquals(masks.hifz, 'DUKHMAIN');
});

Deno.test('falls back to global SMS_SENDER_ID when both branch and parent are unset', () => {
  const masks = resolveSmsSenderMasks(
    [{ id: 'ladies', parent_org_id: 'main', settings: {} }],
    [{ id: 'main', parent_org_id: null, settings: {} }],
    'GLOBALMASK',
  );
  assertEquals(masks.ladies, 'GLOBALMASK');
});
