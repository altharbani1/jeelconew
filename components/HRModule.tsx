
import React, { useState, useEffect, useMemo } from 'react';
import { Users, Briefcase, DollarSign, Wrench, Plus, Search, Edit, Trash2, Save, UserPlus, CheckCircle2, XCircle, Printer, Filter, Calendar, Award, FileText, ChevronDown, Check, FileSpreadsheet, Eye } from 'lucide-react';
import { getPaidPayrollAmount } from '../lib/hrIntegration';
import { Employee, Commission, EmployeeRole, EmployeeStatus, ContractData, PayrollRecord, EmployeePayment, EmployeeLoan, AttendanceRecord, LeaveRequest } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useHR } from '../contexts/HRContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';

const ROLES: Record<EmployeeRole, string> = {
    sales: 'مبيعات وتسويق',
    technician: 'فني تركيب وصيانة',
    admin: 'شؤون إدارية',
    manager: 'الإدارة العليا'
};

const STATUSES: Record<EmployeeStatus, { label: string, color: string }> = {
    active: { label: 'على رأس العمل', color: 'bg-green-100 text-green-700' },
    vacation: { label: 'إجازة', color: 'bg-amber-100 text-amber-700' },
    terminated: { label: 'منتهي خدماته', color: 'bg-red-100 text-red-700' }
};

const INITIAL_EMPLOYEES: Employee[] = [
    {
        id: 'E-001',
        name: 'محمد علي',
        role: 'sales',
        phone: '0500000001',
        nationalId: '1010101010',
        nationalIdType: 'saudi',
        status: 'active',
        basicSalary: 4000,
        housingAllowance: 1000,
        transportAllowance: 500,
        annualLeaveBalance: 21,
        joinDate: '2023-01-01',
        custodyItems: ['Laptop Dell XPS', 'سيارة تويوتا يارس 2023', 'جوال عمل']
    }
];

const normalizeEmployeeSearch = (value: string) => value.normalize('NFKC').toLowerCase()
    .replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\s()+-]/g, '');

const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

type PayrollPaymentMethod = EmployeePayment['paymentMethod'];

const getPayrollRemaining = (record: PayrollRecord) => roundMoney(record.netSalary - getPaidPayrollAmount(record));

const makePayrollId = (prefix: string) => prefix + Array.from(
    crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')
).join('');

const calculateLoanInstallment = (amount: number, installments: number) => Math.ceil(Math.round(amount * 100) / installments) / 100;

const calculateEOS = (joinDate: string, totalSalary: number) => {
    if (!joinDate) return 0;
    const start = new Date(joinDate);
    const end = new Date();
    const diffTime = end.getTime() - start.getTime();
    const diffYears = diffTime / (1000 * 60 * 60 * 24 * 365.25);
    if (diffYears <= 0) return 0;

    if (diffYears <= 5) {
        return (totalSalary / 2) * diffYears;
    } else {
        const first5 = (totalSalary / 2) * 5;
        const rest = totalSalary * (diffYears - 5);
        return first5 + rest;
    }
};

