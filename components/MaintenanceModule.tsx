import cairoArabic from '@fontsource-variable/cairo/files/cairo-arabic-wght-normal.woff2?url';
import cairoLatin from '@fontsource-variable/cairo/files/cairo-latin-wght-normal.woff2?url';
import { createPortal } from 'react-dom';
import React, { useState, useEffect, useRef } from 'react';
import { Wrench, Calendar, CalendarDays, FileText, AlertTriangle, Plus, Search, Filter, CheckCircle2, Factory, Trash2, Edit, Printer, Share2, Clock, MapPin, UserRound, BarChart3 } from 'lucide-react';
import { useMaintenance } from '../contexts/MaintenanceContext';
import { useData } from '../contexts/DataContext';
import { cloudService } from '../services/cloudService';
import { useProject } from '../contexts/ProjectContext';
import { useSales } from '../contexts/SalesContext';
import { useHR } from '../contexts/HRContext';
import { useAuth } from '../contexts/AuthContext';
import { MaintenanceInsights } from './MaintenanceInsights';
import { MaintenanceContract, MaintenanceTicket, MaintenanceVisit, TicketStatus, TicketPriority, TicketType, VisitStatus } from '../types';
import { isMaintenanceTechnician } from '../lib/hrIntegration';

const SLA_DAYS: Record<TicketPriority, number> = { critical: 1, high: 2, medium: 3, low: 5 };
const addDays = (date: string, days: number) => {
    const next = new Date(`${date}T00:00:00`);
    next.setDate(next.getDate() + days);
    return next.toISOString().split('T')[0];
};
const ticketSlaDueDate = (reportedDate: string, priority: TicketPriority) => addDays(reportedDate, SLA_DAYS[priority]);

