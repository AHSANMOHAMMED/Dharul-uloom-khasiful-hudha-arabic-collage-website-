import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { Badge, Button, Field, Input, Loading, Modal, Textarea, useLang } from '../ui';
import { formatMoney, insertRow, rpc } from '../../../lib/erp/rpc';
import { openChatConversation } from '../../../lib/chatApi';
import { sendFeeReminder } from '../../../lib/erp/opsApi';
import { createOrgUserAccount } from '../../../lib/orgApi';

export default function ParentArrearsRemindModal({ student, onClose, onDone }) {
  const { t } = useLang();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [parents, setParents] = useState([]);
  const [guardian, setGuardian] = useState(null);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    password: '',
  });

  const studentId = student?.student_id || student?.id;
  const studentName = student?.full_name || student?.name || t('Student', 'الطالب');
  const balance = Number(student?.balance ?? student?.arrears ?? 0);
  const openMonths = Number(student?.open_invoices ?? student?.open_months ?? 0);

  const [message, setMessage] = useState(() =>
    t(
      `Assalamu Alaikum. Fee reminder for ${studentName}${student?.index_number ? ` (${student.index_number})` : ''}: Outstanding balance ${formatMoney(balance)}${openMonths > 0 ? ` across ${openMonths} month(s)` : ''}. Please settle at your earliest convenience.`,
      `السلام عليكم. تذكير بالرسوم للطالب ${studentName}${student?.index_number ? ` (${student.index_number})` : ''}: الرصيد المستحق ${formatMoney(balance)}${openMonths > 0 ? ` عن ${openMonths} شهر/أشهر` : ''}. يرجى السداد في أقرب وقت.`,
    ),
  );

  const loadLinks = async () => {
    if (!studentId) return;
    setLoading(true);
    try {
      const res = await rpc('get_student_linked_parents', { p_student_id: studentId });
      const list = Array.isArray(res?.parents) ? res.parents : [];
      const g = res?.guardian || null;
      setParents(list);
      setGuardian(g);
      if (g) {
        setInviteForm((prev) => ({
          ...prev,
          full_name: prev.full_name || g.guardian_name || '',
          email: prev.email || g.guardian_email || '',
          phone: prev.phone || g.guardian_phone || '',
        }));
      }
    } catch (err) {
      toast.error(err?.message || t('Could not load linked parents', 'تعذر تحميل أولياء الأمور المرتبطين'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLinks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  if (!student) return null;

  const openParentChat = async (parentId) => {
    setBusy(true);
    try {
      const convId = await openChatConversation(parentId);
      onClose?.();
      navigate(`/messages?conversation=${encodeURIComponent(convId)}&draft=${encodeURIComponent(message)}`);
    } catch (err) {
      toast.error(err?.message || t('Could not open parent message portal', 'تعذر فتح بوابة رسائل ولي الأمر'));
    } finally {
      setBusy(false);
    }
  };

  const sendNoSmsReminder = async () => {
    setBusy(true);
    try {
      const res = await rpc('send_fee_reminder_no_sms', {
        p_student: studentId,
        p_note: message.trim() || null,
      });
      toast.success(
        t(
          `In-app reminder sent without SMS (${res?.in_app_parents_notified || 0} parent(s) + student notified).`,
          `تم إرسال تذكير داخل التطبيق بدون رسالة نصية (إشعار ${res?.in_app_parents_notified || 0} ولي أمر + الطالب).`,
        ),
      );
      onDone?.();
      onClose?.();
    } catch (err) {
      toast.error(err?.message || t('Could not send in-app reminder', 'تعذر إرسال التذكير'));
    } finally {
      setBusy(false);
    }
  };

  const sendSms = async () => {
    setBusy(true);
    try {
      await sendFeeReminder(studentId, message.trim() || null);
      toast.success(t('SMS fee reminder queued.', 'تمت جدولة تذكير الرسالة النصية.'));
      onDone?.();
      onClose?.();
    } catch (err) {
      toast.error(err?.message || t('Could not send SMS reminder', 'تعذر إرسال الرسالة النصية'));
    } finally {
      setBusy(false);
    }
  };

  const inviteAndLinkParent = async (e) => {
    e.preventDefault();
    if (!inviteForm.full_name.trim() || !inviteForm.email.trim() || !inviteForm.password) {
      toast.error(t('Full name, email, and password are required.', 'الاسم والبريد الإلكتروني وكلمة المرور مطلوبة.'));
      return;
    }
    setBusy(true);
    try {
      const created = await createOrgUserAccount({
        fullName: inviteForm.full_name.trim(),
        email: inviteForm.email.trim(),
        password: inviteForm.password,
        phone: inviteForm.phone.trim() || null,
        accountType: 'parent',
        approve: true,
      });
      if (created?.user_id) {
        await insertRow('parent_children', {
          parent_id: created.user_id,
          child_id: studentId,
          relationship: guardian?.guardian_relationship || 'parent',
          status: 'verified',
        });
      }
      toast.success(t('Parent account created & linked to student.', 'تم إنشاء حساب ولي الأمر وربطه بالطالب.'));
      setShowInvite(false);
      await loadLinks();
      onDone?.();
    } catch (err) {
      toast.error(err?.message || t('Could not create/link parent account', 'تعذر إنشاء/ربط حساب ولي الأمر'));
    } finally {
      setBusy(false);
    }
  };

  const whatsappPhone = String(parents[0]?.phone || guardian?.guardian_phone || '').replace(/[^\d]/g, '');
  const whatsappHref = whatsappPhone
    ? `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;

  return (
    <Modal open onClose={onClose} title={t('Remind Parent / Guardian', 'تذكير ولي الأمر')}>
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 text-xs space-y-1">
          <div className="font-semibold text-sm text-slate-900 dark:text-white">{studentName}</div>
          <div className="text-slate-600 dark:text-slate-300">
            {t('Outstanding balance', 'الرصيد المستحق')}: <strong>{formatMoney(balance)}</strong>
            {openMonths > 0 ? ` · ${openMonths} ${t('month(s)', 'أشهر')}` : ''}
          </div>
        </div>

        {loading ? (
          <Loading />
        ) : (
          <>
            {parents.length > 0 ? (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t('Linked parent account(s)', 'حسابات أولياء الأمور المرتبطة')}
                </div>
                {parents.map((p) => (
                  <div
                    key={p.parent_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3"
                  >
                    <div className="text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">{p.full_name || p.email}</div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {p.email || '—'} {p.phone ? `· ${p.phone}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={p.is_approved ? 'green' : 'amber'}>
                        {p.is_approved ? t('Verified', 'معتمد') : t('Pending', 'معلق')}
                      </Badge>
                      <Button size="sm" disabled={busy || !p.is_approved} onClick={() => openParentChat(p.parent_id)}>
                        {t('Open Parent Message Portal', 'فتح رسائل ولي الأمر')}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-2">
                <div className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  {t('No parent portal account linked to this student yet.', 'لا يوجد حساب ولي أمر مرتبط بهذا الطالب بعد.')}
                </div>
                {guardian?.guardian_name && (
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    {t('Guardian on file', 'ولي الأمر المسجل')}: {guardian.guardian_name}
                    {guardian.guardian_phone ? ` · ${guardian.guardian_phone}` : ''}
                    {guardian.guardian_email ? ` · ${guardian.guardian_email}` : ''}
                  </div>
                )}
                {!showInvite && (
                  <Button size="sm" variant="secondary" onClick={() => setShowInvite(true)}>
                    {t('Invite & Link Parent Account', 'دعوة وربط حساب ولي أمر')}
                  </Button>
                )}
              </div>
            )}

            {showInvite && (
              <form onSubmit={inviteAndLinkParent} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-3">
                <div className="text-xs font-semibold text-slate-800 dark:text-white">
                  {t('Create & Link Parent Account', 'إنشاء وربط حساب ولي الأمر')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Field label={t('Parent full name', 'اسم ولي الأمر')}>
                    <Input value={inviteForm.full_name} onChange={(e) => setInviteForm((f) => ({ ...f, full_name: e.target.value }))} required />
                  </Field>
                  <Field label={t('Parent e-mail / username', 'البريد / اسم المستخدم')}>
                    <Input type="email" value={inviteForm.email} onChange={(e) => setInviteForm((f) => ({ ...f, email: e.target.value }))} required />
                  </Field>
                  <Field label={t('Phone', 'الهاتف')}>
                    <Input value={inviteForm.phone} onChange={(e) => setInviteForm((f) => ({ ...f, phone: e.target.value }))} />
                  </Field>
                  <Field label={t('Temporary password', 'كلمة المرور المؤقتة')}>
                    <Input type="password" value={inviteForm.password} onChange={(e) => setInviteForm((f) => ({ ...f, password: e.target.value }))} required minLength={8} />
                  </Field>
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setShowInvite(false)}>
                    {t('Cancel', 'إلغاء')}
                  </Button>
                  <Button type="submit" size="sm" disabled={busy}>
                    {t('Create & Link Parent', 'إنشاء وربط')}
                  </Button>
                </div>
              </form>
            )}

            <Field label={t('Reminder message', 'نص التذكير')}>
              <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={sendNoSmsReminder}>
                {t('Remind In-App (No SMS)', 'تذكير بالتطبيق (بدون SMS)')}
              </Button>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center rounded-lg border border-emerald-600 bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                {t('WhatsApp (No SMS)', 'واتساب (بدون SMS)')}
              </a>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={sendSms}>
                {t('Send Paid SMS', 'إرسال SMS')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
