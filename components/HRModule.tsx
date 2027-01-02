
import React, { useState, useEffect, useMemo } from 'react';
import { printDocument } from '../lib/pdfShareService';
import { Users, DollarSign, Wrench, Plus, Search, Edit, Trash2, Save, UserPlus, CheckCircle2, XCircle, Printer, Calendar, Award, Check, FileSpreadsheet, X, ArrowLeft } from 'lucide-react';
import { ShareButton } from './ShareButton';
import { roundMoney } from '../lib/money.mjs';
import {
    voucherFontStyle, voucherInputClass, voucherLabelClass, voucherSectionClass,
    voucherSectionTitleClass, voucherBtnClass, voucherBtnPrimaryClass, voucherBtnNavyClass,
    voucherIconBtnClass, voucherThClass, voucherTdClass, VoucherStats,
} from './VoucherPrint.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { getPaidPayrollAmount } from '../lib/hrIntegration';
import {
    endOfServiceAmount, normalizeEmployeeStatus, payrollProration, riyadhDateString,
} from '../lib/projectFinance.mjs';
import { Employee, Commission, EmployeeRole, EmployeeStatus, PayrollRecord, EmployeePayment, EmployeeLoan, AttendanceRecord, LeaveRequest } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useHR } from '../contexts/HRContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { useManager } from '../contexts/ManagerContext.tsx';
import {
    commissionBasis, commissionEligible, commissionRecordBasis, gosiAmounts,
    overtimeDerivedRate, employeeAlerts, accruedLeaveEntitlement,
    normalizeSaudiPhone, isValidSaudiPhone, normalizeIban, isValidSaudiIban,
    HR_DEFAULT_RULES,
} from '../lib/governance.mjs';
import { supabase } from '../lib/supabase';
import { findLinkedContract, linkedContractClaims } from '../lib/contracts.mjs';
import { useApprovalGate } from '../lib/useApprovalGate.ts';
import { useConfirm } from './AppFeedback.tsx';

const ROLES: Record<EmployeeRole, string> = {
    sales: 'مبيعات وتسويق',
    technician: 'فني تركيب وصيانة',
    admin: 'شؤون إدارية',
    manager: 'الإدارة العليا'
};

const STATUSES: Record<EmployeeStatus, { label: string, color: string }> = {
    active: { label: 'على رأس العمل', color: 'bg-green-100 text-green-800' },
    vacation: { label: 'إجازة', color: 'bg-amber-100 text-amber-800' },
    terminated: { label: 'منتهي خدماته', color: 'bg-red-100 text-red-800' }
};

const normalizeEmployeeSearch = (value: string) => value.normalize('NFKC').toLowerCase()
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\s()+-]/g, '');