export const MaintenanceModule: React.FC = () => {
    const { contracts, tickets, visits, addContract, updateContract, deleteContract, addTicket, updateTicket, deleteTicket, updateVisit, addVisit, getTicketEvents } = useMaintenance();
    const { warranties } = useProject();
    const { config } = useData();
    const { customers = [] } = useSales();
    const { hrEmployees: employees = [] } = useHR();
    const { hasPermission } = useAuth();

    const [activeTab, setActiveTab] = useState<'dashboard' | 'contracts' | 'tickets' | 'visits' | 'reports'>('dashboard');
    const [searchTerm, setSearchTerm] = useState('');
    const [contractFilter, setContractFilter] = useState('all');
    const contractDialog = useRef<HTMLDivElement>(null);
    const savingContractRef = useRef(false);
    const closeContractRef = useRef<() => void>(() => {});
    const contractDisplay = (contract: MaintenanceContract) => {
        const now = new Date();
        const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        if (contract.status === 'cancelled') return { key: 'cancelled', label: 'ملغي', color: 'bg-gray-100 text-gray-700' };
        if (contract.endDate < today) return { key: 'expired', label: 'منتهي', color: 'bg-red-100 text-red-700' };
        if (contract.startDate > today) return { key: 'future', label: 'لم يبدأ', color: 'bg-blue-100 text-blue-700' };
        return { key: 'active', label: 'ساري', color: 'bg-green-100 text-green-700' };
    };
    const [visitStatusFilter, setVisitStatusFilter] = useState<'all' | VisitStatus>('all');
    const [visitWorkOrderFilter, setVisitWorkOrderFilter] = useState<'all' | NonNullable<MaintenanceVisit['workOrderStatus']>>('all');
    const [showVisitCreator, setShowVisitCreator] = useState(false);
    const [currentVisit, setCurrentVisit] = useState<Partial<MaintenanceVisit>>({ status: 'pending', workOrderStatus: 'not_started' });
    const handlePrintContract = (contract: MaintenanceContract) => {
        const customer = customers.find(c => c.id === contract.customerId);
        const customerName = escapeHtml(customer?.fullName || 'عميل غير معروف');
        const customerPhone = escapeHtml(customer?.phone || '');
        const customerAddress = escapeHtml(customer?.address || '');
        const companyName = escapeHtml(config?.headerTitle || 'الشركة');
        const companySubtitle = escapeHtml(config?.headerSubtitle || '');
        const companyTax = escapeHtml(config?.taxNumber || '');
        const companyContact = escapeHtml([config?.contactPhone, config?.contactEmail].filter(Boolean).join(' — '));
        const safeImage = (value: unknown) => {
            if (typeof value !== 'string' || !/^(https?:\/\/|data:image\/(png|jpeg|webp|gif);base64,)/i.test(value)) return '';
            return escapeHtml(value);
        };
        const logo = safeImage(config?.logo);
        const stamp = safeImage(config?.stamp);
        const printWindow = window.open('', '_blank', 'width=900,height=700');
        if (!printWindow) return alert('يرجى السماح بالنوافذ المنبثقة لإتمام الطباعة');
        const html = `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8" />
  <title>عقد صيانة - ${escapeHtml(contract.number)}</title>
  <style>
    @font-face { font-family: Cairo; src: url("${cairoLatin}") format("woff2"); font-weight: 200 1000; }
    @font-face { font-family: Cairo; src: url("${cairoArabic}") format("woff2"); font-weight: 200 1000; unicode-range: U+0600-06FF,U+0750-077F,U+08A0-08FF,U+FB50-FDFF,U+FE70-FEFF; }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: 'Cairo', sans-serif; background: #fff; color: #111; direction: rtl; }
    .page { max-width: 210mm; min-height: 297mm; margin: 0 auto; padding: 40px 50px; }
    .header { border-bottom: 4px solid #1a3c5e; padding-bottom: 24px; margin-bottom: 32px; display: flex; justify-content: space-between; align-items: flex-start; }
    .header h1 { font-size: 32px; font-weight: 900; color: #1a3c5e; }
    .header .subtitle { font-size: 18px; color: #555; font-weight: 700; margin-top: 6px; }
    .company-info { text-align: left; }
    .company-info h2 { font-size: 22px; font-weight: 900; color: #1a3c5e; }
    .company-info p { color: #555; font-weight: 700; margin-top: 4px; font-size: 13px; }
    .info-box { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; background: #f7f8fa; padding: 24px; border-radius: 12px; border: 1px solid #e2e6ea; margin-bottom: 32px; }
    .info-box .label { font-size: 12px; color: #888; font-weight: 700; margin-bottom: 6px; }
    .info-box p { font-weight: 700; font-size: 14px; margin-bottom: 4px; }
    .info-box .contract-num { font-size: 18px; color: #1a3c5e; font-weight: 900; }
    .info-box .end-date { color: #c0392b; }
    .info-box .cust-name { font-size: 18px; color: #1a3c5e; font-weight: 900; }
    h3.section-title { font-size: 18px; font-weight: 900; color: #1a3c5e; border-bottom: 2px solid #e8eaed; padding-bottom: 8px; margin-bottom: 16px; }
    .terms p { font-size: 13px; line-height: 2; font-weight: 700; color: #333; margin-bottom: 8px; }
    .terms .highlight { font-weight: 900; font-size: 17px; background: #fef3c7; padding: 2px 6px; border-radius: 4px; }
    .terms .no-include { font-weight: 900; color: #c0392b; text-transform: uppercase; }
    .notes-box { margin-top: 16px; padding: 16px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 10px; }
    .notes-box .notes-title { font-weight: 900; color: #1e3a8a; margin-bottom: 8px; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 64px; margin-top: 80px; page-break-inside: avoid; }
    .sig-block { text-align: center; }
    .sig-block .sig-title { font-weight: 900; font-size: 16px; color: #1a3c5e; margin-bottom: 48px; }
    .sig-line { border-bottom: 2px dashed #bbb; width: 180px; margin: 0 auto 8px; }
    .sig-block .sig-name { font-size: 12px; color: #777; font-weight: 700; }
    .footer { margin-top: 60px; border-top: 1px solid #ddd; padding-top: 16px; display: flex; justify-content: space-between; font-size: 12px; color: #999; font-weight: 700; }
    .sig-line-container { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 80px; }
    .official-stamp { width: 120px; max-height: 90px; object-fit: contain; margin-bottom: 12px; }
    .company-logo { max-width: 120px; max-height: 70px; object-fit: contain; }
    p { overflow-wrap: anywhere; }
    .toolbar { position: sticky; top: 0; background: #fff; padding: 12px; border-bottom: 1px solid #ddd; }
    .toolbar button { padding: 10px 24px; cursor: pointer; }
    @page { size: A4; margin: 14mm; }
    @media screen and (max-width: 640px) {
      .page { padding: 20px 16px; min-height: auto; }
      .header, .footer { flex-direction: column; gap: 16px; }
      .company-info { text-align: right; }
      .header h1 { font-size: 24px; }
      .info-box, .signatures { grid-template-columns: 1fr; gap: 16px; }
    }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .page { margin: 0; padding: 0; min-height: auto; max-width: none; }
      .header, .signatures { break-inside: avoid; }
      h3 { break-after: avoid; }
      .terms p { orphans: 3; widows: 3; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
<div class="toolbar no-print"><button type="button" onclick="window.print()">طباعة العقد</button></div>
<div class="page">
  <div class="header">
    <div>
      <h1>عقد صـيـانـة مـصـاعـد</h1>
      <p class="subtitle">Maintenance Contract</p>
    </div>
    <div class="company-info">
      ${logo ? `<img src="${logo}" alt="" class="company-logo" />` : ''}<h2>${companyName}</h2>
      ${companyTax ? `<p>الرقم الضريبي: ${companyTax}</p>` : ''}
      <p>${companySubtitle}</p><p>${companyContact}</p>
    </div>
  </div>

  <div class="info-box">
    <div>
      <p class="label">بيانات العقد</p>
      <p class="contract-num">رقم العقد: ${escapeHtml(contract.number)}</p>
      <p>تاريخ البداية: ${escapeHtml(contract.startDate)}</p>
      <p class="end-date">تاريخ الانتهاء: ${escapeHtml(contract.endDate)}</p>
      <p>عدد الزيارات الدورية: ${escapeHtml(contract.visitsPerYear)} زيارات/سنوياً</p>
    </div>
    <div>
      <p class="label">بيانات العميل (الطرف الثاني)</p>
      <p class="cust-name">${customerName}</p>
      ${customerPhone ? `<p dir="ltr" style="text-align:right">${customerPhone}</p>` : ''}
      <p style="color:#555">${customerAddress}</p>
    </div>
  </div>

<h3 class="section-title">بيانات المصعد والموقع</h3>
<div class="info-box"><p>المشروع: ${escapeHtml(contract.projectName || '-')}</p><p>الموقع: ${escapeHtml(contract.location || '-')}</p><p>نوع المصعد: ${escapeHtml(contract.elevatorType || '-')}</p><p>رقم الماكينة: ${escapeHtml(contract.machineNumber || '-')}</p><p>الحمولة: ${escapeHtml(contract.capacity || '-')}</p><p>عدد الوقفات: ${escapeHtml(contract.stops || '-')}</p><p>عدد المصاعد: ${escapeHtml(contract.elevatorCount ?? 1)}</p></div>
  <h3 class="section-title">بنود وشروط العقد:</h3>
  <div class="terms">
    <p>1. يلتزم الطرف الأول (${companyName}) بإجراء الصيانة الوقائية الدورية للمصعد التابع للطرف الثاني حسب عدد الزيارات المحددة أعلاه.</p>
    <p>2. تشمل هذه الصيانة الفحص الظاهري والميكانيكي والكهربائي وتزييت وتشحيم وتنظيف الأجزاء اللازمة.</p>
    <p>3. يلتزم الطرف الأول بتلبية استدعاءات الأعطال الطارئة في أسرع وقت ممكن خلال أوقات الدوام الرسمي، وتغطية الحالات الحرجة فوراً.</p>
    <p>4. هذا العقد <span class="no-include">لا يشمل</span> قيمة قطع الغيار التالفة أو التي تحتاج للاستبدال، ويتم إصدار فاتورة مستقلة بأسعارها للطرف الثاني للموافقة عليها قبل التركيب.</p>
    <p>5. قيمة العقد الإجمالية المتفق عليها هي: <span class="highlight">${Number.isFinite(contract.amount) ? contract.amount.toLocaleString('ar-SA') : 'غير محددة'} ريال سعودي</span> (غير شاملة ضريبة القيمة المضافة إن وجدت).</p>
    ${contract.notes ? `
    <div class="notes-box">
      <p class="notes-title">شروط إضافية خاصة:</p>
      <p style="white-space: pre-wrap; font-size:13px;">${escapeHtml(contract.notes)}</p>
    </div>` : ''}
  </div>

  <div class="signatures">
    <div class="sig-block">
      <p class="sig-title">الطرف الأول (الشركة)</p>
      <div class="sig-line-container">
        ${stamp ? `<img class="official-stamp" src="${stamp}" alt="ختم الشركة" />` : ''}
        <div class="sig-line"></div>
      </div>
      <p class="sig-name">التوقيع والختم</p>
    </div>
    <div class="sig-block">
      <p class="sig-title">الطرف الثاني (العميل)</p>
      <div class="sig-line-container">
        <div class="sig-line"></div>
      </div>
      <p class="sig-name">${customerName}</p>
    </div>
  </div>

  <div class="footer">
    <span>${companyName}</span>
    <span>التاريخ: ${new Date().toLocaleDateString('ar-SA')}</span>
  </div>
</div>

</body>
</html>`;
        printWindow.document.write(html);
        printWindow.document.close();
    };

    // --- Contract State ---
    const [savingContract, setSavingContract] = useState(false);
    const [contractError, setContractError] = useState('');
    const [contractSnapshot, setContractSnapshot] = useState('');
    const newContractIdentity = () => {
        const random = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
        return { id: 'MC-' + random, number: '' };
    };
    const closeContract = () => {
        if (savingContract) return;
        if (contractSnapshot !== JSON.stringify(currentContract) && !window.confirm('توجد تغييرات غير محفوظة. هل تريد الخروج؟')) return;
        setShowContractCreator(false);
    };
    const [showContractCreator, setShowContractCreator] = useState(false);
    const [selectedContractForVisits, setSelectedContractForVisits] = useState<string | null>(null);
    const [currentContract, setCurrentContract] = useState<Partial<MaintenanceContract>>({
        number: '',
        startDate: new Date().toISOString().split('T')[0],
        endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().split('T')[0],
        visitsPerYear: 12,
        amount: 0,
        status: 'active'
    });

    savingContractRef.current = savingContract;
    closeContractRef.current = closeContract;
    useEffect(() => {
        if (!showContractCreator) return;
        const previous = document.activeElement as HTMLElement | null;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const dialog = contractDialog.current;
        dialog?.focus();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                if (!savingContractRef.current) closeContractRef.current();
            }
            if (event.key !== 'Tab' || !dialog) return;
            const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')) as HTMLElement[];
            const visible = controls.filter(el => el.getClientRects().length);
            const first = visible[0], last = visible[visible.length - 1];
            if (!first) { event.preventDefault(); dialog.focus(); return; }
            if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = previousOverflow;
            previous?.focus();
        };
    }, [showContractCreator]);

    // --- Ticket State ---
    const [showTicketCreator, setShowTicketCreator] = useState(false);
    const [currentTicket, setCurrentTicket] = useState<Partial<MaintenanceTicket>>({
        number: `TKT-${new Date().getFullYear()}-${String(tickets.length + 1).padStart(3, '0')}`,
        type: 'routine',
        priority: 'medium',
        status: 'open',
        reportedDate: new Date().toISOString().split('T')[0],
    });

    // Technicians for Assignment
    const technicians = employees.filter(isMaintenanceTechnician);

    const handleSaveContract = async () => {
        if (savingContract) return;
        if (!hasPermission('manage_maintenance_schedule')) { setContractError('لا يملك حسابك صلاحية إدارة عقود وجدولة الصيانة.'); return; }
        const fail = (message: string) => setContractError(message);
        if (!Number.isInteger(currentContract.elevatorCount ?? 1) || (currentContract.elevatorCount ?? 1) < 1) return fail('أدخل عدد مصاعد صحيحًا موجبًا');
        if (!customers.some(customer => customer.id === currentContract.customerId)) return fail('اختر عميلًا مسجلًا');
        if (!Number.isFinite(currentContract.amount) || (currentContract.amount ?? 0) <= 0) return fail('أدخل قيمة عقد موجبة');
        if (Math.abs((currentContract.amount ?? 0) * 100 - Math.round((currentContract.amount ?? 0) * 100)) > 0.000001) return fail('قيمة العقد تقبل منزلتين عشريتين فقط');
        if (!currentContract.startDate || !currentContract.endDate ||
            !Number.isFinite(Date.parse(currentContract.startDate)) || !Number.isFinite(Date.parse(currentContract.endDate)) ||
            currentContract.endDate <= currentContract.startDate) return fail('يجب أن يكون تاريخ الانتهاء بعد تاريخ البداية');
        if (!Number.isInteger(currentContract.visitsPerYear) || (currentContract.visitsPerYear ?? 0) < 1 || (currentContract.visitsPerYear ?? 0) > 366) return fail('عدد الزيارات السنوية يجب أن يكون عددًا صحيحًا من ١ إلى ٣٦٦');

        if (contracts.some(contract => contract.id !== currentContract.id && currentContract.number && contract.number.trim() === currentContract.number.trim())) return fail('رقم العقد مستخدم بالفعل');
        setSavingContract(true);
        setContractError('');
        try {
            const number = currentContract.number?.trim() || await cloudService.reserveMaintenanceNumber(new Date().getFullYear(), currentContract.id || newContractIdentity().id);
            setCurrentContract(previous => ({ ...previous, number }));
            const savedContract = { ...currentContract, number };
            if (contracts.some(contract => contract.id === currentContract.id)) {
                await updateContract(currentContract.id!, savedContract);
            } else {
                await addContract({ ...savedContract, id: currentContract.id || newContractIdentity().id } as MaintenanceContract);
            }
            setShowContractCreator(false);
        } catch (error) {
            const details = error as { message?: string; code?: string };
            setContractError(details?.code === 'PGRST202'
                ? 'إجراء الحفظ غير متاح في قاعدة البيانات. طبّق ترحيل إصلاح حفظ الصيانة ثم حدّث الصفحة.'
                : details?.message || 'تعذر حفظ العقد. تحقق من الاتصال ثم أعد المحاولة.');
        } finally {
            setSavingContract(false);
        }
    };

    const handleSaveTicket = async () => {
        if (!currentTicket.customerId || !currentTicket.description || !currentTicket.elevatorLocation) return alert('يرجى تعبئة العميل، الوصف، والموقع');
        const priority = currentTicket.type === 'emergency' && currentTicket.priority === 'low'
            ? 'high' as TicketPriority
            : (currentTicket.priority || 'medium') as TicketPriority;
        const reportedDate = currentTicket.reportedDate || new Date().toISOString().split('T')[0];
        const now = new Date().toISOString();
        const ticketToSave = {
            ...currentTicket,
            priority,
            reportedDate,
            slaDueDate: currentTicket.slaDueDate || currentTicket.slaResolutionDueDate || ticketSlaDueDate(reportedDate, priority),
            slaResolutionDueDate: currentTicket.slaResolutionDueDate || currentTicket.slaDueDate || ticketSlaDueDate(reportedDate, priority),
            lastUpdatedAt: now,
            resolvedAt: currentTicket.status === 'resolved' && !currentTicket.resolvedAt ? now : currentTicket.resolvedAt,
            closedAt: currentTicket.status === 'closed' && !currentTicket.closedAt ? now : currentTicket.closedAt
        };
        const ticketId = ticketToSave.id || Date.now().toString();
        try {
            if (ticketToSave.id) {
                await updateTicket(ticketToSave.id, ticketToSave);
            } else {
                await addTicket({ ...ticketToSave as MaintenanceTicket, id: ticketId });
            }
            if (ticketToSave.visitId) {
                await updateVisit(ticketToSave.visitId, { ticketId, technicianId: ticketToSave.technicianId });
            }
        } catch (error) {
            alert(error instanceof Error ? error.message : 'تعذر حفظ تذكرة الصيانة');
            return;
        }
        setShowTicketCreator(false);
    };

    const handleSaveVisit = async () => {
        if (!currentVisit.contractId || !currentVisit.scheduledDate) {
            alert('يرجى اختيار عقد وتحديد تاريخ الموعد');
            return;
        }
        if (currentVisit.startTime && currentVisit.endTime && currentVisit.startTime >= currentVisit.endTime) {
            alert('وقت نهاية الموعد يجب أن يكون بعد وقت البداية');
            return;
        }
        const visit: MaintenanceVisit = {
            id: currentVisit.id || `VISIT-${Date.now()}`,
            contractId: currentVisit.contractId,
            scheduledDate: currentVisit.scheduledDate,
            startTime: currentVisit.startTime || undefined,
            endTime: currentVisit.endTime || undefined,
            visitType: currentVisit.visitType || (currentVisit.ticketId ? 'corrective' : 'preventive'),
            sequenceNumber: currentVisit.sequenceNumber,
            recurrenceKey: currentVisit.recurrenceKey,
            plannedDurationMinutes: Number(currentVisit.plannedDurationMinutes) || 60,
            assetId: currentVisit.assetId?.trim() || undefined,
            location: currentVisit.location?.trim() || undefined,
            priority: currentVisit.priority || (currentVisit.ticketId ? 'high' : 'medium'),
            technicianId: currentVisit.technicianId,
            ticketId: currentVisit.ticketId,
            workOrderStatus: currentVisit.workOrderStatus || 'not_started',
            workOrderNotes: currentVisit.workOrderNotes?.trim() || undefined,
            rescheduleReason: currentVisit.rescheduleReason?.trim() || undefined,
            status: (currentVisit.status || 'pending') as VisitStatus,
            completedDate: currentVisit.completedDate,
            notes: currentVisit.notes?.trim() || undefined
        };
        try {
            if (currentVisit.id) await updateVisit(currentVisit.id, visit);
            else await addVisit(visit);
            if (visit.ticketId) await updateTicket(visit.ticketId, { visitId: visit.id, technicianId: visit.technicianId });
        } catch (error) {
            alert(error instanceof Error ? error.message : 'تعذر حفظ أمر العمل');
            return;
        }
        setShowVisitCreator(false);
        setCurrentVisit({ status: 'pending', workOrderStatus: 'not_started' });
    };

    const getCustomerName = (id: string) => customers.find(c => c.id === id)?.fullName || 'عميل غير معروف';
    // Keep historical assignments readable even after a technician becomes inactive.
    const getTechName = (id?: string) => employees.find(t => t.id === id)?.name || 'غير مُعيّن';
    const today = new Date().toISOString().split('T')[0];
    const getTicketDueDate = (ticket: MaintenanceTicket) => ticket.slaDueDate || ticketSlaDueDate(ticket.reportedDate, ticket.priority);
    const isTicketOverdue = (ticket: MaintenanceTicket) =>
        Boolean(getTicketDueDate(ticket) < today && !['resolved', 'closed', 'cancelled'].includes(ticket.status));

    const ticketStatusLabel = (status: TicketStatus) => ({
        open: 'مفتوحة', in_progress: 'جاري العمل', on_hold: 'معلّقة', awaiting_parts: 'بانتظار قطع الغيار',
        awaiting_customer: 'بانتظار العميل', resolved: 'تم الحل', closed: 'مغلقة', cancelled: 'ملغاة'
    }[status] || status);

    const escapeHtml = (value: unknown) => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#039;');

    const buildTicketPrintHtml = (ticket: MaintenanceTicket) => {
        const customer = customers.find(c => c.id === ticket.customerId);
        const events = getTicketEvents(ticket.id);
        const eventRows = events.length
            ? events.map(event => `<li><strong>${escapeHtml(event.description)}</strong><span>${escapeHtml(new Date(event.createdAt).toLocaleString('ar-SA'))}</span></li>`).join('')
            : '<li>لا توجد أحداث مسجلة</li>';
        return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تذكرة عطل ${escapeHtml(ticket.number)}</title>
        <style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,"Tahoma",sans-serif;color:#172033;margin:0;line-height:1.7}.page{max-width:780px;margin:auto}.header{display:flex;justify-content:space-between;gap:20px;border-bottom:4px solid #b91c1c;padding-bottom:18px}.brand{font-size:22px;font-weight:800;color:#173b5c}.title{font-size:25px;font-weight:800;color:#b91c1c}.muted{color:#64748b;font-size:12px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:20px}.card{border:1px solid #dbe2ea;border-radius:10px;padding:14px;background:#f8fafc}.label{color:#64748b;font-size:11px;font-weight:700}.value{font-weight:700;white-space:pre-wrap}.description{margin-top:14px;border:1px solid #dbe2ea;border-radius:10px;padding:14px;min-height:90px}.section{margin-top:22px}.section h2{font-size:16px;border-bottom:2px solid #e2e8f0;padding-bottom:6px}.events{list-style:none;padding:0;margin:0}.events li{display:flex;justify-content:space-between;gap:16px;border-bottom:1px solid #edf2f7;padding:7px 0;font-size:12px}.footer{margin-top:35px;border-top:1px solid #cbd5e1;padding-top:10px;display:flex;justify-content:space-between;color:#64748b;font-size:11px}@media print{.no-print{display:none}}</style></head><body><main class="page">
        <header class="header"><div><div class="title">تذكرة بلاغ عطل</div><div class="muted">رقم التذكرة: ${escapeHtml(ticket.number)}</div></div><div class="brand">شركة جيلكو للمصاعد<div class="muted">نظام إدارة الصيانة</div></div></header>
        <section class="grid"><div class="card"><div class="label">العميل</div><div class="value">${escapeHtml(customer?.fullName || 'غير محدد')}</div><div class="muted">${escapeHtml(customer?.phone || '')}</div></div><div class="card"><div class="label">الموقع / الأصل</div><div class="value">${escapeHtml(ticket.elevatorLocation)}</div><div class="muted">${escapeHtml(ticket.elevatorNumber || ticket.assetId || 'غير محدد')}</div></div><div class="card"><div class="label">الأولوية والحالة</div><div class="value">${escapeHtml(ticket.priority === 'critical' ? 'حرج' : ticket.priority === 'high' ? 'مرتفع' : ticket.priority === 'medium' ? 'متوسط' : 'منخفض')} · ${escapeHtml(ticketStatusLabel(ticket.status))}</div></div><div class="card"><div class="label">الفني المسؤول</div><div class="value">${escapeHtml(getTechName(ticket.technicianId))}</div><div class="muted">تاريخ البلاغ: ${escapeHtml(ticket.reportedDate)}</div></div><div class="card"><div class="label">موعد استجابة SLA</div><div class="value">${escapeHtml(ticket.slaResponseDueDate || 'غير محدد')}</div></div><div class="card"><div class="label">موعد حل SLA</div><div class="value">${escapeHtml(getTicketDueDate(ticket))}</div></div></section>
        <section class="description"><div class="label">وصف العطل</div><div class="value">${escapeHtml(ticket.description)}</div></section>
        ${ticket.rootCause || ticket.resolution ? `<section class="grid"><div class="card"><div class="label">السبب الجذري</div><div class="value">${escapeHtml(ticket.rootCause || 'لم يحدد بعد')}</div></div><div class="card"><div class="label">الحل / الإجراء المنفذ</div><div class="value">${escapeHtml(ticket.resolution || 'لم يحدد بعد')}</div></div></section>` : ''}
        <section class="section"><h2>سجل حالة التذكرة</h2><ul class="events">${eventRows}</ul></section><footer class="footer"><span>طُبع بواسطة نظام جيلكو</span><span>${escapeHtml(new Date().toLocaleString('ar-SA'))}</span></footer></main><script>window.onload=function(){window.print();};<\/script></body></html>`;
    };

    const handlePrintTicket = (ticket: MaintenanceTicket) => {
        const printWindow = window.open('', '_blank', 'width=900,height=800');
        if (!printWindow) return alert('يرجى السماح بالنوافذ المنبثقة لإتمام الطباعة');
        printWindow.document.write(buildTicketPrintHtml(ticket));
        printWindow.document.close();
    };

    const handleShareTicket = async (ticket: MaintenanceTicket) => {
        const customer = customers.find(c => c.id === ticket.customerId);
        const text = [`تذكرة عطل ${ticket.number}`, `العميل: ${customer?.fullName || 'غير محدد'}`, `الموقع: ${ticket.elevatorLocation}`, `الأولوية: ${ticket.priority}`, `الحالة: ${ticketStatusLabel(ticket.status)}`, `الفني: ${getTechName(ticket.technicianId)}`, `موعد الحل SLA: ${getTicketDueDate(ticket)}`, `الوصف: ${ticket.description}`].join('\n');
        try {
            if (navigator.share) await navigator.share({ title: `تذكرة عطل ${ticket.number}`, text });
            else throw new Error('share-unavailable');
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return;
            try { await navigator.clipboard.writeText(text); alert('تم نسخ بيانات التذكرة. يمكنك لصقها وإرسالها عبر واتساب أو البريد.'); }
            catch { handlePrintTicket(ticket); }
        }
    };

    const renderDashboard = () => {
        const activeContractsCount = contracts.filter(c => c.status === 'active').length;
        const openTicketsCount = tickets.filter(t => t.status === 'open' || t.status === 'in_progress').length;
        const resolvedTicketsCount = tickets.filter(t => t.status === 'resolved').length;
        const overdueTicketsCount = tickets.filter(isTicketOverdue).length;
        const today = new Date().toISOString().split('T')[0];
        const dueVisits = visits.filter(v => v.status === 'pending' && v.scheduledDate <= today)
            .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
        const upcomingVisits = visits.filter(v => v.status === 'pending' && v.scheduledDate >= today)
            .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate)).slice(0, 5);
        const criticalTickets = tickets.filter(t => t.status !== 'resolved' && t.status !== 'cancelled' && (t.priority === 'critical' || t.priority === 'high')).slice(0, 5);

        return (
            <div className="space-y-6 animate-fade-in">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">عقود صيانة نشطة</p>
                        <p className="text-3xl font-black text-jilco-900">{activeContractsCount}</p>
                    </div>
                    <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center text-blue-600"><FileText size={21} /></div>
                </div>
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">زيارات مستحقة</p>
                        <p className="text-3xl font-black text-purple-600">{dueVisits.length}</p>
                    </div>
                    <div className="w-10 h-10 bg-purple-50 rounded-xl flex items-center justify-center text-purple-600"><Calendar size={21} /></div>
                </div>
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">تذاكر مفتوحة</p>
                        <p className="text-3xl font-black text-red-600">{openTicketsCount}</p>
                    </div>
                    <div className="w-10 h-10 bg-red-50 rounded-xl flex items-center justify-center text-red-500"><AlertTriangle size={21} /></div>
                </div>
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">تم إنجازها</p>
                        <p className="text-3xl font-black text-green-600">{resolvedTicketsCount}</p>
                    </div>
                    <div className="w-10 h-10 bg-green-50 rounded-xl flex items-center justify-center text-green-500"><CheckCircle2 size={21} /></div>
                </div>
                <div className="bg-white p-4 rounded-xl shadow-sm border border-red-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">متجاوزة للـ SLA</p>
                        <p className="text-3xl font-black text-red-600">{overdueTicketsCount}</p>
                    </div>
                    <div className="w-10 h-10 bg-red-50 rounded-xl flex items-center justify-center text-red-600"><Clock size={21} /></div>
                </div>
            </div>
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <section className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                        <div><h2 className="font-black text-jilco-900 flex items-center gap-2"><CalendarDays size={19} className="text-purple-600" /> أقرب مواعيد الصيانة</h2><p className="text-xs text-gray-500 mt-1">تابع الزيارات القادمة وحالة الإسناد</p></div>
                        <button onClick={() => setActiveTab('visits')} className="text-xs font-bold text-purple-700 hover:underline">عرض الكل</button>
                    </div>
                    <div className="p-4 space-y-2">
                        {upcomingVisits.length === 0 ? <p className="text-center text-sm text-gray-400 py-6">لا توجد مواعيد قادمة</p> : upcomingVisits.map(visit => {
                            const contract = contracts.find(item => item.id === visit.contractId);
                            return <button key={visit.id} onClick={() => setActiveTab('visits')} className="w-full text-right flex items-center gap-3 p-3 rounded-xl hover:bg-purple-50 transition-colors border border-transparent hover:border-purple-100">
                                <span className="w-10 h-10 shrink-0 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center"><Calendar size={18} /></span>
                                <span className="min-w-0 flex-1"><span className="block font-bold text-sm truncate">{getCustomerName(contract?.customerId || '')}</span><span className="block text-xs text-gray-500 truncate">{contract?.number || 'عقد غير معروف'} · {getTechName(visit.technicianId)}</span></span>
                                <span className="text-xs font-mono font-bold text-jilco-800">{visit.scheduledDate}</span>
                            </button>;
                        })}
                    </div>
                </section>
                <section className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                    <div className="p-5 border-b border-gray-100 flex items-center justify-between">
                        <div><h2 className="font-black text-jilco-900 flex items-center gap-2"><AlertTriangle size={19} className="text-red-600" /> تذاكر تحتاج متابعة</h2><p className="text-xs text-gray-500 mt-1">الأولوية العالية والحرجة أولاً</p></div>
                        <button onClick={() => setActiveTab('tickets')} className="text-xs font-bold text-red-700 hover:underline">عرض الكل</button>
                    </div>
                    <div className="p-4 space-y-2">
                        {criticalTickets.length === 0 ? <p className="text-center text-sm text-gray-400 py-6">لا توجد تذاكر عاجلة</p> : criticalTickets.map(ticket => <button key={ticket.id} onClick={() => setActiveTab('tickets')} className="w-full text-right flex items-center gap-3 p-3 rounded-xl hover:bg-red-50 transition-colors border border-transparent hover:border-red-100">
                            <span className={`w-2 h-10 rounded-full ${ticket.priority === 'critical' ? 'bg-red-600' : 'bg-orange-400'}`} />
                            <span className="min-w-0 flex-1"><span className="block font-bold text-sm truncate">{ticket.number} · {getCustomerName(ticket.customerId)}</span><span className="block text-xs text-gray-500 truncate">{ticket.description}</span></span>
                            <span className={`text-[10px] font-bold px-2 py-1 rounded-full ${ticket.priority === 'critical' ? 'bg-red-100 text-red-700' : 'bg-orange-100 text-orange-700'}`}>{ticket.priority === 'critical' ? 'حرج' : 'مرتفع'}</span>
                        </button>)}
                    </div>
                </section>
            </div>
            </div>
        );
    };

    const renderContracts = () => (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-3 justify-between items-center bg-gray-50">
                <div className="relative w-full sm:w-64">
                    <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                    <input title="بحث باسم العميل او رقم العقد" type="text" placeholder="بحث باسم العميل او رقم العقد..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-jilco-500 outline-none" />
                </div>
                <button onClick={() => {
                    const identity = newContractIdentity();
                    const draft: Partial<MaintenanceContract> = { ...identity, startDate: new Date().toISOString().slice(0, 10),
                        endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().slice(0, 10),
                        visitsPerYear: 12, elevatorCount: 1, amount: 0, status: 'active' };
                    setCurrentContract(draft);
                    setContractSnapshot(JSON.stringify(draft));
                    setContractError('');
                    setShowContractCreator(true);
                }} className="bg-jilco-600 text-white px-4 py-2 rounded-lg font-bold text-sm hover:bg-jilco-700 flex items-center gap-2"><Plus size={16} /> إضافة عقد صيانة</button>
            </div>

            <div className="flex flex-wrap items-center gap-3 p-4 border-b">
                <label className="text-sm">الحالة <select className="border rounded p-2" value={contractFilter} onChange={e => setContractFilter(e.target.value)}>
                    <option value="all">كل الحالات</option><option value="active">ساري</option><option value="expired">منتهي</option><option value="future">لم يبدأ</option><option value="cancelled">ملغي</option>
                </select></label>
                <span className="text-sm text-gray-500">{contracts.length} عقد إجمالًا</span>
                <button className="text-sm text-jilco-700" onClick={() => { setSearchTerm(''); setContractFilter('all'); }}>مسح البحث والتصفية</button>
            </div>
            <style>{"@media(max-width:639px){.maintenance-contract-table{min-width:0;display:block}.maintenance-contract-table thead{display:none}.maintenance-contract-table tbody{display:grid;gap:12px;padding:12px}.maintenance-contract-table tr{display:block;border:1px solid #e5e7eb;border-radius:12px;padding:8px}.maintenance-contract-table td{display:flex;justify-content:space-between;gap:12px;padding:8px;overflow-wrap:anywhere}.maintenance-contract-table td[data-label=\"الإجراءات\"]{flex-wrap:wrap;justify-content:flex-end}.maintenance-contract-table td button{min-width:40px;min-height:40px}.maintenance-contract-table td[data-label]::before{content:attr(data-label);color:#6b7280;font-size:12px}}"}</style><div className="overflow-x-auto">
            <table className="maintenance-contract-table w-full min-w-[860px] text-sm text-right">
                <thead className="bg-gray-100 text-gray-600">
                    <tr><th className="p-4">رقم العقد</th><th className="p-4">العميل</th><th className="p-4">من - إلى</th><th className="p-4">زيارات سنويًا</th><th className="p-4">القيمة (ر.س)</th><th className="p-4">الحالة</th><th className="p-4 text-center">الإجراءات</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {contracts.filter(c => (c.number.includes(searchTerm) || getCustomerName(c.customerId).includes(searchTerm) || (c.location || '').includes(searchTerm)) && (contractFilter === 'all' || contractDisplay(c).key === contractFilter)).map(contract => (
                        <tr key={contract.id} className="hover:bg-gray-50 transition-colors">
                            <td data-label="رقم العقد" className="p-4 font-mono font-bold">{contract.number}</td>
                            <td data-label="العميل" className="p-4 font-bold">{getCustomerName(contract.customerId)}</td>
                            <td data-label="المدة" className="p-4 text-xs font-mono">{contract.startDate} / {contract.endDate}</td>
                            <td data-label="زيارات سنويًا" className="p-4 text-center font-bold">{contract.visitsPerYear}</td>
                            <td data-label="القيمة قبل الضريبة" className="p-4 font-black text-green-700">{contract.amount.toLocaleString()}</td>
                            <td data-label="الحالة" className="p-4"><span className={`px-2 py-1 rounded text-[10px] font-bold ${contractDisplay(contract).color}`}>{contractDisplay(contract).label}</span></td>
                            <td data-label="الإجراءات" className="p-4 flex gap-2 justify-center">
                                <button onClick={() => setSelectedContractForVisits(contract.id)} className="p-1.5 text-purple-600 hover:bg-purple-50 rounded" title="جدول الزيارات"><Calendar size={16} /></button>
                                <button onClick={() => handlePrintContract(contract as MaintenanceContract)} className="p-1.5 text-gray-600 hover:bg-gray-50 rounded" title="طباعة العقد"><Printer size={16} /></button>
                                <button onClick={() => { setCurrentContract(contract); setContractSnapshot(JSON.stringify(contract)); setContractError(''); setShowContractCreator(true); }} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded" title="تعديل"><Edit size={16} /></button>
                                <button onClick={() => { if (window.confirm('هل تريد حذف العقد؟ سيُحفظ تاريخ الزيارات المنجزة.')) { void deleteContract(contract.id).catch(error => window.alert(error instanceof Error ? error.message : 'تعذر حذف العقد')); } }} className="p-1.5 text-red-500 hover:bg-red-50 rounded" title="حذف"><Trash2 size={16} /></button>
                            </td>
                        </tr>
                    ))}
                    {contracts.filter(c => (c.number.includes(searchTerm) || getCustomerName(c.customerId).includes(searchTerm) || (c.location || '').includes(searchTerm)) && (contractFilter === 'all' || contractDisplay(c).key === contractFilter)).length === 0 && <tr><td colSpan={7} className="p-8 text-center text-gray-400">لا توجد عقود مطابقة للبحث</td></tr>}
                </tbody>
            </table>
            </div>
        </div>
    );

    const renderTickets = () => (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                <div className="relative w-64">
                    <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                    <input title="بحث التذاكر" type="text" placeholder="بحث التذاكر..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-jilco-500 outline-none" />
                </div>
                {hasPermission('manage_maintenance_tickets') && <button onClick={() => { setCurrentTicket({ number: `TKT-${new Date().getFullYear()}-${String(tickets.length + 1).padStart(3, '0')}`, type: 'routine', priority: 'medium', status: 'open', reportedDate: new Date().toISOString().split('T')[0] }); setShowTicketCreator(true); }} className="bg-red-600 text-white px-4 py-2 rounded-lg font-bold text-sm hover:bg-red-700 flex items-center gap-2"><Plus size={16} /> تذكرة صيانة/عطل</button>}
            </div>

            <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-sm text-right">
                <thead className="bg-gray-100 text-gray-600">
                    <tr><th className="p-4 w-12 text-center">#</th><th className="p-4">رقم التذكرة</th><th className="p-4">العميل والموقع</th><th className="p-4">النوع / الأولوية</th><th className="p-4">الوصف</th><th className="p-4">الفني المُسند</th><th className="p-4 text-center">الحالة</th><th className="p-4 text-center">إجراءات</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {tickets.filter(t => t.number.includes(searchTerm) || getCustomerName(t.customerId).includes(searchTerm)).map((ticket, idx) => (
                        <tr key={ticket.id} className="hover:bg-gray-50 transition-colors">
                            <td className="p-4 text-center text-gray-400 font-bold">{idx + 1}</td>
                            <td className="p-4 font-mono font-bold text-gray-700">
                                <div>{ticket.number}</div>
                                <div className={`mt-1 text-[10px] font-sans ${isTicketOverdue(ticket) ? 'text-red-600' : 'text-gray-400'}`}>
                                    {`${isTicketOverdue(ticket) ? 'متجاوز SLA' : 'موعد الحل'}: ${getTicketDueDate(ticket)}`}
                                </div>
                            </td>
                            <td className="p-4">
                                <p className="font-bold text-black">{getCustomerName(ticket.customerId)}</p>
                                <p className="text-[10px] text-gray-500">{ticket.elevatorLocation}</p>
                            </td>
                            <td className="p-4">
                                <div className="flex flex-col gap-1 items-start">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ticket.type === 'emergency' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}`}>{ticket.type === 'emergency' ? 'عطل طارئ' : ticket.type === 'routine' ? 'صيانة دورية' : 'تركيبات'}</span>
                                    <span className={`text-[10px] uppercase font-bold ${ticket.priority === 'critical' ? 'text-red-600' : ticket.priority === 'high' ? 'text-orange-500' : 'text-gray-500'}`}>{ticket.priority === 'critical' ? 'حرج' : ticket.priority === 'high' ? 'مرتفع' : ticket.priority === 'medium' ? 'متوسط' : 'منخفض'}</span>
                                </div>
                            </td>
                            <td className="p-4 text-xs text-gray-600 max-w-[200px] truncate" title={ticket.description}>{ticket.description}</td>
                            <td className="p-4 font-bold text-jilco-800">{getTechName(ticket.technicianId)}</td>
                            <td className="p-4 text-center">
                                {hasPermission('manage_maintenance_tickets') ? <select
                                    title="تحديث حالة التذكرة"
                                    value={ticket.status}
                                    onChange={(e) => updateTicket(ticket.id, { status: e.target.value as TicketStatus, resolvedDate: e.target.value === 'resolved' ? new Date().toISOString().split('T')[0] : undefined })}
                                    className={`text-xs font-bold border-none outline-none rounded p-1 cursor-pointer
                                        ${ticket.status === 'open' ? 'bg-amber-100 text-amber-700' :
                                            ticket.status === 'in_progress' ? 'bg-blue-100 text-blue-700' :
                                                ticket.status === 'resolved' || ticket.status === 'closed' ? 'bg-green-100 text-green-700' :
                                                    'bg-gray-100 text-gray-700'}`
                                    }
                                >
                                    <option value="open">مفتوحة</option>
                                    <option value="in_progress">جاري العمل</option>
                                    <option value="on_hold">معلّقة</option>
                                    <option value="awaiting_parts">بانتظار قطع الغيار</option>
                                    <option value="awaiting_customer">بانتظار العميل</option>
                                    <option value="resolved">تم الحل</option>
                                    {hasPermission('close_maintenance_tickets') && <option value="closed">مغلقة</option>}
                                    <option value="cancelled">ملغاة</option>
                                </select> : <span className="text-xs font-bold text-gray-700">{ticketStatusLabel(ticket.status)}</span>}
                            </td>
                            <td className="p-4 flex gap-2 justify-center">
                                <button title="طباعة التذكرة" onClick={() => handlePrintTicket(ticket)} className="p-1.5 text-gray-700 hover:bg-gray-100 rounded"><Printer size={16} /></button>
                                <button title="مشاركة التذكرة" onClick={() => void handleShareTicket(ticket)} className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded"><Share2 size={16} /></button>
                                {hasPermission('manage_maintenance_tickets') && <button title="تعديل" onClick={() => { setCurrentTicket(ticket); setShowTicketCreator(true); }} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded"><Edit size={16} /></button>}
                                {hasPermission('delete_records') && <button title="حذف" onClick={() => { if (window.confirm('حذف التذكرة؟')) deleteTicket(ticket.id); }} className="p-1.5 text-red-500 hover:bg-red-50 rounded"><Trash2 size={16} /></button>}
                            </td>
                        </tr>
                    ))}
                    {tickets.length === 0 && <tr><td colSpan={8} className="p-8 text-center text-gray-400">لا توجد تذاكر صيانة أو أعطال</td></tr>}
                </tbody>
            </table>
            </div>
        </div>
    );

    const renderVisits = () => {
        const query = searchTerm.trim().toLowerCase();
        const filteredVisits = visits
            .filter(visit => visitStatusFilter === 'all' || visit.status === visitStatusFilter)
            .filter(visit => visitWorkOrderFilter === 'all' || visit.workOrderStatus === visitWorkOrderFilter)
            .filter(visit => {
                const contract = contracts.find(item => item.id === visit.contractId);
                const haystack = `${contract?.number || ''} ${getCustomerName(contract?.customerId || '')} ${getTechName(visit.technicianId)} ${visit.notes || ''}`.toLowerCase();
                return !query || haystack.includes(query) || visit.scheduledDate.includes(query);
            })
            .sort((a, b) => new Date(a.scheduledDate).getTime() - new Date(b.scheduledDate).getTime());
        const statusLabels: Record<VisitStatus, string> = { pending: 'مجدولة', completed: 'مكتملة', missed: 'فائتة', rescheduled: 'مؤجلة', cancelled: 'ملغاة' };
        const statusClasses: Record<VisitStatus, string> = { pending: 'bg-blue-100 text-blue-700', completed: 'bg-green-100 text-green-700', missed: 'bg-red-100 text-red-700', rescheduled: 'bg-amber-100 text-amber-700', cancelled: 'bg-gray-100 text-gray-600' };
        const workOrderLabels: Record<NonNullable<MaintenanceVisit['workOrderStatus']>, string> = { not_started: 'لم يبدأ', in_progress: 'قيد التنفيذ', on_hold: 'معلق', completed: 'مكتمل', cancelled: 'ملغى' };
        return (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden animate-fade-in">
                <div className="p-4 border-b border-gray-100 bg-gray-50 flex flex-wrap gap-3 items-center justify-between">
                    <div className="flex gap-3 items-center flex-1 min-w-[280px]">
                        <div className="relative flex-1 max-w-md"><Search className="absolute right-3 top-2.5 text-gray-400" size={18} /><input title="بحث المواعيد" type="search" placeholder="بحث بالعقد أو العميل أو الفني..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-purple-500" /></div>
                        <select title="تصفية حالة الموعد" value={visitStatusFilter} onChange={e => setVisitStatusFilter(e.target.value as 'all' | VisitStatus)} className="p-2 border border-gray-200 rounded-lg text-sm font-bold"><option value="all">كل الحالات</option><option value="pending">مجدولة</option><option value="completed">مكتملة</option><option value="rescheduled">مؤجلة</option><option value="missed">فائتة</option><option value="cancelled">ملغاة</option></select><select title="تصفية حالة أمر العمل" value={visitWorkOrderFilter} onChange={e => setVisitWorkOrderFilter(e.target.value as typeof visitWorkOrderFilter)} className="p-2 border border-gray-200 rounded-lg text-sm font-bold"><option value="all">كل أوامر العمل</option><option value="not_started">لم يبدأ</option><option value="in_progress">قيد التنفيذ</option><option value="on_hold">معلق</option><option value="completed">مكتمل</option><option value="cancelled">ملغى</option></select>
                    </div>
                    <button onClick={() => { setCurrentVisit({ status: 'pending', workOrderStatus: 'not_started', scheduledDate: new Date().toISOString().split('T')[0] }); setShowVisitCreator(true); }} className="bg-purple-700 text-white px-4 py-2 rounded-lg font-bold text-sm hover:bg-purple-800 flex items-center gap-2"><Plus size={16} /> موعد / أمر عمل جديد</button>
                </div>
                <div className="p-4 grid gap-3">
                    {filteredVisits.map(visit => {
                        const contract = contracts.find(item => item.id === visit.contractId);
                        return <div key={visit.id} className="border border-gray-100 rounded-xl p-4 hover:border-purple-200 hover:shadow-sm transition-all grid grid-cols-1 md:grid-cols-[1.5fr_1fr_1fr_1fr_auto] gap-4 items-center">
                            <div><div className="flex items-center gap-2 font-black text-jilco-900"><CalendarDays size={18} className="text-purple-600" />{visit.scheduledDate}{visit.startTime && <span className="text-xs text-gray-500">{visit.startTime} - {visit.endTime}</span>}<span className={`px-2 py-1 rounded-full text-[10px] ${statusClasses[visit.status]}`}>{statusLabels[visit.status]}</span></div><p className="text-xs text-gray-500 mt-2">{contract?.number || 'عقد غير معروف'} · {getCustomerName(contract?.customerId || '')} · {visit.workOrderStatus === 'in_progress' ? 'أمر العمل قيد التنفيذ' : visit.workOrderStatus === 'completed' ? 'أمر العمل مكتمل' : ''}</p></div>
                            <div className="text-sm flex items-center gap-2 text-gray-600"><UserRound size={15} />{getTechName(visit.technicianId)}</div>
                            <div className="text-sm flex items-center gap-2 text-gray-500"><Clock size={15} /><span>{visit.workOrderStatus === 'in_progress' ? 'قيد التنفيذ' : visit.workOrderStatus === 'completed' ? 'مكتمل' : visit.workOrderStatus === 'on_hold' ? 'معلق' : 'لم يبدأ'}<br /><span className="text-[11px]">{visit.completedDate ? `التنفيذ: ${visit.completedDate}` : `المدة: ${visit.plannedDurationMinutes || 60} دقيقة`}</span></span></div>
                            <div className="text-xs text-gray-500">{visit.assetId || visit.location || 'الموقع غير محدد'}</div>
                            <div className="flex gap-1 justify-end"><button title="تعديل الموعد" onClick={() => { setCurrentVisit(visit); setShowVisitCreator(true); }} className="p-2 rounded-lg text-blue-600 hover:bg-blue-50"><Edit size={16} /></button><select title="تحديث حالة الموعد" value={visit.status} onChange={e => updateVisit(visit.id, { status: e.target.value as VisitStatus, completedDate: e.target.value === 'completed' ? new Date().toISOString().split('T')[0] : visit.completedDate })} className={`text-xs font-bold border-0 rounded-lg ${statusClasses[visit.status]}`}><option value="pending">مجدولة</option><option value="completed">مكتملة</option><option value="rescheduled">مؤجلة</option><option value="missed">فائتة</option><option value="cancelled">ملغاة</option></select></div>
                        </div>;
                    })}
                    {filteredVisits.length === 0 && <div className="py-12 text-center text-gray-400"><Calendar size={34} className="mx-auto mb-3 opacity-40" /><p className="font-bold">لا توجد مواعيد مطابقة</p><p className="text-xs mt-1">أضف موعدًا جديدًا أو غيّر الفلاتر</p></div>}
                </div>
            </div>
        );
    };

    return (
        <div className="flex-1 bg-gray-100 p-2 sm:p-4 lg:p-5 h-full overflow-auto print:block print:bg-white print:p-0 print:overflow-visible print:absolute print:inset-0 print:z-50 print:h-auto">
            <div className="max-w-6xl mx-auto space-y-3 sm:space-y-4">

                {/* Header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-3 mb-4 sm:mb-6">
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-black text-jilco-900 flex items-center gap-3">
                            <Wrench className="text-jilco-600 shrink-0" size={28} /> صيانة المصاعد والأعطال
                        </h1>
                        <p className="text-gray-500 text-sm mt-2">إدارة عقود الصيانة الدورية وتذاكر الأعطال للعملاء</p>
                    </div>
                </div>

                {/* Navigation Tabs */}
                <div className="flex gap-2 border-b border-gray-200 pb-4 overflow-x-auto scrollbar-thin">
                    <button onClick={() => setActiveTab('dashboard')} className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all flex items-center gap-2 ${activeTab === 'dashboard' ? 'bg-jilco-900 text-white shadow-md' : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'}`}><Factory size={18} /> لوحة المتابعة</button>
                    <button onClick={() => setActiveTab('contracts')} className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all flex items-center gap-2 ${activeTab === 'contracts' ? 'bg-jilco-900 text-white shadow-md' : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'}`}><FileText size={18} /> عقود الصيانة</button>
                    <button onClick={() => setActiveTab('tickets')} className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all flex items-center gap-2 ${activeTab === 'tickets' ? 'bg-jilco-900 text-white shadow-md' : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'}`}><AlertTriangle size={18} /> تذاكر الأعطال</button>
                    <button onClick={() => setActiveTab('visits')} className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all flex items-center gap-2 ${activeTab === 'visits' ? 'bg-jilco-900 text-white shadow-md' : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'}`}><CalendarDays size={18} /> مواعيد الصيانة <span className="bg-purple-100 text-purple-700 px-1.5 rounded-full text-[10px]">{visits.filter(v => v.status === 'pending').length}</span></button>
                    {hasPermission('view_maintenance_reports') && <button onClick={() => setActiveTab('reports')} className={`px-6 py-2.5 rounded-xl font-bold text-sm transition-all flex items-center gap-2 ${activeTab === 'reports' ? 'bg-jilco-900 text-white shadow-md' : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'}`}><BarChart3 size={18} /> التقارير والتكلفة</button>}
                </div>

                {/* Tab Content */}
                {activeTab === 'dashboard' && renderDashboard()}
                {activeTab === 'contracts' && renderContracts()}
                {activeTab === 'tickets' && renderTickets()}
                {activeTab === 'visits' && renderVisits()}
                {activeTab === 'reports' && <MaintenanceInsights />}
            </div>

            {/* Contract Modal */}
            {showContractCreator && createPortal(
                <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm">
                    <div ref={contractDialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="maintenance-contract-title" className="bg-white rounded-xl shadow-2xl w-full max-w-4xl h-[94dvh] sm:h-[90dvh] max-h-[94dvh] min-w-0 flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="shrink-0 bg-jilco-900 px-5 py-4 flex justify-between items-center gap-3 text-white">
                            <h2 id="maintenance-contract-title" className="text-lg sm:text-xl font-bold flex items-center gap-2"><FileText /> {contracts.some(contract => contract.id === currentContract.id) ? 'تعديل عقد' : 'إنشاء عقد صيانة جديد'}</h2>
                            <button title="إغلاق" aria-label="إغلاق نافذة العقد" disabled={savingContract} onClick={closeContract} className="hover:bg-white/10 disabled:opacity-50 p-2 rounded-full"><Plus className="rotate-45" /></button>
                        </div>
                        <fieldset disabled={savingContract} className="flex-1 min-h-0 min-w-0 w-full overflow-y-auto overflow-x-hidden bg-slate-50 p-4 sm:p-5 space-y-4">
                            <legend className="sr-only">بيانات عقد الصيانة</legend>
                            
                            <section aria-labelledby="contract-customer-heading" className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 space-y-4"><h3 id="contract-customer-heading" className="font-bold text-sm text-jilco-900">العميل وشهادة الضمان</h3><div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label htmlFor="maintenance-contract-field-1" className="block text-xs font-bold text-gray-700 mb-1">العميل</label><select id="maintenance-contract-field-1" title="العميل" value={currentContract.customerId || ''} onChange={(e) => setCurrentContract({ ...currentContract, customerId: e.target.value, warrantyId: undefined, ...(currentContract.warrantyId ? { projectName: '', location: '', elevatorType: '', machineNumber: '', capacity: '', stops: '', elevatorCount: 1 } : {}) })} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-jilco-500">
                                    <option value="">-- اختر عميلاً مسجلاً --</option>
                                    {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                                </select>
                            </div>
                            <label htmlFor="contract-warranty" className="block text-xs font-bold text-gray-700">شهادة الضمان (اختياري)
                                <select id="contract-warranty" disabled={!currentContract.customerId} className="w-full p-3 border rounded-xl mt-1.5 bg-white disabled:bg-gray-100 disabled:text-gray-500" value={currentContract.warrantyId || ''} onChange={event => {
                                    const warranty = warranties.find(item => item.id === event.target.value);
                                    if (!warranty) return;
                                    const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
                                    const matches = customers.filter(customer => normalize(customer.fullName) === normalize(warranty.customerName || ''));
                                    const customer = matches.length === 1 ? matches[0] : undefined;
                                    if (!customer) { setContractError('تعذر مطابقة عميل الشهادة بعميل مسجل بشكل فريد. حدّث بيانات العميل أولًا.'); return; }
                                    if (currentContract.customerId && currentContract.customerId !== customer.id) { setContractError('عميل الشهادة يختلف عن عميل العقد المختار.'); return; }
                                    setContractError('');
                                    setCurrentContract(previous => ({ ...previous, customerId: customer.id, warrantyId: warranty.id,
                                        projectName: warranty.projectName, location: warranty.location, elevatorType: warranty.elevatorType,
                                        machineNumber: warranty.machineNumber, capacity: warranty.capacity, stops: warranty.stops, elevatorCount: warranty.elevatorCount ?? 1 }));
                                }}>
                                    <option value="">اختر شهادة ضمان اختيارية</option>
                                    {warranties.filter(warranty => !currentContract.customerId || warranty.customerName?.trim().replace(/\s+/g, ' ') === customers.find(customer => customer.id === currentContract.customerId)?.fullName.trim().replace(/\s+/g, ' ')).map(warranty => <option key={warranty.id} value={warranty.id}>{warranty.certificateNumber} — {warranty.customerName}</option>)}
                                </select>
                            </label>
                            </div></section><style>{".contract-asset-panel{border:1px solid #dbe4ee;border-radius:18px;overflow:hidden;background:#f3f6fa}.contract-asset-title{display:flex;align-items:center;gap:12px;padding:20px 24px;background:#123b55;color:white;font-size:18px;font-weight:700;margin:0}.contract-asset-layout{display:grid;grid-template-columns:1fr 1.5fr;gap:18px;padding:20px}.contract-asset-card{min-width:0;background:white;border:1px solid #dbe4ee;border-radius:14px;padding:20px}.contract-asset-card h4{margin:0 0 18px;color:#123b55;font-size:15px;font-weight:700;display:flex;align-items:center;gap:8px}.contract-asset-fields{display:grid;grid-template-columns:1fr 1fr;gap:18px}.contract-asset-site{display:grid;gap:20px}.contract-asset-panel label{display:flex;flex-direction:column;gap:9px;min-width:0;font-size:13px;font-weight:600;color:#334155}.contract-asset-panel input,.contract-asset-panel select{box-sizing:border-box;width:100%;min-width:0;min-height:48px;border:1px solid #cbd5e1;border-radius:10px;padding:11px 12px;margin:0;background:#f8fafc;color:#0f172a;font-size:14px}.contract-asset-panel input:focus,.contract-asset-panel select:focus{outline:2px solid #7dd3fc;outline-offset:2px;background:white}.contract-asset-machine{grid-column:1/-1}.contract-asset-site textarea{resize:vertical}@media(max-width:639px){.contract-asset-layout{grid-template-columns:1fr;padding:12px;gap:12px}.contract-asset-card{padding:16px}.contract-asset-title{padding:16px;font-size:16px}.contract-asset-fields{gap:14px}}@media(max-width:360px){.contract-asset-fields{grid-template-columns:1fr}}"}</style><section aria-labelledby="contract-elevator-heading" className="contract-asset-panel"><h3 id="contract-elevator-heading" className="contract-asset-title"><Factory size={22} /> بيانات المصعد والموقع</h3><div className="contract-asset-layout"><div className="contract-asset-card"><h4><MapPin size={18} /> موقع الخدمة</h4><div className="contract-asset-site"><label htmlFor="contract-projectName" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">المشروع / المبنى<input id="contract-projectName" placeholder="اسم المشروع أو المبنى" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.projectName || ''} onChange={event => setCurrentContract({ ...currentContract, projectName: event.target.value })} /></label><label htmlFor="contract-location" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عنوان موقع الصيانة<input id="contract-location" placeholder="الحي، الشارع، رقم المبنى" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.location || ''} onChange={event => setCurrentContract({ ...currentContract, location: event.target.value })} /></label></div></div><div className="contract-asset-card"><h4><Wrench size={18} /> مواصفات المصعد</h4><div className="contract-asset-fields"><label htmlFor="contract-elevatorType" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">نوع المصعد<select id="contract-elevatorType" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.elevatorType || ''} onChange={event => setCurrentContract({ ...currentContract, elevatorType: event.target.value })}><option value="">اختر نوع المصعد</option>{Array.from(new Set([...["مصعد ركاب (Passenger)","مصعد بضائع (Goods)","مصعد مستشفى (Hospital)","مصعد بانورامي (Panoramic)","مصعد منزلي (Home)","مصعد طعام (Dumbwaiter)"], currentContract.elevatorType])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><label htmlFor="contract-elevatorCount" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عدد المصاعد<input id="contract-elevatorCount" type="number" min={1} step={1} value={currentContract.elevatorCount ?? 1} onChange={event => setCurrentContract({ ...currentContract, elevatorCount: Number(event.target.value) })} className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" /></label><label htmlFor="contract-capacity" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">الحمولة<select id="contract-capacity" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.capacity || ''} onChange={event => setCurrentContract({ ...currentContract, capacity: event.target.value })}><option value="">اختر الحمولة</option>{Array.from(new Set([...["100 كجم","250 كجم","320 كجم","450 كجم","630 كجم","800 كجم","1000 كجم","1275 كجم","1600 كجم","2000 كجم","2500 كجم","3000 كجم"], currentContract.capacity])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><label htmlFor="contract-stops" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عدد الوقفات<select id="contract-stops" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.stops || ''} onChange={event => setCurrentContract({ ...currentContract, stops: event.target.value })}><option value="">اختر عدد الوقفات</option>{Array.from(new Set([...["2 وقفات","3 وقفات","4 وقفات","5 وقفات","6 وقفات","7 وقفات","8 وقفات","9 وقفات","10 وقفات","11 وقفات","12 وقفات","13 وقفات","14 وقفات","15 وقفات","16 وقفات","17 وقفات","18 وقفات","19 وقفات","20 وقفات","21 وقفات","22 وقفات","23 وقفات","24 وقفات","25 وقفات","26 وقفات","27 وقفات","28 وقفات","29 وقفات","30 وقفات","31 وقفات","32 وقفات","33 وقفات","34 وقفات","35 وقفات","36 وقفات","37 وقفات","38 وقفات","39 وقفات","40 وقفات","41 وقفات","42 وقفات","43 وقفات","44 وقفات","45 وقفات","46 وقفات","47 وقفات","48 وقفات","49 وقفات","50 وقفات","51 وقفات"], currentContract.stops])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><div className="contract-asset-machine"><label htmlFor="contract-machineNumber" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">رقم الماكينة<input id="contract-machineNumber" placeholder="رقم الماكينة أو الرقم التسلسلي" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.machineNumber || ''} onChange={event => setCurrentContract({ ...currentContract, machineNumber: event.target.value })} /></label></div></div></div></div></section><section aria-labelledby="contract-schedule-heading" className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 space-y-4"><h3 id="contract-schedule-heading" className="font-bold text-sm text-jilco-900">المدة والزيارات والقيمة</h3>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div><label htmlFor="maintenance-contract-field-2" className="block text-xs font-bold text-gray-700 mb-1">رقم العقد</label><input id="maintenance-contract-field-2" readOnly title="رقم العقد" type="text" placeholder="يُخصّص تلقائيًا عند الحفظ" value={currentContract.number || ''} onChange={e => setCurrentContract({ ...currentContract, number: e.target.value })} className="w-full p-3 border rounded-xl font-mono text-sm" /></div>
                                <div><label htmlFor="maintenance-contract-field-3" className="block text-xs font-bold text-gray-700 mb-1">حالة العقد</label><select id="maintenance-contract-field-3" title="حالة العقد" value={currentContract.status} onChange={e => setCurrentContract({ ...currentContract, status: e.target.value as any })} className="w-full p-3 border rounded-xl text-sm font-bold"><option value="active">ساري</option><option value="expired">منتهي</option><option value="cancelled">ملغي</option></select></div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div><label htmlFor="maintenance-contract-field-4" className="block text-xs font-bold text-gray-700 mb-1">تاريخ البداية</label><input id="maintenance-contract-field-4" title="تاريخ البداية" type="date" placeholder="تاريخ البداية" value={currentContract.startDate} onChange={e => setCurrentContract({ ...currentContract, startDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                                <div><label htmlFor="maintenance-contract-field-5" className="block text-xs font-bold text-gray-700 mb-1">تاريخ الانتهاء</label><input id="maintenance-contract-field-5" title="تاريخ الانتهاء" type="date" min={currentContract.startDate || undefined} placeholder="تاريخ الانتهاء" value={currentContract.endDate} onChange={e => setCurrentContract({ ...currentContract, endDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div><label htmlFor="maintenance-contract-field-6" className="block text-xs font-bold text-gray-700 mb-1">عدد الزيارات السنوية (روتينية)</label><input id="maintenance-contract-field-6" title="عدد الزيارات السنوية" type="number" placeholder="عدد الزيارات" min="1" max="366" step="1" value={currentContract.visitsPerYear} onChange={e => setCurrentContract({ ...currentContract, visitsPerYear: Number(e.target.value) })} className="w-full p-3 border rounded-xl text-sm font-bold" /></div>
                                <div><label htmlFor="maintenance-contract-field-7" className="block text-xs font-bold text-gray-700 mb-1">قيمة العقد قبل الضريبة (﷼)</label><input id="maintenance-contract-field-7" title="قيمة العقد" type="number" min="0.01" step="0.01" placeholder="قيمة العقد" value={currentContract.amount} onChange={e => setCurrentContract({ ...currentContract, amount: parseFloat(e.target.value) || 0 })} className="w-full p-3 border rounded-xl font-black text-green-700 text-lg" /></div>
                            </div>
                            <div>
                                <label htmlFor="maintenance-contract-field-8" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات العقد</label><textarea id="maintenance-contract-field-8" title="ملاحظات العقد" value={currentContract.notes || ''} onChange={e => setCurrentContract({ ...currentContract, notes: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-24 resize-none" placeholder="اكتب أي ملاحظات أو شروط خاصة..."></textarea>
                            </div>

                            </section>
                        </fieldset>
                        {contractError && <p role="alert" className="shrink-0 border-t border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-800">{contractError}</p>}
                        <div className="shrink-0 border-t border-gray-200 bg-white px-4 py-3 sm:px-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                            <button disabled={savingContract} onClick={closeContract} className="px-6 py-3 border border-gray-300 rounded-xl font-bold text-sm hover:bg-gray-50 disabled:opacity-50">إلغاء</button>
                            <button disabled={savingContract} onClick={handleSaveContract} className="w-full sm:w-auto sm:min-w-48 px-6 bg-jilco-600 hover:bg-jilco-700 disabled:opacity-50 disabled:cursor-wait text-white font-bold py-3.5 rounded-xl shadow-lg transition-all active:scale-95">{savingContract ? 'جارٍ حفظ العقد...' : 'حفظ بيانات العقد'}</button>
                        </div>
                    </div>
                </div>
            , document.body)}

            {/* Ticket Modal */}
            {showTicketCreator && (
                <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div role="dialog" aria-modal="true" aria-labelledby="maintenance-ticket-title" onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Escape') { event.preventDefault(); setShowTicketCreator(false); }
                            if (event.key !== 'Tab') return;
                            const fields = (Array.from(event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')) as HTMLElement[]).filter(field => field.getClientRects().length);
                            const first = fields[0], last = fields[fields.length - 1];
                            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                        }} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="bg-red-600 p-4 flex justify-between items-center text-white">
                            <h2 id="maintenance-ticket-title" className="text-xl font-bold flex items-center gap-2"><AlertTriangle /> {currentTicket.id ? 'تعديل التذكرة' : 'إنشاء تذكرة صيانة/عطل'}</h2>
                            <button autoFocus title="إغلاق" onClick={() => setShowTicketCreator(false)} className="hover:bg-white/10 p-2 rounded-full"><Plus className="rotate-45" /></button>
                        </div>
                        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto min-h-0 flex-1">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="maintenance-work-field-1" className="block text-xs font-bold text-gray-700 mb-1">العميل المُبلغ</label><select id="maintenance-work-field-1" title="العميل المُبلغ" value={currentTicket.customerId || ''} onChange={(e) => setCurrentTicket({ ...currentTicket, customerId: e.target.value })} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-red-500">
                                        <option value="">-- اختر العميل --</option>
                                        {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                                    </select>
                                </div>
                                <div><label htmlFor="maintenance-work-field-2" className="block text-xs font-bold text-gray-700 mb-1">رقم التذكرة</label><input id="maintenance-work-field-2" title="رقم التذكرة" placeholder="رقم التذكرة" type="text" value={currentTicket.number} readOnly className="w-full p-3 border bg-gray-50 rounded-xl font-mono text-sm text-gray-500" /></div>
                            </div>

                            <div>
                                <label htmlFor="maintenance-work-field-3" className="block text-xs font-bold text-gray-700 mb-1">موقع المصعد / الوحدة</label><input id="maintenance-work-field-3" title="موقع المصعد / الوحدة" type="text" value={currentTicket.elevatorLocation || ''} onChange={e => setCurrentTicket({ ...currentTicket, elevatorLocation: e.target.value })} placeholder="مثال: فلة رقم 4، حي الياسمين، الرياض" className="w-full p-3 border rounded-xl text-sm font-bold" />
                            </div>

                            <h3 className="text-sm font-bold text-jilco-900 border-b pb-2">بيانات المصعد والموقع</h3><div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                <div><label htmlFor="maintenance-work-field-4" className="block text-xs font-bold text-gray-700 mb-1">رقم المصعد / الأصل</label><input id="maintenance-work-field-4" title="رقم المصعد أو الأصل" type="text" value={currentTicket.elevatorNumber || ''} onChange={e => setCurrentTicket({ ...currentTicket, elevatorNumber: e.target.value })} placeholder="مثال: E-04" className="w-full p-3 border rounded-xl text-sm font-bold" /></div>
                                <div><label htmlFor="maintenance-work-field-5" className="block text-xs font-bold text-gray-700 mb-1">معرّف الأصل</label><input id="maintenance-work-field-5" title="معرّف الأصل" type="text" value={currentTicket.assetId || currentTicket.elevatorId || ''} onChange={e => setCurrentTicket({ ...currentTicket, assetId: e.target.value, elevatorId: e.target.value })} placeholder="رقم الأصل" className="w-full p-3 border rounded-xl text-sm font-bold" /></div>
                                <div><label htmlFor="maintenance-work-field-6" className="block text-xs font-bold text-gray-700 mb-1">نوع الأصل</label><select id="maintenance-work-field-6" title="نوع الأصل" value={currentTicket.assetType || 'elevator'} onChange={e => setCurrentTicket({ ...currentTicket, assetType: e.target.value as any })} className="w-full p-3 border rounded-xl font-bold text-sm"><option value="elevator">مصعد</option><option value="escalator">سلم متحرك</option><option value="other">أصل آخر</option></select></div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="maintenance-work-field-7" className="block text-xs font-bold text-gray-700 mb-1">نوع الاستدعاء</label><select id="maintenance-work-field-7" title="نوع الاستدعاء" value={currentTicket.type} onChange={e => setCurrentTicket({ ...currentTicket, type: e.target.value as any })} className="w-full p-3 border rounded-xl font-bold text-sm">
                                        <option value="routine">صيانة دورية</option>
                                        <option value="emergency">عطل طارئ</option>
                                        <option value="installation">تركيب</option>
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor="maintenance-work-field-8" className="block text-xs font-bold text-gray-700 mb-1">الأولوية</label><select id="maintenance-work-field-8" title="الأولوية" value={currentTicket.priority} onChange={e => setCurrentTicket({ ...currentTicket, priority: e.target.value as any })} className="w-full p-3 border rounded-xl font-bold text-sm">
                                        <option value="low">منخفض</option>
                                        <option value="medium">متوسط</option>
                                        <option value="high">مرتفع</option>
                                        <option value="critical">حرج (محتجز في كابينة!)</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label htmlFor="maintenance-work-field-9" className="block text-xs font-bold text-gray-700 mb-1">وصف العطل أو الطلب</label><textarea id="maintenance-work-field-9" title="وصف العطل أو الطلب" value={currentTicket.description || ''} onChange={e => setCurrentTicket({ ...currentTicket, description: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none font-bold" placeholder="اشرح المشكلة..."></textarea>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div><label htmlFor="maintenance-work-field-10" className="block text-xs font-bold text-gray-700 mb-1">موعد استجابة SLA</label><input id="maintenance-work-field-10" title="موعد استجابة SLA" type="datetime-local" value={(currentTicket.slaResponseDueDate || '').slice(0, 16)} onChange={e => setCurrentTicket({ ...currentTicket, slaResponseDueDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                                <div><label htmlFor="maintenance-work-field-11" className="block text-xs font-bold text-gray-700 mb-1">موعد حل SLA</label><input id="maintenance-work-field-11" title="موعد حل SLA" type="date" value={(currentTicket.slaResolutionDueDate || currentTicket.slaDueDate || '').slice(0, 10)} onChange={e => setCurrentTicket({ ...currentTicket, slaResolutionDueDate: e.target.value, slaDueDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div><label htmlFor="maintenance-work-field-12" className="block text-xs font-bold text-gray-700 mb-1">السبب الجذري</label><textarea id="maintenance-work-field-12" title="السبب الجذري" value={currentTicket.rootCause || ''} onChange={e => setCurrentTicket({ ...currentTicket, rootCause: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none" placeholder="تحليل سبب العطل..." /></div>
                                <div><label htmlFor="maintenance-work-field-13" className="block text-xs font-bold text-gray-700 mb-1">الإجراء / الحل المنفذ</label><textarea id="maintenance-work-field-13" title="الإجراء والحل المنفذ" value={currentTicket.resolution || ''} onChange={e => setCurrentTicket({ ...currentTicket, resolution: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none" placeholder="ما تم تنفيذه لإغلاق العطل..." /></div>
                            </div>

                            {currentTicket.id && <div className="rounded-xl border border-gray-200 bg-gray-50 p-3"><p className="text-xs font-black text-gray-700 mb-2">سجل أحداث التذكرة</p><div className="space-y-2 max-h-28 overflow-y-auto">{getTicketEvents(currentTicket.id).map(event => <div key={event.id} className="text-[11px] text-gray-600 flex justify-between gap-3"><span>{event.description}</span><span className="text-gray-400 whitespace-nowrap">{new Date(event.createdAt).toLocaleString('ar-SA')}</span></div>)}{getTicketEvents(currentTicket.id).length === 0 && <span className="text-[11px] text-gray-400">لا توجد أحداث مسجلة بعد</span>}</div></div>}

                            <div>
                                <label htmlFor="maintenance-work-field-14" className="block text-xs font-bold text-gray-700 mb-1">إسناد إلى فني / فريق الصيانة (من الموارد البشرية)</label><select id="maintenance-work-field-14" title="إسناد إلى فني معدات" value={currentTicket.technicianId || ''} onChange={e => setCurrentTicket({ ...currentTicket, technicianId: e.target.value })} className="w-full p-3 border rounded-xl font-bold text-sm bg-blue-50">
                                    <option value="">-- قيد الانتظار (لم يتم التعيين) --</option>
                                    {technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                </select>
                            </div>

                            <div>
                                <label htmlFor="maintenance-work-field-15" className="block text-xs font-bold text-gray-700 mb-1">ربط بموعد / أمر عمل</label><select id="maintenance-work-field-15" title="ربط التذكرة بموعد" value={currentTicket.visitId || ''} onChange={e => setCurrentTicket({ ...currentTicket, visitId: e.target.value || undefined })} className="w-full p-3 border rounded-xl font-bold text-sm bg-purple-50">
                                    <option value="">-- بدون موعد مرتبط --</option>
                                    {visits.filter(v => v.status !== 'completed').map(v => <option key={v.id} value={v.id}>{v.scheduledDate}{v.startTime ? ` ${v.startTime}-${v.endTime || ''}` : ''} · {getCustomerName(contracts.find(c => c.id === v.contractId)?.customerId || '')}</option>)}
                                </select>
                            </div>

                        </div>
                        <div className="shrink-0 flex flex-col-reverse sm:flex-row justify-end gap-3 p-4 border-t bg-white"><button onClick={() => setShowTicketCreator(false)} className="px-5 py-3 rounded-xl border font-bold text-sm">إلغاء</button><button onClick={handleSaveTicket} className="bg-red-700 hover:bg-red-800 text-white font-bold px-6 py-3 rounded-xl">تأكيد تذكرة الصيانة</button></div>
                    </div>
                </div>
            )}

            {/* Appointment Modal */}
            {showVisitCreator && (
                <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div role="dialog" aria-modal="true" aria-labelledby="maintenance-visit-title" onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Escape') { event.preventDefault(); setShowVisitCreator(false); }
                            if (event.key !== 'Tab') return;
                            const fields = (Array.from(event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')) as HTMLElement[]).filter(field => field.getClientRects().length);
                            const first = fields[0], last = fields[fields.length - 1];
                            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                        }} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="bg-purple-700 p-4 flex justify-between items-center text-white"><h2 id="maintenance-visit-title" className="text-lg font-bold flex items-center gap-2"><CalendarDays size={20} /> {currentVisit.id ? 'تعديل موعد الصيانة' : 'إضافة موعد صيانة'}</h2><button autoFocus title="إغلاق" onClick={() => setShowVisitCreator(false)} className="hover:bg-white/10 p-2 rounded-full"><Plus className="rotate-45" /></button></div>
                        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto min-h-0 flex-1">
                            <div><label htmlFor="maintenance-work-field-16" className="block text-xs font-bold text-gray-700 mb-1">عقد الصيانة</label><select id="maintenance-work-field-16" title="عقد الصيانة" value={currentVisit.contractId || ''} onChange={e => setCurrentVisit({ ...currentVisit, contractId: e.target.value })} className="w-full p-3 border rounded-xl font-bold text-sm"><option value="">-- اختر العقد --</option>{contracts.filter(c => c.status === 'active').map(c => <option key={c.id} value={c.id}>{c.number} — {getCustomerName(c.customerId)}</option>)}</select></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-17" className="block text-xs font-bold text-gray-700 mb-1">تاريخ الموعد</label><input id="maintenance-work-field-17" title="تاريخ الموعد" type="date" value={currentVisit.scheduledDate || ''} onChange={e => setCurrentVisit({ ...currentVisit, scheduledDate: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div><div><label htmlFor="maintenance-work-field-18" className="block text-xs font-bold text-gray-700 mb-1">الحالة</label><select id="maintenance-work-field-18" title="حالة الموعد" value={currentVisit.status || 'pending'} onChange={e => setCurrentVisit({ ...currentVisit, status: e.target.value as VisitStatus })} className="w-full p-3 border rounded-xl font-bold"><option value="pending">مجدولة</option><option value="rescheduled">مؤجلة</option><option value="completed">مكتملة</option><option value="missed">فائتة</option><option value="cancelled">ملغاة</option></select></div></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-19" className="block text-xs font-bold text-gray-700 mb-1">نوع الزيارة</label><select id="maintenance-work-field-19" title="نوع الزيارة" value={currentVisit.visitType || 'preventive'} onChange={e => setCurrentVisit({ ...currentVisit, visitType: e.target.value as MaintenanceVisit['visitType'] })} className="w-full p-3 border rounded-xl font-bold"><option value="preventive">وقائية دورية</option><option value="corrective">تصحيحية / عطل</option><option value="inspection">فحص</option><option value="emergency">طارئة</option></select></div><div><label htmlFor="maintenance-work-field-20" className="block text-xs font-bold text-gray-700 mb-1">المدة المخططة (دقيقة)</label><input id="maintenance-work-field-20" title="المدة المخططة" type="number" min="15" step="15" value={currentVisit.plannedDurationMinutes || 60} onChange={e => setCurrentVisit({ ...currentVisit, plannedDurationMinutes: Number(e.target.value) || 60 })} className="w-full p-3 border rounded-xl font-bold" /></div></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-21" className="block text-xs font-bold text-gray-700 mb-1">وقت البداية</label><input id="maintenance-work-field-21" title="وقت بداية الموعد" type="time" value={currentVisit.startTime || ''} onChange={e => setCurrentVisit({ ...currentVisit, startTime: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div><div><label htmlFor="maintenance-work-field-22" className="block text-xs font-bold text-gray-700 mb-1">وقت النهاية</label><input id="maintenance-work-field-22" title="وقت نهاية الموعد" type="time" value={currentVisit.endTime || ''} onChange={e => setCurrentVisit({ ...currentVisit, endTime: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div></div>
                            <div><label htmlFor="maintenance-work-field-23" className="block text-xs font-bold text-gray-700 mb-1">الفني المسؤول</label><select id="maintenance-work-field-23" title="الفني المسؤول" value={currentVisit.technicianId || ''} onChange={e => setCurrentVisit({ ...currentVisit, technicianId: e.target.value })} className="w-full p-3 border rounded-xl font-bold"><option value="">-- لم يتم التعيين --</option>{technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                            <div><label htmlFor="maintenance-work-field-24" className="block text-xs font-bold text-gray-700 mb-1">ربط بتذكرة عطل</label><select id="maintenance-work-field-24" title="ربط الموعد بتذكرة" value={currentVisit.ticketId || ''} onChange={e => setCurrentVisit({ ...currentVisit, ticketId: e.target.value || undefined })} className="w-full p-3 border rounded-xl font-bold bg-red-50"><option value="">-- بدون تذكرة --</option>{tickets.filter(t => t.status !== 'resolved' && t.status !== 'cancelled').map(t => <option key={t.id} value={t.id}>{t.number} · {getCustomerName(t.customerId)}</option>)}</select></div>
                            <div><label htmlFor="maintenance-work-field-25" className="block text-xs font-bold text-gray-700 mb-1">حالة أمر العمل</label><select id="maintenance-work-field-25" title="حالة أمر العمل" value={currentVisit.workOrderStatus || 'not_started'} onChange={e => setCurrentVisit({ ...currentVisit, workOrderStatus: e.target.value as MaintenanceVisit['workOrderStatus'] })} className="w-full p-3 border rounded-xl font-bold"><option value="not_started">لم يبدأ</option><option value="in_progress">قيد التنفيذ</option><option value="on_hold">معلق</option><option value="completed">مكتمل</option><option value="cancelled">ملغى</option></select></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-26" className="block text-xs font-bold text-gray-700 mb-1">رقم الأصل / المصعد</label><input id="maintenance-work-field-26" title="رقم الأصل" value={currentVisit.assetId || ''} onChange={e => setCurrentVisit({ ...currentVisit, assetId: e.target.value })} className="w-full p-3 border rounded-xl text-sm" placeholder="E-04" /></div><div><label htmlFor="maintenance-work-field-27" className="block text-xs font-bold text-gray-700 mb-1">موقع التنفيذ</label><input id="maintenance-work-field-27" title="موقع التنفيذ" value={currentVisit.location || ''} onChange={e => setCurrentVisit({ ...currentVisit, location: e.target.value })} className="w-full p-3 border rounded-xl text-sm" placeholder="المبنى / الموقع" /></div></div>
                            <div><label htmlFor="maintenance-work-field-28" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات أمر العمل</label><textarea id="maintenance-work-field-28" title="ملاحظات أمر العمل" value={currentVisit.workOrderNotes || ''} onChange={e => setCurrentVisit({ ...currentVisit, workOrderNotes: e.target.value })} className="w-full p-3 border rounded-xl text-sm resize-none" rows={2} placeholder="المهام المطلوبة ونتيجة الزيارة..." /></div>
                            <div><label htmlFor="maintenance-work-field-29" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات الموعد</label><textarea id="maintenance-work-field-29" title="ملاحظات الموعد" value={currentVisit.notes || ''} onChange={e => setCurrentVisit({ ...currentVisit, notes: e.target.value })} className="w-full p-3 border rounded-xl text-sm resize-none" rows={3} placeholder="تفاصيل الزيارة أو متطلبات العميل..." /></div>
                            {currentVisit.status === 'rescheduled' && <div><label htmlFor="maintenance-work-field-30" className="block text-xs font-bold text-gray-700 mb-1">سبب التأجيل</label><input id="maintenance-work-field-30" title="سبب التأجيل" value={currentVisit.rescheduleReason || ''} onChange={e => setCurrentVisit({ ...currentVisit, rescheduleReason: e.target.value })} className="w-full p-3 border rounded-xl text-sm" placeholder="سبب تأجيل الزيارة" /></div>}
                        </div>
                        <div className="shrink-0 flex flex-col-reverse sm:flex-row justify-end gap-3 p-4 border-t bg-white"><button onClick={() => setShowVisitCreator(false)} className="px-5 py-3 rounded-xl border font-bold text-sm">إلغاء</button><button onClick={handleSaveVisit} className="bg-purple-700 hover:bg-purple-800 text-white font-bold px-6 py-3 rounded-xl">حفظ الموعد</button></div>
                    </div>
                </div>
            )}

            {/* Visits Schedule Modal */}
            {selectedContractForVisits && (
                <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
                    <div className="bg-white rounded-xl shadow-2xl w-full max-w-3xl max-h-[86vh] flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="bg-purple-700 p-4 flex justify-between items-center text-white shrink-0">
                            <div>
                                <h2 className="text-xl font-bold flex items-center gap-2"><Calendar /> جدول الزيارات الدورية</h2>
                                <p className="text-purple-200 text-sm mt-1">عقد رقم: {contracts.find(c => c.id === selectedContractForVisits)?.number}</p>
                            </div>
                            <button title="إغلاق" onClick={() => setSelectedContractForVisits(null)} className="hover:bg-white/10 p-2 rounded-full"><Plus className="rotate-45" /></button>
                        </div>
                        <div className="p-4 overflow-y-auto flex-1 bg-gray-50">
                            {visits.filter(v => v.contractId === selectedContractForVisits).length === 0 ? (
                                <div className="text-center py-12 text-gray-400 font-bold">لا توجد زيارات مجدولة لهذا العقد. (تم إنشاء العقد قبل تحديث النظام)</div>
                            ) : (
                                <div className="space-y-4">
                                    {visits.filter(v => v.contractId === selectedContractForVisits).sort((a,b) => new Date(a.scheduledDate).getTime() - new Date(b.scheduledDate).getTime()).map((visit, index) => (
                                        <div key={visit.id} className={`bg-white p-4 rounded-xl border flex items-center gap-4 shadow-sm transition-all ${visit.status === 'completed' ? 'border-green-200 opacity-70' : visit.status === 'missed' ? 'border-red-200 bg-red-50' : 'border-gray-200 hover:border-purple-300'}`}>
                                            <div className={`w-12 h-12 shrink-0 rounded-full flex items-center justify-center font-black text-lg ${visit.status === 'completed' ? 'bg-green-100 text-green-600' : visit.status === 'missed' ? 'bg-red-100 text-red-600' : 'bg-purple-100 text-purple-600'}`}>
                                                {index + 1}
                                            </div>
                                            <div className="flex-1 grid grid-cols-4 gap-4 items-center">
                                                <div>
                                                    <p className="text-xs text-gray-500 font-bold mb-1">تاريخ الزيارة المجدول</p>
                                                    <p className="font-mono font-bold text-jilco-900">{visit.scheduledDate}</p>
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500 font-bold mb-1">الفني</p>
                                                    <select title="الفني" value={visit.technicianId || ''} onChange={e => updateVisit(visit.id, { technicianId: e.target.value })} className="w-full text-xs font-bold border-gray-200 rounded p-1 outline-none">
                                                        <option value="">-- لم يعين --</option>
                                                        {technicians.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                                    </select>
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500 font-bold mb-1">تاريخ التنفيذ</p>
                                                    <input title="تاريخ التنفيذ الفعلي" type="date" value={visit.completedDate || ''} onChange={e => updateVisit(visit.id, { completedDate: e.target.value })} className="w-full text-xs font-bold border-gray-200 rounded p-1 outline-none" disabled={visit.status !== 'completed'} />
                                                </div>
                                                <div>
                                                    <p className="text-xs text-gray-500 font-bold mb-1">الحالة</p>
                                                    <select title="الحالة" value={visit.status} onChange={e => updateVisit(visit.id, { status: e.target.value as any, completedDate: e.target.value === 'completed' ? new Date().toISOString().split('T')[0] : visit.completedDate })} className={`w-full text-xs font-bold border-none outline-none rounded p-1 cursor-pointer ${visit.status === 'completed' ? 'bg-green-100 text-green-700' : visit.status === 'missed' ? 'bg-red-100 text-red-700' : visit.status === 'rescheduled' ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-700'}`}>
                                                        <option value="pending">مجدولة</option>
                                                        <option value="completed">مكتملة</option>
                                                        <option value="missed">فائتة</option>
                                                        <option value="rescheduled">مؤجلة</option>
                                                    </select>
                                                </div>
                                            </div>
                                            <div className="w-48 shrink-0">
                                                <input title="ملاحظات" type="text" placeholder="ملاحظات الزيارة..." value={visit.notes || ''} onChange={e => updateVisit(visit.id, { notes: e.target.value })} className="w-full text-xs border border-gray-200 rounded-lg p-2 outline-none focus:border-purple-400" />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};

