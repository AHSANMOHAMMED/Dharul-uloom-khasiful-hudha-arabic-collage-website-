import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { getDefaultOrganization, updateOrganizationBranding } from '../lib/orgApi';
import { useAuth } from '../context/AuthContext';
import { useTenant } from '../context/TenantContext';
import { tx } from '../lib/tx';
import { supabase } from '../lib/supabaseClient';
import PrivacyRetentionPanel from './erp/ops/PrivacyRetentionPanel';

export default function OrgAdminPanel() {
  useTranslation(); // re-render on language change
  const { user } = useAuth();
  const { refreshTenant } = useTenant();
  const [org, setOrg] = useState(null);
  const [form, setForm] = useState({
    primaryColor: '#0B3B2E',
    tagline_en: '',
    tagline_ar: '',
    supportEmail: '',
    supportPhone: '',
  });

  useEffect(() => {
    (async () => {
      const data = await getDefaultOrganization(user?.orgId || null);
      setOrg(data);
      if (data?.branding) {
        setForm({
          primaryColor: data.branding.primaryColor || '#0B3B2E',
          tagline_en: data.branding.tagline_en || '',
          tagline_ar: data.branding.tagline_ar || '',
          supportEmail: data.branding.supportEmail || '',
          supportPhone: data.branding.supportPhone || '',
        });
      }
    })();
  }, [user?.orgId]);

  const onSave = async (e) => {
    e.preventDefault();
    if (!org?.id) return;
    try {
      const updated = await updateOrganizationBranding(org.id, form);
      setOrg(updated);
      await refreshTenant();
      toast.success(tx('تم حفظ إعدادات المؤسسة بنجاح', 'Organization branding saved'));
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (!org) {
    return <p className="text-xs text-[#4A5E56] py-8 text-center">{tx('جاري تحميل إعدادات المؤسسة…', 'Loading organization settings…')}</p>;
  }

  return (
    <div className="space-y-5">
      <div className="pb-3 border-b border-[#E8E1D0]">
        <h2 className="text-lg font-serif font-bold text-[#0B3B2E]">
          {tx('إعدادات المؤسسة والهوية البصرية', 'College Branding & Multi-Tenant Settings')}
        </h2>
        <p className="text-xs text-[#4A5E56] mt-0.5">
          {org.name_en} · {tx('المعرّف:', 'slug:')} <code className="font-mono text-[#11694A] font-bold">{org.slug}</code>
        </p>
      </div>

      <form onSubmit={onSave} className="grid md:grid-cols-2 gap-3.5 bg-[#FBF8F0] p-5 rounded-2xl border border-[#E8E1D0]">
        <input
          className="bg-white border border-[#E8E1D0] rounded-xl p-2.5 text-xs text-[#14201B] focus:outline-none"
          value={form.tagline_en}
          placeholder={tx('شعار المؤسسة (بالإنجليزية)', 'Institutional Tagline (English)')}
          onChange={(e) => setForm({ ...form, tagline_en: e.target.value })}
        />
        <input
          className="bg-white border border-[#E8E1D0] rounded-xl p-2.5 text-xs text-[#14201B] focus:outline-none"
          dir="rtl"
          value={form.tagline_ar}
          placeholder={tx('شعار المؤسسة (بالعربية)', 'Institutional Tagline (Arabic)')}
          onChange={(e) => setForm({ ...form, tagline_ar: e.target.value })}
        />
        <input
          className="bg-white border border-[#E8E1D0] rounded-xl p-2.5 text-xs text-[#14201B] focus:outline-none"
          value={form.supportEmail}
          placeholder={tx('البريد الرسمي للدعم', 'Official Support Email')}
          onChange={(e) => setForm({ ...form, supportEmail: e.target.value })}
        />
        <input
          className="bg-white border border-[#E8E1D0] rounded-xl p-2.5 text-xs text-[#14201B] focus:outline-none"
          value={form.supportPhone}
          placeholder={tx('هاتف الكلية المباشر', 'Campus Hotline Phone')}
          onChange={(e) => setForm({ ...form, supportPhone: e.target.value })}
        />
        <label className="flex items-center gap-3 text-xs font-bold text-[#4A5E56] uppercase tracking-wider md:col-span-2">
          <span>{tx('اللون الأساسي للمؤسسة:', 'Primary Institutional Color:')}</span>
          <input
            type="color"
            value={form.primaryColor}
            onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
            className="w-8 h-8 rounded border border-[#E8E1D0] cursor-pointer"
          />
          <span className="font-mono text-xs text-[#0B3B2E]">{form.primaryColor}</span>
        </label>
        <button type="submit" className="md:col-span-2 py-2.5 rounded-xl bg-[#11694A] hover:bg-[#0B3B2E] text-white font-bold text-xs transition shadow-sm">
          {tx('حفظ إعدادات الهوية', 'Save Institutional Branding')}
        </button>
      </form>

      <QuietHoursForm />
      <SmsSenderForm initial={org?.settings?.sms_sender_id || ''} />
      <PrivacyRetentionPanel />

      <p className="text-[11px] text-[#60736C]">
        {tx(
          'تعدد المستأجرين محمي عبر org_id في جداول قاعدة البيانات الأساسية وسياسات RLS في Supabase.',
          'Multi-tenant tenancy is protected via org_id on core database tables and Supabase RLS policies.',
        )}
      </p>
    </div>
  );
}

function SmsSenderForm({ initial = '' }) {
  const [sender, setSender] = useState(initial || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setSender(initial || ''); }, [initial]);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.rpc('set_org_sms_sender', { p_sender: sender.trim() || null });
      if (error) throw error;
      toast.success(tx('تم حفظ معرّف المرسل', 'SMS sender ID saved'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="bg-[#FBF8F0] p-5 rounded-2xl border border-[#E8E1D0] space-y-3">
      <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
        {tx('معرّف مرسل الرسائل (قناع المدرسة)', 'SMS sender ID (madrasa mask)')}
      </h3>
      <p className="text-xs text-[#4A5E56]">
        {tx(
          'يُعرض كمرسل الرسائل القصيرة عبر Notify.lk / Text.lk / Twilio (بحد أقصى 11 حرفًا). اتركه فارغًا لاستخدام الإعداد العام.',
          'Shown as the SMS From mask via Notify.lk / Text.lk / Twilio (max 11 chars). Leave blank to use the platform default.',
        )}
      </p>
      <div className="flex flex-wrap gap-3 items-end">
        <label className="text-xs flex-1 min-w-[12rem]">
          {tx('معرّف المرسل', 'Sender ID')}
          <input
            className="mt-1 w-full border rounded-lg p-2 font-mono uppercase"
            maxLength={11}
            value={sender}
            onChange={(e) => setSender(e.target.value.toUpperCase())}
            placeholder="KASHIFUL"
          />
        </label>
        <button type="submit" disabled={busy} className="px-3 py-2 rounded-xl bg-[#11694A] text-white text-xs font-bold disabled:opacity-50">
          {tx('حفظ', 'Save')}
        </button>
      </div>
    </form>
  );
}

function QuietHoursForm() {
  const [start, setStart] = useState(21);
  const [end, setEnd] = useState(7);
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { error } = await supabase.rpc('set_org_quiet_hours', {
        p_start_hour: Number(start),
        p_end_hour: Number(end),
        p_tz: 'Asia/Colombo',
      });
      if (error) throw error;
      toast.success(tx('تم حفظ ساعات الهدوء', 'Quiet hours saved'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="bg-[#FBF8F0] p-5 rounded-2xl border border-[#E8E1D0] space-y-3">
      <h3 className="font-serif font-bold text-[#0B3B2E] text-base">
        {tx('ساعات الهدوء للرسائل', 'Outbound quiet hours')}
      </h3>
      <p className="text-xs text-[#4A5E56]">
        {tx('لا تُرسل الرسائل غير العاجلة بين هذين الساعتين (توقيت كولومبو).',
          'Non-urgent outbound messages are held between these hours (Asia/Colombo).')}
      </p>
      <div className="flex flex-wrap gap-3 items-end">
        <label className="text-xs">
          {tx('من الساعة', 'From hour')}
          <input type="number" min="0" max="23" className="ml-2 w-16 border rounded-lg p-1.5" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="text-xs">
          {tx('إلى الساعة', 'To hour')}
          <input type="number" min="0" max="23" className="ml-2 w-16 border rounded-lg p-1.5" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <button type="submit" disabled={busy} className="px-3 py-2 rounded-xl bg-[#11694A] text-white text-xs font-bold disabled:opacity-50">
          {tx('حفظ', 'Save')}
        </button>
      </div>
    </form>
  );
}