const money = (value: number) => `${(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
const moneyPlain = (value: number) => (value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const maskId = (value?: string) => {
    const clean = (value || '').replace(/\s/g, '');
    return clean ? `••••${clean.slice(-4)}` : '—';
};
type HRTab = 'employees' | 'commissions' | 'payrolls' | 'loans' | 'attendance' | 'leaves';
const HR_TABS: Array<{ id: HRTab; label: string }> = [
    { id: 'employees', label: 'الموظفون' },
    { id: 'payrolls', label: 'الرواتب' },
    { id: 'loans', label: 'السلف' },
    { id: 'attendance', label: 'الحضور' },
    { id: 'leaves', label: 'الإجازات' },
    { id: 'commissions', label: 'العمولات' },
];

type PayrollPaymentMethod = EmployeePayment['paymentMethod'];

const getPayrollRemaining = (record: PayrollRecord) => roundMoney(record.netSalary - getPaidPayrollAmount(record));

const makePayrollId = (prefix: string) => prefix + Array.from(
    crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')
).join('');

const calculateLoanInstallment = (amount: number, installments: number) => Math.ceil(Math.round(amount * 100) / installments) / 100;

const TERMINATION_REASONS: Record<string, string> = {
    employer: 'إنهاء من صاحب العمل / انتهاء العقد',
    resignation: 'استقالة',
    article80: 'فصل بموجب المادة 80',
    retirement: 'تقاعد / وفاة / عجز',
};
const calculateEOS = (employee: Employee, totalSalary: number) => endOfServiceAmount({
    joinDate: employee.joinDate,
    // Terminated employees stop accruing at termination, not today.
    endDate: normalizeEmployeeStatus(employee.status) === 'terminated'
        ? ((employee as any).terminationDate || riyadhDateString()) : riyadhDateString(),
    salary: totalSalary,
    reason: (employee as any).terminationReason || 'employer',
});

/* Print anchor: when a payroll/payslip/statement/commission sheet is open,
   hide everything that is not its ancestor so the sheet starts on page 1
   (the fixed overlay would otherwise repeat/clip and the list behind it
   would emit blank pages). Mirrors the shared jf-customer-statement rule. */
const hrPrintAnchor = (
    <style>{`@media print{
      body:has(.jf-hr-print) #root *:not(:has(.jf-hr-print)):not(.jf-hr-print):not(.jf-hr-print *){display:none!important}
      .jf-hr-print th{white-space:normal!important}
      .jf-hr-print td{overflow-wrap:anywhere}
      body #root .jf-hr-print table{font-size:9.5px!important}
      body #root .jf-hr-print th,body #root .jf-hr-print td{padding-inline:2px!important}
    }`}</style>
);

export const HRModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { hasPermission, currentUser, users } = useAuth();
    const { config } = useData();
    // Accountant sees and enters HR data; approval/payment stay manager-only.
    const canManageHR = currentUser?.role === 'admin' || currentUser?.role === 'manager';
    const canEnterHR = canManageHR || currentUser?.role === 'accountant';
    const { contracts, claims, projects } = useProject();
    const { checkApproval, recordApproval } = useApprovalGate();
    const { bankAccounts: ledgerAccounts } = useManager();
    const {
        hrEmployees: rawEmployees,
        hrCommissions: rawCommissions,
        hrPayrolls: rawPayrolls,
        hrEmployeePayments: employeePayments,
        hrLoans: rawLoans,
        hrAttendance: rawAttendance,
        hrLeaves: rawLeaves,
        setHrCommissions, setHrAttendance, syncStatus: hrSyncStatus,
        saveHRRecord, approveHRPayrollBatch, recordHRPayrollPayment, resolveHRLeave, getHRPayrollRules, savePendingHRPayroll, decideHRPayroll
    } = useHR();
    // Soft-deleted HR records stay in the database with an audit trail.
    const notDeleted = (row: any) => !row?.deletedAt;
    const employees = rawEmployees.filter(notDeleted);
    const commissions = rawCommissions.filter(notDeleted);
    const payrolls = rawPayrolls.filter(notDeleted);
    const loans = rawLoans.filter(notDeleted);
    const attendance = rawAttendance.filter(notDeleted);
    const leaves = rawLeaves.filter(notDeleted);

    const [activeTab, setActiveTab] = useState<HRTab>('employees');
    const [showMoreTabs, setShowMoreTabs] = useState(false);
    const [printPayroll, setPrintPayroll] = useState<{ kind: 'register' | 'payslip'; records: PayrollRecord[] } | null>(null);
    const [printCommission, setPrintCommission] = useState<Commission | null>(null);

    // Search & Filter
    const [searchTerm, setSearchTerm] = useState('');
    const [listPage, setListPage] = useState(1);
    const [roleFilter, setRoleFilter] = useState<EmployeeRole | 'all'>('all');
    const [statusFilter, setStatusFilter] = useState<EmployeeStatus | 'all'>('all');
    const [commSearch, setCommSearch] = useState('');
    const [commStatus, setCommStatus] = useState<'all' | 'pending' | 'approved' | 'paid'>('all');
    const [loanSearch, setLoanSearch] = useState('');
    const [loanStatus, setLoanStatus] = useState<'all' | 'active' | 'paid'>('all');
    const [attSearch, setAttSearch] = useState('');
    const [attMonth, setAttMonth] = useState('');
    const [leaveSearch, setLeaveSearch] = useState('');
    const [leaveStatus, setLeaveStatus] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');

    const searchQuery = normalizeEmployeeSearch(searchTerm);
    const visibleEmployees = employees.filter(employee =>
        (roleFilter === 'all' || employee.role === roleFilter) &&
        (statusFilter === 'all' || normalizeEmployeeStatus(employee.status) === statusFilter) &&
        [employee.name, employee.phone, employee.nationalId].some(value =>
            normalizeEmployeeSearch(value ?? '').includes(searchQuery)
        )
    );

    const employeeName = (id: string) => employees.find(e => e.id === id)?.name || 'غير معروف';
    const filteredCommissions = commissions.filter(c =>
        (commStatus === 'all' || c.status === commStatus) &&
        (!commSearch || c.employeeName.includes(commSearch) || (c.contractNumber || '').includes(commSearch)));
    const filteredLoans = loans.filter(l =>
        (loanStatus === 'all' || l.status === loanStatus) &&
        (!loanSearch || employeeName(l.employeeId).includes(loanSearch)));
    const filteredAttendance = attendance.filter(a =>
        (!attMonth || a.month === attMonth) &&
        (!attSearch || employeeName(a.employeeId).includes(attSearch)));
    const filteredLeaves = leaves.filter(l =>
        (leaveStatus === 'all' || l.status === leaveStatus) &&
        (!leaveSearch || employeeName(l.employeeId).includes(leaveSearch)));

    // Forms
    const [showEmployeeForm, setShowEmployeeForm] = useState(false);
    const [currentEmployee, setCurrentEmployee] = useState<Partial<Employee>>({ role: 'technician', custodyItems: [], status: 'active' });

    const [showCommissionForm, setShowCommissionForm] = useState(false);
    const [currentCommission, setCurrentCommission] = useState<Partial<Commission>>({ status: 'pending', date: riyadhDateString() });

    const [showLoanForm, setShowLoanForm] = useState(false);
    const [currentLoan, setCurrentLoan] = useState<Partial<EmployeeLoan>>({ status: 'active', startDate: riyadhDateString().slice(0, 7) });

    const [showAttendanceForm, setShowAttendanceForm] = useState(false);
    const [currentAttendance, setCurrentAttendance] = useState<Partial<AttendanceRecord>>({ month: riyadhDateString().slice(0, 7), absenceDays: 0, delayHours: 0 });

    const [showLeaveForm, setShowLeaveForm] = useState(false);
    const [currentLeave, setCurrentLeave] = useState<Partial<LeaveRequest>>({ status: 'pending', type: 'annual' });

    // Payroll State
    const [payrollMonth, setPayrollMonth] = useState(riyadhDateString().slice(0, 7)); // YYYY-MM
    const [generatedPayrolls, setGeneratedPayrolls] = useState<PayrollRecord[]>([]);
    const [selectedEmployeeForPayroll, setSelectedEmployeeForPayroll] = useState<string>('all');
    const [applyGosiDeduction, setApplyGosiDeduction] = useState(true);
    const [gosiOverrideReason, setGosiOverrideReason] = useState('');
    const [payrollRulesForm, setPayrollRulesForm] = useState<any>(null);

    const [generatingPayroll, setGeneratingPayroll] = useState(false);
    const [approvingPayroll, setApprovingPayroll] = useState(false);
    const [firstPayments, setFirstPayments] = useState<Record<string, { amount?: string; method?: PayrollPaymentMethod }>>({});
    const [paymentDraft, setPaymentDraft] = useState<{ payrollId: string; paymentId: string; amount: string; method: PayrollPaymentMethod; bankAccountId: string } | null>(null);
    const [payrollBankAccountId, setPayrollBankAccountId] = useState('');
    const [recordingPayment, setRecordingPayment] = useState(false);
    const savedPayrollsForMonth = payrolls.filter(record => record.month === payrollMonth
        && (selectedEmployeeForPayroll === 'all' || record.employeeId === selectedEmployeeForPayroll)
        && (record.status === 'approved' || record.status === 'partial' || record.status === 'paid'));
    const [payrollMessage, setPayrollMessage] = useState('');
    const [resolvingLeaveId, setResolvingLeaveId] = useState<string | null>(null);
    const [leaveMessage, setLeaveMessage] = useState('');
    const [formError, setFormError] = useState('');
    const canApprovePayroll = canManageHR && hasPermission('approve_payments');

    useEffect(() => {
        setFormError('');

        const formName = showEmployeeForm ? 'employee'
            : showCommissionForm ? 'commission'
            : showLoanForm ? 'loan'
            : showAttendanceForm ? 'attendance'
            : showLeaveForm ? 'leave' : null;
        if (!formName) return;
        const dialog = document.getElementById('hr-' + formName + '-title')?.closest('[role="dialog"]');
        if (!dialog) return;
        const previousFocus = document.activeElement;
        const getControls = () => Array.from(dialog.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'
        ));
        getControls()[0]?.focus();
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                setShowEmployeeForm(false);
                setShowCommissionForm(false);
                setShowLoanForm(false);
                setShowAttendanceForm(false);
                setShowLeaveForm(false);
            } else if (event.key === 'Tab') {
                const controls = getControls();
                const first = controls[0];
                const last = controls[controls.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first?.focus();
                }
            }
        };
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
        };
    }, [showEmployeeForm, showCommissionForm, showLoanForm, showAttendanceForm, showLeaveForm]);

    // Employee Statement Modals
    const [viewStatementEmployeeId, setViewStatementEmployeeId] = useState<string | null>(null);

    // No local storage loading needed; data provided by context.

    // --- STATS ---
    const stats = useMemo(() => {
        const activeCount = employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).length;
        const totalSalaries = employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).reduce((sum, e) => sum + (e.basicSalary || 0), 0);
        const paidCommissions = commissions.filter(c => c.status === 'paid').reduce((sum, c) => sum + c.commissionAmount, 0);
        const pendingCommissions = commissions.filter(c => c.status === 'pending' || c.status === 'approved').reduce((sum, c) => sum + c.commissionAmount, 0);

        return { activeCount, totalSalaries, paidCommissions, pendingCommissions };
    }, [employees, commissions]);

    // --- ACTIONS ---

    const ensureSaved = (saved: boolean, message = 'تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.') => {
        if (!saved) alert(message);
        return saved;
    };

    const reportFormError = (message: string, fieldId?: string) => {
        setFormError(message);
        if (fieldId) document.getElementById(fieldId)?.focus();
    };
    const formFeedback = formError && <p role="alert" className="m-3 mb-0 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-bold text-red-800">{formError}</p>;

    const handleSaveEmployee = async () => {
        if (!canEnterHR) return;
        if (!currentEmployee.name?.trim()) return reportFormError('أدخل الاسم الكامل.', 'hr-employee-1');
        const cleanPhone = normalizeSaudiPhone(currentEmployee.phone || '');
        if (cleanPhone && !isValidSaudiPhone(cleanPhone)) return reportFormError('رقم الجوال يجب أن يكون 05xxxxxxxx (10 أرقام).', 'hr-employee-5');
        if (cleanPhone && employees.some(e => e.id !== currentEmployee.id && normalizeSaudiPhone(e.phone) === cleanPhone)) return reportFormError('رقم الجوال مسجل لموظف آخر.', 'hr-employee-5');
        const cleanNationalId = (currentEmployee.nationalId || '').replace(/[^0-9]/g, '');
        if (cleanNationalId && cleanNationalId.length !== 10) return reportFormError('رقم الهوية/الإقامة يجب أن يكون 10 أرقام.', 'hr-employee-4');
        if (cleanNationalId && employees.some(e => e.id !== currentEmployee.id && (e.nationalId || '').replace(/[^0-9]/g, '') === cleanNationalId)) return reportFormError('رقم الهوية/الإقامة مسجل لموظف آخر.', 'hr-employee-4');
        if (currentEmployee.iban && !isValidSaudiIban(currentEmployee.iban)) return reportFormError('الآيبان يجب أن يكون SA متبوعة بـ22 رقمًا.', 'hr-employee-iban');
        if (!(currentEmployee.basicSalary || 0) && normalizeEmployeeStatus(currentEmployee.status || 'active') !== 'terminated'
            && !currentEmployee.zeroSalaryReason?.trim()
            && !(await confirmAction({ title: 'الحفظ براتب أساسي صفر', message: 'تنبيه صريح: الراتب الأساسي صفر. سجّل السبب في حقل «سبب الراتب الصفر» إن أمكن.', confirmLabel: 'حفظ براتب صفر', danger: true }))) return;
        if ((currentEmployee.otherAllowances || 0) > 0 && !currentEmployee.otherAllowancesNote?.trim()) return reportFormError('فسّر «بدلات أخرى» في حقل التفسير.', 'hr-employee-other-note');
        const employeeAmounts = [currentEmployee.basicSalary, currentEmployee.housingAllowance,
            currentEmployee.transportAllowance, currentEmployee.otherAllowances, currentEmployee.annualLeaveBalance];
        const invalidAmount = employeeAmounts.findIndex(value => value != null && (!Number.isFinite(value) || value < 0));
        if (invalidAmount !== -1) return reportFormError('أدخل قيمة صالحة غير سالبة.', 'hr-employee-' + (7 + invalidAmount));

        const normalizedStatus = normalizeEmployeeStatus(currentEmployee.status || 'active');
        if (normalizedStatus === 'terminated'
            && (!(currentEmployee as any).terminationDate || !(currentEmployee as any).terminationReason)) {
            return reportFormError('أدخل تاريخ إنهاء الخدمة وسببه؛ تُحسب نهاية الخدمة حتى تاريخ الإنهاء وبسببه.');
        }
        const empData: Employee = {
            ...currentEmployee as Employee,
            ...({
                terminationDate: normalizedStatus === 'terminated' ? (currentEmployee as any).terminationDate : undefined,
                terminationReason: normalizedStatus === 'terminated' ? (currentEmployee as any).terminationReason : undefined,
            } as any),
            name: currentEmployee.name.trim(),
            id: currentEmployee.id || `E-${Date.now()}`,
            role: currentEmployee.role || 'technician',
            status: normalizedStatus as EmployeeStatus,
            basicSalary: currentEmployee.basicSalary || 0,
            housingAllowance: currentEmployee.housingAllowance || 0,
            transportAllowance: currentEmployee.transportAllowance || 0,
            otherAllowances: currentEmployee.otherAllowances || 0,
            annualLeaveBalance: currentEmployee.annualLeaveBalance ?? 21,
            nationalIdType: currentEmployee.nationalIdType || 'saudi',
            nationalId: cleanNationalId || undefined,
            phone: cleanPhone,
            iban: currentEmployee.iban ? normalizeIban(currentEmployee.iban) : undefined,
            joinDate: currentEmployee.joinDate || riyadhDateString(),
            custodyItems: currentEmployee.custodyItems || [],
            zeroSalaryReason: (currentEmployee.basicSalary || 0) ? undefined
                : (currentEmployee.zeroSalaryReason?.trim() || 'أكّد المدخل الحفظ براتب صفر')
        };

        const saved = await saveHRRecord('jilco_hr_employees', empData.id, empData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');

        setShowEmployeeForm(false);
        setCurrentEmployee({ role: 'technician', custodyItems: [], status: 'active', nationalIdType: 'saudi', annualLeaveBalance: 21 });
    };

    const handleSaveCommission = async () => {
        if (!canEnterHR) return;
        if (!currentCommission.contractNumber?.trim()) return reportFormError('أدخل رقم العقد المرجعي؛ يمنع تكرار عمولة الموظف للعقد نفسه.', 'hr-commission-3');
        if (commissions.some(c => c.id !== currentCommission.id && c.employeeId === currentCommission.employeeId
            && c.contractNumber === currentCommission.contractNumber?.trim() && c.status !== 'rejected')) {
            return reportFormError('توجد عمولة سابقة لهذا الموظف على العقد نفسه.', 'hr-commission-3');
        }
        if (!currentCommission.employeeId) return reportFormError('اختر الموظف المستحق.', 'hr-commission-1');
        if (!currentCommission.contractValue || !Number.isFinite(currentCommission.contractValue) || currentCommission.contractValue <= 0) {
            return reportFormError('أدخل قيمة عقد موجبة.', 'hr-commission-5');
        }
        if (!currentCommission.date) return reportFormError('اختر تاريخ الاستحقاق.', 'hr-commission-4');
        const percentage = currentCommission.commissionPercentage ?? 0;
        const rules = await getHRPayrollRules((currentCommission.date || riyadhDateString()).slice(0, 7)).catch(() => null);
        const cap = rules?.commissionCapPercent ?? HR_DEFAULT_RULES.commissionCapPercent;
        if (!Number.isFinite(percentage) || percentage <= 0 || percentage > cap) {
            return reportFormError(`أدخل نسبة عمولة أكبر من صفر وبحد أقصى ${cap}% (سقف قابل للضبط في قواعد الرواتب).`, 'hr-commission-6');
        }

        // A-17: commission base is the contract value before VAT.
        const basisBeforeVat = (currentCommission as any).contractValueBeforeVat
            || roundMoney(currentCommission.contractValue / 1.15);
        const amount = roundMoney((basisBeforeVat * percentage) / 100);
        const emp = employees.find(e => e.id === currentCommission.employeeId);

        const commData: Commission = {
            ...currentCommission as Commission,
            id: currentCommission.id || `COM-${Date.now()}`,
            employeeName: emp?.name || '',
            commissionAmount: amount,
            contractValueBeforeVat: basisBeforeVat,
            accrualTrigger: (currentCommission as any).accrualTrigger || 'contract',
            createdBy: currentUser?.id || '',
            status: 'pending'
        };

        const saved = await saveHRRecord('jilco_hr_commissions', commData.id, commData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');

        setShowCommissionForm(false);
        setCurrentCommission({ status: 'pending', date: riyadhDateString() });
    };

    const handleSaveLoan = async () => {
        if (!canEnterHR) return;
        const { employeeId, amount, installmentsCount, startDate } = currentLoan;
        if (!employeeId) return reportFormError('اختر الموظف.', 'hr-loan-1');
        if (amount == null || !Number.isFinite(amount) || amount < 0.01) return reportFormError('أدخل مبلغ سلفة موجبًا.', 'hr-loan-2');
        if (installmentsCount == null || !Number.isSafeInteger(installmentsCount) || installmentsCount < 1 || installmentsCount > Math.round(amount * 100)) {
            return reportFormError('أدخل عدد أقساط صحيحًا بحيث لا يقل القسط عن هللة.', 'hr-loan-3');
        }
        if (!startDate) return reportFormError('اختر شهر بداية السلفة.', 'hr-loan-4');
        const loanData: EmployeeLoan = {
            ...currentLoan as EmployeeLoan,
            id: currentLoan.id || `LOAN-${Date.now()}`,
            amount: roundMoney(amount),
            monthlyInstallment: calculateLoanInstallment(amount, installmentsCount),
            remainingAmount: roundMoney(amount),
            status: 'active'
        };
        const saved = await saveHRRecord('jilco_hr_loans', loanData.id, loanData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');
        setShowLoanForm(false);
        setCurrentLoan({ status: 'active', startDate: riyadhDateString().slice(0, 7) });
    };

    const handleSaveAttendance = async () => {
        if (!canEnterHR) return;
        const { employeeId, month, absenceDays, delayHours } = currentAttendance;
        if (!employeeId) return reportFormError('اختر الموظف.', 'hr-attendance-1');
        if (!month) return reportFormError('اختر شهر التقرير.', 'hr-attendance-2');
        const [year, monthNumber] = month.split('-').map(Number);
        const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
        if (absenceDays == null || !Number.isFinite(absenceDays) || absenceDays < 0 || absenceDays > daysInMonth) {
            return reportFormError('أدخل عدد أيام غياب صالحًا لهذا الشهر.', 'hr-attendance-3');
        }
        if (delayHours == null || !Number.isFinite(delayHours) || delayHours < 0 || delayHours > daysInMonth * 24) {
            return reportFormError('أدخل عدد ساعات تأخير صالحًا لهذا الشهر.', 'hr-attendance-4');
        }
        const overtimeHours = currentAttendance.overtimeHours ?? 0;
        const overtimeRestDayHours = currentAttendance.overtimeRestDayHours ?? 0;
        if (!Number.isFinite(overtimeHours) || overtimeHours < 0
            || !Number.isFinite(overtimeRestDayHours) || overtimeRestDayHours < 0) {
            return reportFormError('أدخل عدد ساعات إضافية صالحًا.', 'hr-overtime-hours');
        }
        const attRules = await getHRPayrollRules(month).catch(() => null);
        const overtimeCap = attRules?.overtimeMonthlyCapHours ?? HR_DEFAULT_RULES.overtimeMonthlyCapHours;
        if (overtimeHours + overtimeRestDayHours > overtimeCap) {
            return reportFormError(`الأوفر تايم يتجاوز الحد الشهري ${overtimeCap} ساعة.`, 'hr-overtime-hours');
        }
        const attEmployee = employees.find(e => e.id === employeeId);
        const derivedRate = overtimeDerivedRate(attEmployee || {}, attRules || {});
        const overtimeRate = currentAttendance.overtimeRate || derivedRate;
        if (overtimeHours + overtimeRestDayHours > 0 && Math.abs(overtimeRate - derivedRate) > 0.01
            && !currentAttendance.overtimeRateOverrideReason?.trim()) {
            return reportFormError(`أجر الساعة المشتق (الأساسي/30/8)×150% = ${derivedRate} ر.س. أي تعديل يحتاج سببًا موثقًا.`, 'hr-overtime-override');
        }
        const attData: AttendanceRecord = {
            ...currentAttendance as AttendanceRecord,
            id: currentAttendance.id || `ATT-${currentAttendance.employeeId}-${currentAttendance.month}`,
            overtimeHours, overtimeRestDayHours, overtimeRate,
            overtimeRestDayRate: currentAttendance.overtimeRestDayRate
                || overtimeDerivedRate(attEmployee || {}, attRules || {}, true),
            overtimeStatus: overtimeHours + overtimeRestDayHours > 0 ? 'pending' : 'none',
        };
        const saved = await saveHRRecord('jilco_hr_attendance', attData.id, attData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');
        setShowAttendanceForm(false);
        setCurrentAttendance({ month: riyadhDateString().slice(0, 7), absenceDays: 0, delayHours: 0 });
    };

    const handleSaveLeave = async () => {
        if (!canEnterHR) return;
        if (!currentLeave.employeeId || !currentLeave.startDate || !currentLeave.endDate) {
            return reportFormError('أكمل بيانات الإجازة.', !currentLeave.employeeId ? 'hr-leave-1' : !currentLeave.startDate ? 'hr-leave-2' : 'hr-leave-3');
        }
        if (currentLeave.endDate < currentLeave.startDate) return reportFormError('تاريخ نهاية الإجازة يجب ألا يسبق تاريخ البداية.', 'hr-leave-3');
        const hasOverlap = leaves.some(l => l.employeeId === currentLeave.employeeId && l.id !== currentLeave.id && l.status !== 'rejected' && l.startDate <= currentLeave.endDate! && l.endDate >= currentLeave.startDate!);
        if (hasOverlap) return reportFormError('يوجد طلب إجازة آخر متداخل مع هذه الفترة.', 'hr-leave-3');
        const leaveData: LeaveRequest = {
            ...currentLeave as LeaveRequest,
            id: currentLeave.id || `LEAVE-${Date.now()}`,
            status: 'pending' // Force pending initially
        };
        const saved = await saveHRRecord('jilco_hr_leaves', leaveData.id, leaveData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');
        setShowLeaveForm(false);
        setCurrentLeave({ status: 'pending', type: 'annual' });
    };

    const updateCommissionStatus = async (id: string, newStatus: 'approved' | 'rejected') => {
        if (!canManageHR) return;
        const c = commissions.find(comm => comm.id === id);
        if (!c) return;
        if (c.createdBy && c.createdBy === currentUser?.id) {
            return alert('لا يمكن اعتماد عمولة أنشأتها بنفسك؛ يلزم مدير آخر.');
        }
        let evidenceRef = '';
        if (newStatus === 'approved' && c.accrualTrigger === 'collection') {
            evidenceRef = window.prompt('مرجع إثبات التحصيل (رقم سند القبض) إن لم يكن التحصيل مثبتًا بمطالبة مدفوعة مرتبطة بالعقد. اتركه فارغًا إن كان مثبتًا بالنظام:', '') || '';
        } else if (newStatus === 'approved' && c.accrualTrigger === 'delivery') {
            evidenceRef = window.prompt('مرجع إثبات التسليم (محضر/شهادة تسليم) إن لم يكن العقد منتهيًا بالنظام. اتركه فارغًا إن كان مثبتًا:', '') || '';
        }
        const { data, error } = await supabase.rpc('decide_hr_commission', {
            p_commission_id: id, p_decision: newStatus,
            p_evidence_ref: evidenceRef.trim() || null,
        });
        if (error) return alert(error.message || 'تعذر اعتماد العمولة.');
        setHrCommissions((rows: any[]) => rows.map(row => row.id === id ? { ...row, ...data } : row));
        if (newStatus === 'approved') await recordApproval({
            documentType: 'commission', documentId: id,
            title: `عمولة ${c.employeeName || ''}`, amount: c.commissionAmount || 0,
            record: data, requestedById: c.createdBy || '',
        });
    };

    const decideOvertime = async (record: AttendanceRecord, decision: 'approved' | 'rejected') => {
        if (!canManageHR) return;
        if (record.overtimeEnteredBy && record.overtimeEnteredBy === currentUser?.id) {
            return alert('لا يمكن اعتماد أوفر تايم أدخلته بنفسك؛ يلزم مشرف/مدير آخر.');
        }
        const reason = decision === 'rejected'
            ? window.prompt('سبب رفض الأوفر تايم:', '') : '';
        if (decision === 'rejected' && !reason?.trim()) return;
        const { data, error } = await supabase.rpc('decide_hr_overtime', {
            p_attendance_id: record.id, p_decision: decision,
            p_reason: reason?.trim() || null,
        });
        if (error) return alert(error.message || 'تعذر اعتماد الأوفر تايم.');
        setHrAttendance((rows: any[]) => rows.map(row => row.id === record.id ? { ...row, ...data } : row));
    };

    const handleDeleteRecord = async (collection: string, id: string, label: string) => {
        if (!canManageHR || !hasPermission('delete_records')) return;
        const reason = window.prompt(`حذف ناعم لـ${label} مع الاحتفاظ بالسجل في التدقيق. أدخل سبب الحذف:`, '');
        if (!reason?.trim()) return;
        const source: any[] = collection === 'jilco_hr_commissions' ? commissions
            : collection === 'jilco_hr_attendance' ? attendance
            : collection === 'jilco_hr_loans' ? loans
            : collection === 'jilco_hr_leaves' ? leaves : employees;
        const record = source.find(row => row.id === id);
        if (!record) return;
        const saved = await saveHRRecord(collection, id, {
            ...record, deletedAt: new Date().toISOString(),
            deletedBy: currentUser?.id || '', deleteReason: reason.trim(),
        });
        ensureSaved(saved, `تعذر حذف ${label}. تحقق من الاتصال ثم أعد المحاولة.`);
    };

    const archiveEmployee = async (employee: Employee) => {
        if (!canManageHR || !hasPermission('delete_records') || normalizeEmployeeStatus(employee.status) === 'terminated') return;
        if (!(await confirmAction({ title: `أرشفة ملف ${employee.name}`, message: 'سيُؤرشف ملف الموظف مع الاحتفاظ بسجلاته.', confirmLabel: 'أرشفة الملف', danger: true }))) return;
        const saved = await saveHRRecord('jilco_hr_employees', employee.id, {
            ...employee, status: 'terminated',
            ...({ terminationDate: (employee as any).terminationDate || riyadhDateString(),
                 terminationReason: (employee as any).terminationReason || 'employer' } as any),
        });
        ensureSaved(saved, 'تعذرت أرشفة الموظف. تحقق من الاتصال ثم أعد المحاولة.');
    };

    const updateLeaveStatus = async (leave: LeaveRequest, status: 'approved' | 'rejected') => {
        if (!canManageHR || leave.status !== 'pending' || resolvingLeaveId) return;
        setResolvingLeaveId(leave.id);
        setLeaveMessage('');
        try {
            const result = await resolveHRLeave(leave.id, status);
            setLeaveMessage(result.success ? 'تم تحديث طلب الإجازة.' : result.error || 'تعذر تحديث طلب الإجازة.');
        } catch {
            setLeaveMessage('تعذر التحقق من نتيجة الطلب. حدّث البيانات قبل إعادة المحاولة.');
        } finally {
            setResolvingLeaveId(null);
        }
    };

    const handleContractSelect = (contractNumber: string) => {
        // Find contract based on contracts context shape
        const contract = contracts.find(c => c.id === contractNumber || c.data?.number === contractNumber);
        if (contract) {
            setCurrentCommission({
                ...currentCommission,
                contractNumber: contract.data?.number || contract.id,
                contractValue: contract.data?.totalValue || 0,
                contractValueBeforeVat: commissionBasis(contract.data || contract),
                commissionPercentage: 1 // Default percentage suggestion
            });
        }
    };

    // --- PAYROLL ACTIONS ---
    const handleGeneratePayroll = async () => {
        if (!canEnterHR || approvingPayroll || generatingPayroll) return;
        if (!applyGosiDeduction && !gosiOverrideReason.trim()) {
            return setPayrollMessage('إيقاف خصم التأمينات تجاوزٌ يحتاج سببًا موثقًا؛ أدخل السبب أولًا.');
        }
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) return setPayrollMessage('اختر شهر المسير.');
        setPayrollMessage('');
        setGeneratedPayrolls([]);
        setFirstPayments({});
        // Paid leave (vacation/on_leave) stays in the run; mid-month join,
        // termination and approved unpaid leave prorate fixed salary.
        let activeEmployees = employees.filter(e => payrollProration(e, payrollMonth, leaves).eligible);

        if (selectedEmployeeForPayroll !== 'all') {
            activeEmployees = activeEmployees.filter(e => e.id === selectedEmployeeForPayroll);
        }

        if (activeEmployees.length === 0) {
            setPayrollMessage('لا يوجد موظفون لتوليد رواتبهم بناءً على التحديد.');
            return;
        }

        setGeneratingPayroll(true);
        try {
            const rules = await getHRPayrollRules(payrollMonth);
            if (!rules) {
                setPayrollMessage('تعذر تحميل قواعد الرواتب لهذا الشهر. أعد المحاولة.');
                return;
            }
            const newPayrolls: PayrollRecord[] = activeEmployees.map(emp => {
                // Keep paid rows visible without recalculating them.
                const approved = savedPayrollsForMonth.find(p => p.employeeId === emp.id);
                if (approved) return approved;
                const existing = payrolls.find(p => p.employeeId === emp.id && p.month === payrollMonth);

                // Calculate unpaid commissions for this month
                const empCommissions = commissions
                    .filter(c => c.employeeId === emp.id && c.status === 'approved' && Boolean(c.date || c.approvalDate) && (c.date || c.approvalDate || '').slice(0, 7) <= payrollMonth
                        && commissionEligible(c, (() => {
                            // Resolve by contract id first, then normalized
                            // number (legacy commissions carry only the
                            // number, sometimes with stray spaces/case).
                            // Collection evidence = paid claims explicitly
                            // linked to that same contract, before VAT.
                            const contractRecord = findLinkedContract(contracts, c as any);
                            const contractRef = contractRecord
                                || { id: (c as any).contractId, number: c.contractNumber };
                            return {
                                contractStatus: contractRecord?.data?.status
                                    ?? (contractRecord as any)?.status,
                                collectedBeforeVat: roundMoney(
                                    linkedContractClaims(claims || [], contractRef, projects)
                                        .filter((claim: any) => claim.status === 'paid')
                                        .reduce((sum: number, claim: any) => sum
                                            + (Number(claim.paidAmount ?? claim.claimAmount) || 0), 0) / 1.15),
                            };
                        })()))
                    .reduce((sum, c) => sum + c.commissionAmount, 0);

                // Apply the policy effective for the selected payroll month.
                const proration = payrollProration(emp, payrollMonth, leaves);
                const factor = proration.factor;
                const gosiShares = gosiAmounts(emp, rules, factor, applyGosiDeduction);
                const gosi = gosiShares.employee;

                // Calculate active loan deductions
                const activeLoans = loans.filter(l => l.employeeId === emp.id && l.status === 'active' && l.startDate <= payrollMonth && l.remainingAmount > 0);
                const loanDed = activeLoans.reduce((sum, l) => sum + Math.min(l.monthlyInstallment, l.remainingAmount), 0);

                // Calculate absence deductions
                const totalSalaryForAbsence = (emp.basicSalary || 0) + (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0);
                const dailyRate = totalSalaryForAbsence / rules.daysPerMonth;
                const hourlyRate = dailyRate / rules.hoursPerDay;
                const absDed = attendance
                    .filter(row => row.employeeId === emp.id && row.month === payrollMonth)
                    .reduce((sum, row) => sum + (row.absenceDays || 0) * dailyRate + (row.delayHours || 0) * hourlyRate, 0);

                const totalAllowances = ((emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0)) * factor;
                const approvedOvertime = attendance
                    .filter(row => row.employeeId === emp.id && row.month === payrollMonth
                        && row.overtimeStatus === 'approved');
                const overtimeAmount = roundMoney(approvedOvertime
                    .reduce((sum, row) => sum + (row.overtimeHours ?? 0) * (row.overtimeRate ?? 0)
                        + (row.overtimeRestDayHours ?? 0) * (row.overtimeRestDayRate ?? row.overtimeRate ?? 0), 0));
                const overtimeHoursTotal = approvedOvertime.reduce((sum, row) => sum + (row.overtimeHours ?? 0), 0);
                const overtimeRestDayHoursTotal = approvedOvertime.reduce((sum, row) => sum + (row.overtimeRestDayHours ?? 0), 0);
                const totalAdditions = (emp.basicSalary || 0) * factor + totalAllowances + empCommissions + overtimeAmount;
                const totalDeductions = gosi + loanDed + absDed;

                return {
                    id: existing?.id ?? makePayrollId('PR-'),
                    employeeId: emp.id,
                    employeeName: emp.name,
                    month: payrollMonth,
                    basicSalary: roundMoney((emp.basicSalary || 0) * factor),
                    housingAllowance: roundMoney((emp.housingAllowance || 0) * factor),
                    transportAllowance: roundMoney((emp.transportAllowance || 0) * factor),
                    otherAllowances: roundMoney((emp.otherAllowances || 0) * factor),
                    commissions: empCommissions,
                    // Employer GOSI share is a company cost, not a deduction
                    // (Saudi 11.75% incl. hazards; resident hazards 2% only).
                    employerGosiAmount: gosiShares.employer,
                    gosiWage: gosiShares.wage,
                    applyGosiDeduction,
                    gosiOverrideReason: applyGosiDeduction ? undefined : gosiOverrideReason.trim(),
                    generatedBy: currentUser?.id || '',
                    generatedByName: currentUser?.name || '',
                    overtimeAmount,
                    overtimeHours: overtimeHoursTotal,
                    overtimeRestDayHours: overtimeRestDayHoursTotal,
                    gosiDeduction: gosi,
                    loanDeduction: loanDed,
                    absenceDeduction: absDed,
                    otherDeductions: 0,
                    bonuses: 0,
                    netSalary: roundMoney(totalAdditions - totalDeductions),
                    status: 'pending'
                };
            });
            setGeneratedPayrolls(newPayrolls);
            // A-12: persist the generated run as pending so it appears
            // in the manager approval inbox before any payment.
            const pendingRows = newPayrolls.filter(record => record.status === 'pending');
            let savedPending = 0;
            for (const record of pendingRows) {
                const result = await savePendingHRPayroll(record);
                if (result.success) savedPending += 1;
            }
            if (pendingRows.length) {
                setPayrollMessage(savedPending === pendingRows.length
                    ? 'حُفظ المسير كمسودة معلقة؛ يظهر في صندوق اعتمادات لوحة المدير، والاعتماد منفصل عن الصرف.'
                    : 'تولّد المسير محليًا لكن تعذر حفظه معلقًا في الخادم (يلزم ترحيل الحوكمة). الاعتماد والصرف من هنا ما زالا متاحين.');
            }
        } catch (error) {
            const code = (error as { code?: string } | null)?.code;
            setPayrollMessage(code === 'PGRST202' || code === '42883'
                ? 'إجراء قواعد الرواتب غير متاح في قاعدة البيانات. يلزم تطبيق ترحيل نظام الموظفين وتحديث مخطط Supabase.'
                : 'تعذر توليد المسير. تحقق من الاتصال وبيانات الموظفين ثم أعد المحاولة.');
        } finally {
            setGeneratingPayroll(false);
        }
    };

    const updateGeneratedPayroll = (index: number, field: 'bonuses' | 'otherDeductions', value: number) => {
        if (!canEnterHR || approvingPayroll || !Number.isFinite(value) || value < 0) return;
        const updated = [...generatedPayrolls];
        if (updated[index]?.status !== 'pending') return;
        const record = { ...updated[index], [field]: roundMoney(value) };
        updated[index] = record;
        // Recalculate net
        const totalAdditions = record.basicSalary + record.housingAllowance + record.transportAllowance + record.otherAllowances + record.commissions + (record.overtimeAmount ?? 0) + record.bonuses;
        const totalDeductions = record.gosiDeduction + record.loanDeduction + record.absenceDeduction + record.otherDeductions;
        record.netSalary = roundMoney(totalAdditions - totalDeductions);
        setGeneratedPayrolls(updated);
    };

    const handleApprovePayroll = async () => {
        if (!canApprovePayroll || approvingPayroll) return;
        if (generatedPayrolls.some(record => record.status === 'pending'
            && record.generatedBy && record.generatedBy === currentUser?.id)) {
            return setPayrollMessage('لا يمكن اعتماد مسير ولّدته بنفسك؛ يلزم مدير آخر (المحاسب يولّد والمدير يعتمد).');
        }
        setPayrollMessage('');
        const pendingRecords = generatedPayrolls.filter(record => record.status === 'pending');
        if (pendingRecords.length === 0) return setPayrollMessage('لا يوجد مسير معلق للاعتماد.');
        const approvalMonth = pendingRecords[0].month;
        if (approvalMonth !== payrollMonth || pendingRecords.some(record => record.month !== approvalMonth)) {
            setGeneratedPayrolls([]);
            return setPayrollMessage('أعد توليد المسير للشهر المختار قبل الاعتماد.');
        }
        if (pendingRecords.some(record => !Number.isFinite(record.netSalary) || record.netSalary < 0)) {
            return setPayrollMessage('لا يمكن اعتماد مسير يتضمن صافي راتب سالبًا أو غير صالح.');
        }
        const duplicate = pendingRecords.find(record => payrolls.some(p => p.employeeId === record.employeeId && p.month === record.month && (p.status === 'paid' || p.status === 'partial')));
        if (duplicate) return setPayrollMessage(`راتب ${duplicate.employeeName} للشهر ${duplicate.month} معتمد مسبقًا.`);
        const paymentAmounts = pendingRecords.map(record => firstPayments[record.id]?.amount?.trim()
            ? Number(firstPayments[record.id]?.amount)
            : record.netSalary);
        const invalid = pendingRecords.find((record, index) => {
            const amount = paymentAmounts[index];
            return !Number.isFinite(amount) || amount !== roundMoney(amount) || amount > record.netSalary
                || amount < 0 || (record.netSalary > 0 && amount === 0);
        });
        if (invalid) return setPayrollMessage(`أدخل مبلغ صرف صالحًا للموظف ${invalid.employeeName}، بدقة هللتين وبحد أقصى صافي راتبه.`);
        const gateError = checkApproval(pendingRecords.reduce((s, r) => s + r.netSalary, 0));
        if (gateError) return setPayrollMessage(gateError);
        if (!(await confirmAction({ title: `اعتماد مسير شهر ${approvalMonth}`, message: 'سيُعتمد المسير وتُسجّل الدفعات الموضحة.', confirmLabel: 'اعتماد المسير وتسجيل الدفعات', danger: true }))) return;
        for (const record of pendingRecords) {
            const savedPending = await savePendingHRPayroll(record);
            if (!savedPending.success) return setPayrollMessage(savedPending.error || 'تعذر حفظ المسير المعلق قبل الاعتماد.');
        }

        const approvedPayrolls = pendingRecords.map(record => ({ ...record, applyGosiDeduction, gosiOverrideReason: applyGosiDeduction ? undefined : gosiOverrideReason.trim(), status: 'paid' as const }));
        const payments: EmployeePayment[] = approvedPayrolls.map((record, index) => {
            const totalDed = record.gosiDeduction + record.loanDeduction + record.absenceDeduction + record.otherDeductions;
            return {
                id: `EP-${record.month}-${record.employeeId}`,
                employeeId: record.employeeId,
                employeeName: record.employeeName,
                date: riyadhDateString(),
                amount: paymentAmounts[index],
                paymentMethod: firstPayments[record.id]?.method ?? 'transfer',
                bankAccountId: payrollBankAccountId || undefined,
                description: `راتب شهر ${record.month}` + (record.bonuses > 0 ? ' مكافأة' : '') + (totalDed > 0 ? ' استقطاع' : ''),
                payrollId: record.id,
                status: 'completed'
            };
        });
        setApprovingPayroll(true);
        try {
            const result = await approveHRPayrollBatch(approvedPayrolls, payments, [], []);
            if (!result.success) return setPayrollMessage(result.error || 'تعذر اعتماد المسير.');
            setPayrollMessage('تم اعتماد المسير وتسجيل الدفعات.');
            setGeneratedPayrolls([]);
        } catch {
            setPayrollMessage('تعذر التحقق من الاعتماد. حدّث البيانات قبل إعادة المحاولة.');
        } finally {
            setApprovingPayroll(false);
        }
    };

    const handleApprovePayrollOnly = async () => {
        if (!canApprovePayroll || approvingPayroll) return;
        if (generatedPayrolls.some(record => record.status === 'pending'
            && record.generatedBy && record.generatedBy === currentUser?.id)) {
            return setPayrollMessage('لا يمكن اعتماد مسير ولّدته بنفسك؛ يلزم مدير آخر (المحاسب يولّد والمدير يعتمد).');
        }
        const pendingRecords = generatedPayrolls.filter(record => record.status === 'pending');
        if (!pendingRecords.length) return setPayrollMessage('لا يوجد مسير معلق للاعتماد.');
        const gateError = checkApproval(pendingRecords.reduce((s, r) => s + r.netSalary, 0));
        if (gateError) return setPayrollMessage(gateError);
        setApprovingPayroll(true);
        try {
            for (const record of pendingRecords) await savePendingHRPayroll(record);
            const result = await decideHRPayroll(pendingRecords.map(r => r.id), 'approved');
            if (!result.success) return setPayrollMessage(result.error || 'تعذر اعتماد المسير.');
            await recordApproval({
                documentType: 'payroll', documentId: `payroll-${pendingRecords[0].month}`,
                title: `مسير رواتب ${pendingRecords[0].month}`,
                amount: pendingRecords.reduce((s, r) => s + r.netSalary, 0),
                record: pendingRecords,
            });
            setPayrollMessage('اعتُمد المسير وأصبح مستحقًا دون صرف؛ سجّل الدفعات من قائمة الرواتب المعتمدة.');
            setGeneratedPayrolls([]);
        } finally { setApprovingPayroll(false); }
    };

    const handleAdditionalPayrollPayment = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!paymentDraft || !canApprovePayroll || recordingPayment) return;
        const record = payrolls.find(row => row.id === paymentDraft.payrollId);
        if (!record || !['approved', 'partial'].includes(record.status)) {
            setPaymentDraft(null);
            setPayrollMessage('تم تحديث حالة المسير. راجع الرصيد قبل تسجيل دفعة أخرى.');
            return;
        }
        const amount = Number(paymentDraft.amount);
        if (!Number.isFinite(amount) || amount <= 0 || amount !== roundMoney(amount) || amount > getPayrollRemaining(record)) {
            setPayrollMessage('أدخل مبلغًا موجبًا بدقة هللتين لا يتجاوز المتبقي.');
            return;
        }
        setRecordingPayment(true);
        setPayrollMessage('');
        try {
            const result = await recordHRPayrollPayment(record.id, paymentDraft.paymentId, amount, paymentDraft.method, paymentDraft.bankAccountId || undefined);
            if (!result.success) return setPayrollMessage(result.error || 'تعذر تسجيل الدفعة.');
            setPaymentDraft(null);
            setGeneratedPayrolls([]);
            setPayrollMessage('تم تسجيل دفعة الراتب.');
        } catch {
            setPayrollMessage('تعذر التحقق من الدفعة. أعد محاولة الدفعة نفسها لتفادي تكرارها.');
        } finally {
            setRecordingPayment(false);
        }
    };

    // --- RENDERERS ---

    const renderEmployeeForm = () => (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-employee-title" style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 id="hr-employee-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><UserPlus size={20} /> {currentEmployee.id ? 'تعديل ملف موظف' : 'تسجيل موظف جديد'}</h3>
                    <span className="flex-1" />
                    <button title="حفظ البيانات" onClick={handleSaveEmployee} className={voucherBtnPrimaryClass}><Save size={15} /> حفظ البيانات</button>
                    <button title="إغلاق النافذة" onClick={() => setShowEmployeeForm(false)} className={voucherIconBtnClass}><X size={16} /></button>
                </div>
                {formFeedback}
                <div className="grid gap-3 overflow-y-auto p-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-1" className={voucherLabelClass}>الاسم الكامل</label>
                            <input id="hr-employee-1" title="الاسم الكامل" type="text" className={voucherInputClass} value={currentEmployee.name || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, name: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-2" className={voucherLabelClass}>المسمى الوظيفي</label>
                            <select id="hr-employee-2" title="المسمى الوظيفي" className={voucherInputClass} value={currentEmployee.role || 'technician'} onChange={e => setCurrentEmployee({ ...currentEmployee, role: e.target.value as EmployeeRole })}>
                                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-3" className={voucherLabelClass}>نوع الهوية</label>
                            <select id="hr-employee-3" title="نوع الهوية" className={voucherInputClass} value={currentEmployee.nationalIdType || 'saudi'} onChange={e => setCurrentEmployee({ ...currentEmployee, nationalIdType: e.target.value as 'saudi' | 'non_saudi' })}>
                                <option value="saudi">مواطن (سعودي)</option>
                                <option value="non_saudi">مقيم (غير سعودي)</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor="hr-employee-4" className={voucherLabelClass}>رقم الهوية / الإقامة</label>
                            <input id="hr-employee-4" title="رقم الهوية / الإقامة" type="text" className={voucherInputClass} value={currentEmployee.nationalId || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, nationalId: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-5" className={voucherLabelClass}>رقم الجوال</label>
                            <input id="hr-employee-5" title="رقم الجوال" type="text" className={voucherInputClass} value={currentEmployee.phone || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, phone: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-6" className={voucherLabelClass}>تاريخ المباشرة</label>
                            <input id="hr-employee-6" title="تاريخ المباشرة" type="date" className={voucherInputClass} value={currentEmployee.joinDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, joinDate: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded border border-slate-300 bg-slate-50 p-2.5">
                        <div>
                            <label htmlFor="hr-employee-7" className={voucherLabelClass}>الراتب الأساسي</label>
                            <input id="hr-employee-7" title="الراتب الأساسي" type="number" min={0} className={voucherInputClass} value={currentEmployee.basicSalary || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, basicSalary: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-8" className={voucherLabelClass}>بدل السكن (يدخل أجر التأمينات مع الأساسي)</label>
                            <input id="hr-employee-8" title="بدل السكن" type="number" min={0} className={voucherInputClass} value={currentEmployee.housingAllowance || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, housingAllowance: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded border border-slate-300 bg-slate-50 p-2.5">
                        <div>
                            <label htmlFor="hr-employee-9" className={voucherLabelClass}>بدل النقل (لا يدخل أجر التأمينات)</label>
                            <input id="hr-employee-9" title="بدل النقل" type="number" min={0} className={voucherInputClass} value={currentEmployee.transportAllowance || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, transportAllowance: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-10" className={voucherLabelClass}>بدلات أخرى (لا تدخل أجر التأمينات)</label>
                            <input id="hr-employee-10" title="بدلات أخرى" type="number" min={0} className={voucherInputClass} value={currentEmployee.otherAllowances || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, otherAllowances: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-11" className={voucherLabelClass}>رصيد الإجازات السنوي (أيام)</label>
                            <input id="hr-employee-11" title="رصيد الإجازات السنوي" type="number" min={0} className={voucherInputClass} value={currentEmployee.annualLeaveBalance ?? ''} onChange={e => setCurrentEmployee({ ...currentEmployee, annualLeaveBalance: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-12" className={voucherLabelClass}>الحالة الوظيفية</label>
                            <select id="hr-employee-12" title="الحالة الوظيفية" className={voucherInputClass} value={currentEmployee.status || 'active'} onChange={e => setCurrentEmployee({ ...currentEmployee, status: e.target.value as EmployeeStatus })}>
                                {Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                            </select>
                        </div>
                    </div>
                    {normalizeEmployeeStatus(currentEmployee.status) === 'terminated' && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded border border-red-200 bg-red-50 p-2.5">
                            <div>
                                <label htmlFor="hr-employee-termination-date" className={voucherLabelClass}>تاريخ إنهاء الخدمة *</label>
                                <input id="hr-employee-termination-date" title="تاريخ إنهاء الخدمة" type="date" className={voucherInputClass} value={(currentEmployee as any).terminationDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, ...({ terminationDate: e.target.value } as any) })} />
                            </div>
                            <div>
                                <label htmlFor="hr-employee-termination-reason" className={voucherLabelClass}>سبب إنهاء الخدمة *</label>
                                <select id="hr-employee-termination-reason" title="سبب إنهاء الخدمة" className={voucherInputClass} value={(currentEmployee as any).terminationReason || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, ...({ terminationReason: e.target.value } as any) })}>
                                    <option value="">-- اختر السبب --</option>
                                    {Object.entries(TERMINATION_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                </select>
                            </div>
                        </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-other-note" className={voucherLabelClass}>تفسير البدلات الأخرى</label>
                            <input id="hr-employee-other-note" title="تفسير البدلات الأخرى" type="text" className={voucherInputClass} value={currentEmployee.otherAllowancesNote || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, otherAllowancesNote: e.target.value })} placeholder="مثال: بدل موقع / بدل طبيعة عمل" />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-zero-reason" className={voucherLabelClass}>سبب الراتب الصفر (عند الحاجة)</label>
                            <input id="hr-employee-zero-reason" title="سبب الراتب الصفر" type="text" className={voucherInputClass} value={currentEmployee.zeroSalaryReason || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, zeroSalaryReason: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-department" className={voucherLabelClass}>القسم</label>
                            <input id="hr-employee-department" title="القسم" type="text" className={voucherInputClass} value={currentEmployee.department || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, department: e.target.value })} placeholder="مثال: الصيانة / المبيعات / المالية" />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-manager" className={voucherLabelClass}>المدير المباشر</label>
                            <select id="hr-employee-manager" title="المدير المباشر" className={voucherInputClass} value={currentEmployee.managerId || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, managerId: e.target.value || undefined })}>
                                <option value="">-- دون مدير مباشر --</option>
                                {employees.filter(e => e.id !== currentEmployee.id).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                            </select>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-nationality" className={voucherLabelClass}>الجنسية</label>
                            <input id="hr-employee-nationality" title="الجنسية" type="text" className={voucherInputClass} value={currentEmployee.nationality || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, nationality: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-birth" className={voucherLabelClass}>تاريخ الميلاد</label>
                            <input id="hr-employee-birth" title="تاريخ الميلاد" type="date" className={voucherInputClass} value={currentEmployee.birthDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, birthDate: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-iqama-expiry" className={voucherLabelClass}>انتهاء الإقامة</label>
                            <input id="hr-employee-iqama-expiry" title="انتهاء الإقامة" type="date" className={voucherInputClass} value={currentEmployee.iqamaExpiry || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, iqamaExpiry: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-passport-expiry" className={voucherLabelClass}>انتهاء الجواز</label>
                            <input id="hr-employee-passport-expiry" title="انتهاء الجواز" type="date" className={voucherInputClass} value={currentEmployee.passportExpiry || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, passportExpiry: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-contract-end" className={voucherLabelClass}>انتهاء عقد العمل</label>
                            <input id="hr-employee-contract-end" title="انتهاء عقد العمل" type="date" className={voucherInputClass} value={currentEmployee.contractEndDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, contractEndDate: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-probation-end" className={voucherLabelClass}>انتهاء فترة التجربة</label>
                            <input id="hr-employee-probation-end" title="انتهاء فترة التجربة" type="date" className={voucherInputClass} value={currentEmployee.probationEndDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, probationEndDate: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-emergency-name" className={voucherLabelClass}>جهة اتصال الطوارئ</label>
                            <input id="hr-employee-emergency-name" title="جهة اتصال الطوارئ" type="text" className={voucherInputClass} value={currentEmployee.emergencyContactName || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, emergencyContactName: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-emergency-phone" className={voucherLabelClass}>جوال الطوارئ</label>
                            <input id="hr-employee-emergency-phone" title="جوال الطوارئ" type="text" dir="ltr" className={voucherInputClass} value={currentEmployee.emergencyContactPhone || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, emergencyContactPhone: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-bank" className={voucherLabelClass}>البنك</label>
                            <input id="hr-employee-bank" title="البنك" type="text" className={voucherInputClass} value={currentEmployee.bankName || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, bankName: e.target.value })} placeholder="مثال: مصرف الراجحي" />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-iban" className={voucherLabelClass}>الآيبان (SA + 22 رقمًا، بيانات فقط)</label>
                            <input id="hr-employee-iban" title="الآيبان" type="text" dir="ltr" className={voucherInputClass} value={currentEmployee.iban || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, iban: e.target.value })} placeholder="SA0000000000000000000000" />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-employee-linked-user" className={voucherLabelClass}>ربط اختياري بمستخدم الدخول</label>
                            <select id="hr-employee-linked-user" title="مستخدم الدخول المرتبط" className={voucherInputClass} value={currentEmployee.linkedUserId || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, linkedUserId: e.target.value || undefined })}>
                                <option value="">-- دون ربط --</option>
                                {(users || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email || u.id}</option>)}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="hr-employee-documents" className={voucherLabelClass}>مستندات وشهادات سلامة (العنوان|تاريخ الانتهاء، سطر لكل مستند)</label>
                            <textarea id="hr-employee-documents" title="مستندات وشهادات سلامة" className={`${voucherInputClass} h-20`}
                                placeholder={'شهادة سلامة مصاعد|2027-06-30'}
                                value={(currentEmployee.documents || []).map(d => `${d.title}|${d.expiryDate || ''}`).join('\n')}
                                onChange={e => setCurrentEmployee({ ...currentEmployee, documents: e.target.value.split('\n').map(line => {
                                    const [title, expiryDate] = line.split('|').map(part => part.trim());
                                    return title ? { title, expiryDate: expiryDate || undefined } : null;
                                }).filter(Boolean) as any })} />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-employee-13" className={`${voucherLabelClass} flex items-center gap-1`}><Wrench size={12} /> العهد المستلمة (افصل بفاصلة)</label>
                        <textarea id="hr-employee-13"
                            title="العهد المستلمة"
                            className={`${voucherInputClass} h-20`}
                            placeholder="مثال: سيارة رقم 123، لابتوب عهدة، جهاز قياس..."
                            value={currentEmployee.custodyItems?.join(', ') || ''}
                            onChange={e => setCurrentEmployee({ ...currentEmployee, custodyItems: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                        />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowEmployeeForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button onClick={handleSaveEmployee} className={voucherBtnPrimaryClass}>حفظ البيانات</button>
                </div>
            </div>
        </div>
    );

    const renderCommissionForm = () => (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-commission-title" style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 id="hr-commission-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><Award size={20} /> تسجيل استحقاق عمولة</h3>
                    <span className="flex-1" />
                    <button title="حفظ المستند" onClick={handleSaveCommission} className={voucherBtnPrimaryClass}><Save size={15} /> حفظ المستند</button>
                    <button title="إغلاق النافذة" onClick={() => setShowCommissionForm(false)} className={voucherIconBtnClass}><X size={16} /></button>
                </div>
                {formFeedback}
                <div className="grid gap-3 overflow-y-auto p-3">
                    <div>
                        <label htmlFor="hr-commission-1" className={voucherLabelClass}>الموظف المستحق</label>
                        <select id="hr-commission-1" title="الموظف المستحق للعمولة" className={voucherInputClass} value={currentCommission.employeeId || ''} onChange={e => setCurrentCommission({ ...currentCommission, employeeId: e.target.value })}>
                            <option value="">-- اختر موظف --</option>
                            {employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).map(e => <option key={e.id} value={e.id}>{e.name} — {(ROLES as Record<string, string>)[e.role] || e.role}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-commission-2" className={voucherLabelClass}>استيراد من عقد</label>
                            <input id="hr-commission-2"
                                title="استيراد من عقد"
                                type="text"
                                className={voucherInputClass}
                                list="contractsList"
                                placeholder="اختر رقم العقد..."
                                onChange={(e) => handleContractSelect(e.target.value)}
                            />
                            <datalist id="contractsList">
                                {contracts.map(c => (
                                    <option key={c.id} value={c.data?.number || c.id}>{c.data?.secondPartyName} - {c.data?.totalValue}</option>
                                ))}
                            </datalist>
                        </div>
                        <div>
                            <label htmlFor="hr-commission-3" className={voucherLabelClass}>رقم العقد المرجعي</label>
                            <input id="hr-commission-3" title="رقم العقد المرجعي" type="text" className={voucherInputClass} value={currentCommission.contractNumber || ''} onChange={e => setCurrentCommission({ ...currentCommission, contractNumber: e.target.value })} placeholder="CN-2024-..." />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-commission-4" className={voucherLabelClass}>تاريخ الاستحقاق</label>
                        <input id="hr-commission-4" title="تاريخ الاستحقاق" type="date" className={voucherInputClass} value={currentCommission.date || ''} onChange={e => setCurrentCommission({ ...currentCommission, date: e.target.value })} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-commission-5" className={voucherLabelClass}>قيمة العقد شامل الضريبة (ر.س) — تُحسب العمولة قبل الضريبة</label>
                            <input id="hr-commission-5" title="قيمة العقد" type="number" className={voucherInputClass} value={currentCommission.contractValue || ''} onChange={e => setCurrentCommission({ ...currentCommission, contractValue: parseFloat(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-commission-6" className={voucherLabelClass}>نسبة العمولة (%)</label>
                            <input id="hr-commission-6" title="نسبة العمولة" type="number" className={voucherInputClass} value={currentCommission.commissionPercentage || ''} onChange={e => setCurrentCommission({ ...currentCommission, commissionPercentage: parseFloat(e.target.value) })} />
                        </div>
                    </div>

                    <div className="rounded-md border border-brand-teal/40 bg-brand-teal-soft p-3 text-center">
                        <p className="text-xs text-green-800 font-bold mb-1">صافي العمولة المستحقة (على القيمة قبل الضريبة: {money(commissionRecordBasis(currentCommission as any))})</p>
                        <p className="text-2xl font-black tabular-nums text-brand-teal-dark">
                            {(commissionRecordBasis(currentCommission as any) * (currentCommission.commissionPercentage || 0) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} <span className="text-sm">ر.س</span>
                        </p>
                    </div>

                    <div>
                        <label htmlFor="hr-commission-trigger" className={voucherLabelClass}>شرط الاستحقاق (الأساس قبل الضريبة)</label>
                        <select id="hr-commission-trigger" title="شرط استحقاق العمولة" className={voucherInputClass} value={(currentCommission as any).accrualTrigger || 'contract'} onChange={e => setCurrentCommission({ ...currentCommission, accrualTrigger: e.target.value } as any)}>
                            <option value="contract">عند التعاقد</option>
                            <option value="collection">عند تحصيل العميل</option>
                            <option value="delivery">عند التسليم</option>
                        </select>
                        {(currentCommission as any).accrualTrigger !== 'contract' && (
                            <p className="m-0 font-bold text-slate-600">لن تدخل العمولة المسير قبل إثبات {(currentCommission as any).accrualTrigger === 'collection' ? 'التحصيل (مطالبة مدفوعة مرتبطة بالعقد أو مرجع سند قبض يسجله المعتمِد)' : 'التسليم (انتهاء العقد أو مرجع محضر يسجله المعتمِد)'}، ولا تُصرف لعقد ملغي.</p>
                        )}
                        <label htmlFor="hr-commission-7" className={voucherLabelClass}>ملاحظات</label>
                        <input id="hr-commission-7" title="ملاحظات" type="text" className={voucherInputClass} value={currentCommission.notes || ''} onChange={e => setCurrentCommission({ ...currentCommission, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowCommissionForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button onClick={handleSaveCommission} className={voucherBtnPrimaryClass}>حفظ المستند</button>
                </div>
            </div>
        </div>
    );

    const renderLoanForm = () => (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-loan-title" style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 id="hr-loan-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><DollarSign size={20} /> تسجيل سلفة جديدة</h3>
                    <span className="flex-1" />
                    <button title="حفظ السلفة" onClick={handleSaveLoan} className={voucherBtnPrimaryClass}><Save size={15} /> حفظ السلفة</button>
                    <button title="إغلاق النافذة" onClick={() => setShowLoanForm(false)} className={voucherIconBtnClass}><X size={16} /></button>
                </div>
                {formFeedback}
                <div className="grid gap-3 overflow-y-auto p-3">
                    <div>
                        <label htmlFor="hr-loan-1" className={voucherLabelClass}>الموظف</label>
                        <select id="hr-loan-1" title="الموظف" className={voucherInputClass} value={currentLoan.employeeId || ''} onChange={e => setCurrentLoan({ ...currentLoan, employeeId: e.target.value })}>
                            <option value="">-- اختر الموظف --</option>
                            {employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-loan-2" className={voucherLabelClass}>مبلغ السلفة (ريال)</label>
                            <input id="hr-loan-2" title="المبلغ" type="number" min={0.01} step={0.01} className={voucherInputClass} value={currentLoan.amount || ''} onChange={e => setCurrentLoan({ ...currentLoan, amount: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-loan-3" className={voucherLabelClass}>عدد الأقساط (أشهر)</label>
                            <input id="hr-loan-3" title="عدد الأقساط" type="number" min={1} step={1} className={voucherInputClass} value={currentLoan.installmentsCount || ''} onChange={e => setCurrentLoan({ ...currentLoan, installmentsCount: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        </div>
                    </div>
                    {currentLoan.amount && currentLoan.installmentsCount ? (
                        <div className="rounded-md border border-slate-300 bg-slate-50 p-3 text-center">
                            <p className="text-xs text-blue-800 font-bold mb-1">القسط الشهري</p>
                            <p className="text-2xl font-black tabular-nums text-brand-navy">
                                {calculateLoanInstallment(currentLoan.amount, currentLoan.installmentsCount).toLocaleString(undefined, { maximumFractionDigits: 2 })} <span className="text-sm">ر.س</span>
                            </p>
                        </div>
                    ) : null}
                    <div>
                        <label htmlFor="hr-loan-4" className={voucherLabelClass}>شهر البداية</label>
                        <input id="hr-loan-4" title="شهر البداية" placeholder="YYYY-MM" type="month" className={voucherInputClass} value={currentLoan.startDate || ''} onChange={e => setCurrentLoan({ ...currentLoan, startDate: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="hr-loan-5" className={voucherLabelClass}>ملاحظات / سبب السلفة</label>
                        <input id="hr-loan-5" title="ملاحظات" type="text" className={voucherInputClass} value={currentLoan.notes || ''} onChange={e => setCurrentLoan({ ...currentLoan, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowLoanForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button onClick={handleSaveLoan} className={voucherBtnPrimaryClass}>حفظ السلفة</button>
                </div>
            </div>
        </div>
    );

    const renderAttendanceForm = () => (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-attendance-title" style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 id="hr-attendance-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><Calendar size={20} /> تسجيل حضور وغياب شهري</h3>
                    <span className="flex-1" />
                    <button title="حفظ السجل" onClick={handleSaveAttendance} className={voucherBtnPrimaryClass}><Save size={15} /> حفظ السجل</button>
                    <button title="إغلاق النافذة" onClick={() => setShowAttendanceForm(false)} className={voucherIconBtnClass}><X size={16} /></button>
                </div>
                {formFeedback}
                <div className="grid gap-3 overflow-y-auto p-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-attendance-1" className={voucherLabelClass}>الموظف</label>
                            <select id="hr-attendance-1" title="الموظف" className={voucherInputClass} value={currentAttendance.employeeId || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, employeeId: e.target.value })}>
                                <option value="">-- اختر --</option>
                                {employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="hr-attendance-2" className={voucherLabelClass}>شهر التقرير</label>
                            <input id="hr-attendance-2" title="شهر التقرير" placeholder="YYYY-MM" type="month" className={voucherInputClass} value={currentAttendance.month || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, month: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-attendance-3" className={`${voucherLabelClass} text-red-700`}>أيام الغياب (بدون عذر)</label>
                            <input id="hr-attendance-3" title="أيام الغياب" type="number" min={0} step="0.5" className={voucherInputClass} value={currentAttendance.absenceDays ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, absenceDays: e.target.value === '' ? 0 : Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-attendance-4" className={`${voucherLabelClass} text-amber-700`}>ساعات التأخير</label>
                            <input id="hr-attendance-4" title="ساعات التأخير" type="number" min={0} step="0.5" className={voucherInputClass} value={currentAttendance.delayHours ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, delayHours: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <label htmlFor="hr-overtime-hours" className={voucherLabelClass}>ساعات العمل الإضافي</label>
                            <input id="hr-overtime-hours" type="number" min={0} step="0.01" className={voucherInputClass} value={currentAttendance.overtimeHours ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeHours: Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-overtime-rate" className={voucherLabelClass}>أجر الساعة الإضافية (ر.س) — فارغ = مشتق (الأساسي/30/8)×150%</label>
                            <input id="hr-overtime-rate" type="number" min={0} step="0.01" className={voucherInputClass} value={currentAttendance.overtimeRate ?? ''} placeholder={String(overtimeDerivedRate(employees.find(e => e.id === currentAttendance.employeeId) || {}))} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeRate: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-overtime-rest-hours" className={voucherLabelClass}>ساعات يوم راحة/عطلة</label>
                            <input id="hr-overtime-rest-hours" type="number" min={0} step="0.01" className={voucherInputClass} value={currentAttendance.overtimeRestDayHours ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeRestDayHours: Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-overtime-override" className={voucherLabelClass}>سبب تعديل أجر الساعة عن المشتق (عند الحاجة)</label>
                            <input id="hr-overtime-override" type="text" className={voucherInputClass} value={currentAttendance.overtimeRateOverrideReason || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeRateOverrideReason: e.target.value })} />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-attendance-5" className={voucherLabelClass}>ملاحظات إضافية</label>
                        <input id="hr-attendance-5" title="ملاحظات" type="text" className={voucherInputClass} value={currentAttendance.notes || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowAttendanceForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button onClick={handleSaveAttendance} className={voucherBtnPrimaryClass}>حفظ السجل</button>
                </div>
            </div>
        </div>
    );

    const renderLeaveForm = () => (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-leave-title" style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md">
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h3 id="hr-leave-title" className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><Calendar size={20} /> رفع طلب إجازة</h3>
                    <span className="flex-1" />
                    <button title="رفع الطلب" onClick={handleSaveLeave} className={voucherBtnPrimaryClass}><Save size={15} /> رفع الطلب</button>
                    <button title="إغلاق النافذة" onClick={() => setShowLeaveForm(false)} className={voucherIconBtnClass}><X size={16} /></button>
                </div>
                {formFeedback}
                <div className="grid gap-3 overflow-y-auto p-3">
                    <div>
                        <label htmlFor="hr-leave-1" className={voucherLabelClass}>الموظف</label>
                        <select id="hr-leave-1" title="الموظف" className={voucherInputClass} value={currentLeave.employeeId || ''} onChange={e => setCurrentLeave({ ...currentLeave, employeeId: e.target.value })}>
                            <option value="">-- اختر --</option>
                            {employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label htmlFor="hr-leave-2" className={voucherLabelClass}>تاريخ البداية</label>
                            <input id="hr-leave-2" title="البداية" type="date" className={voucherInputClass} value={currentLeave.startDate || ''} onChange={e => setCurrentLeave({ ...currentLeave, startDate: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-leave-3" className={voucherLabelClass}>تاريخ النهاية</label>
                            <input id="hr-leave-3" title="النهاية" type="date" className={voucherInputClass} value={currentLeave.endDate || ''} onChange={e => setCurrentLeave({ ...currentLeave, endDate: e.target.value })} />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-leave-4" className={voucherLabelClass}>نوع الإجازة</label>
                        <select id="hr-leave-4" title="النوع" className={voucherInputClass} value={currentLeave.type || 'annual'} onChange={e => setCurrentLeave({ ...currentLeave, type: e.target.value as any })}>
                            <option value="annual">سنوية مدفوعة (تخصم من الرصيد)</option>
                            <option value="sick">مرضية مدفوعة</option>
                            <option value="unpaid">بدون راتب (يخصم غياب)</option>
                        </select>
                    </div>
                    <div>
                        <label htmlFor="hr-leave-5" className={voucherLabelClass}>مبررات إضافية / عذر طبي</label>
                        <input id="hr-leave-5" title="ملاحظات" type="text" className={voucherInputClass} value={currentLeave.notes || ''} onChange={e => setCurrentLeave({ ...currentLeave, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-300 bg-slate-50 px-3 py-2">
                    <button onClick={() => setShowLeaveForm(false)} className={voucherBtnClass}>إلغاء</button>
                    <button onClick={handleSaveLeave} className={voucherBtnPrimaryClass}>رفع الطلب</button>
                </div>
            </div>
        </div>
    );

    const renderEmployeeStatement = () => {
        if (!viewStatementEmployeeId) return null;
        const employee = employees.find(e => e.id === viewStatementEmployeeId);
        if (!employee) return null;

        const employeePayrolls = payrolls.filter(p => p.employeeId === employee.id && (p.status === 'paid' || p.status === 'partial'));
        const payments = employeePayments.filter(p => p.employeeId === employee.id && p.status === 'completed');
        const empCommissions = commissions.filter(c => c.employeeId === employee.id && c.status === 'paid');

        const standaloneCommissions = empCommissions.filter(c => !employeePayrolls.some(p => c.payrollId ? p.id === c.payrollId : p.month === c.approvalDate?.slice(0, 7))).reduce((sum, c) => sum + c.commissionAmount, 0);

        const totalEntitlements = employeePayrolls.reduce((sum, p) => sum + p.netSalary, 0) + standaloneCommissions;
        const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);

        return (
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4 print:static print:bg-white print:p-0" role="dialog" aria-modal="true" aria-label={`كشف حساب موظف ${employee.name}`}>
                <div style={voucherFontStyle} className="flex max-h-[95dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-md border border-slate-300 bg-white text-[13px] text-brand-ink sm:rounded-md print:max-h-none print:max-w-none print:overflow-visible print:border-0">
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                        <h3 className="m-0 flex items-center gap-1.5 text-[15px] font-black text-brand-navy"><FileSpreadsheet size={16} className="text-brand-teal" /> كشف حساب موظف: {employee.name}</h3>
                        <span className="flex-1" />
                        <button title="طباعة كشف حساب الموظف" onClick={() => { void printDocument(); }} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                        <ShareButton elementId="printable-area" fileName={`كشف_حساب_${employee.name}`} documentTitle={`كشف حساب موظف ${employee.name}`} className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                        <button title="إغلاق كشف الحساب" onClick={() => setViewStatementEmployeeId(null)} className={voucherIconBtnClass}><X size={16} /></button>
                    </div>
                    <div className="flex-1 overflow-y-auto bg-brand-surface p-3 print:overflow-visible print:bg-white print:p-0">
                        <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className="jf-print-doc jf-hr-print relative mx-auto w-full max-w-[980px] rounded-md border border-slate-400 bg-white p-3.5 text-brand-ink print:max-w-none print:border-0 print:p-0">
                            {printHeader('JEELCO Elevators — جيلكو المالية | JEELCO Finance')}
                            <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">كشف حساب موظف</h2></div>
                            <p className="mb-3 text-center font-extrabold text-slate-600">
                                {employee.name} · {ROLES[employee.role as EmployeeRole] || employee.role} · الهوية/الإقامة: <span dir="ltr">{maskId(employee.nationalId)}</span> · تاريخ المباشرة: <span dir="ltr">{employee.joinDate}</span>
                            </p>
                            <div className="mb-3 grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
                                <div className="rounded-md border border-brand-teal/40 bg-brand-teal-soft p-3 text-center">
                                    <p className="m-0 font-extrabold text-slate-600">إجمالي المستحقات</p>
                                    <p className="m-0 text-xl font-black tabular-nums text-brand-teal-dark" dir="ltr">{money(totalEntitlements)}</p>
                                </div>
                                <div className="rounded-md border border-slate-300 bg-slate-50 p-3 text-center">
                                    <p className="m-0 font-extrabold text-slate-600">إجمالي المنصرف</p>
                                    <p className="m-0 text-xl font-black tabular-nums text-brand-navy" dir="ltr">{money(totalPaid)}</p>
                                </div>
                                <div className={`rounded-md border p-3 text-center ${totalEntitlements - totalPaid > 0 ? 'border-red-300 bg-red-50' : 'border-slate-300 bg-slate-50'}`}>
                                    <p className="m-0 font-extrabold text-slate-600">الرصيد المتبقي</p>
                                    <p className={`m-0 text-xl font-black tabular-nums ${totalEntitlements - totalPaid > 0 ? 'text-red-700' : 'text-slate-700'}`} dir="ltr">{money(totalEntitlements - totalPaid)}</p>
                                </div>
                            </div>
                            <h3 className={voucherSectionTitleClass}>تفاصيل الحركات</h3>
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[720px] border-collapse text-right print:min-w-0 print:table-fixed">
                                    <colgroup><col className="w-[16%]" /><col className="w-[44%]" /><col className="w-[20%]" /><col className="w-[20%]" /></colgroup>
                                    <thead>
                                        <tr>
                                            <th className={voucherThClass}>التاريخ/الشهر</th>
                                            <th className={voucherThClass}>البيان</th>
                                            <th className={voucherThClass}>دائن (مستحقات)</th>
                                            <th className={voucherThClass}>مدين (مدفوعات)</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {employeePayrolls.map(pr => (
                                            <tr key={pr.id} className="hover:bg-[#f4f8f8]">
                                                <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{pr.month}</td>
                                                <td className={`${voucherTdClass} whitespace-normal break-words font-bold`}>
                                                    راتب شهر <span dir="ltr">{pr.month}</span>
                                                    {pr.commissions > 0 && <span className="font-extrabold text-brand-teal"> (شامل عمولات: {money(pr.commissions)})</span>}
                                                </td>
                                                <td className={`${voucherTdClass} font-black tabular-nums text-brand-teal-dark`} dir="ltr">{money(pr.netSalary)}</td>
                                                <td className={voucherTdClass}>—</td>
                                            </tr>
                                        ))}
                                        {payments.map(pm => (
                                            <tr key={pm.id} className="hover:bg-[#f4f8f8]">
                                                <td className={`${voucherTdClass} tabular-nums text-slate-500`} dir="ltr">{pm.date}</td>
                                                <td className={`${voucherTdClass} whitespace-normal break-words font-bold`}>{pm.description} (سند صرف)</td>
                                                <td className={voucherTdClass}>—</td>
                                                <td className={`${voucherTdClass} font-black tabular-nums text-red-700`} dir="ltr">{money(pm.amount)}</td>
                                            </tr>
                                        ))}
                                        {employeePayrolls.length === 0 && payments.length === 0 && (
                                            <tr><td colSpan={4} className="p-10 text-center font-bold text-slate-400">لا توجد حركات مالية مسجلة.</td></tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            {printSignatures(['توقيع الموظف', 'المحاسب', 'المدير'])}
                        </div>
                    </div>
                </div>
            </div>
        )

    };

    const printHeader = (subtitle: string) => (
        <header className="flex items-center justify-between gap-4 rounded border-b-[3px] border-brand-teal bg-brand-navy px-3.5 py-2.5 text-white">
            <div className="flex items-center gap-3">
                {config?.logo && <img src={config.logo} alt="جيلكو للمصاعد" className="h-11 max-w-[40mm] rounded bg-white object-contain p-1" />}
                <div>
                    <b className="text-[17px] font-black">{config?.headerTitle || 'جيلكو للمصاعد'}</b>
                    <div className="text-[11px] font-bold text-brand-navy-soft">{subtitle}</div>
                </div>
            </div>
            {(config?.commercialRegistration || config?.taxNumber) && (
                <div className="text-left text-[11px] font-bold text-brand-navy-soft">
                    {config.commercialRegistration && <div>سجل تجاري<br /><b dir="ltr" className="text-[13px] text-white">{config.commercialRegistration}</b></div>}
                    {config.taxNumber && <div>الرقم الضريبي<br /><b dir="ltr" className="text-[13px] text-white">{config.taxNumber}</b></div>}
                </div>
            )}
        </header>
    );

    const printSignatures = (labels: string[]) => (
        <div className="jf-keep">
            {config?.stamp && <img src={config.stamp} alt="ختم الشركة" onError={(e) => { e.currentTarget.style.display = 'none'; }} className="mx-auto mt-4 h-[104px] w-[104px] -rotate-6 object-contain opacity-90 mix-blend-multiply print:mt-2 print:h-[64px] print:w-[64px]" />}
            <div className="mt-9 grid grid-cols-3 gap-4 text-center font-extrabold text-slate-600 print:mt-4">
                {labels.map(label => <div key={label} className="border-t border-slate-400 pt-1.5">{label}</div>)}
            </div>
        </div>
    );

    const payrollStatusLabel = (record: PayrollRecord) =>
        record.status === 'paid' ? 'معتمد ومصروف' : record.status === 'partial' ? 'مصروف جزئيًا' : 'قيد المراجعة';

    /* Print/PDF only ever receives saved (approved) payrolls or saved commissions;
       a pending generated payroll is blocked at its button and banner-marked here. */
    const renderPrintOverlay = () => {
        if (!printPayroll && !printCommission) return null;
        const close = () => { setPrintPayroll(null); setPrintCommission(null); };
        const title = printCommission ? 'كشف عمولة' : printPayroll?.kind === 'payslip' ? 'كشف راتب' : 'مسير رواتب معتمد';
        const fileName = printCommission
            ? `عمولة_${printCommission.employeeName}`
            : printPayroll?.kind === 'payslip'
                ? `كشف_راتب_${printPayroll.records[0]?.employeeName}_${printPayroll.records[0]?.month}`
                : `مسير_رواتب_${printPayroll?.records[0]?.month}`;
        const records = printPayroll?.records || [];
        const hasPending = records.some(r => r.status === 'pending');
        const allowances = (r: PayrollRecord) => r.housingAllowance + r.transportAllowance + r.otherAllowances;
        const deductions = (r: PayrollRecord) => r.gosiDeduction + r.loanDeduction + r.absenceDeduction + r.otherDeductions;

        return (
            <div className="fixed inset-0 z-[60] overflow-y-auto bg-brand-surface print:static print:overflow-visible print:bg-white" dir="rtl" style={voucherFontStyle}>
                <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-slate-300 bg-white px-3 py-2">
                    <h2 className="m-0 text-[15px] font-black text-brand-navy">{title}</h2>
                    <span className="flex-1" />
                    <button title="رجوع للموارد البشرية" onClick={close} className={voucherBtnClass}><ArrowLeft size={15} /> رجوع</button>
                    <button title={hasPending ? 'احفظ واعتمد المسير أولًا' : `طباعة ${title}`} onClick={() => { void printDocument(); }} disabled={hasPending} className={voucherBtnClass}><Printer size={15} /> طباعة</button>
                    <ShareButton disabled={hasPending} disabledTitle="احفظ واعتمد المسير أولًا" elementId="printable-area" fileName={fileName} documentTitle={title} className="[&>button]:min-h-10 sm:[&>button]:min-h-8 [&>button]:justify-center [&>button]:rounded" />
                </header>
                <div className="mx-auto grid max-w-[1100px] gap-3 p-3 print:block print:max-w-none print:p-0">
                    <div id="printable-area" lang="ar" dir="rtl" style={voucherFontStyle} className={`${printPayroll?.kind === 'register' ? 'jf-print-doc-landscape' : 'jf-print-doc'} jf-hr-print relative mx-auto w-full max-w-[980px] rounded-md border border-slate-400 bg-white p-3.5 text-[13px] text-brand-ink print:max-w-none print:border-0 print:p-0`}>
                        {hasPending && <div className="jf-draft-banner mb-3 border border-amber-200 bg-amber-50 p-2 text-center text-sm font-bold text-amber-900">مسودة غير محفوظة — احفظ واعتمد المسير أولًا</div>}
                        {printHeader('JEELCO Elevators — جيلكو المالية | JEELCO Finance')}
                        <div className="mt-4 text-center"><h2 className="m-0 text-[22px] font-black text-brand-navy">{title}</h2></div>

                        {printCommission && (
                            <>
                                <p className="mb-3 text-center font-extrabold text-slate-600">
                                    الموظف: {printCommission.employeeName} · تاريخ الاستحقاق: <span dir="ltr">{printCommission.date}</span>
                                    {printCommission.contractNumber && <> · العقد: <span dir="ltr">{printCommission.contractNumber}</span></>}
                                </p>
                                <dl className="m-0 overflow-hidden rounded border border-slate-300">
                                    {[
                                        ['قيمة العقد شامل الضريبة', moneyPlain(printCommission.contractValue)],
                                        ['الأساس قبل الضريبة', moneyPlain(commissionRecordBasis(printCommission))],
                                        ['نسبة العمولة', `${printCommission.commissionPercentage}%`],
                                        ['صافي العمولة المستحقة', moneyPlain(printCommission.commissionAmount)],
                                        ['الحالة', printCommission.status === 'paid' ? 'تم الصرف' : printCommission.status === 'approved' ? 'معتمدة' : 'معلقة'],
                                        ...(printCommission.approvalDate ? [['تاريخ الاعتماد', printCommission.approvalDate]] : []),
                                        ...(printCommission.paymentDate ? [['تاريخ الصرف', printCommission.paymentDate]] : []),
                                        ...(printCommission.notes ? [['ملاحظات', printCommission.notes]] : []),
                                    ].map(([label, value]) => (
                                        <div key={label} className="grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr]">
                                            <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                                            <dd className="m-0 break-words px-3 py-2 font-bold tabular-nums">{value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </>
                        )}

                        {printPayroll?.kind === 'payslip' && records[0] && (() => {
                            const r = records[0];
                            const rows: Array<[string, string]> = [
                                ['الموظف', r.employeeName],
                                ['شهر الراتب', r.month],
                                ['الراتب الأساسي', moneyPlain(r.basicSalary)],
                                ['بدل السكن', moneyPlain(r.housingAllowance)],
                                ['بدل النقل', moneyPlain(r.transportAllowance)],
                                ['بدلات أخرى', moneyPlain(r.otherAllowances)],
                                ['عمولات معتمدة', moneyPlain(r.commissions)],
                                [`عمل إضافي معتمد (${r.overtimeHours ?? 0} ساعة${(r.overtimeRestDayHours ?? 0) > 0 ? ` + ${r.overtimeRestDayHours} راحة/عطلة` : ''})`, moneyPlain(r.overtimeAmount ?? 0)],
                                ['مكافآت', moneyPlain(r.bonuses)],
                                ['خصم التأمينات (حصة الموظف)', moneyPlain(r.gosiDeduction)],
                                ['تأمينات صاحب العمل (تكلفة شركة، لا تُخصم)', moneyPlain(r.employerGosiAmount ?? 0)],
                                ['خصم سلفة', moneyPlain(r.loanDeduction)],
                                ['خصم غياب/تأخير', moneyPlain(r.absenceDeduction)],
                                ['خصومات أخرى', moneyPlain(r.otherDeductions)],
                                ['صافي الراتب', moneyPlain(r.netSalary)],
                                ['المدفوع', moneyPlain(getPaidPayrollAmount(r))],
                                ['المتبقي', moneyPlain(getPayrollRemaining(r))],
                                ['الحالة', payrollStatusLabel(r)],
                            ];
                            return (
                                <dl className="m-0 mt-3 overflow-hidden rounded border border-slate-300">
                                    {rows.map(([label, value]) => (
                                        <div key={label} className={`grid grid-cols-[118px_1fr] border-b border-slate-200 last:border-b-0 sm:grid-cols-[170px_1fr] ${label === 'صافي الراتب' ? 'bg-brand-teal-soft' : ''}`}>
                                            <dt className="bg-slate-100 px-3 py-2 font-black text-slate-600">{label}</dt>
                                            <dd className={`m-0 break-words px-3 py-2 tabular-nums ${label === 'صافي الراتب' ? 'font-black text-brand-teal-dark' : 'font-bold'}`}>{value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            );
                        })()}

                        {printPayroll?.kind === 'register' && (
                            <>
                                <p className="mb-3 text-center font-extrabold text-slate-600">
                                    شهر <span dir="ltr">{records[0]?.month}</span> · {records.length} موظف
                                </p>
                                <div className="overflow-x-auto">
                                    <table className="w-full min-w-[900px] border-collapse text-right print:min-w-0 print:table-fixed">
                                        <colgroup>{['19%','8.5%','8%','9%','7%','8%','8%','7.5%','9%','8%','8%','10%'].map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
                                        <thead>
                                            <tr>
                                                {['الموظف', 'الأساسي', 'البدلات', 'عمولات/إضافي', 'مكافآت', 'التأمينات', 'سلف/غياب', 'خصومات أخرى', 'الصافي', 'المدفوع', 'المتبقي', 'الحالة'].map(h => (
                                                    <th key={h} className={voucherThClass}>{h}</th>
                                                ))}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {records.map(r => (
                                                <tr key={r.id}>
                                                    <td className={`${voucherTdClass} whitespace-normal break-words font-black`}>{r.employeeName}</td>
                                                    {[r.basicSalary, allowances(r), r.commissions + (r.overtimeAmount ?? 0), r.bonuses, r.gosiDeduction, r.loanDeduction + r.absenceDeduction, r.otherDeductions].map((v, i) => (
                                                        <td key={i} className={`${voucherTdClass} tabular-nums print:whitespace-normal`} dir="ltr">{moneyPlain(v)}</td>
                                                    ))}
                                                    <td className={`${voucherTdClass} font-black tabular-nums text-brand-teal-dark print:whitespace-normal`} dir="ltr">{moneyPlain(r.netSalary)}</td>
                                                    <td className={`${voucherTdClass} tabular-nums print:whitespace-normal`} dir="ltr">{moneyPlain(getPaidPayrollAmount(r))}</td>
                                                    <td className={`${voucherTdClass} tabular-nums print:whitespace-normal`} dir="ltr">{moneyPlain(getPayrollRemaining(r))}</td>
                                                    <td className={`${voucherTdClass} print:whitespace-normal`}>{payrollStatusLabel(r)}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                        <tfoot>
                                            <tr className="bg-slate-50">
                                                <td className={`${voucherTdClass} font-black text-brand-navy`}>الإجمالي</td>
                                                {[records.reduce((sum, r) => sum + r.basicSalary, 0),
                                                  records.reduce((sum, r) => sum + allowances(r), 0),
                                                  records.reduce((sum, r) => sum + r.commissions + (r.overtimeAmount ?? 0), 0),
                                                  records.reduce((sum, r) => sum + r.bonuses, 0),
                                                  records.reduce((sum, r) => sum + r.gosiDeduction, 0),
                                                  records.reduce((sum, r) => sum + r.loanDeduction + r.absenceDeduction, 0),
                                                  records.reduce((sum, r) => sum + r.otherDeductions, 0),
                                                  records.reduce((sum, r) => sum + r.netSalary, 0),
                                                  records.reduce((sum, r) => sum + getPaidPayrollAmount(r), 0),
                                                  records.reduce((sum, r) => sum + getPayrollRemaining(r), 0),
                                                ].map((v, i) => (
                                                    <td key={i} className={`${voucherTdClass} font-black tabular-nums text-brand-navy print:whitespace-normal`} dir="ltr">{moneyPlain(v)}</td>
                                                ))}
                                                <td className={voucherTdClass} />
                                            </tr>
                                        </tfoot>
                                    </table>
                                </div>
                                <p className="mb-0 mt-2 font-bold text-slate-500">إجمالي الاستقطاعات: {money(records.reduce((sum, r) => sum + deductions(r), 0))}</p>
                            </>
                        )}
                        {printSignatures(printPayroll?.kind === 'payslip' ? ['توقيع الموظف', 'المحاسب', 'المدير'] : ['إعداد', 'مراجعة', 'اعتماد'])}
                    </div>
                </div>
            </div>
        );
    };


    return (
        <div dir="rtl" style={voucherFontStyle} className="flex-1 overflow-auto bg-brand-surface text-[13px] text-brand-ink print:overflow-visible print:bg-white">
            {hrPrintAnchor}
            <header className="no-print sticky top-0 z-20 flex items-center gap-2.5 border-b border-slate-300 bg-white px-3 py-2">
                <h1 className="m-0 flex items-center gap-2 text-[15px] font-black text-brand-navy"><Users size={17} className="text-brand-teal" /> الموارد البشرية والعمولات</h1>
                <div className="hidden max-w-[420px] flex-1 sm:block">
                    <input title="بحث بالاسم، الهوية، الجوال" type="search" placeholder="بحث بالاسم، الهوية، الجوال…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
                </div>
                {currentUser?.name && (
                    <div className="ms-auto flex items-center gap-2 font-extrabold text-slate-700">
                        <span className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-teal font-black text-white">{currentUser.name.trim().charAt(0) || 'م'}</span>
                        <span className="hidden sm:inline">{currentUser.name}</span>
                    </div>
                )}
            </header>
            <div className="mx-auto grid max-w-[1400px] gap-3 p-3 pb-20 sm:pb-3">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex flex-wrap gap-1.5">
                        {HR_TABS.map(tab => (
                            <button key={tab.id} aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}
                                className={`min-h-10 rounded border px-3.5 py-1.5 font-extrabold transition sm:min-h-8 ${activeTab === tab.id ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
                                {tab.label}
                            </button>
                        ))}
                    </div>
                    <span className="flex-1" />
                    {canEnterHR && activeTab === 'employees' && (
                        <button title="تسجيل موظف جديد" onClick={() => { setCurrentEmployee({ role: 'technician', custodyItems: [], status: 'active' }); setShowEmployeeForm(true); }} className={voucherBtnPrimaryClass}>
                            <UserPlus size={15} /> موظف جديد
                        </button>
                    )}
                    {canEnterHR && activeTab === 'commissions' && (
                        <button title="تسجيل عمولة" onClick={() => { setCurrentCommission({ status: 'pending', date: riyadhDateString() }); setShowCommissionForm(true); }} className={voucherBtnPrimaryClass}>
                            <Plus size={15} /> تسجيل عمولة
                        </button>
                    )}
                    {canEnterHR && activeTab === 'loans' && (
                        <button title="تسجيل سلفة جديدة" onClick={() => { setCurrentLoan({ status: 'active', startDate: riyadhDateString().slice(0, 7) }); setShowLoanForm(true); }} className={voucherBtnPrimaryClass}>
                            <Plus size={15} /> سلفة جديدة
                        </button>
                    )}
                    {canEnterHR && activeTab === 'attendance' && (
                        <button title="تسجيل غياب أو تأخير" onClick={() => { setCurrentAttendance({ month: riyadhDateString().slice(0, 7), absenceDays: 0, delayHours: 0 }); setShowAttendanceForm(true); }} className={voucherBtnPrimaryClass}>
                            <Plus size={15} /> تسجيل غياب/تأخير
                        </button>
                    )}
                    {canEnterHR && activeTab === 'leaves' && (
                        <button title="رفع طلب إجازة" onClick={() => { setCurrentLeave({ status: 'pending', type: 'annual' }); setShowLeaveForm(true); }} className={voucherBtnPrimaryClass}>
                            <Plus size={15} /> طلب إجازة
                        </button>
                    )}
                </div>
                <p className="m-0 font-bold text-slate-600">إدارة شؤون الموظفين والرواتب والسلف والحضور والإجازات والعمولات والعهد.</p>
                {(hrSyncStatus === 'syncing' || hrSyncStatus === 'idle') && employees.length === 0 && (
                    <p role="status" className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">جارٍ تحميل بيانات الموظفين من السحابة… الأعداد تظهر بعد اكتمال التحميل، ولا تعني صفر موظفين.</p>
                )}
                <VoucherStats items={[
                    { label: 'الموظفون على رأس العمل', value: (hrSyncStatus === 'syncing' || hrSyncStatus === 'idle') && employees.length === 0 ? '…' : String(stats.activeCount) },
                    { label: 'إجمالي الرواتب الأساسية الشهرية', value: money(stats.totalSalaries), tone: 'teal' },
                    { label: 'عمولات مدفوعة', value: money(stats.paidCommissions) },
                    { label: 'عمولات قيد الانتظار', value: money(stats.pendingCommissions), tone: 'red' },
                ]} />

                {canManageHR && (() => {
                    const allAlerts = employees.flatMap(emp => employeeAlerts(emp, riyadhDateString())
                        .map(alert => ({ emp, alert })));
                    if (!allAlerts.length) return null;
                    return (
                        <section className="rounded-md border border-amber-300 bg-amber-50 p-3" aria-label="تنبيهات ملفات الموظفين">
                            <h2 className="m-0 mb-1 text-sm font-black text-amber-900">تنبيهات انتهاء وجودة بيانات ({allAlerts.length}) — تُعرض للمدير ولا تُصحَّح صامتًا</h2>
                            <ul className="m-0 list-none p-0 font-bold text-amber-900">
                                {allAlerts.slice(0, 20).map(({ emp, alert }, i) => (
                                    <li key={i}>{emp.name}: {alert.text}</li>
                                ))}
                            </ul>
                            {allAlerts.length > 20 && <p className="m-0 font-bold text-amber-800">و{allAlerts.length - 20} تنبيهًا آخر في بطاقات الموظفين.</p>}
                        </section>
                    );
                })()}

                {/* Employees View */}
                {activeTab === 'employees' && (
                    <div className="grid gap-3">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>الفلاتر</h2>
                            <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                                <div className="col-span-2 lg:col-span-1">
                                    <label className={voucherLabelClass} htmlFor="hr-employee-search">بحث</label>
                                    <div className="relative">
                                        <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                        <input id="hr-employee-search" title="بحث بالاسم، الهوية، الجوال" type="search" placeholder="الاسم، الهوية، الجوال…"
                                            value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                    </div>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-employee-role-filter">القسم</label>
                                    <select id="hr-employee-role-filter" title="تصفية الوظائف" value={roleFilter}
                                        onChange={e => setRoleFilter(e.target.value as EmployeeRole | 'all')} className={voucherInputClass}>
                                        <option value="all">جميع الأقسام</option>
                                        {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-employee-status-filter">الحالة الوظيفية</label>
                                    <select id="hr-employee-status-filter" title="تصفية بالحالة الوظيفية" value={statusFilter}
                                        onChange={e => setStatusFilter(e.target.value as EmployeeStatus | 'all')} className={voucherInputClass}>
                                        <option value="all">جميع الحالات</option>
                                        {Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                                    </select>
                                </div>
                            </div>
                            <p role="status" className="mb-0 mt-2 font-bold text-slate-500">الموظفون المعروضون: {visibleEmployees.length} من {employees.length}</p>
                        </section>

                        {visibleEmployees.length === 0 && <p role="status" className="m-0 rounded-md border border-slate-300 bg-white p-10 text-center font-bold text-slate-400">{(hrSyncStatus === 'syncing' || hrSyncStatus === 'idle') && employees.length === 0 ? 'جارٍ تحميل الموظفين…' : 'لا يوجد موظفون يطابقون البحث أو التصفية.'}</p>}
                        {/* Grid */}
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                            {pageSlice<any>(visibleEmployees, listPage).map(emp => (
                                <div key={emp.id} className="flex flex-col overflow-hidden rounded-md border border-slate-300 bg-white">
                                    <div className="flex items-start justify-between gap-2 border-b border-slate-200 p-3">
                                        <div className="flex gap-3">
                                            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-teal text-lg font-black text-white">
                                                {emp.name.charAt(0)}
                                            </div>
                                            <div>
                                                <h3 className="m-0 break-words font-black text-slate-900">{emp.name}</h3>
                                                <p className="m-0 font-bold text-slate-500">{(ROLES as Record<string, string>)[emp.role] || emp.role}</p>
                                            </div>
                                        </div>
                                        <span className={`inline-block shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-black ${STATUSES[normalizeEmployeeStatus(emp.status) as EmployeeStatus].color}`}>
                                            {STATUSES[normalizeEmployeeStatus(emp.status) as EmployeeStatus].label}
                                        </span>
                                    </div>
                                    <div className="grid flex-1 gap-2 p-3">
                                        <div className="flex items-center justify-between gap-2 text-slate-600">
                                            <span className="font-extrabold">إجمالي الراتب</span>
                                            <span className="font-black tabular-nums text-brand-navy">
                                                {money((emp.basicSalary || 0) + (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0))}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-slate-600">
                                            <span className="font-extrabold">الراتب الأساسي</span>
                                            <span className="font-bold tabular-nums text-slate-600">{money(emp.basicSalary)}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-slate-600">
                                            <span className="font-extrabold">رقم الجوال</span>
                                            <span className="font-bold tabular-nums text-slate-900" dir="ltr">{emp.phone}</span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-slate-600">
                                            <span className="font-extrabold">تاريخ المباشرة</span>
                                            <span className="font-bold tabular-nums text-slate-900">{emp.joinDate}</span>
                                        </div>
                                        {(emp.department || emp.managerId) && (
                                            <div className="flex items-center justify-between gap-2 text-slate-600">
                                                <span className="font-extrabold">القسم / المدير المباشر</span>
                                                <span className="font-bold text-slate-900">{emp.department || '—'}{emp.managerId ? ` / ${employeeName(emp.managerId)}` : ''}</span>
                                            </div>
                                        )}
                                        <div className="flex items-center justify-between gap-2 text-slate-600">
                                            <span className="font-extrabold">رصيد الإجازة السنوية</span>
                                            <span className="font-bold tabular-nums text-slate-900">{emp.annualLeaveBalance ?? 0} يوم · متراكم تقديري {accruedLeaveEntitlement(emp, riyadhDateString())} يوم</span>
                                        </div>
                                        {employeeAlerts(emp, riyadhDateString()).length > 0 && (
                                            <ul className="m-0 list-none rounded border border-amber-200 bg-amber-50 p-2 font-bold text-amber-900">
                                                {employeeAlerts(emp, riyadhDateString()).map((alert, i) => <li key={i}>{alert.text}</li>)}
                                            </ul>
                                        )}
                                    </div>
                                    {emp.custodyItems.length > 0 && (
                                        <div className="border-t border-slate-200 bg-slate-50 p-3">
                                            <p className="m-0 mb-2 flex items-center gap-1 font-extrabold text-slate-600"><Wrench size={13} /> العهد المسلمة:</p>
                                            <div className="flex flex-wrap gap-1">
                                                {emp.custodyItems.map((item: string, i: number) => (
                                                    <span key={i} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 font-extrabold text-slate-700">{item}</span>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 p-2">
                                        <button title="مكافأة نهاية الخدمة" onClick={() => {
                                            const total = (emp.basicSalary || 0) + (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0);
                                            const eos = calculateEOS(emp, total);
                                            alert(`مكافأة نهاية الخدمة التقديرية للموظف ${emp.name}:\n\nتاريخ المباشرة: ${emp.joinDate}\n${normalizeEmployeeStatus(emp.status) === 'terminated' ? `تاريخ إنهاء الخدمة: ${(emp as any).terminationDate || 'غير مسجل'}\nسبب الإنهاء: ${TERMINATION_REASONS[(emp as any).terminationReason] || 'غير مسجل'}\n` : ''}الراتب الإجمالي: ${total} ريال\n\nالمكافأة المستحقة: ${eos.toLocaleString(undefined, {maximumFractionDigits:2})} ريال`);
                                        }} className={voucherBtnClass}><Award size={14} /> نهاية الخدمة</button>

                                        <button title="كشف حساب موظف" onClick={() => setViewStatementEmployeeId(emp.id)} className={voucherBtnClass}><FileSpreadsheet size={14} /> كشف الحساب</button>

                                        {canEnterHR && <div className="ms-auto flex gap-1">
                                            <button title="تعديل الموظف" onClick={() => { setCurrentEmployee(emp); setShowEmployeeForm(true); }} className={voucherIconBtnClass}><Edit size={16} /></button>
                                            {canManageHR && hasPermission('delete_records') && normalizeEmployeeStatus(emp.status) !== 'terminated' && <button title="أرشفة الموظف" onClick={() => archiveEmployee(emp)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={16} /></button>}
                                        </div>}
                                    </div>
                                </div>
                            ))}
                        </div>
                        <ListPager total={visibleEmployees.length} page={listPage} onPage={setListPage} />
                    </div>
                )}

                {/* Commissions View */}
                {activeTab === 'commissions' && (
                    <div className="grid gap-3">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>العمولات</h2>
                            <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                                <div className="col-span-2 lg:col-span-1">
                                    <label className={voucherLabelClass} htmlFor="hr-commission-search">بحث</label>
                                    <div className="relative">
                                        <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                        <input id="hr-commission-search" title="بحث العمولات" type="search" placeholder="اسم الموظف…"
                                            value={commSearch} onChange={e => setCommSearch(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                    </div>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-commission-status-filter">الحالة</label>
                                    <select id="hr-commission-status-filter" title="تصفية العمولات بالحالة" value={commStatus} onChange={e => setCommStatus(e.target.value as typeof commStatus)} className={voucherInputClass}>
                                        <option value="all">جميع الحالات</option>
                                        <option value="pending">معلقة</option>
                                        <option value="approved">معتمدة</option>
                                        <option value="paid">تم الصرف</option>
                                    </select>
                                </div>
                            </div>
                            <p role="status" className="mb-0 mt-2 font-bold text-slate-500">العمولات المعروضة: {filteredCommissions.length} من {commissions.length} · المعلقة والمعتمدة: {money(stats.pendingCommissions)} (تُحسب دائمًا على قيمة العقد قبل ضريبة القيمة المضافة)</p>
                        </section>
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white" tabIndex={0} role="region" aria-label="جدول العمولات"><div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] border-collapse text-right">
                            <thead>
                                <tr>
                                    <th className={voucherThClass}>الموظف</th>
                                    <th className={voucherThClass}>تفاصيل العقد</th>
                                    <th className={voucherThClass}>النسبة</th>
                                    <th className={voucherThClass}>المبلغ المستحق</th>
                                    <th className={voucherThClass}>الحالة</th>
                                    <th className={voucherThClass}>التواريخ</th>
                                    <th className={voucherThClass}>إجراءات</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredCommissions.map(comm => (
                                    <tr key={comm.id} className="hover:bg-[#f4f8f8]">
                                        <td className={`${voucherTdClass} font-bold text-slate-800`}>{comm.employeeName}</td>
                                        <td className={voucherTdClass}>
                                            <p className="tabular-nums font-bold text-xs text-brand-navy">{comm.contractNumber}</p>
                                            <p className="text-xs text-slate-500 mt-0.5 font-bold">قيمة العقد شامل الضريبة: {money(comm.contractValue)} · الأساس قبل الضريبة: {money(commissionRecordBasis(comm))} × {comm.commissionPercentage}% = {money(comm.commissionAmount)}</p>
                                            <p className="text-xs text-slate-500 mt-0.5 font-bold">شرط الاستحقاق: {comm.accrualTrigger === 'collection' ? 'عند التحصيل' : comm.accrualTrigger === 'delivery' ? 'عند التسليم' : 'عند التعاقد'}{comm.approvedByName ? ` · اعتمدها: ${comm.approvedByName}` : ''}</p>
                                        </td>
                                        <td className={`${voucherTdClass} text-center tabular-nums font-bold`}>{comm.commissionPercentage}%</td>
                                        <td className={`${voucherTdClass} text-center font-black text-brand-teal-dark tabular-nums text-base`}>{money(comm.commissionAmount)}</td>
                                        <td className={voucherTdClass}>
                                            <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${comm.status === 'paid' ? 'bg-green-100 text-green-800' :
                                                comm.status === 'approved' ? 'bg-[#e0f2f1] text-brand-teal-dark' :
                                                    'bg-amber-100 text-amber-800'
                                                }`}>
                                                {comm.status === 'paid' ? 'تم الصرف' : comm.status === 'approved' ? 'معتمد' : 'معلق'}
                                            </span>
                                        </td>
                                        <td className={`${voucherTdClass} text-xs text-slate-500 tabular-nums font-bold`}>
                                            <div className="flex flex-col gap-1">
                                                <span>استحقاق: {comm.date}</span>
                                                {comm.paymentDate && <span className="text-brand-teal font-bold">صرف: {comm.paymentDate}</span>}
                                            </div>
                                        </td>
                                        <td className={`${voucherTdClass} text-center`}>
                                            <div className="flex items-center justify-center gap-2">
                                                {canManageHR && comm.status === 'pending' && comm.createdBy !== currentUser?.id && (
                                                    <>
                                                    <button
                                                        onClick={() => updateCommissionStatus(comm.id, 'approved')}
                                                        className={voucherBtnPrimaryClass}
                                                        title="اعتماد العمولة"
                                                    >
                                                        اعتماد
                                                    </button>
                                                    <button
                                                        onClick={() => updateCommissionStatus(comm.id, 'rejected')}
                                                        className={voucherBtnClass}
                                                        title="رفض العمولة"
                                                    >
                                                        رفض
                                                    </button>
                                                    </>
                                                )}
                                                {canManageHR && comm.status === 'pending' && comm.createdBy === currentUser?.id && (
                                                    <span className="font-bold text-slate-500">أنشأتها أنت؛ يعتمدها مدير آخر</span>
                                                )}
                                                <button title="طباعة كشف العمولة" onClick={() => setPrintCommission(comm)} className={voucherIconBtnClass}><Printer size={15} /></button>
                                                {canManageHR && hasPermission('delete_records') && comm.status === 'pending' && <button title="حذف العمولة" onClick={() => handleDeleteRecord('jilco_hr_commissions', comm.id, `عمولة ${comm.employeeName}`)} className={`${voucherIconBtnClass} text-red-700`}><Trash2 size={16} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {filteredCommissions.length === 0 && <tr><td colSpan={7} className="p-10 text-center font-bold text-slate-400">لا توجد عمولات تطابق البحث والفلاتر.</td></tr>}
                            </tbody>
                        </table>
                        </div></div>
                    </div>
                )}

                {/* Payrolls View */}
                {activeTab === 'payrolls' && (
                    <div className="grid gap-3">
                        <div className={`${voucherSectionClass} flex flex-col items-start justify-between gap-3 xl:flex-row xl:items-end`}>
                            <div>
                                <h2 className={voucherSectionTitleClass}>إصدار مسير رواتب الموظفين</h2>
                                <p className="m-0 font-bold text-slate-600">اختر الشهر واضغط توليد لاحتساب الرواتب والعمولات والخصومات. الطباعة وكشوف الرواتب تتاح بعد اعتماد المسير وحفظه.</p>
                            </div>
                            <fieldset disabled={approvingPayroll || generatingPayroll || Boolean(paymentDraft)} className="flex min-w-0 flex-wrap items-end gap-3">
                                <div>
                                    <label htmlFor="hr-payroll-month" className={voucherLabelClass}>حدد الشهر (YYYY-MM)</label>
                                    <input 
                                        id="hr-payroll-month"
                                        placeholder="YYYY-MM"
                                        type="month" 
                                        value={payrollMonth} 
                                        onChange={e => { setPayrollMonth(e.target.value); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className={voucherInputClass} 
                                    />
                                </div>
                                <div>
                                    <label htmlFor="hr-payroll-employee" className={voucherLabelClass}>الموظف (اختياري)</label>
                                    <select
                                        id="hr-payroll-employee"
                                        value={selectedEmployeeForPayroll}
                                        onChange={e => { setSelectedEmployeeForPayroll(e.target.value); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className={voucherInputClass}
                                    >
                                        <option value="all">الكل</option>
                                        {employees.filter(e => ['active', 'vacation'].includes(normalizeEmployeeStatus(e.status))).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                                    </select>
                                </div>
                                <label className="flex min-h-10 cursor-pointer items-center gap-2 whitespace-nowrap rounded border border-slate-300 bg-slate-50 px-3 py-1.5 font-extrabold text-slate-700 sm:min-h-8">
                                    <input
                                        type="checkbox"
                                        checked={applyGosiDeduction}
                                        onChange={e => { setApplyGosiDeduction(e.target.checked); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className="h-4 w-4 accent-brand-teal"
                                    />
                                    خصم التأمينات (سعودي 9.75% موظف / 11.75% صاحب عمل؛ مقيم أخطار 2% صاحب عمل فقط)
                                </label>
                                {!applyGosiDeduction && (
                                    <div>
                                        <label htmlFor="hr-gosi-override" className={voucherLabelClass}>سبب إيقاف التأمينات الموثق *</label>
                                        <input id="hr-gosi-override" title="سبب إيقاف التأمينات" type="text" value={gosiOverrideReason}
                                            onChange={e => { setGosiOverrideReason(e.target.value); setGeneratedPayrolls([]); }}
                                            className={voucherInputClass} placeholder="مثال: غير مسجل بالتأمينات بعد" />
                                    </div>
                                )}
                                <div>
                                    <label htmlFor="hr-payroll-bank" className={voucherLabelClass}>حساب صرف الرواتب</label>
                                    <select id="hr-payroll-bank" title="حساب صرف الرواتب"
                                        value={payrollBankAccountId}
                                        onChange={e => setPayrollBankAccountId(e.target.value)}
                                        className={voucherInputClass}>
                                        <option value="">غير مرتبط بحساب</option>
                                        {(ledgerAccounts || []).filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                    </select>
                                </div>
                                <button 
                                    onClick={handleGeneratePayroll}
                                    className={voucherBtnNavyClass}
                                >
                                    <Calendar size={15} /> {generatingPayroll ? 'جارٍ التوليد…' : 'توليد المسير'}
                                </button>
                            </fieldset>
                        </div>

                        {payrollMessage && <p role="status" className="m-0 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-bold text-slate-800">{payrollMessage}</p>}
                        {canManageHR && (
                            <section className={voucherSectionClass} aria-label="قواعد الرواتب والتأمينات">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className={`${voucherSectionTitleClass} mb-0`}>قواعد الرواتب (تأمينات/عمولات/أوفر تايم)</h2>
                                    <span className="flex-1" />
                                    {!payrollRulesForm && (
                                        <button className={voucherBtnClass} title="تحميل قواعد شهر المسير"
                                            onClick={async () => {
                                                const rules = await getHRPayrollRules(payrollMonth).catch(() => null);
                                                setPayrollRulesForm({ ...HR_DEFAULT_RULES, ...(rules || {}), effectiveMonth: payrollMonth });
                                            }}>تحميل قواعد {payrollMonth}</button>
                                    )}
                                </div>
                                {payrollRulesForm && (
                                    <div className="mt-2 grid gap-3">
                                        <p className="m-0 font-bold text-slate-600">افتراضيات صحيحة: سعودي موظف 9.75% وصاحب عمل 11.75% شامل أخطار 2% على الأساسي+السكن بحد خاضع 45,000؛ مقيم أخطار 2% صاحب عمل فقط. تُحفظ كقاعدة سارية من شهر المسير.</p>
                                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                                            {([
                                                ['gosiRate', 'تأمينات الموظف السعودي (نسبة)'],
                                                ['gosiEmployerRate', 'تأمينات صاحب العمل سعودي (نسبة)'],
                                                ['gosiResidentEmployerRate', 'أخطار المقيم صاحب عمل (نسبة)'],
                                                ['gosiWageCap', 'حد الأجر الخاضع'],
                                                ['commissionCapPercent', 'سقف نسبة العمولة %'],
                                                ['overtimeMonthlyCapHours', 'حد الأوفر تايم الشهري (ساعة)'],
                                                ['overtimeMultiplier', 'معامل الأوفر تايم'],
                                                ['overtimeRestDayMultiplier', 'معامل يوم الراحة/العطلة'],
                                                ['daysPerMonth', 'أيام الشهر'],
                                                ['hoursPerDay', 'ساعات اليوم'],
                                            ] as Array<[string, string]>).map(([field, label]) => (
                                                <div key={field}>
                                                    <label htmlFor={`hr-rule-${field}`} className={voucherLabelClass}>{label}</label>
                                                    <input id={`hr-rule-${field}`} title={label} type="number" step="any" min={0}
                                                        className={voucherInputClass} value={payrollRulesForm[field] ?? ''}
                                                        onChange={e => setPayrollRulesForm({ ...payrollRulesForm, [field]: Number(e.target.value) })} />
                                                </div>
                                            ))}
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            <button className={voucherBtnPrimaryClass} title="حفظ قواعد الرواتب"
                                                onClick={async () => {
                                                    const record = { id: `RULES-${payrollMonth}`, ...payrollRulesForm, effectiveMonth: payrollMonth };
                                                    const { data: authData } = await supabase.auth.getUser();
                                                    const { data: profile } = authData.user
                                                        ? await supabase.from('app_users').select('company_id').eq('id', authData.user.id).single()
                                                        : { data: null };
                                                    const { error: rulesError } = profile?.company_id
                                                        ? await supabase.from('jilco_realtime_data').upsert({
                                                            company_id: profile.company_id,
                                                            collection: 'jilco_hr_payroll_rules',
                                                            record_id: record.id, data: record,
                                                            updated_at: new Date().toISOString(),
                                                        }, { onConflict: 'company_id,collection,record_id' })
                                                        : { error: new Error('company not found') };
                                                    const saved = !rulesError;
                                                    setPayrollMessage(saved ? `حُفظت قواعد الرواتب سارية من ${payrollMonth}.` : 'تعذر حفظ قواعد الرواتب؛ تحقق من الصلاحية والاتصال.');
                                                    if (saved) setPayrollRulesForm(null);
                                                }}>حفظ القواعد من {payrollMonth}</button>
                                            <button className={voucherBtnClass} onClick={() => setPayrollRulesForm(null)}>إلغاء</button>
                                        </div>
                                    </div>
                                )}
                            </section>
                        )}
                        {savedPayrollsForMonth.length > 0 && (
                            <section className={voucherSectionClass} aria-labelledby="saved-payrolls-heading">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 id="saved-payrolls-heading" className={`${voucherSectionTitleClass} mb-0`}>الرواتب المعتمدة للشهر</h2>
                                    <span className="flex-1" />
                                    <button title="طباعة المسير المعتمد" onClick={() => setPrintPayroll({ kind: 'register', records: savedPayrollsForMonth })} className={voucherBtnNavyClass}>
                                        <Printer size={15} /> طباعة المسير المعتمد / PDF
                                    </button>
                                </div>
                                <ul className="m-0 mt-2 list-none divide-y divide-slate-200 p-0">
                                    {savedPayrollsForMonth.map(record => {
                                        const remaining = getPayrollRemaining(record);
                                        const draft = paymentDraft?.payrollId === record.id ? paymentDraft : null;
                                        return (
                                            <li key={record.id} className="py-3">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div>
                                                        <p className="m-0 font-black text-slate-900">{record.employeeName}</p>
                                                        <p className="m-0 font-bold tabular-nums text-slate-600">
                                                            الصافي {money(record.netSalary)} · المدفوع {money(getPaidPayrollAmount(record))} · المتبقي {money(remaining)} · {payrollStatusLabel(record)}
                                                        </p>
                                                    </div>
                                                    <button type="button" title={`طباعة كشف راتب ${record.employeeName}`}
                                                        onClick={() => setPrintPayroll({ kind: 'payslip', records: [record] })}
                                                        className={voucherBtnClass}>
                                                        <Printer size={15} /> كشف راتب
                                                    </button>
                                                    {canApprovePayroll && remaining > 0 && !draft && (
                                                        <button type="button" disabled={recordingPayment || approvingPayroll || Boolean(paymentDraft)}
                                                            onClick={() => setPaymentDraft({ payrollId: record.id, paymentId: makePayrollId('EP-'), amount: '', method: 'transfer', bankAccountId: payrollBankAccountId })}
                                                            className={voucherBtnPrimaryClass}>
                                                            تسجيل دفعة
                                                        </button>
                                                    )}
                                                </div>
                                                {canApprovePayroll && draft && (
                                                    <form onSubmit={handleAdditionalPayrollPayment} className="mt-3 flex flex-wrap items-end gap-2">
                                                        <label className="font-extrabold text-slate-700">
                                                            مبلغ الدفعة (ر.س)
                                                            <input autoFocus required type="number" min="0.01" max={remaining} step="0.01"
                                                                value={draft.amount} disabled={recordingPayment}
                                                                onChange={event => setPaymentDraft({ ...draft, amount: event.target.value })}
                                                                className={`${voucherInputClass} mt-1 w-32`} />
                                                        </label>
                                                        <label className="font-extrabold text-slate-700">
                                                            طريقة الدفع
                                                            <select value={draft.method} disabled={recordingPayment}
                                                                onChange={event => setPaymentDraft({ ...draft, method: event.target.value as typeof draft.method })}
                                                                className={`${voucherInputClass} mt-1`}>
                                                                <option value="transfer">تحويل</option>
                                                                <option value="cash">نقدي</option>
                                                                <option value="check">شيك</option>
                                                            </select>
                                                        </label>
                                                        <label className="font-extrabold text-slate-700">
                                                            حساب الصرف
                                                            <select title="حساب صرف دفعة الراتب" value={draft.bankAccountId} disabled={recordingPayment}
                                                                onChange={event => setPaymentDraft({ ...draft, bankAccountId: event.target.value })}
                                                                className={`${voucherInputClass} mt-1`}>
                                                                <option value="">غير مرتبط بحساب</option>
                                                                {(ledgerAccounts || []).filter((a: any) => a.status !== 'archived').map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                                            </select>
                                                        </label>
                                                        <button type="submit" disabled={recordingPayment || approvingPayroll} className={voucherBtnPrimaryClass}>
                                                            {recordingPayment ? 'جارٍ تسجيل الدفعة…' : 'حفظ الدفعة'}
                                                        </button>
                                                        <button type="button" disabled={recordingPayment} onClick={() => setPaymentDraft(null)} className={voucherBtnClass}>
                                                            إلغاء
                                                        </button>
                                                    </form>
                                                )}
                                            </li>
                                        );
                                    })}
                                </ul>
                            </section>
                        )}
                        {generatedPayrolls.length > 0 && (
                            <div className="overflow-hidden rounded-md border border-slate-300 bg-white">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 bg-slate-50 px-3 py-2">
                                     <h2 className="m-0 flex items-center gap-1.5 text-sm font-black text-brand-navy"><CheckCircle2 size={16} className="text-brand-teal" /> مسير شهر <span dir="ltr">{generatedPayrolls[0].month}</span> ({generatedPayrolls.length} موظف)</h2>
                                     <span className="flex flex-wrap items-center gap-2">
                                        <button title={generatedPayrolls.some(record => record.status === 'pending') ? 'احفظ واعتمد المسير أولًا' : 'طباعة المسير'}
                                            disabled={generatedPayrolls.some(record => record.status === 'pending') || approvingPayroll}
                                            onClick={() => setPrintPayroll({ kind: 'register', records: generatedPayrolls })}
                                            className={voucherBtnClass}>
                                            <Printer size={15} /> طباعة المسير
                                        </button>
                                        {canApprovePayroll && generatedPayrolls.some(record => record.status === 'pending') && <button
                                            title={generatedPayrolls.some(record => record.status === 'pending' && record.generatedBy === currentUser?.id) ? 'ولّدت هذا المسير؛ يعتمده مدير آخر (فصل الاعتماد)' : paymentDraft ? 'أكمل الدفعة الإضافية المفتوحة أولًا' : 'اعتماد المسير'}
                                            disabled={approvingPayroll || Boolean(paymentDraft) || generatedPayrolls.some(record => record.status === 'pending' && record.generatedBy === currentUser?.id)}
                                            onClick={handleApprovePayroll}
                                            className={voucherBtnPrimaryClass}
                                        >
                                            <Save size={15} /> {approvingPayroll ? 'جارٍ الاعتماد…' : 'اعتماد المسير وتسجيل الدفعات'}
                                        </button>}
                                        {canApprovePayroll && generatedPayrolls.some(record => record.status === 'pending') && <button
                                            title={generatedPayrolls.some(record => record.status === 'pending' && record.generatedBy === currentUser?.id) ? 'ولّدت هذا المسير؛ يعتمده مدير آخر (فصل الاعتماد)' : paymentDraft ? 'أكمل الدفعة الإضافية المفتوحة أولًا' : 'اعتماد المسير'}
                                            disabled={approvingPayroll || Boolean(paymentDraft) || generatedPayrolls.some(record => record.status === 'pending' && record.generatedBy === currentUser?.id)}
                                            onClick={handleApprovePayrollOnly}
                                            className={voucherBtnClass}
                                        >
                                            اعتماد فقط (دون صرف)
                                        </button>}
                                     </span>
                                </div>
                                <p role="status" className={`m-3 mb-0 rounded border px-2.5 py-1.5 font-bold ${generatedPayrolls.some(record => record.status === 'pending') ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
                                    {generatedPayrolls.some(record => record.status === 'pending')
                                        ? 'المسير محفوظ كمسودة معلقة ويظهر في صندوق اعتمادات لوحة المدير. الاعتماد منفصل عن الصرف.'
                                        : 'المسير معتمد ومحفوظ. الطباعة وكشوف الرواتب متاحة.'}
                                    {canApprovePayroll && generatedPayrolls.some(record => record.status === 'pending') ? ' اترك الدفعة الأولى فارغة لصرف كامل صافي الراتب.' : ''}
                                    {generatedPayrolls.some(record => record.status === 'pending' && record.generatedBy === currentUser?.id)
                                        ? ' ولّدت هذا المسير بنفسك؛ الاعتماد والصرف لمدير آخر (المحاسب يولّد والمدير يعتمد).'
                                        : generatedPayrolls.some(record => record.status === 'pending' && record.generatedByName)
                                            ? ` ولّده: ${generatedPayrolls.find(record => record.generatedByName)?.generatedByName}.` : ''}
                                </p>
                                <div className="overflow-x-auto">
                                    <table className="w-full min-w-[1180px] border-collapse text-right">
                                        <thead>
                                            <tr>
                                                <th className={voucherThClass}>الموظف</th>
                                                <th className={voucherThClass}>الأساسي</th>
                                                <th className={voucherThClass}>البدلات</th>
                                                <th className={voucherThClass}>التأمينات</th>
                                                <th className={voucherThClass}>عمولات معتمدة</th>
                                                <th className={voucherThClass}>مكافآت (إضافة)</th>
                                                <th className={voucherThClass}>رسوم / غياب</th>
                                                <th className={voucherThClass}>خصومات أخرى</th>
                                                <th className={voucherThClass}>الصافي للدفع</th>
                                                <th className={voucherThClass}>الدفعة الأولى</th>
                                                <th className={voucherThClass}>الحالة</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {generatedPayrolls.map((pr, idx) => (
                                                <tr key={pr.id} className="hover:bg-[#f4f8f8]">
                                                    <td className={`${voucherTdClass} font-bold text-slate-800`}>{pr.employeeName}</td>
                                                    <td className={`${voucherTdClass} tabular-nums text-slate-600`}>{money(pr.basicSalary)}</td>
                                                    <td className={`${voucherTdClass} tabular-nums text-slate-600`}>{money(pr.housingAllowance + pr.transportAllowance + pr.otherAllowances)}</td>
                                                    <td className={`${voucherTdClass} tabular-nums text-red-600`}>{money(pr.gosiDeduction)}</td>
                                                    <td className={`${voucherTdClass} tabular-nums text-brand-teal font-bold`}>{money(pr.commissions)}{(pr.overtimeAmount ?? 0) > 0 && <span className="block text-xs text-slate-600">إضافي: {money(pr.overtimeAmount ?? 0)}</span>}</td>
                                                    <td className={voucherTdClass}>
                                                        {canEnterHR && pr.status === 'pending' ? <>
                                                        <input 
                                                            type="number" 
                                                            aria-label={`مكافآت ${pr.employeeName}`} min={0} step={0.01} value={pr.bonuses || ''}
                                                            onChange={e => updateGeneratedPayroll(idx, 'bonuses', parseFloat(e.target.value) || 0)}
                                                            className={`${voucherInputClass} w-24`}
                                                            disabled={approvingPayroll || pr.status !== 'pending'}
                                                            placeholder="0"
                                                        />
                                                        </> : money(pr.bonuses)}
                                                    </td>
                                                    <td className={`${voucherTdClass} tabular-nums text-red-600`}>{money(pr.loanDeduction + pr.absenceDeduction)}</td>
                                                    <td className={voucherTdClass}>
                                                        {canEnterHR && pr.status === 'pending' ? <>
                                                        <input 
                                                            type="number" 
                                                            aria-label={`خصومات أخرى لـ ${pr.employeeName}`} min={0} step={0.01} value={pr.otherDeductions || ''}
                                                            onChange={e => updateGeneratedPayroll(idx, 'otherDeductions', parseFloat(e.target.value) || 0)}
                                                            className={`${voucherInputClass} w-24`}
                                                            disabled={approvingPayroll || pr.status !== 'pending'}
                                                            placeholder="0"
                                                        />
                                                        </> : money(pr.otherDeductions)}
                                                    </td>
                                                    <td className={`${voucherTdClass} text-center font-black text-brand-teal-dark tabular-nums text-base`}>{money(pr.netSalary)}</td>
                                                    <td className={`${voucherTdClass} text-center`}>
                                                        {canApprovePayroll && pr.status === 'pending' ? (
                                                            <div className="flex flex-wrap items-center justify-center gap-1">
                                                            <input
                                                                aria-label={`الدفعة الأولى للموظف ${pr.employeeName}`}
                                                                type="number" step="0.01" min="0.01" max={pr.netSalary}
                                                                placeholder={String(pr.netSalary)} value={firstPayments[pr.id]?.amount ?? ''}
                                                                disabled={approvingPayroll || pr.netSalary === 0}
                                                                onChange={event => setFirstPayments(values => ({ ...values, [pr.id]: { ...values[pr.id], amount: event.target.value } }))}
                                                                className={`${voucherInputClass} w-28`}
                                                            />
                                                            <select
                                                                aria-label={`طريقة الدفعة الأولى للموظف ${pr.employeeName}`}
                                                                value={firstPayments[pr.id]?.method ?? 'transfer'}
                                                                disabled={approvingPayroll || pr.netSalary === 0}
                                                                onChange={event => setFirstPayments(values => ({
                                                                    ...values, [pr.id]: { ...values[pr.id], method: event.target.value as PayrollPaymentMethod }
                                                                }))}
                                                                className={voucherInputClass}
                                                            >
                                                                <option value="transfer">تحويل</option>
                                                                <option value="cash">نقدي</option>
                                                                <option value="check">شيك</option>
                                                            </select>
                                                            </div>
                                                        ) : money(getPaidPayrollAmount(pr))}
                                                    </td>
                                                    <td className={`${voucherTdClass} text-center`}>
                                                        {pr.status === 'partial' ? (
                                                            <span className="text-amber-700">مصروف جزئيًا</span>
                                                        ) : pr.status === 'paid' ? (
                                                            <span className="bg-green-100 text-green-800 px-2 py-1 flex items-center justify-center gap-1 rounded text-xs font-bold w-fit mx-auto"><Check size={12}/> معتمد</span>
                                                        ) : (
                                                            <span className="bg-amber-100 text-amber-800 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black inline-block">قيد المراجعة</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                            {generatedPayrolls.length > 0 && (
                                                <tr className="border-t-2 border-brand-teal/40 bg-slate-50">
                                                    <td colSpan={8} className="p-3 text-left font-black text-brand-navy">إجمالي مسير الرواتب:</td>
                                                    <td className="p-3 text-center text-lg font-black tabular-nums text-brand-navy" dir="ltr">{money(generatedPayrolls.reduce((sum, p) => sum + p.netSalary, 0))}</td>
                                                    <td colSpan={2}></td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* Loans View */}
                {activeTab === 'loans' && (
                    <div className="grid gap-3">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>سلف ومستحقات الموظفين</h2>
                            <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                                <div className="col-span-2 lg:col-span-1">
                                    <label className={voucherLabelClass} htmlFor="hr-loan-search">بحث</label>
                                    <div className="relative">
                                        <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                        <input id="hr-loan-search" title="بحث السلف" type="search" placeholder="اسم الموظف…"
                                            value={loanSearch} onChange={e => setLoanSearch(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                    </div>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-loan-status-filter">الحالة</label>
                                    <select id="hr-loan-status-filter" title="تصفية السلف بالحالة" value={loanStatus} onChange={e => setLoanStatus(e.target.value as typeof loanStatus)} className={voucherInputClass}>
                                        <option value="all">جميع الحالات</option>
                                        <option value="active">مستمرة</option>
                                        <option value="paid">منتهية</option>
                                    </select>
                                </div>
                            </div>
                            <p role="status" className="mb-0 mt-2 font-bold text-slate-500">السلف المعروضة: {filteredLoans.length} من {loans.length} · المتبقي على المستمرة: {money(loans.filter(l => l.status === 'active').reduce((sum, l) => sum + l.remainingAmount, 0))}</p>
                        </section>
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white"><div className="overflow-x-auto">
                            <table className="w-full min-w-[860px] border-collapse text-right">
                                <thead>
                                    <tr>
                                        <th className={voucherThClass}>الموظف</th>
                                        <th className={voucherThClass}>المبلغ الكلي</th>
                                        <th className={voucherThClass}>عدد الأقساط</th>
                                        <th className={voucherThClass}>تاريخ البداية</th>
                                        <th className={voucherThClass}>القسط الشهري</th>
                                        <th className={voucherThClass}>المتبقي</th>
                                        <th className={voucherThClass}>الحالة</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredLoans.map(loan => {
                                        const emp = employees.find(e => e.id === loan.employeeId);
                                        return (
                                            <tr key={loan.id} className="hover:bg-[#f4f8f8]">
                                                <td className={`${voucherTdClass} font-bold`}>{emp?.name || 'غير معروف'}</td>
                                                <td className={`${voucherTdClass} tabular-nums font-bold text-brand-teal`}>{money(loan.amount)}</td>
                                                <td className={`${voucherTdClass} tabular-nums`}>{loan.installmentsCount}</td>
                                                <td className={`${voucherTdClass} text-slate-600`}>{loan.startDate}</td>
                                                <td className={`${voucherTdClass} tabular-nums font-bold text-red-600`}>{money(loan.monthlyInstallment)}</td>
                                                <td className={`${voucherTdClass} tabular-nums font-bold`}>{money(loan.remainingAmount)}</td>
                                                <td className={`${voucherTdClass} text-center`}>
                                                    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${loan.status === 'active' ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
                                                        {loan.status === 'active' ? 'مستمرة' : 'منتهية'}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {filteredLoans.length === 0 && <tr><td colSpan={7} className="p-10 text-center font-bold text-slate-400">لا توجد سلف تطابق البحث والفلاتر.</td></tr>}
                                </tbody>
                            </table>
                        </div></div>
                    </div>
                )}

                {/* Attendance View */}
                {activeTab === 'attendance' && (
                    <div className="grid gap-3">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>الحضور والانصراف الشهري</h2>
                            <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                                <div className="col-span-2 lg:col-span-1">
                                    <label className={voucherLabelClass} htmlFor="hr-attendance-search">بحث</label>
                                    <div className="relative">
                                        <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                        <input id="hr-attendance-search" title="بحث الحضور" type="search" placeholder="اسم الموظف…"
                                            value={attSearch} onChange={e => setAttSearch(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                    </div>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-attendance-month-filter">الشهر</label>
                                    <input id="hr-attendance-month-filter" title="تصفية الحضور بالشهر" type="month" value={attMonth} onChange={e => setAttMonth(e.target.value)} className={voucherInputClass} />
                                </div>
                            </div>
                            <p role="status" className="mb-0 mt-2 font-bold text-slate-500">سجلات الحضور المعروضة: {filteredAttendance.length} من {attendance.length}</p>
                        </section>
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white"><div className="overflow-x-auto">
                            <table className="w-full min-w-[860px] border-collapse text-right">
                                <thead>
                                    <tr>
                                        <th className={voucherThClass}>الموظف</th>
                                        <th className={voucherThClass}>الشهر</th>
                                        <th className={voucherThClass}>أيام الغياب</th>
                                        <th className={voucherThClass}>ساعات التأخير</th>
                                        <th className={voucherThClass}>ساعات إضافية</th>
                                        <th className={voucherThClass}>اعتماد الأوفر تايم</th>
                                        <th className={voucherThClass}>ملاحظات</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredAttendance.map(att => {
                                        const emp = employees.find(e => e.id === att.employeeId);
                                        return (
                                            <tr key={att.id} className="hover:bg-[#f4f8f8]">
                                                <td className={`${voucherTdClass} font-bold`}>{emp?.name || 'غير معروف'}</td>
                                                <td className={`${voucherTdClass} tabular-nums`}>{att.month}</td>
                                                <td className={`${voucherTdClass} tabular-nums font-bold text-red-600`}>{att.absenceDays > 0 ? att.absenceDays : '-'}</td>
                                                <td className={`${voucherTdClass} tabular-nums font-bold text-amber-700`}>{att.delayHours > 0 ? att.delayHours : '-'}</td>
                                                <td className={`${voucherTdClass} font-bold tabular-nums`}>
                                                    {((att.overtimeHours ?? 0) + (att.overtimeRestDayHours ?? 0)) > 0
                                                        ? <>{att.overtimeHours ?? 0} ساعة{(att.overtimeRestDayHours ?? 0) > 0 && <> + {att.overtimeRestDayHours} راحة/عطلة</>} × {money(att.overtimeRate ?? 0)}</>
                                                        : '-'}
                                                </td>
                                                <td className={`${voucherTdClass} text-center`}>
                                                    {att.overtimeStatus === 'pending' ? (
                                                        <span className="flex flex-wrap items-center justify-center gap-1">
                                                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-black text-amber-800">بانتظار اعتماد مشرف/مدير</span>
                                                            {canManageHR && att.overtimeEnteredBy !== currentUser?.id && <>
                                                                <button title="اعتماد الأوفر تايم" onClick={() => decideOvertime(att, 'approved')} className={voucherBtnPrimaryClass}>اعتماد</button>
                                                                <button title="رفض الأوفر تايم" onClick={() => decideOvertime(att, 'rejected')} className={voucherBtnClass}>رفض</button>
                                                            </>}
                                                            {canManageHR && att.overtimeEnteredBy === currentUser?.id && <span className="font-bold text-slate-500">أدخلته أنت؛ يعتمده غيرك</span>}
                                                        </span>
                                                    ) : att.overtimeStatus === 'approved'
                                                        ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-black text-green-800">معتمد{att.overtimeApprovedByName ? ` — ${att.overtimeApprovedByName}` : ''}</span>
                                                        : att.overtimeStatus === 'rejected'
                                                            ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-black text-red-800">مرفوض</span>
                                                            : '-'}
                                                </td>
                                                <td className={`${voucherTdClass} font-bold text-slate-600`}>{att.notes || '-'}</td>
                                            </tr>
                                        );
                                    })}
                                    {filteredAttendance.length === 0 && <tr><td colSpan={7} className="p-10 text-center font-bold text-slate-400">لا توجد سجلات حضور تطابق البحث والفلاتر.</td></tr>}
                                </tbody>
                            </table>
                        </div></div>
                    </div>
                )}

                {activeTab === 'leaves' && leaveMessage && <p role="status" className="m-0 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-bold text-slate-700">{leaveMessage}</p>}
                {/* Leaves View */}
                {activeTab === 'leaves' && (
                    <div className="grid gap-3">
                        <section className={voucherSectionClass}>
                            <h2 className={voucherSectionTitleClass}>طلبات الإجازة</h2>
                            <div className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[2fr_1fr_1fr]">
                                <div className="col-span-2 lg:col-span-1">
                                    <label className={voucherLabelClass} htmlFor="hr-leave-search">بحث</label>
                                    <div className="relative">
                                        <Search className="absolute right-2 top-2.5 text-slate-400" size={16} />
                                        <input id="hr-leave-search" title="بحث الإجازات" type="search" placeholder="اسم الموظف…"
                                            value={leaveSearch} onChange={e => setLeaveSearch(e.target.value)} className={`${voucherInputClass} pr-8`} />
                                    </div>
                                </div>
                                <div>
                                    <label className={voucherLabelClass} htmlFor="hr-leave-status-filter">الحالة</label>
                                    <select id="hr-leave-status-filter" title="تصفية الإجازات بالحالة" value={leaveStatus} onChange={e => setLeaveStatus(e.target.value as typeof leaveStatus)} className={voucherInputClass}>
                                        <option value="all">جميع الحالات</option>
                                        <option value="pending">قيد المراجعة</option>
                                        <option value="approved">معتمدة</option>
                                        <option value="rejected">مرفوضة</option>
                                    </select>
                                </div>
                            </div>
                            <p role="status" className="mb-0 mt-2 font-bold text-slate-500">طلبات الإجازة المعروضة: {filteredLeaves.length} من {leaves.length} · قيد المراجعة: {leaves.filter(l => l.status === 'pending').length}</p>
                        </section>
                        <div className="overflow-hidden rounded-md border border-slate-300 bg-white"><div className="overflow-x-auto">
                            <table className="w-full min-w-[860px] border-collapse text-right">
                                <thead>
                                    <tr>
                                        <th className={voucherThClass}>الموظف</th>
                                        <th className={voucherThClass}>النوع</th>
                                        <th className={voucherThClass}>المدة</th>
                                        <th className={voucherThClass}>الحالة</th>
                                        <th className={voucherThClass}>الإجراءات</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredLeaves.map(lv => {
                                        const emp = employees.find(e => e.id === lv.employeeId);
                                        const startDate = new Date(lv.startDate);
                                        const endDate = new Date(lv.endDate);
                                        const days = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
                                        return (
                                            <tr key={lv.id} className="hover:bg-[#f4f8f8]">
                                                <td className={`${voucherTdClass} font-bold`}>{emp?.name || 'غير معروف'}</td>
                                                <td className={voucherTdClass}>
                                                    {lv.type === 'annual' ? 'إجازة سنوية' : lv.type === 'sick' ? 'إجازة مرضية' : 'إجازة بدون راتب'}
                                                </td>
                                                <td className={`${voucherTdClass} text-xs tabular-nums`}>
                                                    من: {lv.startDate} إلي: {lv.endDate} <br />
                                                    <span className="font-bold text-brand-teal">({days} يوم)</span>
                                                </td>
                                                <td className={`${voucherTdClass} text-center`}>
                                                    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-black ${lv.status === 'approved' ? 'bg-green-100 text-green-800' : lv.status === 'rejected' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>
                                                        {lv.status === 'approved' ? 'معتمدة' : lv.status === 'rejected' ? 'مرفوضة' : 'قيد المراجعة'}
                                                    </span>
                                                </td>
                                                <td className={voucherTdClass}>
                                                    {canManageHR && lv.status === 'pending' && (
                                                        <div className="flex gap-2">
                                                            <button disabled={!!resolvingLeaveId} onClick={() => updateLeaveStatus(lv, 'approved')} className={`${voucherIconBtnClass} text-brand-teal-dark disabled:opacity-45`} title="قبول الطلب"><Check size={16} /></button>
                                                            <button disabled={!!resolvingLeaveId} onClick={() => updateLeaveStatus(lv, 'rejected')} className={`${voucherIconBtnClass} text-red-700 disabled:opacity-45`} title="رفض الطلب"><XCircle size={16} /></button>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {filteredLeaves.length === 0 && <tr><td colSpan={5} className="p-10 text-center font-bold text-slate-400">لا توجد طلبات إجازة تطابق البحث والفلاتر.</td></tr>}
                                </tbody>
                            </table>
                        </div></div>
                    </div>
                )}
            </div>

            {showMoreTabs && (
                <div className="no-print fixed inset-x-0 bottom-12 z-30 grid gap-1 border-t border-slate-300 bg-white p-2 sm:hidden">
                    {HR_TABS.slice(4).map(tab => (
                        <button key={tab.id} onClick={() => { setActiveTab(tab.id); setShowMoreTabs(false); }}
                            className={`min-h-11 rounded border px-3 py-2 text-right font-extrabold ${activeTab === tab.id ? 'border-brand-navy bg-brand-navy text-white' : 'border-slate-300 bg-white text-slate-700'}`}>
                            {tab.label}
                        </button>
                    ))}
                </div>
            )}
            <nav aria-label="تنقل الموارد البشرية" className="no-print fixed inset-x-0 bottom-0 z-30 flex bg-brand-navy sm:hidden">
                {HR_TABS.slice(0, 4).map(tab => (
                    <button key={tab.id} onClick={() => { setActiveTab(tab.id); setShowMoreTabs(false); }}
                        className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${activeTab === tab.id ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>
                        {tab.label}
                    </button>
                ))}
                <button aria-expanded={showMoreTabs} onClick={() => setShowMoreTabs(v => !v)}
                    className={`min-h-12 flex-1 px-1 py-3 text-xs font-extrabold ${(activeTab === 'leaves' || activeTab === 'commissions') ? 'bg-brand-teal/40 text-white' : 'text-brand-navy-pale'}`}>
                    المزيد
                </button>
            </nav>
            {renderPrintOverlay()}

            {/* Modals */}
            {canEnterHR && showEmployeeForm && renderEmployeeForm()}
            {canEnterHR && showCommissionForm && renderCommissionForm()}
            {canEnterHR && showLoanForm && renderLoanForm()}
            {canEnterHR && showAttendanceForm && renderAttendanceForm()}
            {canEnterHR && showLeaveForm && renderLeaveForm()}
            {renderEmployeeStatement()}
        </div>
    );
};
