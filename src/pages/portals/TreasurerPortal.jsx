import { lazy } from 'react';
import RolePortalShell from '../../components/portals/RolePortalShell';
import { ROLE_BADGE } from '../../lib/roleTheme';

const ErpDashboard = lazy(() => import('../../components/erp/campus/ErpDashboard'));
const FinanceTodayPanel = lazy(() => import('../../components/erp/ops/FinanceTodayPanel'));
const TreasurerShiftPanel = lazy(() => import('../../components/erp/finance/TreasurerShiftPanel'));
const FeeManagement = lazy(() => import('../../components/erp/finance/FeeManagement'));
const AccountingPanel = lazy(() => import('../../components/erp/finance/AccountingPanel'));
const ChequesPanel = lazy(() => import('../../components/erp/finance/ChequesPanel'));
const DonationsPanel = lazy(() => import('../../components/erp/finance/DonationsPanel'));
const ExpensesPanel = lazy(() => import('../../components/erp/finance/ExpensesPanel'));
const FinanceHubPanel = lazy(() => import('../../components/erp/finance/FinanceHubPanel'));
const BankReconPanel = lazy(() => import('../../components/erp/finance/BankReconPanel'));
const PayrollPanel = lazy(() => import('../../components/erp/finance/PayrollPanel'));
const PettyCashPanel = lazy(() => import('../../components/erp/governance/PettyCashPanel'));
const MessInventoryPanel = lazy(() => import('../../components/erp/campus/MessInventoryPanel'));
const ReportsPanel = lazy(() => import('../../components/erp/ops/ReportsPanel'));
const AnalyticsPanel = lazy(() => import('../../components/erp/ops/AnalyticsPanel'));
const AuditLogPanel = lazy(() => import('../../components/erp/finance/AuditLogPanel'));
const StudentsPanel = lazy(() => import('../../components/erp/campus/StudentsPanel'));
const StaffHrPanel = lazy(() => import('../../components/erp/campus/StaffHrPanel'));
const TaskBoard = lazy(() => import('../../components/erp/governance/TaskBoard'));
const MySelfServicePanel = lazy(() => import('../../components/erp/campus/MySelfServicePanel'));
const DocumentsPanel = lazy(() => import('../../components/erp/docs/DocumentsPanel'));
const DutiesPanel = lazy(() => import('../../components/erp/governance/DutiesPanel'));