export const HRModule: React.FC = () => {
    const { hasPermission, currentUser } = useAuth();
    const canManageHR = currentUser?.role === 'admin' || currentUser?.role === 'manager';
    const { contracts } = useProject();
    const {
        hrEmployees: employees,
        hrCommissions: commissions,
        hrPayrolls: payrolls,
        hrEmployeePayments: employeePayments,
        hrLoans: loans,
        hrAttendance: attendance,
        hrLeaves: leaves,
        saveHRRecord, deleteHRRecord, approveHRPayrollBatch, recordHRPayrollPayment, resolveHRLeave, getHRPayrollRules
    } = useHR();

    const [activeTab, setActiveTab] = useState<'employees' | 'commissions' | 'payrolls' | 'loans' | 'attendance' | 'leaves'>('employees');

    // Search & Filter
    const [searchTerm, setSearchTerm] = useState('');
    const [roleFilter, setRoleFilter] = useState<EmployeeRole | 'all'>('all');

    const searchQuery = normalizeEmployeeSearch(searchTerm);
    const visibleEmployees = employees.filter(employee =>
        (roleFilter === 'all' || employee.role === roleFilter) &&
        [employee.name, employee.phone, employee.nationalId].some(value =>
            normalizeEmployeeSearch(value ?? '').includes(searchQuery)
        )
    );

    // Forms
    const [showEmployeeForm, setShowEmployeeForm] = useState(false);
    const [currentEmployee, setCurrentEmployee] = useState<Partial<Employee>>({ role: 'technician', custodyItems: [], status: 'active' });

    const [showCommissionForm, setShowCommissionForm] = useState(false);
    const [currentCommission, setCurrentCommission] = useState<Partial<Commission>>({ status: 'pending', date: new Date().toISOString().split('T')[0] });

    const [showLoanForm, setShowLoanForm] = useState(false);
    const [currentLoan, setCurrentLoan] = useState<Partial<EmployeeLoan>>({ status: 'active', startDate: new Date().toISOString().slice(0, 7) });

    const [showAttendanceForm, setShowAttendanceForm] = useState(false);
    const [currentAttendance, setCurrentAttendance] = useState<Partial<AttendanceRecord>>({ month: new Date().toISOString().slice(0, 7), absenceDays: 0, delayHours: 0 });

    const [showLeaveForm, setShowLeaveForm] = useState(false);
    const [currentLeave, setCurrentLeave] = useState<Partial<LeaveRequest>>({ status: 'pending', type: 'annual' });

    // Payroll State
    const [payrollMonth, setPayrollMonth] = useState(new Date().toISOString().slice(0, 7)); // YYYY-MM
    const [generatedPayrolls, setGeneratedPayrolls] = useState<PayrollRecord[]>([]);
    const [selectedEmployeeForPayroll, setSelectedEmployeeForPayroll] = useState<string>('all');
    const [applyGosiDeduction, setApplyGosiDeduction] = useState(true);

    const [generatingPayroll, setGeneratingPayroll] = useState(false);
    const [approvingPayroll, setApprovingPayroll] = useState(false);
    const [firstPayments, setFirstPayments] = useState<Record<string, { amount?: string; method?: PayrollPaymentMethod }>>({});
    const [paymentDraft, setPaymentDraft] = useState<{ payrollId: string; paymentId: string; amount: string; method: PayrollPaymentMethod } | null>(null);
    const [recordingPayment, setRecordingPayment] = useState(false);
    const savedPayrollsForMonth = payrolls.filter(record => record.month === payrollMonth
        && (selectedEmployeeForPayroll === 'all' || record.employeeId === selectedEmployeeForPayroll)
        && (record.status === 'partial' || record.status === 'paid'));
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
        const dialog = document.getElementById('hr-' + formName + '-title')?.parentElement;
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
        const activeCount = employees.filter(e => e.status === 'active').length;
        const totalSalaries = employees.filter(e => e.status === 'active').reduce((sum, e) => sum + (e.basicSalary || 0), 0);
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
    const formFeedback = formError && <p role="alert" className="mb-3 rounded bg-red-50 p-2 text-sm text-red-700">{formError}</p>;

    const handleSaveEmployee = async () => {
        if (!canManageHR) return;
        if (!currentEmployee.name?.trim()) return reportFormError('أدخل الاسم الكامل.', 'hr-employee-1');
        const employeeAmounts = [currentEmployee.basicSalary, currentEmployee.housingAllowance,
            currentEmployee.transportAllowance, currentEmployee.otherAllowances, currentEmployee.annualLeaveBalance];
        const invalidAmount = employeeAmounts.findIndex(value => value != null && (!Number.isFinite(value) || value < 0));
        if (invalidAmount !== -1) return reportFormError('أدخل قيمة صالحة غير سالبة.', 'hr-employee-' + (7 + invalidAmount));

        const empData: Employee = {
            ...currentEmployee as Employee,
            name: currentEmployee.name.trim(),
            id: currentEmployee.id || `E-${Date.now()}`,
            role: currentEmployee.role || 'technician',
            status: currentEmployee.status || 'active',
            basicSalary: currentEmployee.basicSalary || 0,
            housingAllowance: currentEmployee.housingAllowance || 0,
            transportAllowance: currentEmployee.transportAllowance || 0,
            otherAllowances: currentEmployee.otherAllowances || 0,
            annualLeaveBalance: currentEmployee.annualLeaveBalance ?? 21,
            nationalIdType: currentEmployee.nationalIdType || 'saudi',
            phone: currentEmployee.phone || '',
            joinDate: currentEmployee.joinDate || new Date().toISOString().split('T')[0],
            custodyItems: currentEmployee.custodyItems || []
        };

        const saved = await saveHRRecord('jilco_hr_employees', empData.id, empData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');

        setShowEmployeeForm(false);
        setCurrentEmployee({ role: 'technician', custodyItems: [], status: 'active', nationalIdType: 'saudi', annualLeaveBalance: 21 });
    };

    const handleSaveCommission = async () => {
        if (!canManageHR) return;
        if (!currentCommission.employeeId) return reportFormError('اختر الموظف المستحق.', 'hr-commission-1');
        if (!currentCommission.contractValue || !Number.isFinite(currentCommission.contractValue) || currentCommission.contractValue <= 0) {
            return reportFormError('أدخل قيمة عقد موجبة.', 'hr-commission-5');
        }
        if (!currentCommission.date) return reportFormError('اختر تاريخ الاستحقاق.', 'hr-commission-4');
        const percentage = currentCommission.commissionPercentage ?? 0;
        if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
            return reportFormError('أدخل نسبة عمولة بين ٠ و١٠٠.', 'hr-commission-6');
        }

        const amount = roundMoney((currentCommission.contractValue * percentage) / 100);
        const emp = employees.find(e => e.id === currentCommission.employeeId);

        const commData: Commission = {
            ...currentCommission as Commission,
            id: currentCommission.id || `COM-${Date.now()}`,
            employeeName: emp?.name || '',
            commissionAmount: amount,
            status: currentCommission.status || 'pending'
        };

        const saved = await saveHRRecord('jilco_hr_commissions', commData.id, commData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');

        setShowCommissionForm(false);
        setCurrentCommission({ status: 'pending', date: new Date().toISOString().split('T')[0] });
    };

    const handleSaveLoan = async () => {
        if (!canManageHR) return;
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
        setCurrentLoan({ status: 'active', startDate: new Date().toISOString().slice(0, 7) });
    };

    const handleSaveAttendance = async () => {
        if (!canManageHR) return;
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
        const { overtimeHours = 0, overtimeRate = 0 } = currentAttendance;
        if (!Number.isFinite(overtimeHours) || overtimeHours < 0 || overtimeHours > daysInMonth * 24) {
            return reportFormError('أدخل عدد ساعات إضافية صالحًا.', 'hr-overtime-hours');
        }
        if (!Number.isFinite(overtimeRate) || overtimeRate < 0 || (overtimeHours > 0 && overtimeRate === 0)) {
            return reportFormError('أدخل أجر الساعة الإضافية المعتمد.', 'hr-overtime-rate');
        }
        const attData: AttendanceRecord = {
            ...currentAttendance as AttendanceRecord,
            id: currentAttendance.id || `ATT-${currentAttendance.employeeId}-${currentAttendance.month}`,
        };
        const saved = await saveHRRecord('jilco_hr_attendance', attData.id, attData);
        if (!saved) return reportFormError('تعذر حفظ البيانات. تحقق من الاتصال ثم أعد المحاولة.');
        setShowAttendanceForm(false);
        setCurrentAttendance({ month: new Date().toISOString().slice(0, 7), absenceDays: 0, delayHours: 0 });
    };

    const handleSaveLeave = async () => {
        if (!canManageHR) return;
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

    const updateCommissionStatus = async (id: string, newStatus: 'approved') => {
        if (!canManageHR) return;
        const c = commissions.find(comm => comm.id === id);
        if (!c) return;

        const updates: Partial<Commission> = { status: newStatus };
        if (newStatus === 'approved') updates.approvalDate = new Date().toISOString().split('T')[0];

        const updatedComm = { ...c, ...updates };
        const saved = await saveHRRecord('jilco_hr_commissions', id, updatedComm);
        ensureSaved(saved);
    };

    const handleDeleteRecord = async (collection: string, id: string, label: string) => {
        if (!canManageHR || !hasPermission('delete_records')) return;
        if (!window.confirm(`هل أنت متأكد من حذف ${label}؟ لا يمكن التراجع عن هذا الإجراء.`)) return;
        const deleted = await deleteHRRecord(collection, id);
        ensureSaved(deleted, `تعذر حذف ${label}. تحقق من الاتصال ثم أعد المحاولة.`);
    };

    const archiveEmployee = async (employee: Employee) => {
        if (!canManageHR || !hasPermission('delete_records') || employee.status === 'terminated') return;
        if (!window.confirm(`هل تريد أرشفة ملف ${employee.name} مع الاحتفاظ بسجلاته؟`)) return;
        const saved = await saveHRRecord('jilco_hr_employees', employee.id, { ...employee, status: 'terminated' });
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
                commissionPercentage: 1 // Default percentage suggestion
            });
        }
    };

    // --- PAYROLL ACTIONS ---
    const handleGeneratePayroll = async () => {
        if (approvingPayroll || generatingPayroll) return;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) return setPayrollMessage('اختر شهر المسير.');
        setPayrollMessage('');
        setGeneratedPayrolls([]);
        setFirstPayments({});
        let activeEmployees = employees.filter(e => e.status === 'active');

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
                    .filter(c => c.employeeId === emp.id && c.status === 'approved' && Boolean(c.date || c.approvalDate) && (c.date || c.approvalDate || '').slice(0, 7) <= payrollMonth)
                    .reduce((sum, c) => sum + c.commissionAmount, 0);

                // Apply the policy effective for the selected payroll month.
                const gosi = applyGosiDeduction && emp.nationalIdType === 'saudi'
                    ? ((emp.basicSalary || 0) + (emp.housingAllowance || 0)) * rules.gosiRate
                    : 0;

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

                const totalAllowances = (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0);
                const overtimeAmount = roundMoney(attendance
                    .filter(row => row.employeeId === emp.id && row.month === payrollMonth)
                    .reduce((sum, row) => sum + (row.overtimeHours ?? 0) * (row.overtimeRate ?? 0), 0));
                const totalAdditions = (emp.basicSalary || 0) + totalAllowances + empCommissions + overtimeAmount;
                const totalDeductions = gosi + loanDed + absDed;

                return {
                    id: existing?.id ?? makePayrollId('PR-'),
                    employeeId: emp.id,
                    employeeName: emp.name,
                    month: payrollMonth,
                    basicSalary: emp.basicSalary || 0,
                    housingAllowance: emp.housingAllowance || 0,
                    transportAllowance: emp.transportAllowance || 0,
                    otherAllowances: emp.otherAllowances || 0,
                    commissions: empCommissions,
                    overtimeAmount,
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
        if (!canApprovePayroll || approvingPayroll || !Number.isFinite(value) || value < 0) return;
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
        if (!window.confirm(`هل تعتمد مسير شهر ${approvalMonth} وتسجّل الدفعات الموضحة؟`)) return;

        const approvedPayrolls = pendingRecords.map(record => ({ ...record, applyGosiDeduction, status: 'paid' as const }));
        const payments: EmployeePayment[] = approvedPayrolls.map((record, index) => {
            const totalDed = record.gosiDeduction + record.loanDeduction + record.absenceDeduction + record.otherDeductions;
            return {
                id: `EP-${record.month}-${record.employeeId}`,
                employeeId: record.employeeId,
                employeeName: record.employeeName,
                date: new Date().toISOString().split('T')[0],
                amount: paymentAmounts[index],
                paymentMethod: firstPayments[record.id]?.method ?? 'transfer',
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

    const handleAdditionalPayrollPayment = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!paymentDraft || !canApprovePayroll || recordingPayment) return;
        const record = payrolls.find(row => row.id === paymentDraft.payrollId);
        if (!record || record.status !== 'partial') {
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
            const result = await recordHRPayrollPayment(record.id, paymentDraft.paymentId, amount, paymentDraft.method);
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
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-employee-title" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[95dvh] overflow-y-auto p-4 sm:p-6 animate-fade-in">
                <h3 id="hr-employee-title" className="font-bold text-lg mb-4 text-jilco-900 flex items-center gap-2">
                    <UserPlus size={20} /> {currentEmployee.id ? 'تعديل ملف موظف' : 'تسجيل موظف جديد'}
                </h3>
                {formFeedback}
                <div className="space-y-4 max-h-[70vh] overflow-y-auto p-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-employee-1" className="block text-xs font-bold mb-1">الاسم الكامل</label>
                            <input id="hr-employee-1" title="الاسم الكامل" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.name || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, name: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-2" className="block text-xs font-bold mb-1">المسمى الوظيفي</label>
                            <select id="hr-employee-2" title="المسمى الوظيفي" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.role || 'technician'} onChange={e => setCurrentEmployee({ ...currentEmployee, role: e.target.value as EmployeeRole })}>
                                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                            </select>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-employee-3" className="block text-xs font-bold mb-1">نوع الهوية</label>
                            <select id="hr-employee-3" title="نوع الهوية" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.nationalIdType || 'saudi'} onChange={e => setCurrentEmployee({ ...currentEmployee, nationalIdType: e.target.value as 'saudi' | 'non_saudi' })}>
                                <option value="saudi">مواطن (سعودي)</option>
                                <option value="non_saudi">مقيم (غير سعودي)</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor="hr-employee-4" className="block text-xs font-bold mb-1">رقم الهوية / الإقامة</label>
                            <input id="hr-employee-4" title="رقم الهوية / الإقامة" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.nationalId || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, nationalId: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-employee-5" className="block text-xs font-bold mb-1">رقم الجوال</label>
                            <input id="hr-employee-5" title="رقم الجوال" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.phone || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, phone: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-6" className="block text-xs font-bold mb-1">تاريخ المباشرة</label>
                            <input id="hr-employee-6" title="تاريخ المباشرة" type="date" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.joinDate || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, joinDate: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-2 bg-gray-50 p-2 rounded border border-gray-200">
                        <div>
                            <label htmlFor="hr-employee-7" className="block text-xs font-bold mb-1">الراتب الأساسي</label>
                            <input id="hr-employee-7" title="الراتب الأساسي" type="number" min={0} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.basicSalary || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, basicSalary: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-8" className="block text-xs font-bold mb-1">بدل السكن</label>
                            <input id="hr-employee-8" title="بدل السكن" type="number" min={0} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.housingAllowance || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, housingAllowance: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-2 bg-gray-50 p-2 rounded border border-gray-200">
                        <div>
                            <label htmlFor="hr-employee-9" className="block text-xs font-bold mb-1">بدل النقل</label>
                            <input id="hr-employee-9" title="بدل النقل" type="number" min={0} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.transportAllowance || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, transportAllowance: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-10" className="block text-xs font-bold mb-1">بدلات أخرى</label>
                            <input id="hr-employee-10" title="بدلات أخرى" type="number" min={0} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.otherAllowances || ''} onChange={e => setCurrentEmployee({ ...currentEmployee, otherAllowances: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-employee-11" className="block text-xs font-bold mb-1">رصيد الإجازات السنوي (أيام)</label>
                            <input id="hr-employee-11" title="رصيد الإجازات السنوي" type="number" min={0} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.annualLeaveBalance ?? ''} onChange={e => setCurrentEmployee({ ...currentEmployee, annualLeaveBalance: parseFloat(e.target.value) || 0 })} />
                        </div>
                        <div>
                            <label htmlFor="hr-employee-12" className="block text-xs font-bold mb-1">الحالة الوظيفية</label>
                            <select id="hr-employee-12" title="الحالة الوظيفية" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentEmployee.status || 'active'} onChange={e => setCurrentEmployee({ ...currentEmployee, status: e.target.value as EmployeeStatus })}>
                                {Object.entries(STATUSES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                            </select>
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-employee-13" className="block text-xs font-bold text-gray-500 mb-1 flex items-center gap-1"><Wrench size={12} /> العهد المستلمة (افصل بفاصلة)</label>
                        <textarea id="hr-employee-13"
                            title="العهد المستلمة"
                            className="w-full p-2 border border-gray-400 rounded h-20 text-sm text-black bg-white font-bold"
                            placeholder="مثال: سيارة رقم 123، لابتوب عهدة، جهاز قياس..."
                            value={currentEmployee.custodyItems?.join(', ') || ''}
                            onChange={e => setCurrentEmployee({ ...currentEmployee, custodyItems: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                        />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-gray-100">
                    <button onClick={() => setShowEmployeeForm(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded font-bold text-sm">إلغاء</button>
                    <button onClick={handleSaveEmployee} className="px-6 py-2 bg-jilco-600 text-white rounded hover:bg-jilco-700 font-bold text-sm shadow-md">حفظ البيانات</button>
                </div>
            </div>
        </div>
    );

    const renderCommissionForm = () => (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-commission-title" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[95dvh] overflow-y-auto p-4 sm:p-6 animate-fade-in">
                <h3 id="hr-commission-title" className="font-bold text-lg mb-4 text-jilco-900 flex items-center gap-2">
                    <Award size={20} /> تسجيل استحقاق عمولة
                </h3>
                {formFeedback}
                <div className="space-y-4">
                    <div>
                        <label htmlFor="hr-commission-1" className="block text-xs font-bold mb-1">الموظف المستحق</label>
                        <select id="hr-commission-1" title="الموظف المستحق للعمولة" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.employeeId || ''} onChange={e => setCurrentCommission({ ...currentCommission, employeeId: e.target.value })}>
                            <option value="">-- اختر موظف --</option>
                            {employees.filter(e => e.status === 'active' && (e.role === 'sales' || e.role === 'manager')).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-commission-2" className="block text-xs font-bold mb-1">استيراد من عقد</label>
                            <input id="hr-commission-2"
                                title="استيراد من عقد"
                                type="text"
                                className="w-full p-2 border border-gray-400 rounded text-xs text-black bg-white font-bold"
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
                            <label htmlFor="hr-commission-3" className="block text-xs font-bold mb-1">رقم العقد المرجعي</label>
                            <input id="hr-commission-3" title="رقم العقد المرجعي" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.contractNumber || ''} onChange={e => setCurrentCommission({ ...currentCommission, contractNumber: e.target.value })} placeholder="CN-2024-..." />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-commission-4" className="block text-xs font-bold mb-1">تاريخ الاستحقاق</label>
                        <input id="hr-commission-4" title="تاريخ الاستحقاق" type="date" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.date || ''} onChange={e => setCurrentCommission({ ...currentCommission, date: e.target.value })} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-commission-5" className="block text-xs font-bold mb-1">قيمة العقد (ر.س)</label>
                            <input id="hr-commission-5" title="قيمة العقد" type="number" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.contractValue || ''} onChange={e => setCurrentCommission({ ...currentCommission, contractValue: parseFloat(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-commission-6" className="block text-xs font-bold mb-1">نسبة العمولة (%)</label>
                            <input id="hr-commission-6" title="نسبة العمولة" type="number" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.commissionPercentage || ''} onChange={e => setCurrentCommission({ ...currentCommission, commissionPercentage: parseFloat(e.target.value) })} />
                        </div>
                    </div>

                    <div className="bg-green-50 p-4 rounded-xl border border-green-200 text-center">
                        <p className="text-xs text-green-800 font-bold mb-1">صافي العمولة المستحقة</p>
                        <p className="text-2xl font-black text-green-700 font-mono">
                            {((currentCommission.contractValue || 0) * (currentCommission.commissionPercentage || 0) / 100).toLocaleString()} <span className="text-sm">SAR</span>
                        </p>
                    </div>

                    <div>
                        <label htmlFor="hr-commission-7" className="block text-xs font-bold mb-1">ملاحظات</label>
                        <input id="hr-commission-7" title="ملاحظات" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentCommission.notes || ''} onChange={e => setCurrentCommission({ ...currentCommission, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-gray-100">
                    <button onClick={() => setShowCommissionForm(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded font-bold text-sm">إلغاء</button>
                    <button onClick={handleSaveCommission} className="px-6 py-2 bg-jilco-600 text-white rounded hover:bg-jilco-700 font-bold text-sm shadow-md">حفظ المستند</button>
                </div>
            </div>
        </div>
    );

    const renderLoanForm = () => (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-loan-title" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[95dvh] overflow-y-auto p-4 sm:p-6 animate-fade-in">
                <h3 id="hr-loan-title" className="font-bold text-lg mb-4 text-jilco-900 flex items-center gap-2">
                    <DollarSign size={20} /> تسجيل سلفة جديدة
                </h3>
                {formFeedback}
                <div className="space-y-4">
                    <div>
                        <label htmlFor="hr-loan-1" className="block text-xs font-bold mb-1">الموظف</label>
                        <select id="hr-loan-1" title="الموظف" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLoan.employeeId || ''} onChange={e => setCurrentLoan({ ...currentLoan, employeeId: e.target.value })}>
                            <option value="">-- اختر الموظف --</option>
                            {employees.filter(e => e.status === 'active').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-loan-2" className="block text-xs font-bold mb-1">مبلغ السلفة (ريال)</label>
                            <input id="hr-loan-2" title="المبلغ" type="number" min={0.01} step={0.01} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLoan.amount || ''} onChange={e => setCurrentLoan({ ...currentLoan, amount: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-loan-3" className="block text-xs font-bold mb-1">عدد الأقساط (أشهر)</label>
                            <input id="hr-loan-3" title="عدد الأقساط" type="number" min={1} step={1} className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLoan.installmentsCount || ''} onChange={e => setCurrentLoan({ ...currentLoan, installmentsCount: e.target.value === '' ? undefined : Number(e.target.value) })} />
                        </div>
                    </div>
                    {currentLoan.amount && currentLoan.installmentsCount ? (
                        <div className="bg-blue-50 p-4 rounded-xl border border-blue-200 text-center">
                            <p className="text-xs text-blue-800 font-bold mb-1">القسط الشهري</p>
                            <p className="text-2xl font-black text-blue-700 font-mono">
                                {calculateLoanInstallment(currentLoan.amount, currentLoan.installmentsCount).toLocaleString(undefined, { maximumFractionDigits: 2 })} <span className="text-sm">SAR</span>
                            </p>
                        </div>
                    ) : null}
                    <div>
                        <label htmlFor="hr-loan-4" className="block text-xs font-bold mb-1">شهر البداية</label>
                        <input id="hr-loan-4" title="شهر البداية" placeholder="YYYY-MM" type="month" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold h-[42px]" value={currentLoan.startDate || ''} onChange={e => setCurrentLoan({ ...currentLoan, startDate: e.target.value })} />
                    </div>
                    <div>
                        <label htmlFor="hr-loan-5" className="block text-xs font-bold mb-1">ملاحظات / سبب السلفة</label>
                        <input id="hr-loan-5" title="ملاحظات" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLoan.notes || ''} onChange={e => setCurrentLoan({ ...currentLoan, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-gray-100">
                    <button onClick={() => setShowLoanForm(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded font-bold text-sm">إلغاء</button>
                    <button onClick={handleSaveLoan} className="px-6 py-2 bg-jilco-600 text-white rounded hover:bg-jilco-700 font-bold text-sm shadow-md">حفظ السلفة</button>
                </div>
            </div>
        </div>
    );

    const renderAttendanceForm = () => (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-attendance-title" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[95dvh] overflow-y-auto p-4 sm:p-6 animate-fade-in">
                <h3 id="hr-attendance-title" className="font-bold text-lg mb-4 text-jilco-900 flex items-center gap-2">
                    <Calendar size={20} /> تسجيل حضور وغياب شهري
                </h3>
                {formFeedback}
                <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-attendance-1" className="block text-xs font-bold mb-1">الموظف</label>
                            <select id="hr-attendance-1" title="الموظف" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentAttendance.employeeId || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, employeeId: e.target.value })}>
                                <option value="">-- اختر --</option>
                                {employees.filter(e => e.status === 'active').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="hr-attendance-2" className="block text-xs font-bold mb-1">شهر التقرير</label>
                            <input id="hr-attendance-2" title="شهر التقرير" placeholder="YYYY-MM" type="month" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold h-[42px]" value={currentAttendance.month || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, month: e.target.value })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-attendance-3" className="block text-xs font-bold mb-1 text-red-600">أيام الغياب (بدون عذر)</label>
                            <input id="hr-attendance-3" title="أيام الغياب" type="number" min={0} step="0.5" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold border-red-200 focus:ring-red-500" value={currentAttendance.absenceDays ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, absenceDays: e.target.value === '' ? 0 : Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-attendance-4" className="block text-xs font-bold mb-1 text-orange-600">ساعات التأخير</label>
                            <input id="hr-attendance-4" title="ساعات التأخير" type="number" min={0} step="0.5" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold border-orange-200 focus:ring-orange-500" value={currentAttendance.delayHours ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, delayHours: parseFloat(e.target.value) || 0 })} />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <label htmlFor="hr-overtime-hours" className="block text-xs font-bold mb-1">ساعات العمل الإضافي</label>
                            <input id="hr-overtime-hours" type="number" min={0} step="0.01" className="w-full p-2 border rounded" value={currentAttendance.overtimeHours ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeHours: Number(e.target.value) })} />
                        </div>
                        <div>
                            <label htmlFor="hr-overtime-rate" className="block text-xs font-bold mb-1">أجر الساعة الإضافية المعتمد (ر.س)</label>
                            <input id="hr-overtime-rate" type="number" min={0} step="0.01" className="w-full p-2 border rounded" value={currentAttendance.overtimeRate ?? ''} onChange={e => setCurrentAttendance({ ...currentAttendance, overtimeRate: Number(e.target.value) })} />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-attendance-5" className="block text-xs font-bold mb-1">ملاحظات إضافية</label>
                        <input id="hr-attendance-5" title="ملاحظات" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentAttendance.notes || ''} onChange={e => setCurrentAttendance({ ...currentAttendance, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-gray-100">
                    <button onClick={() => setShowAttendanceForm(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded font-bold text-sm">إلغاء</button>
                    <button onClick={handleSaveAttendance} className="px-6 py-2 bg-jilco-600 text-white rounded hover:bg-jilco-700 font-bold text-sm shadow-md">حفظ السجل</button>
                </div>
            </div>
        </div>
    );

    const renderLeaveForm = () => (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div role="dialog" aria-modal="true" aria-labelledby="hr-leave-title" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[95dvh] overflow-y-auto p-4 sm:p-6 animate-fade-in">
                <h3 id="hr-leave-title" className="font-bold text-lg mb-4 text-jilco-900 flex items-center gap-2">
                    <Calendar size={20} /> رفع طلب إجازة
                </h3>
                {formFeedback}
                <div className="space-y-4">
                    <div>
                        <label htmlFor="hr-leave-1" className="block text-xs font-bold mb-1">الموظف</label>
                        <select id="hr-leave-1" title="الموظف" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLeave.employeeId || ''} onChange={e => setCurrentLeave({ ...currentLeave, employeeId: e.target.value })}>
                            <option value="">-- اختر --</option>
                            {employees.filter(e => e.status === 'active').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                        </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label htmlFor="hr-leave-2" className="block text-xs font-bold mb-1">تاريخ البداية</label>
                            <input id="hr-leave-2" title="البداية" type="date" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLeave.startDate || ''} onChange={e => setCurrentLeave({ ...currentLeave, startDate: e.target.value })} />
                        </div>
                        <div>
                            <label htmlFor="hr-leave-3" className="block text-xs font-bold mb-1">تاريخ النهاية</label>
                            <input id="hr-leave-3" title="النهاية" type="date" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLeave.endDate || ''} onChange={e => setCurrentLeave({ ...currentLeave, endDate: e.target.value })} />
                        </div>
                    </div>
                    <div>
                        <label htmlFor="hr-leave-4" className="block text-xs font-bold mb-1">نوع الإجازة</label>
                        <select id="hr-leave-4" title="النوع" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLeave.type || 'annual'} onChange={e => setCurrentLeave({ ...currentLeave, type: e.target.value as any })}>
                            <option value="annual">سنوية مدفوعة (تخصم من الرصيد)</option>
                            <option value="sick">مرضية مدفوعة</option>
                            <option value="unpaid">بدون راتب (يخصم غياب)</option>
                        </select>
                    </div>
                    <div>
                        <label htmlFor="hr-leave-5" className="block text-xs font-bold mb-1">مبررات إضافية / عذر طبي</label>
                        <input id="hr-leave-5" title="ملاحظات" type="text" className="w-full p-2 border border-gray-400 rounded text-black bg-white font-bold" value={currentLeave.notes || ''} onChange={e => setCurrentLeave({ ...currentLeave, notes: e.target.value })} />
                    </div>
                </div>
                <div className="flex justify-end gap-2 mt-6 pt-4 border-t border-gray-100">
                    <button onClick={() => setShowLeaveForm(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded font-bold text-sm">إلغاء</button>
                    <button onClick={handleSaveLeave} className="px-6 py-2 bg-jilco-600 text-white rounded hover:bg-jilco-700 font-bold text-sm shadow-md">رفع الطلب</button>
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
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
                <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
                    <div className="p-4 border-b flex justify-between items-center bg-gray-50">
                        <h3 className="font-bold text-gray-800 flex items-center gap-2"><FileSpreadsheet size={18} /> كشف حساب موظف: {employee.name}</h3>
                        <div className="flex gap-2">
                             <button onClick={() => window.print()} className="p-2 text-gray-600 hover:bg-gray-200 rounded-full print:hidden"><Printer size={18} /></button>
                             <button title="إغلاق" onClick={() => setViewStatementEmployeeId(null)} className="p-2 text-gray-600 hover:bg-gray-200 rounded-full print:hidden"><XCircle size={20} /></button>
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-6 bg-white print:p-0">
                         {/* Statement Header */}
                         <div className="mb-6 flex justify-between items-end border-b pb-4">
                              <div>
                                  <h2 className="text-xl font-bold text-jilco-900">{employee.name}</h2>
                                  <p className="text-sm text-gray-500">{ROLES[employee.role as EmployeeRole]}</p>
                              </div>
                              <div className="text-left">
                                  <p className="text-xs text-gray-500 font-bold">رقم الهوية/الإقامة: {employee.nationalId}</p>
                                  <p className="text-xs text-gray-500 font-bold">تاريخ المباشرة: {employee.joinDate}</p>
                              </div>
                         </div>

                         {/* Statement Summary */}
                         <div className="grid grid-cols-3 gap-4 mb-6 print:grid-cols-3">
                             <div className="bg-green-50 p-4 rounded-xl border border-green-200 text-center">
                                 <p className="text-xs font-bold text-green-800 mb-1">إجمالي المستحقات</p>
                                 <p className="text-xl font-black text-green-700 font-mono">{totalEntitlements.toLocaleString()}</p>
                             </div>
                             <div className="bg-blue-50 p-4 rounded-xl border border-blue-200 text-center">
                                 <p className="text-xs font-bold text-blue-800 mb-1">إجمالي المنصرف</p>
                                 <p className="text-xl font-black text-blue-700 font-mono">{totalPaid.toLocaleString()}</p>
                             </div>
                             <div className={`p-4 rounded-xl border text-center ${totalEntitlements - totalPaid > 0 ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'}`}>
                                 <p className={`text-xs font-bold mb-1 ${totalEntitlements - totalPaid > 0 ? 'text-red-800' : 'text-gray-800'}`}>الرصيد المتبقي</p>
                                 <p className={`text-xl font-black font-mono ${totalEntitlements - totalPaid > 0 ? 'text-red-700' : 'text-gray-700'}`}>{(totalEntitlements - totalPaid).toLocaleString()}</p>
                             </div>
                         </div>

                         {/* Ledger Table */}
                         <h4 className="font-bold text-gray-800 mb-3 border-b pb-2">تفاصيل الحركات (Payrolls & Payments)</h4>
                         <table className="w-full text-sm text-right border-collapse">
                             <thead className="bg-gray-100 text-gray-600">
                                 <tr>
                                     <th className="p-2 border border-gray-200">التاريخ/الشهر</th>
                                     <th className="p-2 border border-gray-200">البيان</th>
                                     <th className="p-2 border border-gray-200 text-center text-green-700">دائن (مستحقات)</th>
                                     <th className="p-2 border border-gray-200 text-center text-red-700">مدين (مدفوعات)</th>
                                 </tr>
                             </thead>
                             <tbody>
                                  {/* Render Payrolls (Credits) */}
                                  {employeePayrolls.map(pr => (
                                      <tr key={pr.id} className="hover:bg-gray-50">
                                          <td className="p-2 border border-gray-200 font-mono text-xs">{pr.month}</td>
                                          <td className="p-2 border border-gray-200">
                                              رواتب شهر {pr.month} 
                                              {pr.commissions > 0 && <span className="text-xs text-blue-600 mr-2">(شامل عمولات: {pr.commissions})</span>}
                                          </td>
                                          <td className="p-2 border border-gray-200 text-center font-bold text-green-700 font-mono">{pr.netSalary.toLocaleString()}</td>
                                          <td className="p-2 border border-gray-200 text-center">-</td>
                                      </tr>
                                  ))}
                                  {/* Render Payments (Debits) */}
                                  {payments.map(pm => (
                                      <tr key={pm.id} className="hover:bg-gray-50 bg-red-50/20">
                                          <td className="p-2 border border-gray-200 font-mono text-xs">{pm.date}</td>
                                          <td className="p-2 border border-gray-200 font-bold">{pm.description} (سند صرف)</td>
                                          <td className="p-2 border border-gray-200 text-center">-</td>
                                          <td className="p-2 border border-gray-200 text-center font-bold text-red-700 font-mono">{pm.amount.toLocaleString()}</td>
                                      </tr>
                                  ))}
                                  {employeePayrolls.length === 0 && payments.length === 0 && (
                                      <tr><td colSpan={4} className="p-4 text-center text-gray-500">لا توجد حركات مالية مسجلة.</td></tr>
                                  )}
                             </tbody>
                         </table>
                    </div>
                </div>
            </div>
        )
    };

    return (
        <div className="flex-1 bg-gray-100 p-8 overflow-auto h-full animate-fade-in">
            <div className="max-w-6xl mx-auto">
                {/* Header with Stats */}
                <div className="mb-8">
                    <div className="flex justify-between items-center mb-6">
                        <div>
                            <h1 className="text-2xl font-bold text-jilco-900 flex items-center gap-2">
                                <Users className="text-gold-500" /> الموارد البشرية والعمولات
                            </h1>
                            <p className="text-gray-500 text-sm mt-1">إدارة شؤون الموظفين، العهد، ومتابعة صرف العمولات</p>
                        </div>
                        <div className="flex gap-2">
                            {activeTab === 'employees' ? (
                                canManageHR && <button onClick={() => { setCurrentEmployee({ role: 'technician', custodyItems: [], status: 'active' }); setShowEmployeeForm(true); }} className="bg-jilco-900 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-800 shadow-md text-sm">
                                    <UserPlus size={18} /> موظف جديد
                                </button>
                            ) : activeTab === 'commissions' ? (
                                canManageHR && <button onClick={() => { setCurrentCommission({ status: 'pending', date: new Date().toISOString().split('T')[0] }); setShowCommissionForm(true); }} className="bg-green-600 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-green-700 shadow-md text-sm">
                                    <Plus size={18} /> تسجيل عمولة
                                </button>
                            ) : null}
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                            <p className="text-xs font-bold text-gray-500 mb-1">الموظفين (على رأس العمل)</p>
                            <p className="text-2xl font-black text-jilco-900">{stats.activeCount}</p>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                            <p className="text-xs font-bold text-gray-500 mb-1">إجمالي الرواتب الشهرية</p>
                            <p className="text-2xl font-black text-jilco-900 font-mono">{stats.totalSalaries.toLocaleString()}</p>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                            <p className="text-xs font-bold text-gray-500 mb-1">عمولات مدفوعة</p>
                            <p className="text-2xl font-black text-green-600 font-mono">{stats.paidCommissions.toLocaleString()}</p>
                        </div>
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm">
                            <p className="text-xs font-bold text-gray-500 mb-1">عمولات قيد الانتظار</p>
                            <p className="text-2xl font-black text-amber-600 font-mono">{stats.pendingCommissions.toLocaleString()}</p>
                        </div>
                    </div>
                </div>

                {/* Navigation Tabs */}
                <div className="flex bg-white rounded-xl shadow-sm border border-gray-200 mb-6 overflow-hidden w-full overflow-x-auto">
                    <button aria-pressed={activeTab === 'employees'} onClick={() => setActiveTab('employees')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'employees' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><Briefcase size={18} /> الموظفين</button>
                    <button aria-pressed={activeTab === 'payrolls'} onClick={() => setActiveTab('payrolls')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'payrolls' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><FileSpreadsheet size={18} /> الرواتب</button>
                    <button aria-pressed={activeTab === 'loans'} onClick={() => setActiveTab('loans')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'loans' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><DollarSign size={18} /> السلف</button>
                    <button aria-pressed={activeTab === 'attendance'} onClick={() => setActiveTab('attendance')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'attendance' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><Calendar size={18} /> الحضور</button>
                    <button aria-pressed={activeTab === 'leaves'} onClick={() => setActiveTab('leaves')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'leaves' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><Calendar size={18} /> الإجازات</button>
                    <button aria-pressed={activeTab === 'commissions'} onClick={() => setActiveTab('commissions')} className={`whitespace-nowrap flex-1 px-4 py-3 text-sm font-bold flex justify-center items-center gap-2 transition-colors ${activeTab === 'commissions' ? 'bg-jilco-50 text-jilco-800 border-b-4 border-jilco-600' : 'text-gray-500 hover:bg-gray-50'}`}><Award size={18} /> العمولات</button>
                </div>

                {/* Employees View */}
                {activeTab === 'employees' && (
                    <div className="animate-fade-in space-y-6">
                        {/* Toolbar */}
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-sm flex flex-wrap gap-4 items-center">
                            <div className="relative min-w-0 w-full max-w-md sm:flex-1">
                                <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                                <input
                                    title="بحث بالاسم، الهوية، الجوال"
                                    type="search" placeholder="بحث بالاسم، الهوية، الجوال..."
                                    value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
                                    className="w-full pr-10 pl-4 py-2 border border-gray-400 rounded-lg focus:ring-2 focus:ring-jilco-500 outline-none text-sm bg-white text-black font-bold"
                                />
                            </div>
                            <div className="flex items-center gap-2">
                                <Filter size={16} className="text-gray-400" />
                                <select
                                    title="تصفية الوظائف"
                                    value={roleFilter}
                                    onChange={(e) => setRoleFilter(e.target.value as any)}
                                    className="p-2 border border-gray-400 rounded-lg text-sm bg-white text-black font-bold outline-none focus:ring-2 focus:ring-jilco-500"
                                >
                                    <option value="all">جميع الأقسام</option>
                                    {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                                </select>
                            </div>
                        </div>

                        {visibleEmployees.length === 0 && <p role="status" className="rounded-lg bg-white p-4 text-center text-sm text-gray-600">لا يوجد موظفون يطابقون البحث أو التصفية.</p>}
                        {/* Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                            {visibleEmployees.map(emp => (
                                <div key={emp.id} className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden hover:shadow-md transition-all group flex flex-col">
                                    <div className="p-5 flex items-start justify-between border-b border-gray-50">
                                        <div className="flex gap-3">
                                            <div className={`w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg text-white shadow-sm ${emp.role === 'sales' ? 'bg-blue-500' : emp.role === 'technician' ? 'bg-orange-500' : 'bg-jilco-600'}`}>
                                                {emp.name.charAt(0)}
                                            </div>
                                            <div>
                                                <h3 className="font-bold text-gray-800">{emp.name}</h3>
                                                <p className="text-xs text-gray-500 font-bold">{ROLES[emp.role]}</p>
                                            </div>
                                        </div>
                                        <span className={`px-2 py-1 rounded text-[10px] font-bold ${STATUSES[emp.status].color}`}>
                                            {STATUSES[emp.status].label}
                                        </span>
                                    </div>
                                    <div className="p-5 space-y-3 text-sm flex-1">
                                        <div className="flex justify-between items-center text-gray-600">
                                            <span className="text-xs font-bold">إجمالي الراتب</span>
                                            <span className="font-mono font-bold text-jilco-900">
                                                {((emp.basicSalary || 0) + (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0)).toLocaleString()}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center text-gray-600">
                                            <span className="text-xs font-bold">الراتب الأساسي</span>
                                            <span className="font-mono font-bold text-gray-600">{emp.basicSalary.toLocaleString()}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-gray-600">
                                            <span className="text-xs font-bold">رقم الجوال</span>
                                            <span className="font-mono font-bold text-black" dir="ltr">{emp.phone}</span>
                                        </div>
                                        <div className="flex justify-between items-center text-gray-600">
                                            <span className="text-xs font-bold">تاريخ المباشرة</span>
                                            <span className="font-mono font-bold text-black">{emp.joinDate}</span>
                                        </div>
                                    </div>
                                    {emp.custodyItems.length > 0 && (
                                        <div className="bg-gray-50 p-3 text-xs border-t border-gray-100">
                                            <p className="font-bold text-gray-500 mb-2 flex items-center gap-1 font-bold"><Wrench size={12} /> العهد المسلمة:</p>
                                            <div className="flex flex-wrap gap-1">
                                                {emp.custodyItems.map((item, i) => (
                                                    <span key={i} className="bg-white border border-gray-300 px-2 py-1 rounded text-black font-bold shadow-sm">{item}</span>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <div className="p-4 bg-gray-50 border-t border-gray-100 flex justify-between items-center mt-auto flex-wrap gap-2">
                                        <button title="مكافأة نهاية الخدمة" onClick={() => {
                                            const total = (emp.basicSalary || 0) + (emp.housingAllowance || 0) + (emp.transportAllowance || 0) + (emp.otherAllowances || 0);
                                            const eos = calculateEOS(emp.joinDate, total);
                                            alert(`مكافأة نهاية الخدمة التقديرية للموظف ${emp.name}:\n\nتاريخ المباشرة: ${emp.joinDate}\nالراتب الإجمالي: ${total} ريال\n\nالمكافأة المستحقة: ${eos.toLocaleString(undefined, {maximumFractionDigits:2})} ريال`);
                                        }} className="px-3 py-1.5 text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg flex items-center justify-center gap-1 font-bold text-xs"><Award size={14} /> نهاية الخدمة</button>

                                        <button title="كشف حساب موظف" onClick={() => setViewStatementEmployeeId(emp.id)} className="px-3 py-1.5 text-jilco-700 bg-jilco-50 hover:bg-jilco-100 border border-jilco-200 rounded-lg flex items-center justify-center gap-1 font-bold text-xs"><FileSpreadsheet size={14} /> كشف الحساب</button>

                                        {canManageHR && <div className="flex gap-1 ml-auto">
                                            <button title="تعديل الموظف" onClick={() => { setCurrentEmployee(emp); setShowEmployeeForm(true); }} className="p-1.5 text-blue-600 hover:bg-blue-100 rounded-lg"><Edit size={16} /></button>
                                            {hasPermission('delete_records') && emp.status !== 'terminated' && <button title="أرشفة الموظف" onClick={() => archiveEmployee(emp)} className="p-1.5 text-red-600 hover:bg-red-100 rounded-lg"><Trash2 size={16} /></button>}
                                        </div>}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Commissions View */}
                {activeTab === 'commissions' && (
                    <div className="animate-fade-in bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto" tabIndex={0} role="region" aria-label="جدول العمولات">
                        <table className="w-full text-sm text-right">
                            <thead className="bg-gray-50 text-gray-500 font-medium">
                                <tr>
                                    <th className="p-4">الموظف</th>
                                    <th className="p-4">تفاصيل العقد</th>
                                    <th className="p-4 text-center">النسبة</th>
                                    <th className="p-4 text-center">المبلغ المستحق</th>
                                    <th className="p-4">الحالة</th>
                                    <th className="p-4">التواريخ</th>
                                    <th className="p-4 text-center">إجراءات</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {commissions.map(comm => (
                                    <tr key={comm.id} className="hover:bg-gray-50 group">
                                        <td className="p-4 font-bold text-gray-800">{comm.employeeName}</td>
                                        <td className="p-4">
                                            <p className="font-mono font-bold text-xs text-jilco-900">{comm.contractNumber}</p>
                                            <p className="text-xs text-gray-500 mt-0.5 font-bold">قيمة العقد: {comm.contractValue.toLocaleString()}</p>
                                        </td>
                                        <td className="p-4 text-center font-mono font-bold">{comm.commissionPercentage}%</td>
                                        <td className="p-4 text-center font-black text-green-700 font-mono text-base">{comm.commissionAmount.toLocaleString()}</td>
                                        <td className="p-4">
                                            <span className={`px-2 py-1 rounded text-xs font-bold border ${comm.status === 'paid' ? 'bg-green-100 text-green-700 border-green-200' :
                                                comm.status === 'approved' ? 'bg-blue-100 text-blue-700 border-blue-200' :
                                                    'bg-amber-100 text-amber-700 border-amber-200'
                                                }`}>
                                                {comm.status === 'paid' ? 'تم الصرف' : comm.status === 'approved' ? 'معتمد' : 'معلق'}
                                            </span>
                                        </td>
                                        <td className="p-4 text-xs text-gray-500 font-mono font-bold">
                                            <div className="flex flex-col gap-1">
                                                <span>استحقاق: {comm.date}</span>
                                                {comm.paymentDate && <span className="text-green-600 font-bold">صرف: {comm.paymentDate}</span>}
                                            </div>
                                        </td>
                                        <td className="p-4 text-center">
                                            <div className="flex items-center justify-center gap-2">
                                                {canManageHR && comm.status === 'pending' && (
                                                    <button
                                                        onClick={() => updateCommissionStatus(comm.id, 'approved')}
                                                        className="bg-blue-50 text-blue-600 px-3 py-1 rounded text-xs font-bold border border-blue-200 hover:bg-blue-100"
                                                        title="اعتماد العمولة"
                                                    >
                                                        اعتماد
                                                    </button>
                                                )}
                                                <button title="طباعة العمولة" onClick={() => window.print()} className="p-1.5 text-gray-400 hover:text-jilco-600 rounded"><Printer size={16} /></button>
                                                {canManageHR && hasPermission('delete_records') && comm.status === 'pending' && <button title="حذف العمولة" onClick={() => handleDeleteRecord('jilco_hr_commissions', comm.id, `عمولة ${comm.employeeName}`)} className="p-1.5 text-red-400 hover:text-red-600 rounded opacity-0 group-hover:opacity-100"><Trash2 size={16} /></button>}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {commissions.length === 0 && <tr><td colSpan={7} className="p-12 text-center text-gray-400 font-bold">لا توجد عمولات مسجلة.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                )}

                {/* Payrolls View */}
                {activeTab === 'payrolls' && (
                    <div className="animate-fade-in space-y-6">
                        <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm flex flex-col xl:flex-row gap-4 items-start xl:items-end justify-between">
                            <div>
                                <h3 className="font-bold text-gray-800 mb-1">إصدار مسير رواتب موظفين</h3>
                                <p className="text-sm text-gray-500">اختر الشهر واضغط توليد لاحتساب الرواتب والعمولات والخصومات</p>
                            </div>
                            <fieldset disabled={approvingPayroll || generatingPayroll || Boolean(paymentDraft)} className="flex min-w-0 flex-wrap items-end gap-3">
                                <div>
                                    <label htmlFor="hr-payroll-month" className="block text-xs font-bold text-gray-600 mb-1">حدد الشهر (YYYY-MM)</label>
                                    <input 
                                        id="hr-payroll-month"
                                        placeholder="YYYY-MM"
                                        type="month" 
                                        value={payrollMonth} 
                                        onChange={e => { setPayrollMonth(e.target.value); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className="p-2 border border-gray-400 rounded-lg text-sm bg-white text-black font-bold outline-none h-[42px]" 
                                    />
                                </div>
                                <div>
                                    <label htmlFor="hr-payroll-employee" className="block text-xs font-bold text-gray-600 mb-1">الموظف (اختياري)</label>
                                    <select
                                        id="hr-payroll-employee"
                                        value={selectedEmployeeForPayroll}
                                        onChange={e => { setSelectedEmployeeForPayroll(e.target.value); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className="p-2 border border-gray-400 rounded-lg text-sm bg-white text-black font-bold outline-none h-[42px]"
                                    >
                                        <option value="all">الكل</option>
                                        {employees.filter(e => e.status === 'active').map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                                    </select>
                                </div>
                                <label className="h-[42px] flex items-center gap-2 px-3 rounded-lg border border-gray-300 bg-gray-50 text-xs font-bold text-gray-700 cursor-pointer whitespace-nowrap">
                                    <input
                                        type="checkbox"
                                        checked={applyGosiDeduction}
                                        onChange={e => { setApplyGosiDeduction(e.target.checked); setGeneratedPayrolls([]); setPayrollMessage(''); }}
                                        className="w-4 h-4 accent-jilco-600"
                                    />
                                    خصم التأمينات
                                </label>
                                <button 
                                    onClick={handleGeneratePayroll}
                                    className="h-[42px] px-6 bg-jilco-600 text-white rounded-lg font-bold shadow hover:bg-jilco-700 flex items-center justify-center gap-2"
                                >
                                    <Calendar size={18} /> {generatingPayroll ? 'جارٍ التوليد…' : 'توليد المسير'}
                                </button>
                            </fieldset>
                        </div>

                        {payrollMessage && <p role="status" className="rounded-lg bg-white p-3 text-sm font-bold text-gray-800">{payrollMessage}</p>}
                        {savedPayrollsForMonth.length > 0 && (
                            <section className="rounded-xl border border-gray-200 bg-white p-4" aria-labelledby="saved-payrolls-heading">
                                <h3 id="saved-payrolls-heading" className="font-bold text-jilco-900">الرواتب المعتمدة للشهر</h3>
                                <ul className="mt-2 divide-y divide-gray-100">
                                    {savedPayrollsForMonth.map(record => {
                                        const remaining = getPayrollRemaining(record);
                                        const draft = paymentDraft?.payrollId === record.id ? paymentDraft : null;
                                        return (
                                            <li key={record.id} className="py-3">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div>
                                                        <p className="font-bold">{record.employeeName}</p>
                                                        <p className="text-sm text-gray-700">
                                                            الصافي {record.netSalary.toLocaleString()} ر.س · المدفوع {getPaidPayrollAmount(record).toLocaleString()} ر.س · المتبقي {remaining.toLocaleString()} ر.س
                                                        </p>
                                                    </div>
                                                    {canApprovePayroll && remaining > 0 && !draft && (
                                                        <button type="button" disabled={recordingPayment || approvingPayroll || Boolean(paymentDraft)}
                                                            onClick={() => setPaymentDraft({ payrollId: record.id, paymentId: makePayrollId('EP-'), amount: '', method: 'transfer' })}
                                                            className="rounded bg-jilco-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                                                            تسجيل دفعة
                                                        </button>
                                                    )}
                                                </div>
                                                {canApprovePayroll && draft && (
                                                    <form onSubmit={handleAdditionalPayrollPayment} className="mt-3 flex flex-wrap items-end gap-2">
                                                        <label className="text-sm font-bold">
                                                            مبلغ الدفعة (ر.س)
                                                            <input autoFocus required type="number" min="0.01" max={remaining} step="0.01"
                                                                value={draft.amount} disabled={recordingPayment}
                                                                onChange={event => setPaymentDraft({ ...draft, amount: event.target.value })}
                                                                className="mt-1 block w-32 rounded border border-gray-300 p-2" />
                                                        </label>
                                                        <label className="text-sm font-bold">
                                                            طريقة الدفع
                                                            <select value={draft.method} disabled={recordingPayment}
                                                                onChange={event => setPaymentDraft({ ...draft, method: event.target.value as typeof draft.method })}
                                                                className="mt-1 block rounded border border-gray-300 p-2">
                                                                <option value="transfer">تحويل</option>
                                                                <option value="cash">نقدي</option>
                                                                <option value="check">شيك</option>
                                                            </select>
                                                        </label>
                                                        <button type="submit" disabled={recordingPayment || approvingPayroll} className="rounded bg-green-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                                                            {recordingPayment ? 'جارٍ تسجيل الدفعة…' : 'حفظ الدفعة'}
                                                        </button>
                                                        <button type="button" disabled={recordingPayment} onClick={() => setPaymentDraft(null)} className="rounded px-3 py-2 text-sm font-bold text-gray-700">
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
                            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                                <div className="p-4 bg-gray-50 border-b border-gray-200 flex flex-wrap gap-2 justify-between items-center">
                                     <h3 className="font-bold text-jilco-900 flex items-center gap-2"><CheckCircle2 size={18} className="text-green-600"/> مسير شهر {generatedPayrolls[0].month} ({generatedPayrolls.length} موظف)</h3>
                                     {canApprovePayroll && generatedPayrolls.some(record => record.status === 'pending') && <button
                                        disabled={approvingPayroll || Boolean(paymentDraft)}
                                        onClick={handleApprovePayroll}
                                        className="bg-green-600 text-white px-4 py-2 rounded-lg font-bold text-sm hover:bg-green-700 shadow flex items-center gap-2"
                                     >
                                         <Save size={16} /> {approvingPayroll ? 'جارٍ الاعتماد…' : 'اعتماد المسير وتسجيل الدفعات'}
                                     </button>}
                                </div>
                                {canApprovePayroll && <p className="px-4 pt-3 text-sm text-gray-600">اترك الدفعة الأولى فارغة لصرف كامل صافي الراتب.</p>}
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-right">
                                        <thead className="bg-gray-100 text-gray-600 font-medium">
                                            <tr>
                                                <th className="p-3">الموظف</th>
                                                <th className="p-3">الأساسي</th>
                                                <th className="p-3">البدلات</th>
                                                <th className="p-3">التأمينات</th>
                                                <th className="p-3">عمولات معتمدة</th>
                                                <th className="p-3">مكافآت (إضافة)</th>
                                                <th className="p-3">رسوم / غياب</th>
                                                <th className="p-3">خصومات أخرى</th>
                                                <th className="p-3 text-center">الصافي للدفع</th>
                                                <th className="p-3">الدفعة الأولى</th>
                                                <th className="p-3 text-center">الحالة</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-100">
                                            {generatedPayrolls.map((pr, idx) => (
                                                <tr key={pr.id} className="hover:bg-gray-50">
                                                    <td className="p-3 font-bold text-gray-800">{pr.employeeName}</td>
                                                    <td className="p-3 font-mono text-gray-600">{pr.basicSalary.toLocaleString()}</td>
                                                    <td className="p-3 font-mono text-gray-600">{(pr.housingAllowance + pr.transportAllowance + pr.otherAllowances).toLocaleString()}</td>
                                                    <td className="p-3 font-mono text-red-600">{(pr.gosiDeduction).toLocaleString()}</td>
                                                    <td className="p-3 font-mono text-blue-600 font-bold">{pr.commissions.toLocaleString()}{(pr.overtimeAmount ?? 0) > 0 && <span className="block text-xs text-gray-600">إضافي: {pr.overtimeAmount?.toLocaleString()}</span>}</td>
                                                    <td className="p-3">
                                                        {canApprovePayroll ? <>
                                                        <input 
                                                            type="number" 
                                                            aria-label={`مكافآت ${pr.employeeName}`} min={0} step={0.01} value={pr.bonuses || ''}
                                                            onChange={e => updateGeneratedPayroll(idx, 'bonuses', parseFloat(e.target.value) || 0)}
                                                            className="w-20 p-1 border rounded text-xs outline-none bg-white text-black focus:ring-1 focus:ring-jilco-500"
                                                            disabled={approvingPayroll || pr.status !== 'pending'}
                                                            placeholder="0"
                                                        />
                                                        </> : pr.bonuses.toLocaleString()}
                                                    </td>
                                                    <td className="p-3 font-mono text-red-600">{(pr.loanDeduction + pr.absenceDeduction).toLocaleString()}</td>
                                                    <td className="p-3">
                                                        {canApprovePayroll ? <>
                                                        <input 
                                                            type="number" 
                                                            aria-label={`خصومات أخرى لـ ${pr.employeeName}`} min={0} step={0.01} value={pr.otherDeductions || ''}
                                                            onChange={e => updateGeneratedPayroll(idx, 'otherDeductions', parseFloat(e.target.value) || 0)}
                                                            className="w-20 p-1 border rounded text-xs outline-none bg-white text-black focus:ring-1 focus:ring-red-500"
                                                            disabled={approvingPayroll || pr.status !== 'pending'}
                                                            placeholder="0"
                                                        />
                                                        </> : pr.otherDeductions.toLocaleString()}
                                                    </td>
                                                    <td className="p-3 text-center font-black text-green-700 font-mono text-base">{pr.netSalary.toLocaleString()}</td>
                                                    <td className="p-3 text-center">
                                                        {canApprovePayroll && pr.status === 'pending' ? (
                                                            <div className="flex flex-wrap items-center justify-center gap-1">
                                                            <input
                                                                aria-label={`الدفعة الأولى للموظف ${pr.employeeName}`}
                                                                type="number" step="0.01" min="0.01" max={pr.netSalary}
                                                                placeholder={String(pr.netSalary)} value={firstPayments[pr.id]?.amount ?? ''}
                                                                disabled={approvingPayroll || pr.netSalary === 0}
                                                                onChange={event => setFirstPayments(values => ({ ...values, [pr.id]: { ...values[pr.id], amount: event.target.value } }))}
                                                                className="w-28 rounded border border-gray-300 p-2"
                                                            />
                                                            <select
                                                                aria-label={`طريقة الدفعة الأولى للموظف ${pr.employeeName}`}
                                                                value={firstPayments[pr.id]?.method ?? 'transfer'}
                                                                disabled={approvingPayroll || pr.netSalary === 0}
                                                                onChange={event => setFirstPayments(values => ({
                                                                    ...values, [pr.id]: { ...values[pr.id], method: event.target.value as PayrollPaymentMethod }
                                                                }))}
                                                                className="rounded border border-gray-300 p-2"
                                                            >
                                                                <option value="transfer">تحويل</option>
                                                                <option value="cash">نقدي</option>
                                                                <option value="check">شيك</option>
                                                            </select>
                                                            </div>
                                                        ) : getPaidPayrollAmount(pr).toLocaleString()}
                                                    </td>
                                                    <td className="p-3 text-center">
                                                        {pr.status === 'partial' ? (
                                                            <span className="text-amber-700">مصروف جزئيًا</span>
                                                        ) : pr.status === 'paid' ? (
                                                            <span className="bg-green-100 text-green-700 px-2 py-1 flex items-center justify-center gap-1 rounded text-xs font-bold w-fit mx-auto"><Check size={12}/> معتمد</span>
                                                        ) : (
                                                            <span className="bg-amber-100 text-amber-700 px-2 py-1 rounded text-xs font-bold inline-block">قيد المراجعة</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                            {generatedPayrolls.length > 0 && (
                                                <tr className="bg-jilco-50 border-t-2 border-jilco-200">
                                                    <td colSpan={8} className="p-3 font-bold text-jilco-900 text-left">إجمالي مسير الرواتب:</td>
                                                    <td className="p-3 text-center font-black text-jilco-900 font-mono text-lg">{generatedPayrolls.reduce((sum, p) => sum + p.netSalary, 0).toLocaleString()}</td>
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
                    <div className="animate-fade-in space-y-6">
                        <div className="flex justify-between items-end mb-4">
                            <h2 className="text-xl font-bold flex items-center gap-2 text-jilco-900">سلف ومستحقات الموظفين</h2>
                            {canManageHR && <button onClick={() => { setCurrentLoan({ status: 'active', startDate: new Date().toISOString().slice(0, 7) }); setShowLoanForm(true); }} className="bg-jilco-600 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow flex-shrink-0 text-sm">
                                <Plus size={16} /> تسجيل سلفة جديدة
                            </button>}
                        </div>
                        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden overflow-x-auto">
                            <table className="w-full text-sm text-right min-w-[600px]">
                                <thead className="bg-gray-50 text-gray-500 font-medium border-b border-gray-200">
                                    <tr>
                                        <th className="p-4">الموظف</th>
                                        <th className="p-4">المبلغ الكلي</th>
                                        <th className="p-4">عدد الأقساط</th>
                                        <th className="p-4">تاريخ البداية</th>
                                        <th className="p-4">القسط الشهري</th>
                                        <th className="p-4">المتبقي</th>
                                        <th className="p-4 text-center">الحالة</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {loans.map(loan => {
                                        const emp = employees.find(e => e.id === loan.employeeId);
                                        return (
                                            <tr key={loan.id} className="hover:bg-gray-50">
                                                <td className="p-4 font-bold">{emp?.name || 'غير معروف'}</td>
                                                <td className="p-4 font-mono font-bold text-jilco-700">{loan.amount.toLocaleString()}</td>
                                                <td className="p-4 font-mono">{loan.installmentsCount}</td>
                                                <td className="p-4 text-gray-600">{loan.startDate}</td>
                                                <td className="p-4 font-mono font-bold text-red-600">{loan.monthlyInstallment.toLocaleString()}</td>
                                                <td className="p-4 font-mono font-bold">{loan.remainingAmount.toLocaleString()}</td>
                                                <td className="p-4 text-center">
                                                    <span className={`px-2 py-1 rounded text-xs font-bold ${loan.status === 'active' ? 'bg-amber-100 text-amber-700' : 'bg-green-100 text-green-700'}`}>
                                                        {loan.status === 'active' ? 'مستمرة' : 'منتهية'}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {loans.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-gray-500 font-bold">لا يوجد سلف مسجلة حالياً</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* Attendance View */}
                {activeTab === 'attendance' && (
                    <div className="animate-fade-in space-y-6">
                        <div className="flex justify-between items-end mb-4">
                            <h2 className="text-xl font-bold flex items-center gap-2 text-jilco-900">الحضور والانصراف الشهري</h2>
                            {canManageHR && <button onClick={() => { setCurrentAttendance({ month: new Date().toISOString().slice(0, 7), absenceDays: 0, delayHours: 0 }); setShowAttendanceForm(true); }} className="bg-jilco-600 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow flex-shrink-0 text-sm">
                                <Plus size={16} /> تسجيل غياب/تأخير
                            </button>}
                        </div>
                        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden overflow-x-auto">
                            <table className="w-full text-sm text-right min-w-[600px]">
                                <thead className="bg-gray-50 text-gray-500 font-medium border-b border-gray-200">
                                    <tr>
                                        <th className="p-4">الموظف</th>
                                        <th className="p-4">الشهر</th>
                                        <th className="p-4">أيام الغياب</th>
                                        <th className="p-4">ساعات التأخير</th>
                                        <th className="p-4">ملاحظات</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {attendance.map(att => {
                                        const emp = employees.find(e => e.id === att.employeeId);
                                        return (
                                            <tr key={att.id} className="hover:bg-gray-50">
                                                <td className="p-4 font-bold">{emp?.name || 'غير معروف'}</td>
                                                <td className="p-4 font-mono">{att.month}</td>
                                                <td className="p-4 font-mono font-bold text-red-600">{att.absenceDays > 0 ? att.absenceDays : '-'}</td>
                                                <td className="p-4 font-mono font-bold text-orange-600">{att.delayHours > 0 ? att.delayHours : '-'}</td>
                                                <td className="p-4 text-gray-600 text-xs">{att.notes || '-'}</td>
                                            </tr>
                                        );
                                    })}
                                    {attendance.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-gray-500 font-bold">لا يوجد سجلات حضور مسجلة حالياً</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {activeTab === 'leaves' && leaveMessage && <p role="status" className="mb-3 rounded bg-white p-3 text-sm">{leaveMessage}</p>}
                {/* Leaves View */}
                {activeTab === 'leaves' && (
                    <div className="animate-fade-in space-y-6">
                        <div className="flex justify-between items-end mb-4">
                            <h2 className="text-xl font-bold flex items-center gap-2 text-jilco-900">طلبات الإجازة</h2>
                            {canManageHR && <button onClick={() => { setCurrentLeave({ status: 'pending', type: 'annual' }); setShowLeaveForm(true); }} className="bg-jilco-600 text-white px-4 py-2 rounded-lg font-bold flex items-center gap-2 hover:bg-jilco-700 shadow flex-shrink-0 text-sm">
                                <Plus size={16} /> طلب إجازة
                            </button>}
                        </div>
                        <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden overflow-x-auto">
                            <table className="w-full text-sm text-right min-w-[600px]">
                                <thead className="bg-gray-50 text-gray-500 font-medium border-b border-gray-200">
                                    <tr>
                                        <th className="p-4">الموظف</th>
                                        <th className="p-4">النوع</th>
                                        <th className="p-4">المدة</th>
                                        <th className="p-4 text-center">الحالة</th>
                                        <th className="p-4">الإجراءات</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {leaves.map(lv => {
                                        const emp = employees.find(e => e.id === lv.employeeId);
                                        const startDate = new Date(lv.startDate);
                                        const endDate = new Date(lv.endDate);
                                        const days = Math.round((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
                                        return (
                                            <tr key={lv.id} className="hover:bg-gray-50">
                                                <td className="p-4 font-bold">{emp?.name || 'غير معروف'}</td>
                                                <td className="p-4">
                                                    {lv.type === 'annual' ? 'إجازة سنوية' : lv.type === 'sick' ? 'إجازة مرضية' : 'إجازة بدون راتب'}
                                                </td>
                                                <td className="p-4 text-xs font-mono">
                                                    من: {lv.startDate} إلي: {lv.endDate} <br />
                                                    <span className="font-bold text-jilco-700">({days} يوم)</span>
                                                </td>
                                                <td className="p-4 text-center">
                                                    <span className={`px-2 py-1 rounded text-xs font-bold ${lv.status === 'approved' ? 'bg-green-100 text-green-700' : lv.status === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>
                                                        {lv.status === 'approved' ? 'معتمدة' : lv.status === 'rejected' ? 'مرفوضة' : 'قيد المراجعة'}
                                                    </span>
                                                </td>
                                                <td className="p-4">
                                                    {canManageHR && lv.status === 'pending' && (
                                                        <div className="flex gap-2">
                                                            <button disabled={!!resolvingLeaveId} onClick={() => updateLeaveStatus(lv, 'approved')} className="p-1.5 text-green-600 hover:bg-green-100 rounded" title="قبول الطلب"><Check size={16} /></button>
                                                            <button disabled={!!resolvingLeaveId} onClick={() => updateLeaveStatus(lv, 'rejected')} className="p-1.5 text-red-600 hover:bg-red-100 rounded" title="رفض الطلب"><XCircle size={16} /></button>
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {leaves.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-gray-500 font-bold">لا يوجد طلبات إجازة الحالية</td></tr>}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {/* Modals */}
            {canManageHR && showEmployeeForm && renderEmployeeForm()}
            {canManageHR && showCommissionForm && renderCommissionForm()}
            {canManageHR && showLoanForm && renderLoanForm()}
            {canManageHR && showAttendanceForm && renderAttendanceForm()}
            {canManageHR && showLeaveForm && renderLeaveForm()}
            {renderEmployeeStatement()}
        </div>
    );
};