export default function TreasurerPortal() {
  const tabs = [
    { id: 'today', label_en: 'Today & Reminders', label_ar: 'اليوم والتذكيرات', icon: 'today', group: 'Daily Desk', group_ar: 'المكتب اليومي', embed: FinanceTodayPanel },
    { id: 'shift', label_en: 'Shift Open & Close', label_ar: 'فتح وإغلاق الوردية', icon: 'lock_clock', group: 'Daily Desk', group_ar: 'المكتب اليومي', embed: TreasurerShiftPanel },
    { id: 'overview', label_en: 'Finance Overview', label_ar: 'نظرة مالية عامة', icon: 'dashboard', group: 'Daily Desk', group_ar: 'المكتب اليومي', embed: ErpDashboard },
    { id: 'fees', label_en: 'Student Fees & Receipts', label_ar: 'رسوم الطلاب والإيصالات', icon: 'payments', group: 'Fees & Billing', group_ar: 'الرسوم والفوترة', embed: FeeManagement, embedProps: { embedded: true } },
    { id: 'students', label_en: 'Students & Arrears', label_ar: 'الطلاب والمتأخرات', icon: 'groups', group: 'Fees & Billing', group_ar: 'الرسوم والفوترة', embed: StudentsPanel },
    { id: 'staff', label_en: 'Staff & Advances', label_ar: 'الموظفون والسلف', icon: 'badge', group: 'Fees & Billing', group_ar: 'الرسوم والفوترة', embed: StaffHrPanel },
    { id: 'financehub', label_en: 'Invoices, Quotes & Hub', label_ar: 'الفواتير وعروض الأسعار', icon: 'hub', group: 'Fees & Billing', group_ar: 'الرسوم والفوترة', embed: FinanceHubPanel },
    { id: 'bankrecon', label_en: 'Bank Reconciliation', label_ar: 'المطابقة البنكية', icon: 'account_balance', group: 'Fees & Billing', group_ar: 'الرسوم والفوترة', embed: BankReconPanel },
    { id: 'accounting', label_en: 'Accounting & Ledger', label_ar: 'المحاسبة ودفتر الأستاذ', icon: 'menu_book', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: AccountingPanel },
    { id: 'cheques', label_en: 'Cheques Register', label_ar: 'سجل الشيكات', icon: 'receipt_long', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: ChequesPanel },
    { id: 'donations', label_en: 'Donations & Sadaqah', label_ar: 'التبرعات والصدقات', icon: 'volunteer_activism', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: DonationsPanel },
    { id: 'expenses', label_en: 'Expenses & Vouchers', label_ar: 'المصروفات والسندات', icon: 'money_off', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: ExpensesPanel },
    { id: 'pettycash', label_en: 'Petty Cash', label_ar: 'النثرية', icon: 'account_balance_wallet', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: PettyCashPanel },
    { id: 'inventory', label_en: 'Meals & Store', label_ar: 'الوجبات والمخزن', icon: 'inventory_2', group: 'Treasury & Ledger', group_ar: 'الخزينة والمحاسبة', embed: MessInventoryPanel },
    { id: 'payroll', label_en: 'Payroll & Payslips', label_ar: 'الرواتب والقسائم', icon: 'payments', group: 'Staff Payroll', group_ar: 'رواتب الموظفين', embed: PayrollPanel },
    { id: 'reports', label_en: 'Finance Reports', label_ar: 'التقارير المالية', icon: 'summarize', group: 'Reports & Audit', group_ar: 'التقارير والتدقيق', embed: ReportsPanel },
    { id: 'analytics', label_en: 'Finance Analytics', label_ar: 'التحليلات المالية', icon: 'analytics', group: 'Reports & Audit', group_ar: 'التقارير والتدقيق', embed: AnalyticsPanel },
    { id: 'audit', label_en: 'Audit Log', label_ar: 'سجل التدقيق', icon: 'policy', group: 'Reports & Audit', group_ar: 'التقارير والتدقيق', embed: AuditLogPanel },
    { id: 'tasks', label_en: 'Task Board', label_ar: 'لوحة المهام', icon: 'view_kanban', group: 'College ERP', group_ar: 'إدارة الكلية', embed: TaskBoard },
    { id: 'self', label_en: 'My Workspace', label_ar: 'مساحتي', icon: 'badge', group: 'College ERP', group_ar: 'إدارة الكلية', embed: MySelfServicePanel },
    { id: 'documents', label_en: 'Documents', label_ar: 'المستندات', icon: 'description', group: 'College ERP', group_ar: 'إدارة الكلية', embed: DocumentsPanel },
    { id: 'duties', label_en: 'Duties', label_ar: 'المسؤوليات', icon: 'assignment_ind', group: 'College ERP', group_ar: 'إدارة الكلية', embed: DutiesPanel },
  ];

  return (
    <RolePortalShell
      title_en="Treasurer Portal"
      title_ar="بوابة أمين الصندوق"
      roleBadge={{
        text_en: 'Treasurer',
        text_ar: 'أمين الصندوق',
        color: ROLE_BADGE.brass,
      }}
      tabs={tabs}
      defaultTab="today"
      bannerProps={{
        portal_en: 'Treasury',
        portal_ar: 'الخزينة',
        hint_en: 'Collect fees, post journals, and review cash movement from one desk.',
        hint_ar: 'تحصيل الرسوم وترحيل القيود ومتابعة الحركة النقدية من مكتب واحد.',
        accent: 'gold',
      }}
    />
  );
}
