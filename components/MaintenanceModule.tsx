import { TechnicianManagement } from './TechnicianManagement';
import { visitPeriod } from '../lib/maintenanceSchedule';
import { FieldReview } from './FieldReview';
import { useConfirm } from './AppFeedback.tsx';
import cairoArabic from '@fontsource-variable/cairo/files/cairo-arabic-wght-normal.woff2?url';
import cairoLatin from '@fontsource-variable/cairo/files/cairo-latin-wght-normal.woff2?url';
import { createPortal } from 'react-dom';
import React, { useState, useEffect, useRef } from 'react';
import { Wrench, Calendar, CalendarDays, FileText, AlertTriangle, Plus, Search, Filter, CheckCircle2, Factory, Trash2, Edit, Printer, Share2, Clock, MapPin, UserRound } from 'lucide-react';
import { useMaintenance } from '../contexts/MaintenanceContext';
import { useData } from '../contexts/DataContext';
import { cloudService } from '../services/cloudService';
import { useProject } from '../contexts/ProjectContext';
import { useSales } from '../contexts/SalesContext';
import { useHR } from '../contexts/HRContext';
import { useAuth } from '../contexts/AuthContext';
import { ListPager, pageSlice, useListPage } from './PagedList.tsx';
import { useDebouncedValue } from '../lib/useDebouncedValue.ts';
import { isActiveTicket, MaintenanceTicketQueue, ticketStatusLabels } from './MaintenanceTicketQueue';
import { MaintenanceInsights } from './MaintenanceInsights';
import { ShareButton } from './ShareButton';
import { TicketPdfActions } from './TicketPdfActions';
import { MaintenanceAssetRegister } from './MaintenanceAssetRegister';
import { MaintenanceWorkspace, type MaintenanceSection } from './MaintenanceWorkspace';
import { MaintenanceContract, MaintenanceTicket, MaintenanceVisit, TicketStatus, TicketPriority, TicketType, VisitStatus } from '../types';
import { isMaintenanceTechnician } from '../lib/hrIntegration';
import type { MaintenanceAsset } from '../types';

function AssetSelect({ id, value, assets, onChange }: {
    id: string;
    value?: string;
    assets: MaintenanceAsset[];
    onChange: (id: string) => void;
}) {
    const legacy = value && !assets.some(asset => asset.id === value);
    return <label className="block text-xs font-bold text-gray-700" htmlFor={id}>المصعد
        <select id={id} value={value || ''} onChange={event => onChange(event.target.value)}
            className="mt-1 w-full rounded-xl border p-3 text-sm">
            <option value="">بدون مصعد محدد</option>
            {legacy && <option value={value} disabled>المصعد السابق غير متاح</option>}
            {assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.location}</option>)}
        </select>
    </label>;
}

const SLA_DAYS: Record<TicketPriority, number> = { critical: 1, high: 2, medium: 3, low: 5 };
const riyadhDate = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const addDays = (date: string, days: number) => {
    const next = new Date(`${date.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(next.getTime())) return '';
    next.setUTCDate(next.getUTCDate() + days);
    return next.toISOString().split('T')[0];
};
const ticketSlaDueDate = (reportedDate: string, priority: TicketPriority) => addDays(reportedDate, SLA_DAYS[priority] ?? SLA_DAYS.medium);

export const MaintenanceModule: React.FC = () => {
    const confirmAction = useConfirm();
    const { assets, saveAsset, contracts, tickets, visits, addContract, updateContract, deleteContract, saveLinkedTicket, deleteTicket, saveLinkedVisit, getTicketEvents } = useMaintenance();
    const { warranties } = useProject();
    const { config } = useData();
    const { customers = [] } = useSales();
    const { hrEmployees: employees = [] } = useHR();
    const { hasPermission, currentUser } = useAuth();

    const [selectedAssetId] = useState(() => new URLSearchParams(window.location.search).get('maintenanceAsset') || undefined);
    const [activeTab, setActiveTab] = useState<MaintenanceSection>(selectedAssetId ? 'assets' : 'dashboard');
    const [searchTerm, setSearchTerm] = useState('');
    const debouncedSearch = useDebouncedValue(searchTerm);
    const { page: contractPage, setPage: setContractPage } = useListPage([debouncedSearch]);
    const canViewTechnicians = ['admin','manager'].includes(currentUser?.role || '');
    const canViewReports = hasPermission('view_maintenance_reports');
    const canManageSchedule = hasPermission('manage_maintenance_schedule');
    const canLinkWork = canManageSchedule && hasPermission('manage_maintenance_tickets');
    const navigate = (section: MaintenanceSection) => {
        if (section === activeTab) return;
        setSearchTerm('');
        setActiveTab(section);
    };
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
    const [visitRange, setVisitRange] = useState<'all' | 'today' | 'overdue' | 'upcoming'>('all');
    const [visitContractFilter, setVisitContractFilter] = useState('');
    const [visitTechnicianFilter, setVisitTechnicianFilter] = useState('all');
    const [showVisitCreator, setShowVisitCreator] = useState(false);
    const visitDraftId = useRef('');
    const savingVisitRef = useRef(false);
    const [savingVisit, setSavingVisit] = useState(false);
    const [visitSaveError, setVisitSaveError] = useState('');
    const [currentVisit, setCurrentVisit] = useState<Partial<MaintenanceVisit>>({ status: 'pending', workOrderStatus: 'not_started' });
    const [sharePreview, setSharePreview] = useState<{ type: 'contract' | 'ticket'; message?: string; html: string; number: string; phone?: string; name?: string } | null>(null);
    const [shareDocumentSource, setShareDocumentSource] = useState<Document>();
    const handlePrintContract = (contract: MaintenanceContract, share = false) => {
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
${share ? '' : '<div class="toolbar no-print"><button type="button" onclick="window.print()">طباعة العقد</button></div>'}
<div class="page" id="maintenance-contract-pdf">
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
        if (share) {
            setShareDocumentSource(undefined);
            setSharePreview({ type: 'contract', html, number: contract.number, phone: customer?.phone, name: customer?.fullName });
            return;
        }
        const printWindow = window.open('', '_blank', 'width=900,height=700');
        if (!printWindow) return alert('يرجى السماح بالنوافذ المنبثقة لإتمام الطباعة');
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
    const closeContract = async () => {
        if (savingContract) return;
        if (contractSnapshot !== JSON.stringify(currentContract) && !(await confirmAction({ title: 'الخروج دون حفظ', message: 'توجد تغييرات غير محفوظة ستفقدها عند الخروج.', confirmLabel: 'فقد التغييرات والخروج', danger: true }))) return;
        if (savingContractRef.current) return;
        setShowContractCreator(false);
    };
    const [showContractCreator, setShowContractCreator] = useState(false);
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
    const [currentTicket, setCurrentTicket] = useState<Partial<MaintenanceTicket>>({});

    const [ticketError, setTicketError] = useState('');
    const [savingTicket, setSavingTicket] = useState(false);
    const ticketSaveLock = useRef(false);
    const ticketDraftId = useRef('');

    function openExistingTicket(ticket: MaintenanceTicket) {
        setTicketAssetName(null);
        ticketDraftId.current = ticket.id;
        setTicketError('');
        setCurrentTicket(ticket);
        setShowTicketCreator(true);
    }

    function openNewTicket(technicianId?: string) {
        setTicketAssetName(null);
        ticketDraftId.current = crypto.randomUUID();
        const year = new Date().getFullYear();
        setTicketError('');
        setCurrentTicket({
            technicianId, number: 'TKT-' + year + '-' + ticketDraftId.current.slice(0, 8).toUpperCase(),
            type: 'routine', priority: 'medium', status: 'open', reportedDate: today,
        });
        setShowTicketCreator(true);
    }

    // Technicians for Assignment
    const technicians = React.useMemo(() => employees.filter(isMaintenanceTechnician), [employees]);
    const [staff, setStaff] = useState<Set<string>>();
    const [staffError, setStaffError] = useState(false);
    const [staffRetry, retryStaff] = useState(0);
    useEffect(() => {
        setStaff(undefined);
        setStaffError(false);
        if (!showVisitCreator && !showTicketCreator) return;
        let cancelled = false;
        cloudService.dispatchStaff().then(ids => {
            if (!cancelled) setStaff(new Set(ids));
        }).catch(() => { if (!cancelled) setStaffError(true); });
        return () => { cancelled = true; };
    }, [showVisitCreator, showTicketCreator, currentUser?.id, staffRetry]);
    const eligible = technicians.filter(t => staff?.has(t.id));
    const staffNotice = staffError
        ? <button type="button" className="text-red-800" onClick={() => retryStaff(n => n+1)}>تعذر التحقق من حسابات الفنيين. إعادة المحاولة</button>
        : !staff ? <span role="status">جارٍ التحقق من الحسابات…</span>
        : !eligible.length ? <span>لا يوجد فني مرتبط بحساب نشط.</span> : null;
    const contractById = React.useMemo(() => new Map(contracts.map(c => [c.id,c])), [contracts]);
    const assetById = React.useMemo(() => new Map(assets.map(a => [a.id,a])), [assets]);
    const customerNames = React.useMemo(() => new Map(customers.map(c => [c.id,c.fullName])), [customers]);
    const employeeNames = React.useMemo(() => new Map(employees.map(t => [t.id,t.name])), [employees]);
    const linkedTicketIds = React.useMemo(() => new Set(visits.map(v => v.ticketId).filter(Boolean)), [visits]);
    const [visitLimit, setVisitLimit] = useState(40);
    useEffect(() => setVisitLimit(40), [searchTerm, visitRange, visitContractFilter, visitTechnicianFilter, visitStatusFilter, visitWorkOrderFilter, activeTab]);

    const [contractAssetPlan, setContractAssetPlan] = useState<Record<number, { name?: string; existingId?: string }>>({});
    const [registerContractAssets, setRegisterContractAssets] = useState(false);
    const [ticketAssetName, setTicketAssetName] = useState<string | null>(null);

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
        const assetLocation = currentContract.location?.trim() || currentContract.projectName?.trim();
        const assetCount = currentContract.elevatorCount ?? 1;
        if (registerContractAssets && assetCount > 200) return fail("أضف حتى ٢٠٠ مصعد من نموذج العقد.");
        const selectedIds = Array.from({ length: registerContractAssets ? assetCount : 0 }, (_, index) => contractAssetPlan[index]?.existingId).filter(Boolean);
        if (registerContractAssets && !assetLocation) return fail('أدخل موقع المصاعد قبل إضافتها إلى السجل.');
        if (new Set(selectedIds).size !== selectedIds.length) return fail('اختر مصعدًا مختلفًا لكل سجل.');
        if (registerContractAssets) {
            for (const id of selectedIds) {
                const asset = assets.find(item => item.id === id);
                if (!asset || asset.customerId !== currentContract.customerId ||
                    (asset.contractId && asset.contractId !== currentContract.id)) return fail('أعد اختيار المصاعد المسجلة لهذا العميل.');
            }
        }
        setSavingContract(true);
        setContractError('');
        try {
            const number = currentContract.number?.trim() || await cloudService.reserveMaintenanceNumber(new Date().getFullYear(), currentContract.id || newContractIdentity().id);
            setCurrentContract(previous => ({ ...previous, number }));
            const savedContract = { ...currentContract, _revision: currentContract._revision, number, id: currentContract.id || newContractIdentity().id } as MaintenanceContract;
            const registerAssets = async () => {
                if (!registerContractAssets || !assetLocation) return undefined;
                for (let index = 0; index < assetCount; index += 1) {
                    const plan = contractAssetPlan[index];
                    const id = plan?.existingId || `contract-${savedContract.id}-lift-${index + 1}`;
                    const existing = assets.find(asset => asset.id === id);
                    if (existing?.contractId === savedContract.id) continue;
                    const now = new Date().toISOString();
                    try {
                        await saveAsset({
                            id, _revision: existing?._revision, name: existing?.name || plan?.name?.trim() || `مصعد ${index + 1}`,
                            location: existing?.location || assetLocation, customerId: savedContract.customerId,
                            contractId: savedContract.id, status: existing?.status || 'active',
                            serialNumber: existing?.serialNumber || (assetCount === 1 ? savedContract.machineNumber : undefined),
                            createdAt: existing?.createdAt || now, updatedAt: now,
                        }, savedContract);
                    } catch (error) {
                        throw new Error(`حُفظ العقد وتعذّر حفظ المصعد ${index + 1}. أعد المحاولة لإكمال السجل. ${error instanceof Error ? error.message : ''}`);
                    }
                }
                return assetCount === 1 ? contractAssetPlan[0]?.existingId || `contract-${savedContract.id}-lift-1` : undefined;
            };
            if (contracts.some(contract => contract.id === currentContract.id)) {
                await updateContract(currentContract.id!, savedContract, registerAssets);
            } else {
                await addContract(savedContract, registerAssets);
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
        if (ticketSaveLock.current || !hasPermission('manage_maintenance_tickets')) return;
        if (!currentTicket.customerId || !currentTicket.description?.trim() || !currentTicket.elevatorLocation?.trim()) {
            setTicketError('يرجى تعبئة العميل ووصف البلاغ والموقع.');
            return;
        }
        if (currentTicket.visitId) {
            const visit = visits.find(v => v.id === currentTicket.visitId);
            if (!visit || visit.assetId !== (currentTicket.assetId || currentTicket.elevatorId) ||
                (currentTicket.contractId && currentTicket.contractId !== visit.contractId)) {
                setTicketError('اختر الزيارة المطابقة للمصعد والعقد.');
                return;
            }
        }
        if (currentTicket.technicianId && !staff?.has(currentTicket.technicianId) && !currentTicket.visitId) {
            setTicketError('اختر فنيًا مرتبطًا بحساب نشط أو ألغِ الإسناد.');
            return;
        }
        const previous = tickets.find(ticket => ticket.id === currentTicket.id);
        const status = currentTicket.status || 'open';
        if (status !== previous?.status && (
            (status === 'closed' && (previous?.status !== 'resolved' || !hasPermission('close_maintenance_tickets'))) ||
            (previous?.status === 'closed' && !hasPermission('close_maintenance_tickets'))
        )) {
            setTicketError('يتطلب الإغلاق اعتماد تذكرة تم حلها وصلاحية الإغلاق.');
            return;
        }
        if ((status === 'resolved' || status === 'closed') && !currentTicket.resolution?.trim()) {
            setTicketError('سجّل الإجراء المنفذ قبل حفظ تذكرة تم حلها أو مغلقة.');
            return;
        }
        const linkedVisit = visits.find(visit => visit.id === currentTicket.visitId);
        const linkedContract = linkedVisit && contracts.find(contract => contract.id === linkedVisit.contractId);
        if (currentTicket.visitId !== previous?.visitId && currentTicket.visitId &&
            (!linkedVisit || linkedContract?.customerId !== currentTicket.customerId || (linkedVisit.ticketId && linkedVisit.ticketId !== previous?.id))) {
            setTicketError('اختر زيارة متاحة تتبع عميل التذكرة.');
            return;
        }
        const priority = currentTicket.type === 'emergency' && currentTicket.priority === 'low'
            ? 'high' as TicketPriority
            : (currentTicket.priority || 'medium') as TicketPriority;
        const reportedDate = currentTicket.reportedDate || new Date().toISOString().split('T')[0];
        const now = new Date().toISOString();
        const ticketToSave = {
            ...currentTicket,
            status,
            description: currentTicket.description.trim(),
            elevatorLocation: currentTicket.elevatorLocation.trim(),
            priority,
            reportedDate,
            slaDueDate: currentTicket.slaDueDate || currentTicket.slaResolutionDueDate || ticketSlaDueDate(reportedDate, priority),
            slaResolutionDueDate: currentTicket.slaResolutionDueDate || currentTicket.slaDueDate || ticketSlaDueDate(reportedDate, priority),
            lastUpdatedAt: now,
            firstResponseAt: currentTicket.firstResponseAt || (['in_progress', 'resolved', 'closed'].includes(status) ? now : undefined),
            resolvedAt: status === 'resolved' && previous?.status !== 'resolved' ? now : currentTicket.resolvedAt,
            resolvedDate: status === 'resolved' && previous?.status !== 'resolved' ? today : currentTicket.resolvedDate,
            closedAt: status === 'closed' && previous?.status !== 'closed' ? now : currentTicket.closedAt
        };
        const ticketId = ticketToSave.id || ticketDraftId.current || crypto.randomUUID();
        ticketSaveLock.current = true;
        setSavingTicket(true);
        setTicketError('');
        try {
            let assetId = ticketToSave.assetId || ticketToSave.elevatorId;
            if (!assetId && ticketAssetName !== null && canManageSchedule && ticketToSave.assetType !== 'escalator' && ticketToSave.assetType !== 'other') {
                const name = ticketAssetName.trim() || ticketToSave.elevatorNumber?.trim() || 'مصعد';
                assetId = "ticket-" + ticketId + "-lift";
                const candidates = assets.filter(asset => asset.id !== assetId && asset.customerId === ticketToSave.customerId
                    && asset.location.trim() === ticketToSave.elevatorLocation && asset.name.trim() === name);
                if (candidates.length) throw new Error('يوجد مصعد بهذا الاسم والموقع. اختره من السجل أو أدخل اسمًا مميزًا للمصعد الجديد.');
                await saveAsset({ id: assetId, name, location: ticketToSave.elevatorLocation,
                    customerId: ticketToSave.customerId!, status: 'active', createdAt: now, updatedAt: now });
                setCurrentTicket(previous => ({ ...previous, assetId, elevatorId: assetId }));
            }
            if (ticketToSave.technicianId && !assetId) throw new Error('اختر المصعد المسجل قبل إسناد البلاغ.');
            await saveLinkedTicket({ ...ticketToSave as MaintenanceTicket, id: ticketId, assetId, elevatorId: assetId });
        } catch (error) {
            setTicketError(error instanceof Error ? error.message : 'تعذر حفظ تذكرة الصيانة.');
            return;
        } finally {
            ticketSaveLock.current = false;
            setSavingTicket(false);
        }
        setShowTicketCreator(false);
    };

    const handleSaveVisit = async () => {
        if (!canManageSchedule || savingVisitRef.current) return;
        if (!currentVisit.contractId || !currentVisit.scheduledDate) {
            setVisitSaveError('اختر العقد وحدد تاريخ الموعد.');
            return;
        }
        const contract = contracts.find(item => item.id === currentVisit.contractId);
        const ticket = tickets.find(item => item.id === currentVisit.ticketId);
        if (!contract || (currentVisit.ticketId && (!ticket || ticket.customerId !== contract.customerId))) {
            setVisitSaveError('اختر عقدًا يعود إلى عميل التذكرة المرتبطة.');
            return;
        }
        if (currentVisit.technicianId && !staff?.has(currentVisit.technicianId)) {
            setVisitSaveError('اختر فنيًا مرتبطًا بحساب نشط أو ألغِ الإسناد.');
            return;
        }
        const lift = assetById.get(currentVisit.assetId || '');
        const ticketLift = ticket?.assetId || ticket?.elevatorId;
        if ((currentVisit.assetId && (!lift || lift.customerId !== contract.customerId ||
            (lift.contractId && lift.contractId !== contract.id) || (currentVisit.technicianId && lift.status !== 'active'))) ||
            (ticketLift && ticketLift !== currentVisit.assetId) || (ticket?.contractId && ticket.contractId !== contract.id)) {
            setVisitSaveError('تحقق من تطابق المصعد والعقد مع بيانات البلاغ والعميل.');
            return;
        }
        if (currentVisit.technicianId && !currentVisit.assetId) {
            setVisitSaveError('اختر المصعد المسجل قبل إسناد الزيارة.');
            return;
        }
        if (ticket && !ticketLift && currentVisit.assetId) {
            setVisitSaveError('حدّد المصعد في البلاغ أولًا ثم اربط الزيارة.');
            return;
        }
        if (ticket?.visitId && ticket.visitId !== (currentVisit.id || visitDraftId.current)) {
            setVisitSaveError('التذكرة مرتبطة بأمر عمل آخر.');
            return;
        }
        if (currentVisit.startTime && currentVisit.endTime && currentVisit.startTime >= currentVisit.endTime) {
            setVisitSaveError('حدد وقت نهاية بعد وقت البداية.');
            return;
        }
        const previous = visits.find(item => item.id === currentVisit.id);
        const status = currentVisit.status || 'pending';
        const result = currentVisit.workOrderResult?.trim();
        const rescheduleReason = currentVisit.rescheduleReason?.trim();
        const scheduleChanged = previous && (previous.scheduledDate !== currentVisit.scheduledDate
            || (previous.startTime || '') !== (currentVisit.startTime || '')
            || (previous.endTime || '') !== (currentVisit.endTime || ''));
        if (status === 'rescheduled' && (!previous || previous.status !== status || scheduleChanged || rescheduleReason !== previous.rescheduleReason)) {
            if (!scheduleChanged || !rescheduleReason) {
                setVisitSaveError('أدخل موعدًا بديلًا وسبب التأجيل قبل الحفظ.');
                return;
            }
        }
        if (status === 'completed' && !result && (previous?.status !== 'completed' || previous.workOrderResult)) {
            setVisitSaveError('سجّل نتيجة الزيارة قبل إكمال أمر العمل.');
            return;
        }
        if (status === 'completed' && currentVisit.completedDate && currentVisit.completedDate > today) {
            setVisitSaveError('تاريخ التنفيذ الفعلي لا يمكن أن يكون في المستقبل.');
            return;
        }
        const draftWorkStatus = currentVisit.workOrderStatus;
        const workOrderStatus = status === 'completed' ? 'completed' : status === 'cancelled' ? 'cancelled'
            : draftWorkStatus === 'in_progress' || draftWorkStatus === 'on_hold' ? draftWorkStatus : 'not_started';
        if (!currentVisit.id && !visitDraftId.current) visitDraftId.current = `VISIT-${crypto.randomUUID()}`;
        const visit: MaintenanceVisit = {
            _revision: currentVisit._revision,
            id: currentVisit.id || visitDraftId.current,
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
            workOrderStatus,
            technicianContactAllowed: !!currentVisit.technicianContactAllowed,
            workOrderNotes: currentVisit.workOrderNotes?.trim() || undefined,
            workOrderResult: result || undefined,
            rescheduleReason: rescheduleReason || undefined,
            status,
            completedDate: status === 'completed' ? currentVisit.completedDate || today : undefined,
            notes: currentVisit.notes?.trim() || undefined
        };
        savingVisitRef.current = true;
        setSavingVisit(true);
        setVisitSaveError('');
        try {
            await saveLinkedVisit(visit);
        } catch (error) {
            setVisitSaveError(error instanceof Error ? error.message : 'تعذر حفظ أمر العمل.');
            return;
        } finally {
            savingVisitRef.current = false;
            setSavingVisit(false);
        }
        setShowVisitCreator(false);
        visitDraftId.current = '';
        setCurrentVisit({ status: 'pending', workOrderStatus: 'not_started' });
    };

    const getCustomerName = (id: string) => customerNames.get(id) || 'عميل غير معروف';
    const linkedVisitResult = currentTicket.id
        ? visits.find(visit => visit.id === currentTicket.visitId || visit.ticketId === currentTicket.id)?.workOrderResult
        : undefined;
    const visitTicket = tickets.find(ticket => ticket.id === currentVisit.ticketId);
    const visitContract = contracts.find(contract => contract.id === currentVisit.contractId);
    const visitContracts = contracts.filter(contract =>
        (contract.id === currentVisit.contractId || contractDisplay(contract).key === 'active')
        && (!visitTicket || (contract.customerId === visitTicket.customerId && (!visitTicket.contractId || visitTicket.contractId === contract.id))));
    const visitTickets = tickets.filter(ticket => {
        if (ticket.id === currentVisit.ticketId) return true;
        return (!visitContract || ticket.customerId === visitContract.customerId)
            && (!visitContract || !ticket.contractId || ticket.contractId === visitContract.id)
            && (!ticket.visitId || ticket.visitId === currentVisit.id)
            && !['resolved', 'cancelled', 'closed'].includes(ticket.status);
    });
    // Keep historical assignments readable even after a technician becomes inactive.
    const getTechName = (id?: string) => employeeNames.get(id) || 'غير مُعيّن';
    const today = riyadhDate();
    const getTicketDueDate = (ticket: MaintenanceTicket) => ticket.slaResolutionDueDate || ticket.slaDueDate || (ticket.reportedDate ? ticketSlaDueDate(ticket.reportedDate, ticket.priority) : '');
    const isTicketOverdue = (ticket: MaintenanceTicket) =>
        Boolean(getTicketDueDate(ticket) && getTicketDueDate(ticket).slice(0, 10) < today && !['resolved', 'closed', 'cancelled'].includes(ticket.status));
    const isResponseOverdue = (ticket: MaintenanceTicket) =>
        Boolean(ticket.slaResponseDueDate && !ticket.firstResponseAt && isActiveTicket(ticket)
            && Date.parse(ticket.slaResponseDueDate) < Date.now());

    const ticketStatusLabel = (status: TicketStatus) => ticketStatusLabels[status] || status;

    const escapeHtml = (value: unknown) => String(value ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#039;');

    const buildTicketPrintHtml = (ticket: MaintenanceTicket, printOnLoad = true) => {
        const customer = customers.find(item => item.id === ticket.customerId);
        const events = getTicketEvents(ticket.id);
        const priorityLabels: Record<TicketPriority, string> = { critical: 'حرجة', high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };
        const statusTone: Record<TicketStatus, string> = {
            open: 'blue', in_progress: 'amber', on_hold: 'purple',
            awaiting_parts: 'purple', awaiting_customer: 'purple',
            resolved: 'green', closed: 'gray', cancelled: 'cancelled',
        };
        const field = (label: string, value?: string, ltr = false) =>
            `<div class="field"><dt>${escapeHtml(label)}</dt><dd dir="${ltr ? 'ltr' : 'auto'}">${escapeHtml(value || 'غير محدد')}</dd></div>`;
        const dateTime = (date: string | Date) => new Date(date).toLocaleString('ar-SA', { calendar: 'gregory', timeZone: 'Asia/Riyadh' });
        const eventRows = events.length
            ? events.map(event => `<li><strong>${escapeHtml(event.description)}</strong><span>${escapeHtml(dateTime(event.createdAt))}</span></li>`).join('')
            : '<li>لا توجد أحداث مسجلة</li>';

        return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تذكرة صيانة ${escapeHtml(ticket.number)}</title>
<style>
    @page { size: A4; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #172b3e; background: #eef2f6; font: 14px/1.65 Arial, Tahoma, sans-serif; }
    .sheet { max-width: 210mm; margin: 0 auto; padding: clamp(14px, 4vw, 34px); background: white; overflow-wrap: anywhere; }
    .masthead { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: 12px; padding: 16px; border-top: 5px solid #1a4263; background: #edf4f9; }
    .brand { font-size: 17px; font-weight: 700; }
    h1 { margin: 4px 0 0; font-size: 26px; line-height: 1.35; }
    .reference { color: #314c64; font-size: 12px; }
    .reference bdi { display: block; font-size: 15px; font-weight: 700; }
    section { margin-top: 16px; }
    h2 { color: #1a4263; font-size: 15px; margin: 0 0 7px; padding-bottom: 4px; border-bottom: 1px solid #a7bfd2; break-after: avoid; }
    .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; border: 1px solid #d5e1eb; gap: 1px; background: #d5e1eb; }
    .field { background: #f8fafc; padding: 7px 10px; }
    dt { font-size: 12px; color: #41596e; }
    dd { margin: 0; font-weight: 700; text-align: right; }
    .prose { margin: 0; white-space: pre-wrap; }
    h3 { font-size: 13px; margin: 7px 0 2px; break-after: avoid; }
    .events { margin: 0; padding: 0; list-style: none; }
    .events li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; align-items: baseline; padding: 6px 0; border-bottom: 1px solid #e2eaf1; }
    .events span, footer { color: #41596e; font-size: 12px; }
    footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; padding-top: 8px; margin-top: 18px; border-top: 2px solid #1a4263; }
    @media screen { .sheet { width: 186mm; padding: 0; } }
    .summary { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .summary span { border: 1px solid #a7bfd2; border-radius: 4px; padding: 2px 7px; font-weight: 700; }
    .summary .blue { color: #1e40af; background: #dbeafe; border-color: #93c5fd; }
    .summary .amber { color: #78350f; background: #fef3c7; border-color: #fcd34d; }
    .summary .purple { color: #5b21b6; background: #ede9fe; border-color: #c4b5fd; }
    .summary .green { color: #14532d; background: #dcfce7; border-color: #86efac; }
    .summary .gray { color: #1f2937; background: #e5e7eb; border-color: #9ca3af; }
    .summary .cancelled { color: #374151; background: #f3f4f6; border: 1px dashed #6b7280; }
    .summary .critical { color: #991b1b; background: #fee2e2; border-color: #fca5a5; }
    @media print {
        body { background: white; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .sheet { padding: 0; }
        .masthead, .field, footer { break-inside: avoid; }
        p { orphans: 3; widows: 3; }
    }
</style>
</head>
<body>
<main class="sheet" id="maintenance-ticket-pdf" data-ticket-reference="${escapeHtml(ticket.number)}">
    <header class="masthead">
        <div><div class="brand">شركة جيلكو للمصاعد</div><h1>تذكرة بلاغ صيانة</h1></div>
        <div class="reference">رقم التذكرة<bdi dir="ltr">${escapeHtml(ticket.number)}</bdi><div class="summary"><span class="${statusTone[ticket.status] || "gray"}">${escapeHtml(ticketStatusLabel(ticket.status))}</span><span class="${ticket.priority === "critical" ? "critical" : ""}">الأولوية: ${escapeHtml(priorityLabels[ticket.priority] || "غير محددة")}</span></div></div>
    </header>
    <section>
        <h2>بيانات العميل والموقع</h2>
        <dl class="fields">
            ${field('اسم العميل', customer?.fullName)}
            ${field('جوال العميل', customer?.phone, true)}
            ${field('موقع المصعد', ticket.elevatorLocation)}
            ${field('رقم المصعد / الأصل', ticket.elevatorNumber || assetById.get(ticket.assetId || ticket.elevatorId || '')?.serialNumber || assetById.get(ticket.assetId || ticket.elevatorId || '')?.name, true)}
        </dl>
    </section>
    <section>
        <h2>متابعة البلاغ</h2>
        <dl class="fields">
            ${field('الحالة', ticketStatusLabel(ticket.status))}
            ${field('الأولوية', priorityLabels[ticket.priority])}
            ${field('الفني المسؤول', getTechName(ticket.technicianId))}
            ${field('تاريخ البلاغ', ticket.reportedDate, true)}
            ${field('الموعد المستهدف للاستجابة', ticket.slaResponseDueDate, true)}
            ${field('الموعد المستهدف للحل', getTicketDueDate(ticket), true)}
        </dl>
    </section>
    <section><h2>وصف البلاغ</h2><p class="prose">${escapeHtml(ticket.description)}</p></section>
    ${ticket.rootCause || ticket.resolution ? `<section>
        <h2>التشخيص والإجراء</h2>
        ${ticket.rootCause ? `<h3>السبب الجذري</h3><p class="prose">${escapeHtml(ticket.rootCause)}</p>` : ''}
        ${ticket.resolution ? `<h3>الحل المنفذ</h3><p class="prose">${escapeHtml(ticket.resolution)}</p>` : ''}
    </section>` : ''}
    <section><h2>سجل حالة التذكرة</h2><ul class="events">${eventRows}</ul></section>
    <footer><span>نظام إدارة الصيانة · جيلكو للمصاعد</span><span>وقت الإصدار: ${escapeHtml(dateTime(new Date()))}</span></footer>
</main>
${printOnLoad ? '<script>window.addEventListener("load", function () { window.print(); });<\/script>' : ''}
</body>
</html>`;
    };

    const handlePrintTicket = (ticket: MaintenanceTicket) => {
        const printWindow = window.open('', '_blank', 'width=900,height=800');
        if (!printWindow) return alert('يرجى السماح بالنوافذ المنبثقة لإتمام الطباعة');
        printWindow.document.write(buildTicketPrintHtml(ticket));
        printWindow.document.close();
    };

    const ticketMessage = (ticket: MaintenanceTicket) => {
        const customer = customers.find(c => c.id === ticket.customerId);
        const priorityLabels: Record<TicketPriority, string> = { critical: 'حرجة', high: 'مرتفعة', medium: 'متوسطة', low: 'منخفضة' };
        const phone = customer?.phone?.trim();
        return [
            `تذكرة عطل ${ticket.number}`,
            `العميل: ${customer?.fullName || 'غير محدد'}`,
            ...(phone ? [`جوال العميل: ${phone}`] : []),
            `الموقع: ${ticket.elevatorLocation}`,
            `الأولوية: ${priorityLabels[ticket.priority] || 'غير محددة'}`,
            `الحالة: ${ticketStatusLabel(ticket.status)}`,
            `الفني: ${getTechName(ticket.technicianId)}`,
            `موعد الحل: ${getTicketDueDate(ticket) || 'غير محدد'}`,
            `الوصف: ${ticket.description}`,
        ].join('\n');
    };

    const handleShareTicket = async (ticket: MaintenanceTicket) => {
        const text = ticketMessage(ticket);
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
        // Stored status stays 'active' after endDate passes; count by the
        // displayed state so expired contracts never read as active.
        const activeContractsCount = contracts.filter(c => contractDisplay(c).key === 'active').length;
        const expiredContractsCount = contracts.filter(c => contractDisplay(c).key === 'expired').length;
        const openTicketsCount = tickets.filter(isActiveTicket).length;
        const resolvedTicketsCount = tickets.filter(t => t.status === 'resolved').length;
        const overdueTicketsCount = tickets.filter(isTicketOverdue).length;
        const today = riyadhDate();
        const dueVisits = visits.filter(v => v.status === 'pending' && v.scheduledDate <= today);
        const upcomingVisits = visits.filter(v => v.status === 'pending' && v.scheduledDate >= today)
            .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate)).slice(0, 5);
        const criticalTickets = tickets.filter(t => isActiveTicket(t) && (t.priority === 'critical' || t.priority === 'high')).slice(0, 5);

        return (
            <div className="space-y-6 animate-fade-in">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
                <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
                    <div>
                        <p className="text-sm font-bold text-gray-500 mb-1">عقود صيانة نشطة</p>
                        <p className="text-3xl font-black text-jilco-900">{activeContractsCount}</p>
                        {expiredContractsCount > 0 && <p role="alert" className="mt-1 text-xs font-black text-red-700">⚠ {expiredContractsCount} عقد منتهٍ يحتاج تجديدًا</p>}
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
                            const contract = contractById.get(visit.contractId);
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

    const renderContracts = () => {
        const query = debouncedSearch.trim().toLowerCase();
        const matchingContracts = contracts.filter(contract => {
            const searchText = [contract.number, getCustomerName(contract.customerId), contract.location, contract.projectName].filter(Boolean).join(' ').toLowerCase();
            return searchText.includes(query) && (contractFilter === 'all' || contractDisplay(contract).key === contractFilter);
        });
        return (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden animate-fade-in">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4 sm:px-5">
                <h2 className="text-lg font-black text-jilco-900">سجل عقود الصيانة</h2>
                <p className="text-sm font-bold text-slate-600" role="status">{matchingContracts.length} من {contracts.length} عقد{contracts.some(c => contractDisplay(c).key === 'expired') ? ` · ⚠ ${contracts.filter(c => contractDisplay(c).key === 'expired').length} منتهٍ` : ''}</p>
            </header>
            <div className="p-4 border-b border-gray-100 flex flex-wrap gap-3 justify-between items-center bg-gray-50">
                <div className="relative w-full sm:w-64">
                    <Search className="absolute right-3 top-2.5 text-gray-400" size={18} />
                    <input title="بحث باسم العميل او رقم العقد" type="text" placeholder="بحث باسم العميل او رقم العقد..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-jilco-500 outline-none" />
                </div>
                {canManageSchedule && <button onClick={() => {
                    setContractAssetPlan({});
                    setRegisterContractAssets(true);
                    const identity = newContractIdentity();
                    const draft: Partial<MaintenanceContract> = { ...identity, startDate: new Date().toISOString().slice(0, 10),
                        endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().slice(0, 10),
                        visitsPerYear: 12, elevatorCount: 1, amount: 0, status: 'active' };
                    setCurrentContract(draft);
                    setContractSnapshot(JSON.stringify(draft));
                    setContractError('');
                    setShowContractCreator(true);
                }} className="bg-jilco-900 text-white px-4 min-h-11 rounded-lg font-bold text-sm hover:bg-jilco-700 flex items-center gap-2"><Plus size={16} /> إضافة عقد صيانة</button>}
            </div>

            <div className="flex flex-wrap items-center gap-3 p-4 border-b">
                <label className="text-sm">الحالة <select className="border rounded p-2" value={contractFilter} onChange={e => setContractFilter(e.target.value)}>
                    <option value="all">كل الحالات</option><option value="active">ساري</option><option value="expired">منتهي</option><option value="future">لم يبدأ</option><option value="cancelled">ملغي</option>
                </select></label>
                {(searchTerm || contractFilter !== 'all') && <button type="button" className="min-h-10 text-sm font-bold text-jilco-700" onClick={() => { setSearchTerm(''); setContractFilter('all'); }}>مسح البحث والتصفية</button>}
            </div>
            <style>{"@media(max-width:639px){.maintenance-contract-table{min-width:0;display:block}.maintenance-contract-table thead{display:none}.maintenance-contract-table tbody{display:grid;gap:12px;padding:12px}.maintenance-contract-table tr{display:block;border:1px solid #e5e7eb;border-radius:12px;padding:8px}.maintenance-contract-table td{display:flex;justify-content:space-between;gap:12px;padding:8px;overflow-wrap:anywhere}.maintenance-contract-table td[data-label=\"الإجراءات\"]{flex-wrap:wrap;justify-content:flex-end}.maintenance-contract-table td button{min-width:40px;min-height:40px}.maintenance-contract-table td[data-label]::before{content:attr(data-label);color:#6b7280;font-size:12px}}"}</style><div className="overflow-x-auto">
            <table className="maintenance-contract-table w-full min-w-[860px] text-sm text-right">
                <thead className="bg-gray-100 text-gray-600">
                    <tr><th className="p-4">رقم العقد</th><th className="p-4">العميل</th><th className="p-4">من - إلى</th><th className="p-4">زيارات سنويًا</th><th className="p-4">القيمة (ر.س)</th><th className="p-4">الحالة</th><th className="p-4 text-center">الإجراءات</th></tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                    {pageSlice(matchingContracts, contractPage).map(contract => (
                        <tr key={contract.id} className={contractDisplay(contract).key === 'expired' ? 'bg-red-50 hover:bg-red-100 transition-colors' : 'hover:bg-gray-50 transition-colors'}>
                            <td data-label="رقم العقد" className="p-4 font-mono font-bold">{contract.number}</td>
                            <td data-label="العميل" className="p-4 font-bold">{getCustomerName(contract.customerId)}</td>
                            <td data-label="المدة" className="p-4 text-xs font-mono">{contract.startDate} / {contract.endDate}</td>
                            <td data-label="زيارات سنويًا" className="p-4 text-center font-bold">{contract.visitsPerYear}</td>
                            <td data-label="القيمة قبل الضريبة" className="p-4 font-black text-green-700">{contract.amount.toLocaleString()}</td>
                            <td data-label="الحالة" className="p-4"><span className={`inline-block px-2.5 py-1 rounded text-xs font-black ${contractDisplay(contract).color}`}>{contractDisplay(contract).key === 'expired' ? `⚠ منتهٍ منذ ${contract.endDate}` : contractDisplay(contract).label}</span></td>
                            <td data-label="الإجراءات" className="p-4 flex gap-2 justify-center">
                                <button onClick={() => { setVisitContractFilter(contract.id); setVisitRange('all'); setVisitStatusFilter('all'); setVisitWorkOrderFilter('all'); navigate('visits'); }} className="p-1.5 text-purple-600 hover:bg-purple-50 rounded" title="جدول الزيارات"><Calendar size={16} /></button>
                                <button onClick={() => handlePrintContract(contract as MaintenanceContract)} className="p-1.5 text-gray-600 hover:bg-gray-50 rounded" title="طباعة العقد"><Printer size={16} /></button>
                                <button type="button" onClick={() => handlePrintContract(contract, true)} className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded" title="مشاركة عقد الصيانة PDF" aria-label="مشاركة عقد الصيانة PDF"><Share2 size={16} /></button>
                                {canManageSchedule && <button onClick={() => { setRegisterContractAssets(false); setContractAssetPlan({}); setCurrentContract(contract); setContractSnapshot(JSON.stringify(contract)); setContractError(''); setShowContractCreator(true); }} className="p-1.5 text-blue-600 hover:bg-blue-50 rounded" title="تعديل"><Edit size={16} /></button>}
                                {canManageSchedule && hasPermission('delete_records') && <button onClick={async () => { if (await confirmAction({ title: 'حذف العقد', message: 'سيُحذف العقد وسيُحفظ تاريخ الزيارات المنجزة.', confirmLabel: 'حذف العقد', danger: true })) { void deleteContract(contract.id).catch(error => window.alert(error instanceof Error ? error.message : 'تعذر حذف العقد')); } }} className="p-1.5 text-red-500 hover:bg-red-50 rounded" title="حذف"><Trash2 size={16} /></button>}
                            </td>
                        </tr>
                    ))}
                    {matchingContracts.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-600">لا توجد عقود مطابقة للبحث</td></tr>}
                </tbody>
            </table>
            </div>
            <ListPager total={matchingContracts.length} page={contractPage} onPage={setContractPage} />
        </div>
        );
    };

    const previewTitle = sharePreview?.type === 'ticket' ? 'تذكرة عطل' : 'عقد الصيانة';
    const previewElementId = `maintenance-${sharePreview?.type}-pdf`;

    const renderTickets = (employee?: string) => (
        <MaintenanceTicketQueue tickets={employee ? tickets.filter(ticket => ticket.technicianId === employee) : tickets}
            initialQueue={employee ? 'all' : 'active'} customer={getCustomerName} technician={getTechName}
            dueDate={getTicketDueDate} overdue={isTicketOverdue} responseOverdue={isResponseOverdue}
            onCreate={hasPermission('manage_maintenance_tickets') && !employee ? () => openNewTicket() : undefined}
            onEdit={hasPermission('manage_maintenance_tickets') ? openExistingTicket : undefined}
            onDispatch={canLinkWork ? ticket => {
                const eligible = contracts.filter(item => item.customerId === ticket.customerId && contractDisplay(item).key === 'active');
                const contract = eligible.find(item => item.id === ticket.contractId) || (eligible.length === 1 ? eligible[0] : undefined);
                visitDraftId.current = '';
                setCurrentVisit({ ticketId: ticket.id, contractId: contract?.id, technicianId: ticket.technicianId, assetId: ticket.assetId || ticket.elevatorId,
                    status: 'pending', workOrderStatus: 'not_started', visitType: 'corrective',
                    scheduledDate: today, priority: ticket.priority });
                setShowVisitCreator(true);
            } : undefined}
            canDispatch={ticket => contracts.some(contract => contractDisplay(contract).key === 'active' && contract.customerId === ticket.customerId)
                && !ticket.visitId && !linkedTicketIds.has(ticket.id)}
            onDelete={hasPermission('delete_records') ? ticket => deleteTicket(ticket.id) : undefined}
            onSharePdf={ticket => {
                const customer = customers.find(item => item.id === ticket.customerId);
                setShareDocumentSource(undefined);
                setSharePreview({ type: 'ticket', message: ticketMessage(ticket), html: buildTicketPrintHtml(ticket, false), number: ticket.number, phone: customer?.phone, name: customer?.fullName });
            }}
            onPrint={handlePrintTicket} onShare={ticket => void handleShareTicket(ticket)} />
    );

    const newVisit = (technicianId?: string, contractId?: string) => {
        setVisitSaveError('');
        visitDraftId.current = '';
        setCurrentVisit({ status: 'pending', workOrderStatus: 'not_started', scheduledDate: today, contractId, technicianId });
        setShowVisitCreator(true);
    };
    const linkedTickets = React.useMemo(() => new Map(tickets.map(ticket => [ticket.id,ticket])), [tickets]);
    const technicianIds = React.useMemo(() => [...new Set<string>(visits.flatMap(v => v.technicianId ? [v.technicianId] : []))]
        .sort((a,b) => getTechName(a).localeCompare(getTechName(b),'ar')), [visits,employeeNames]);
    const matchingVisits = React.useMemo(() => {
        if (activeTab !== 'visits' && activeTab !== 'technicians') return [];
        const query = debouncedSearch.trim().toLowerCase();
        return visits
            .filter(visit => !visitContractFilter || visit.contractId === visitContractFilter)
            .filter(visit => activeTab === 'technicians' || visitTechnicianFilter === 'all' || (visit.technicianId || 'unassigned') === visitTechnicianFilter)
            .filter(visit => visitRange === 'all' || visitPeriod(visit, today) === visitRange)
            .filter(visit => visitStatusFilter === 'all' || visit.status === visitStatusFilter)
            .filter(visit => visitWorkOrderFilter === 'all' || visit.workOrderStatus === visitWorkOrderFilter)
            .filter(visit => {
                const contract = contractById.get(visit.contractId);
                if (!query) return true;
                const ticketNumber = visit.ticketId ? linkedTickets.get(visit.ticketId)?.number : '';
                const haystack = `${contract?.number || ''} ${getCustomerName(contract?.customerId || '')} ${getTechName(visit.technicianId)} ${visit.location || ''} ${assetById.get(visit.assetId || '')?.name || ''} ${visit.notes || ''} ${ticketNumber || ''}`.toLowerCase();
                return !query || haystack.includes(query) || visit.scheduledDate.includes(query);
            })
            .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || (a.startTime || '').localeCompare(b.startTime || ''));
    }, [activeTab, visits, visitContractFilter, visitTechnicianFilter, visitRange, visitStatusFilter,
        visitWorkOrderFilter, debouncedSearch, today, contractById, linkedTickets, assetById, employeeNames, customerNames]);
    const renderVisits = (employee?: string) => {
        const filteredVisits = employee ? matchingVisits.filter(v => v.technicianId === employee) : matchingVisits;
        const statusLabels: Record<VisitStatus, string> = { pending: 'مجدولة', completed: 'مكتملة', missed: 'فائتة', rescheduled: 'مؤجلة', cancelled: 'ملغاة' };
        const statusClasses: Record<VisitStatus, string> = { pending: 'bg-blue-100 text-blue-700', completed: 'bg-green-100 text-green-700', missed: 'bg-red-100 text-red-700', rescheduled: 'bg-amber-100 text-amber-700', cancelled: 'bg-gray-100 text-gray-600' };
        const workOrderLabels: Record<NonNullable<MaintenanceVisit['workOrderStatus']>, string> = { not_started: 'لم يبدأ', in_progress: 'قيد التنفيذ', on_hold: 'معلق', completed: 'مكتمل', cancelled: 'ملغى' };
        return (
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden animate-fade-in">
                <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
                    <h2 className="text-lg font-black text-jilco-900">جدول الزيارات وأوامر العمل</h2>
                    {canManageSchedule && !employee && <button type="button" onClick={() => newVisit(undefined, visitContractFilter || undefined)} className="flex min-h-11 items-center gap-2 rounded-lg bg-jilco-900 px-4 text-sm font-bold text-white hover:bg-jilco-700"><Plus size={16} /> أمر عمل جديد</button>}
                </header>
                <div className="space-y-3 border-b border-slate-100 bg-slate-50 p-4">
                    <div className="flex flex-wrap gap-2" aria-label="الفترة">
                        {([['all', 'كل المواعيد'], ['today', 'اليوم'], ['overdue', 'متأخرة'], ['upcoming', 'قادمة']] as const).map(([value, label]) => (
                            <button key={value} type="button" aria-pressed={visitRange === value} onClick={() => setVisitRange(value)} className={`min-h-10 rounded-lg border px-3 text-sm font-bold ${visitRange === value ? 'border-jilco-900 bg-jilco-900 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-jilco-500'}`}>{label}</button>
                        ))}
                    </div>
                    {visitContractFilter && <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-700">
                        العقد {contracts.find(contract => contract.id === visitContractFilter)?.number || 'المحدد'}
                        <button type="button" onClick={() => setVisitContractFilter('')} className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-jilco-700">عرض كل العقود</button>
                    </p>}
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
                        <div className="relative flex-1 max-w-md"><Search className="absolute right-3 top-2.5 text-gray-400" size={18} /><input title="بحث المواعيد" type="search" placeholder="بحث بالعقد أو العميل أو رقم التذكرة" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pr-10 pl-4 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:ring-2 focus:ring-purple-500" /></div>
                        <select title="تصفية حالة الموعد" value={visitStatusFilter} onChange={e => setVisitStatusFilter(e.target.value as 'all' | VisitStatus)} className="p-2 border border-gray-200 rounded-lg text-sm font-bold"><option value="all">كل الحالات</option><option value="pending">مجدولة</option><option value="completed">مكتملة</option><option value="rescheduled">مؤجلة</option><option value="missed">فائتة</option><option value="cancelled">ملغاة</option></select><select title="تصفية حالة أمر العمل" value={visitWorkOrderFilter} onChange={e => setVisitWorkOrderFilter(e.target.value as typeof visitWorkOrderFilter)} className="p-2 border border-gray-200 rounded-lg text-sm font-bold"><option value="all">كل أوامر العمل</option><option value="not_started">لم يبدأ</option><option value="in_progress">قيد التنفيذ</option><option value="on_hold">معلق</option><option value="completed">مكتمل</option><option value="cancelled">ملغى</option></select>
                        {!employee && <select aria-label="تصفية حسب الفني" value={visitTechnicianFilter} onChange={event => setVisitTechnicianFilter(event.target.value)} className="rounded-lg border border-gray-200 p-2 text-sm font-bold">
                            <option value="all">كل الفنيين</option>
                            <option value="unassigned">بلا فني</option>
                            {technicianIds.map(id => <option key={id} value={id}>{getTechName(id)}</option>)}
                        </select>}
                    </div>
                    <p className="text-xs font-bold text-slate-600" role="status">{filteredVisits.length} موعد</p>
                </div>
                <div className="p-4 grid gap-3">
                    {filteredVisits.slice(0, visitLimit).map(visit => {
                        const contract = contractById.get(visit.contractId);
                        const ticket = visit.ticketId ? linkedTickets.get(visit.ticketId) : undefined;
                        return <div key={visit.id} className="grid grid-cols-1 items-center gap-3 rounded-xl border border-slate-200 p-4 transition-colors hover:border-slate-400 sm:grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr_1fr_auto]">
                            <div><div className="flex items-center gap-2 font-black text-jilco-900"><CalendarDays size={18} className="text-purple-600" />{visit.scheduledDate}{visit.startTime && visit.endTime
                                ? <span dir="ltr" className="text-xs text-gray-500">{visit.startTime} – {visit.endTime}</span>
                                : <span className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">الوقت غير محدد</span>}<span className={`px-2 py-1 rounded-full text-[10px] ${statusClasses[visit.status]}`}>{statusLabels[visit.status]}</span></div><p className="text-xs text-gray-500 mt-2">{contract?.number || 'عقد غير معروف'} · {getCustomerName(contract?.customerId || '')} · {visit.workOrderStatus === 'in_progress' ? 'أمر العمل قيد التنفيذ' : visit.workOrderStatus === 'completed' ? 'أمر العمل مكتمل' : ''}</p>
                                {ticket && (hasPermission('manage_maintenance_tickets')
                                    ? <button type="button" onClick={() => openExistingTicket(ticket)} className="mt-1 min-h-10 text-sm font-bold text-jilco-700 underline">فتح التذكرة <bdi>{ticket.number}</bdi></button>
                                    : <p className="mt-2 text-xs font-semibold text-slate-700">التذكرة <bdi>{ticket.number}</bdi></p>)}
                            </div>
                            <div className="text-sm flex items-center gap-2 text-gray-600"><UserRound size={15} />{getTechName(visit.technicianId)}</div>
                            <div className="text-sm flex items-center gap-2 text-gray-500"><Clock size={15} /><span>{workOrderLabels[visit.workOrderStatus || 'not_started']}<br /><span className="text-[11px]">{visit.completedDate ? `التنفيذ: ${visit.completedDate}` : `المدة: ${visit.plannedDurationMinutes || 60} دقيقة`}</span></span></div>
                            <div className="text-xs text-gray-500">{assetById.get(visit.assetId || '')?.name || visit.location || 'الموقع غير محدد'}</div>
                            {canManageSchedule && <div className="flex flex-wrap gap-1 xl:justify-end">
                                <button type="button" title="تعديل الموعد" onClick={() => { setVisitSaveError(''); setCurrentVisit(visit); setShowVisitCreator(true); }} className="min-h-11 min-w-11 rounded-lg p-2 text-blue-700 hover:bg-blue-50"><Edit size={16} className="mx-auto" /></button>
                                {(['pending', 'rescheduled'] as VisitStatus[]).includes(visit.status) && (
                                    <select aria-label="إجراءات أمر العمل" value="" onChange={event => {
                                        const action = event.target.value;
                                        if (!action) return;
                                        const changes: Partial<MaintenanceVisit> =
                                            action === 'start' ? { workOrderStatus: 'in_progress' } :
                                            action === 'complete' ? { status: 'completed', workOrderStatus: 'completed' } :
                                            action === 'reschedule' ? { status: 'rescheduled', rescheduleReason: undefined } :
                                            { status: 'cancelled', workOrderStatus: 'cancelled' };
                                        setVisitSaveError('');
                                        setCurrentVisit({ ...visit, ...changes });
                                        setShowVisitCreator(true);
                                    }} className="min-h-11 rounded-lg border border-slate-200 px-2 text-xs font-bold">
                                        <option value="">إجراءات أمر العمل</option>
                                        {visit.workOrderStatus !== 'in_progress' && <option value="start">بدء العمل</option>}
                                        <option value="complete" disabled={!!visit.technicianId}>{visit.technicianId ? "الإكمال بعد مراجعة التقرير" : "إكمال الزيارة"}</option>
                                        <option value="reschedule">إعادة الجدولة</option>
                                        <option value="cancel">إلغاء الزيارة</option>
                                    </select>
                                )}
                            </div>}
                        </div>;
                    })}
                    {filteredVisits.length > visitLimit && <button type="button" className="p-3 font-bold text-jilco-900" onClick={() => setVisitLimit(n => n + 40)}>عرض المزيد من المواعيد</button>}
                    {filteredVisits.length === 0 && <div className="py-12 text-center text-gray-400"><Calendar size={34} className="mx-auto mb-3 opacity-40" /><p className="font-bold">لا توجد مواعيد مطابقة</p><p className="text-xs mt-1">أضف موعدًا جديدًا أو غيّر الفلاتر</p></div>}
                </div>
            </div>
        );
    };

    return (
        <>
            <MaintenanceWorkspace current={activeTab} onNavigate={navigate} canViewReports={canViewReports} canViewTechnicians={canViewTechnicians}>
                {activeTab === 'dashboard' && renderDashboard()}
                {activeTab === 'contracts' && renderContracts()}
                {activeTab === 'tickets' && renderTickets()}
                {activeTab === 'technicians' && canViewTechnicians &&
                    <TechnicianManagement employees={employees} technicians={technicians} visits={visits} tickets={tickets}
                        today={today} logo={config?.logo}
                        onVisit={canManageSchedule ? newVisit : undefined}
                        onTicket={hasPermission('manage_maintenance_tickets') ? openNewTicket : undefined}
                        onFilter={() => {
                            setVisitContractFilter(''); setVisitRange('all'); setVisitStatusFilter('all');
                            setVisitWorkOrderFilter('all'); setSearchTerm('');
                        }}
                        history={id => <React.Fragment key={id}>{renderVisits(id)}{renderTickets(id)}</React.Fragment>} />}
                {activeTab === 'visits' && <>
                    {canViewTechnicians &&
                        <FieldReview technicians={technicians} logo={config?.logo} />}
                    {renderVisits()}
                </>}
                {activeTab === 'assets' && <MaintenanceAssetRegister assets={assets} customers={customers}
                    contracts={contracts} tickets={tickets} visits={visits}
                    canManage={canManageSchedule} onSave={saveAsset} selectedAssetId={selectedAssetId}
                    onOpenTicket={hasPermission('manage_maintenance_tickets') ? openExistingTicket : undefined}
                    onOpenVisit={canManageSchedule ? visit => {
                        setVisitSaveError('');
                        setCurrentVisit(visit);
                        setShowVisitCreator(true);
                    } : undefined} />}
                {activeTab === 'reports' && canViewReports && <MaintenanceInsights />}
            </MaintenanceWorkspace>
            {sharePreview && createPortal(
                <dialog open dir="rtl" aria-labelledby="maintenance-share-title"
                    onKeyDown={event => { if (event.key === 'Escape') setSharePreview(null); }}
                    className="fixed inset-0 z-[10000] m-0 flex h-full max-h-none w-full max-w-none items-center justify-center bg-slate-900/60 p-3">
                    <section className="flex h-[90dvh] w-full max-w-4xl flex-col rounded-xl bg-white p-3 shadow-xl">
                        <header className="flex flex-wrap items-center justify-between gap-2 pb-3">
                            <h2 id="maintenance-share-title" className="font-bold">{previewTitle} {sharePreview.number}</h2>
                            {sharePreview.type === 'contract' && shareDocumentSource && <ShareButton sourceDocument={shareDocumentSource} elementId={previewElementId}
                                fileName={`${previewTitle.replace(' ', '_')}_${sharePreview.number}`} documentTitle={`${previewTitle} رقم ${sharePreview.number}`}
                                recipientPhone={sharePreview.phone} recipientName={sharePreview.name} documentType={sharePreview.type} />}
                            <button type="button" autoFocus onClick={() => setSharePreview(null)} className="rounded-lg border px-3 py-2 text-sm">إغلاق</button>
                        </header>
                        {sharePreview.type === 'ticket' && <TicketPdfActions message={sharePreview.message || previewTitle} source={shareDocumentSource} number={sharePreview.number} phone={sharePreview.phone} />}
                        <iframe title={`معاينة ${previewTitle}`} sandbox="allow-same-origin" srcDoc={sharePreview.html}
                            onLoad={event => {
                                const source = event.currentTarget.contentDocument;
                                if (source?.getElementById(previewElementId)) setShareDocumentSource(source);
                            }} className="min-h-0 w-full flex-1 rounded-lg border" />
                    </section>
                </dialog>, document.body)}

            {/* Contract Modal */}
            {showContractCreator && createPortal(
                <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-2 sm:p-4 backdrop-blur-sm">
                    <div ref={contractDialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="maintenance-contract-title" className="bg-white rounded-xl shadow-2xl w-full max-w-4xl h-[94dvh] sm:h-[90dvh] max-h-[94dvh] min-w-0 flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="shrink-0 bg-jilco-900 px-5 py-4 flex justify-between items-center gap-3 text-white">
                            <h2 id="maintenance-contract-title" className="text-lg sm:text-xl font-bold flex items-center gap-2"><FileText /> {contracts.some(contract => contract.id === currentContract.id) ? 'تعديل عقد' : 'إنشاء عقد صيانة جديد'}</h2>
                            <button title="إغلاق" aria-label="إغلاق نافذة العقد" disabled={savingContract} onClick={() => void closeContract()} className="hover:bg-white/10 disabled:opacity-50 p-2 rounded-full"><Plus className="rotate-45" /></button>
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
                            </div></section><style>{".contract-asset-panel{border:1px solid #dbe4ee;border-radius:18px;overflow:hidden;background:#f3f6fa}.contract-asset-title{display:flex;align-items:center;gap:12px;padding:20px 24px;background:#123b55;color:white;font-size:18px;font-weight:700;margin:0}.contract-asset-layout{display:grid;grid-template-columns:1fr 1.5fr;gap:18px;padding:20px}.contract-asset-card{min-width:0;background:white;border:1px solid #dbe4ee;border-radius:14px;padding:20px}.contract-asset-card h4{margin:0 0 18px;color:#123b55;font-size:15px;font-weight:700;display:flex;align-items:center;gap:8px}.contract-asset-fields{display:grid;grid-template-columns:1fr 1fr;gap:18px}.contract-asset-site{display:grid;gap:20px}.contract-asset-panel label{display:flex;flex-direction:column;gap:9px;min-width:0;font-size:13px;font-weight:600;color:#334155}.contract-asset-panel input,.contract-asset-panel select{box-sizing:border-box;width:100%;min-width:0;min-height:48px;border:1px solid #cbd5e1;border-radius:10px;padding:11px 12px;margin:0;background:#f8fafc;color:#0f172a;font-size:14px}.contract-asset-panel input:focus,.contract-asset-panel select:focus{outline:2px solid #7dd3fc;outline-offset:2px;background:white}.contract-asset-machine{grid-column:1/-1}.contract-asset-site textarea{resize:vertical}@media(max-width:639px){.contract-asset-layout{grid-template-columns:1fr;padding:12px;gap:12px}.contract-asset-card{padding:16px}.contract-asset-title{padding:16px;font-size:16px}.contract-asset-fields{gap:14px}}@media(max-width:360px){.contract-asset-fields{grid-template-columns:1fr}}"}</style><section aria-labelledby="contract-elevator-heading" className="contract-asset-panel"><h3 id="contract-elevator-heading" className="contract-asset-title"><Factory size={22} /> بيانات المصعد والموقع</h3><div className="contract-asset-layout"><div className="contract-asset-card"><h4><MapPin size={18} /> موقع الخدمة</h4><div className="contract-asset-site"><label htmlFor="contract-projectName" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">المشروع / المبنى<input id="contract-projectName" placeholder="اسم المشروع أو المبنى" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.projectName || ''} onChange={event => setCurrentContract({ ...currentContract, projectName: event.target.value })} /></label><label htmlFor="contract-location" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عنوان موقع الصيانة<input id="contract-location" placeholder="الحي، الشارع، رقم المبنى" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.location || ''} onChange={event => setCurrentContract({ ...currentContract, location: event.target.value })} /></label></div></div><div className="contract-asset-card"><h4><Wrench size={18} /> مواصفات المصعد</h4><div className="contract-asset-fields"><label htmlFor="contract-elevatorType" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">نوع المصعد<select id="contract-elevatorType" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.elevatorType || ''} onChange={event => setCurrentContract({ ...currentContract, elevatorType: event.target.value })}><option value="">اختر نوع المصعد</option>{Array.from(new Set([...["مصعد ركاب (Passenger)","مصعد بضائع (Goods)","مصعد مستشفى (Hospital)","مصعد بانورامي (Panoramic)","مصعد منزلي (Home)","مصعد طعام (Dumbwaiter)"], currentContract.elevatorType])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><label htmlFor="contract-elevatorCount" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عدد المصاعد<input id="contract-elevatorCount" type="number" min={1} step={1} value={currentContract.elevatorCount ?? 1} onChange={event => setCurrentContract({ ...currentContract, elevatorCount: Number(event.target.value) })} className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" /></label><label htmlFor="contract-capacity" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">الحمولة<select id="contract-capacity" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.capacity || ''} onChange={event => setCurrentContract({ ...currentContract, capacity: event.target.value })}><option value="">اختر الحمولة</option>{Array.from(new Set([...["100 كجم","250 كجم","320 كجم","450 كجم","630 كجم","800 كجم","1000 كجم","1275 كجم","1600 كجم","2000 كجم","2500 كجم","3000 كجم"], currentContract.capacity])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><label htmlFor="contract-stops" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">عدد الوقفات<select id="contract-stops" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.stops || ''} onChange={event => setCurrentContract({ ...currentContract, stops: event.target.value })}><option value="">اختر عدد الوقفات</option>{Array.from(new Set([...["2 وقفات","3 وقفات","4 وقفات","5 وقفات","6 وقفات","7 وقفات","8 وقفات","9 وقفات","10 وقفات","11 وقفات","12 وقفات","13 وقفات","14 وقفات","15 وقفات","16 وقفات","17 وقفات","18 وقفات","19 وقفات","20 وقفات","21 وقفات","22 وقفات","23 وقفات","24 وقفات","25 وقفات","26 وقفات","27 وقفات","28 وقفات","29 وقفات","30 وقفات","31 وقفات","32 وقفات","33 وقفات","34 وقفات","35 وقفات","36 وقفات","37 وقفات","38 وقفات","39 وقفات","40 وقفات","41 وقفات","42 وقفات","43 وقفات","44 وقفات","45 وقفات","46 وقفات","47 وقفات","48 وقفات","49 وقفات","50 وقفات","51 وقفات"], currentContract.stops])).filter(Boolean).map(option => <option key={option} value={option}>{option}</option>)}</select></label><div className="contract-asset-machine"><label htmlFor="contract-machineNumber" className="flex min-w-0 flex-col gap-2 text-sm font-semibold text-slate-700">رقم الماكينة<input id="contract-machineNumber" placeholder="رقم الماكينة أو الرقم التسلسلي" className="w-full min-w-0 min-h-12 px-3 py-3 border border-slate-300 rounded-xl text-sm font-normal text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-jilco-200 focus:border-jilco-500" value={currentContract.machineNumber || ''} onChange={event => setCurrentContract({ ...currentContract, machineNumber: event.target.value })} /></label></div></div></div></div></section>
                            {currentContract.customerId && <section className="rounded-xl border border-slate-200 bg-white p-4">
                                <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={registerContractAssets} onChange={event => setRegisterContractAssets(event.target.checked)} /> إضافة مصاعد العقد إلى السجل</label>
                                {registerContractAssets && Number.isSafeInteger(currentContract.elevatorCount ?? 1) &&
                                    Array.from({ length: Math.min(currentContract.elevatorCount ?? 1, 200) }, (_, index) => (
                                        <div key={index} className="mt-3 grid gap-2 sm:grid-cols-2">
                                            <label className="text-sm">المصعد {index + 1}<select className="block w-full rounded-lg border p-2" value={contractAssetPlan[index]?.existingId || ''} onChange={event => setContractAssetPlan(previous => ({ ...previous, [index]: { ...previous[index], existingId: event.target.value } }))}>
                                                <option value="">إضافة مصعد جديد</option>
                                                {assets.filter(asset => asset.customerId === currentContract.customerId && (!asset.contractId || asset.contractId === currentContract.id)).map(asset => <option key={asset.id} value={asset.id}>{asset.name} · {asset.location}</option>)}
                                            </select></label>
                                            {!contractAssetPlan[index]?.existingId && <label className="text-sm">اسم المصعد<input className="block w-full rounded-lg border p-2" placeholder={`مصعد ${index + 1}`} value={contractAssetPlan[index]?.name || ''} onChange={event => setContractAssetPlan(previous => ({ ...previous, [index]: { ...previous[index], name: event.target.value } }))} /></label>}
                                        </div>
                                    ))}
                            </section>}
                            <section aria-labelledby="contract-schedule-heading" className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 space-y-4"><h3 id="contract-schedule-heading" className="font-bold text-sm text-jilco-900">المدة والزيارات والقيمة</h3>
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
                            <button disabled={savingContract} onClick={() => void closeContract()} className="px-6 py-3 border border-gray-300 rounded-xl font-bold text-sm hover:bg-gray-50 disabled:opacity-50">إلغاء</button>
                            <button disabled={savingContract} onClick={handleSaveContract} className="w-full sm:w-auto sm:min-w-48 px-6 bg-jilco-600 hover:bg-jilco-700 disabled:opacity-50 disabled:cursor-wait text-white font-bold py-3.5 rounded-xl shadow-lg transition-all active:scale-95">{savingContract ? 'جارٍ حفظ العقد...' : 'حفظ بيانات العقد'}</button>
                        </div>
                    </div>
                </div>
            , document.body)}

            {/* Ticket Modal */}
            {showTicketCreator && createPortal(
                <div className="fixed inset-0 bg-black/60 z-[10000] flex items-stretch justify-center sm:items-center sm:p-4 backdrop-blur-sm">
                    <div dir="rtl" role="dialog" aria-busy={savingTicket} aria-modal="true" aria-labelledby="maintenance-ticket-title" onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Escape') { event.preventDefault(); if (!savingTicket) setShowTicketCreator(false); }
                            if (event.key !== 'Tab') return;
                            const fields = (Array.from(event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')) as HTMLElement[]).filter(field => field.getClientRects().length);
                            const first = fields[0], last = fields[fields.length - 1];
                            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                        }} className="grid h-dvh min-w-0 w-full max-w-4xl grid-rows-[auto_minmax(0,1fr)_auto_auto] overflow-hidden bg-slate-50 shadow-2xl sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl">
                        <div className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 flex justify-between items-center gap-3 text-jilco-900 sm:px-6">
                            <h2 id="maintenance-ticket-title" className="text-base sm:text-xl font-black flex items-center gap-2"><AlertTriangle size={20} className="shrink-0 text-amber-700" /> {currentTicket.id ? 'تعديل التذكرة' : 'إنشاء تذكرة صيانة/عطل'}</h2>
                            <button autoFocus title="إغلاق" disabled={savingTicket} onClick={() => setShowTicketCreator(false)} className="min-h-11 min-w-11 grid place-items-center rounded-lg hover:bg-slate-100"><Plus className="rotate-45" /></button>
                        </div>
                        <div className="min-h-0 overflow-y-auto overscroll-contain">
                        <fieldset disabled={savingTicket} className="min-w-0 space-y-4 p-3 sm:p-6">
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">بيانات البلاغ</h3>
                                {currentTicket.id && <label className="block text-sm font-bold text-slate-800">حالة التذكرة
                                    <select value={currentTicket.status || 'open'} onChange={event => setCurrentTicket({ ...currentTicket, status: event.target.value as TicketStatus })}
                                        disabled={tickets.find(ticket => ticket.id === currentTicket.id)?.status === 'closed' && !hasPermission('close_maintenance_tickets')}
                                        className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-3">
                                        {Object.entries(ticketStatusLabels).map(([key, value]) => (
                                            <option key={key} value={key} disabled={key === 'closed' && currentTicket.status !== 'closed' &&
                                                (!hasPermission('close_maintenance_tickets') || tickets.find(ticket => ticket.id === currentTicket.id)?.status !== 'resolved')}>{value}</option>
                                        ))}
                                    </select>
                                </label>}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label htmlFor="maintenance-work-field-1" className="block text-xs font-bold text-gray-700 mb-1">العميل المُبلغ</label><select id="maintenance-work-field-1" title="العميل المُبلغ" value={currentTicket.customerId || ''} onChange={(e) => setCurrentTicket({ ...currentTicket, customerId: e.target.value, contractId: undefined, assetId: undefined, elevatorId: undefined, visitId: undefined, elevatorLocation: '', elevatorNumber: undefined })} className="w-full p-3 border border-gray-200 rounded-xl font-bold text-sm outline-none focus:border-red-500">
                                            <option value="">-- اختر العميل --</option>
                                            {customers.map(c => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                                        </select>
                                    </div>
                                    <div><label htmlFor="maintenance-work-field-2" className="block text-xs font-bold text-gray-700 mb-1">رقم التذكرة</label><input id="maintenance-work-field-2" title="رقم التذكرة" placeholder="رقم التذكرة" type="text" value={currentTicket.number} readOnly className="w-full p-3 border bg-gray-50 rounded-xl font-mono text-sm text-gray-500" /></div>
                                </div>

                            </section>
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">الموقع والمصعد</h3>
                                <div>
                                    <label htmlFor="maintenance-work-field-3" className="block text-xs font-bold text-gray-700 mb-1">موقع المصعد / الوحدة</label><input id="maintenance-work-field-3" title="موقع المصعد / الوحدة" type="text" value={currentTicket.elevatorLocation || ''} onChange={e => setCurrentTicket({ ...currentTicket, elevatorLocation: e.target.value })} placeholder="مثال: فلة رقم 4، حي الياسمين، الرياض" className="w-full p-3 border rounded-xl text-sm font-bold" />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                                    <div><label htmlFor="maintenance-work-field-4" className="block text-xs font-bold text-gray-700 mb-1">رقم المصعد / الأصل</label><input id="maintenance-work-field-4" title="رقم المصعد أو الأصل" type="text" value={currentTicket.elevatorNumber || ''} onChange={e => setCurrentTicket({ ...currentTicket, elevatorNumber: e.target.value })} placeholder="مثال: E-04" className="w-full p-3 border rounded-xl text-sm font-bold" /></div>
                                    <AssetSelect id="maintenance-work-field-5" value={currentTicket.assetId || currentTicket.elevatorId}
                                        assets={assets.filter(asset => asset.customerId === currentTicket.customerId && (asset.status === 'active' || asset.id === currentTicket.assetId))}
                                        onChange={id => {
                                            const asset = assets.find(item => item.id === id);
                                            setCurrentTicket({ ...currentTicket, assetId: id || undefined, elevatorId: id || undefined,
                                                contractId: asset?.contractId, elevatorNumber: asset?.serialNumber, elevatorLocation: asset?.location || currentTicket.elevatorLocation });
                                        }} />
                                    {canManageSchedule && currentTicket.customerId && !currentTicket.assetId && !currentTicket.elevatorId &&
                                        currentTicket.assetType !== 'other' && currentTicket.assetType !== 'escalator' && (
                                        <div className="rounded-lg border border-slate-200 p-3">
                                            <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={ticketAssetName !== null} onChange={event => setTicketAssetName(event.target.checked ? '' : null)} /> إضافة مصعد وربطه بالطلب</label>
                                            {ticketAssetName !== null && <label className="mt-2 block text-sm">اسم المصعد<input className="block w-full rounded-lg border p-2" value={ticketAssetName} placeholder={currentTicket.elevatorNumber || 'مصعد'} onChange={event => setTicketAssetName(event.target.value)} /></label>}
                                        </div>
                                    )}
                                    <div><label htmlFor="maintenance-work-field-6" className="block text-xs font-bold text-gray-700 mb-1">نوع الأصل</label><select id="maintenance-work-field-6" title="نوع الأصل" value={currentTicket.assetType || 'elevator'} onChange={e => setCurrentTicket({ ...currentTicket, assetType: e.target.value as any })} className="w-full p-3 border rounded-xl font-bold text-sm"><option value="elevator">مصعد</option><option value="escalator">سلم متحرك</option><option value="other">أصل آخر</option></select></div>
                                </div>

                            </section>
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">تصنيف البلاغ ووصفه</h3>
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
                            <label className="flex items-center gap-2 text-sm font-bold">
                                <input type="checkbox" checked={!!currentTicket.technicianContactAllowed}
                                  onChange={e => setCurrentTicket({...currentTicket, technicianContactAllowed:e.target.checked})} />
                                السماح للفني المسند إليه بالاطلاع على هاتف العميل أثناء العمل
                            </label>
                            <label className="block text-sm font-bold">تعليمات المهندس للفني
                              <textarea className="w-full p-3 border rounded-xl" maxLength={2000} value={currentTicket.engineerInstructions || ''}
                                onChange={e => setCurrentTicket({...currentTicket, engineerInstructions:e.target.value})} />
                            </label>
                                    <label htmlFor="maintenance-work-field-9" className="block text-xs font-bold text-gray-700 mb-1">وصف العطل أو الطلب</label><textarea id="maintenance-work-field-9" title="وصف العطل أو الطلب" value={currentTicket.description || ''} onChange={e => setCurrentTicket({ ...currentTicket, description: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none font-bold" placeholder="اشرح المشكلة..."></textarea>
                                </div>

                            </section>
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">مواعيد الاستجابة والحل</h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div><label htmlFor="maintenance-work-field-10" className="block text-xs font-bold text-gray-700 mb-1">موعد استجابة SLA</label><input id="maintenance-work-field-10" title="موعد استجابة SLA" type="datetime-local" value={(currentTicket.slaResponseDueDate || '').slice(0, 16)} onChange={e => setCurrentTicket({ ...currentTicket, slaResponseDueDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                                    <div><label htmlFor="maintenance-work-field-11" className="block text-xs font-bold text-gray-700 mb-1">موعد حل SLA</label><input id="maintenance-work-field-11" title="موعد حل SLA" type="date" value={(currentTicket.slaResolutionDueDate || currentTicket.slaDueDate || '').slice(0, 10)} onChange={e => setCurrentTicket({ ...currentTicket, slaResolutionDueDate: e.target.value, slaDueDate: e.target.value })} className="w-full p-3 border rounded-xl text-sm" /></div>
                                </div>

                            </section>
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">معالجة البلاغ</h3>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div><label htmlFor="maintenance-work-field-12" className="block text-xs font-bold text-gray-700 mb-1">السبب الجذري</label><textarea id="maintenance-work-field-12" title="السبب الجذري" value={currentTicket.rootCause || ''} onChange={e => setCurrentTicket({ ...currentTicket, rootCause: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none" placeholder="تحليل سبب العطل..." /></div>
                                    <div><label htmlFor="maintenance-work-field-13" className="block text-xs font-bold text-gray-700 mb-1">الإجراء / الحل المنفذ</label><textarea id="maintenance-work-field-13" title="الإجراء والحل المنفذ" value={currentTicket.resolution || ''} onChange={e => setCurrentTicket({ ...currentTicket, resolution: e.target.value })} className="w-full p-3 border rounded-xl text-sm h-20 resize-none" placeholder="ما تم تنفيذه لإغلاق العطل..." /></div>
                                </div>

                                {currentTicket.id && <div className="rounded-xl border border-gray-200 bg-gray-50 p-3"><p className="text-xs font-black text-gray-700 mb-2">سجل أحداث التذكرة</p><div className="space-y-2 max-h-28 overflow-y-auto">{getTicketEvents(currentTicket.id).map(event => <div key={event.id} className="text-[11px] text-gray-600 flex justify-between gap-3"><span>{event.description}</span><span className="text-gray-400 whitespace-nowrap">{new Date(event.createdAt).toLocaleString('ar-SA')}</span></div>)}{getTicketEvents(currentTicket.id).length === 0 && <span className="text-[11px] text-gray-400">لا توجد أحداث مسجلة بعد</span>}</div></div>}

                            </section>
                            <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"><h3 className="border-b border-slate-100 pb-3 text-sm font-black text-jilco-900">إسناد العمل والزيارة</h3>
                                <div>
                                    <label htmlFor="maintenance-work-field-14" className="block text-xs font-bold text-gray-700 mb-1">إسناد إلى فني بحساب نشط</label>{currentTicket.visitId ? <span>يُعدّل الإسناد من أمر العمل المرتبط</span> : staffNotice}<select disabled={!!currentTicket.visitId} id="maintenance-work-field-14" title="إسناد إلى فني معدات" value={currentTicket.technicianId || ''} onChange={e => setCurrentTicket({ ...currentTicket, technicianId: e.target.value })} className="w-full p-3 border rounded-xl font-bold text-sm bg-blue-50">
                                        <option value="">-- قيد الانتظار (لم يتم التعيين) --</option>
                                        {currentTicket.technicianId && !eligible.some(technician => technician.id === currentTicket.technicianId) &&
                                            <option value={currentTicket.technicianId}>{getTechName(currentTicket.technicianId)} (تعيين سابق)</option>}
                                        {eligible.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                    </select>
                                </div>

                                <div>
                                    <label htmlFor="maintenance-work-field-15" className="block text-xs font-bold text-gray-700 mb-1">ربط بموعد / أمر عمل</label><select disabled={!canLinkWork} id="maintenance-work-field-15" title="ربط التذكرة بموعد" value={currentTicket.visitId || ''} onChange={e => {
                                        const visit = visits.find(v => v.id === e.target.value);
                                        const lift = assetById.get(visit?.assetId || '');
                                        setCurrentTicket(visit ? { ...currentTicket, visitId: visit.id,
                                            assetId: visit.assetId, elevatorId: visit.assetId, contractId: visit.contractId,
                                            technicianId: visit.technicianId, elevatorNumber: lift?.serialNumber,
                                            elevatorLocation: visit.location || lift?.location || currentTicket.elevatorLocation
                                        } : { ...currentTicket, visitId: undefined });
                                        if (visit) setTicketAssetName(null);
                                    }} className="w-full p-3 border rounded-xl font-bold text-sm bg-purple-50">
                                        <option value="" disabled={!!tickets.find(ticket => ticket.id === currentTicket.id)?.visitId}>-- بدون موعد مرتبط --</option>
                                        {visits.filter(visit => visit.id === currentTicket.visitId || (
                                            !tickets.find(ticket => ticket.id === currentTicket.id)?.visitId &&
                                            !visit.ticketId && !['completed', 'cancelled'].includes(visit.status) &&
                                            (!currentTicket.technicianId || currentTicket.technicianId === visit.technicianId) &&
                                            contractById.get(visit.contractId)?.customerId === currentTicket.customerId &&
                                            (!currentTicket.assetId || currentTicket.assetId === visit.assetId) &&
                                            (!currentTicket.contractId || currentTicket.contractId === visit.contractId)
                                        )).map(v => <option key={v.id} value={v.id}>{v.scheduledDate}{v.startTime ? ` ${v.startTime}-${v.endTime || ''}` : ''} · {getCustomerName(contractById.get(v.contractId)?.customerId || '')}</option>)}
                                    </select>
                                </div>

                            </section>
                        {linkedVisitResult && <section className="rounded-xl border border-slate-200 bg-white p-4">
                                <h3 className="font-bold text-slate-800">نتيجة الزيارة المرتبطة</h3>
                                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{linkedVisitResult}</p>
                            </section>}
                        </fieldset>
                        </div>
                        <div>{ticketError && <p role="alert" className="shrink-0 border-t border-red-200 bg-red-50 px-4 py-3 text-sm font-bold text-red-900">{ticketError}</p>}</div>
                        <div className="shrink-0 flex items-center justify-end gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t bg-white sm:px-6"><button type="button" disabled={savingTicket} onClick={() => setShowTicketCreator(false)} className="px-5 py-3 rounded-xl border font-bold text-sm">إلغاء</button><button type="button" disabled={savingTicket} onClick={handleSaveTicket} className="bg-jilco-900 hover:bg-jilco-800 text-white font-bold px-6 py-3 rounded-xl disabled:opacity-60">{savingTicket ? 'جارٍ الحفظ…' : 'حفظ التذكرة'}</button></div>
                    </div>
                </div>, document.body
            )}

            {/* Appointment Modal */}
            {showVisitCreator && (
                <div className="fixed inset-0 bg-black/60 z-50 flex items-start sm:items-center justify-center overflow-y-auto p-2 sm:p-4 backdrop-blur-sm">
                    <div role="dialog" aria-modal="true" aria-labelledby="maintenance-visit-title" onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                            if (event.key === 'Escape') { event.preventDefault(); setShowVisitCreator(false); }
                            if (event.key !== 'Tab') return;
                            const fields = (Array.from(event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')) as HTMLElement[]).filter(field => field.getClientRects().length);
                            const first = fields[0], last = fields[fields.length - 1];
                            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                            if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
                        }} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl my-2 sm:my-0 max-h-[calc(100dvh-1rem)] sm:max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95">
                        <div className="bg-purple-700 p-4 flex justify-between items-center text-white"><h2 id="maintenance-visit-title" className="text-lg font-bold flex items-center gap-2"><CalendarDays size={20} /> {currentVisit.id ? 'تعديل موعد الصيانة' : 'إضافة موعد صيانة'}</h2><button autoFocus title="إغلاق" onClick={() => setShowVisitCreator(false)} className="hover:bg-white/10 p-2 rounded-full"><Plus className="rotate-45" /></button></div>
                        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto overscroll-contain min-h-0 flex-1">
                            <div><label htmlFor="maintenance-work-field-16" className="block text-xs font-bold text-gray-700 mb-1">عقد الصيانة</label><select id="maintenance-work-field-16" title="عقد الصيانة" value={currentVisit.contractId || ''} onChange={e => setCurrentVisit({ ...currentVisit, contractId: e.target.value, assetId: visitTicket?.assetId || visitTicket?.elevatorId })} className="w-full p-3 border rounded-xl font-bold text-sm"><option value="">-- اختر العقد --</option>{visitContracts.map(c => <option key={c.id} value={c.id}>{c.number} — {getCustomerName(c.customerId)}</option>)}</select></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-17" className="block text-xs font-bold text-gray-700 mb-1">تاريخ الموعد</label><input id="maintenance-work-field-17" title="تاريخ الموعد" type="date" value={currentVisit.scheduledDate || ''} onChange={e => setCurrentVisit({ ...currentVisit, scheduledDate: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div><div><label htmlFor="maintenance-work-field-18" className="block text-xs font-bold text-gray-700 mb-1">الحالة</label><select id="maintenance-work-field-18" title="حالة الموعد" value={currentVisit.status || 'pending'} onChange={e => setCurrentVisit({ ...currentVisit, status: e.target.value as VisitStatus })} className="w-full p-3 border rounded-xl font-bold"><option value="pending">مجدولة</option><option value="rescheduled">مؤجلة</option><option value="completed">مكتملة</option><option value="missed">فائتة</option><option value="cancelled">ملغاة</option></select></div></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-19" className="block text-xs font-bold text-gray-700 mb-1">نوع الزيارة</label><select id="maintenance-work-field-19" title="نوع الزيارة" value={currentVisit.visitType || 'preventive'} onChange={e => setCurrentVisit({ ...currentVisit, visitType: e.target.value as MaintenanceVisit['visitType'] })} className="w-full p-3 border rounded-xl font-bold"><option value="preventive">وقائية دورية</option><option value="corrective">تصحيحية / عطل</option><option value="inspection">فحص</option><option value="emergency">طارئة</option></select></div><div><label htmlFor="maintenance-work-field-20" className="block text-xs font-bold text-gray-700 mb-1">المدة المخططة (دقيقة)</label><input id="maintenance-work-field-20" title="المدة المخططة" type="number" min="15" step="15" value={currentVisit.plannedDurationMinutes || 60} onChange={e => setCurrentVisit({ ...currentVisit, plannedDurationMinutes: Number(e.target.value) || 60 })} className="w-full p-3 border rounded-xl font-bold" /></div></div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><div><label htmlFor="maintenance-work-field-21" className="block text-xs font-bold text-gray-700 mb-1">وقت البداية</label><input id="maintenance-work-field-21" title="وقت بداية الموعد" type="time" value={currentVisit.startTime || ''} onChange={e => setCurrentVisit({ ...currentVisit, startTime: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div><div><label htmlFor="maintenance-work-field-22" className="block text-xs font-bold text-gray-700 mb-1">وقت النهاية</label><input id="maintenance-work-field-22" title="وقت نهاية الموعد" type="time" value={currentVisit.endTime || ''} onChange={e => setCurrentVisit({ ...currentVisit, endTime: e.target.value })} className="w-full p-3 border rounded-xl font-bold" /></div></div>
                            <div><label htmlFor="maintenance-work-field-23" className="block text-xs font-bold text-gray-700 mb-1">الفني المسؤول</label>{staffNotice}<select id="maintenance-work-field-23" title="الفني المسؤول" value={currentVisit.technicianId || ''} onChange={e => setCurrentVisit({ ...currentVisit, technicianId: e.target.value })} className="w-full p-3 border rounded-xl font-bold"><option value="">-- لم يتم التعيين --</option>{currentVisit.technicianId && !staff?.has(currentVisit.technicianId) && <option disabled value={currentVisit.technicianId}>{getTechName(currentVisit.technicianId)} (تعيين سابق)</option>}{eligible.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                            <div><label htmlFor="maintenance-work-field-24" className="block text-xs font-bold text-gray-700 mb-1">ربط بتذكرة عطل</label><select disabled={!canLinkWork} id="maintenance-work-field-24" title="ربط الموعد بتذكرة" value={currentVisit.ticketId || ''} onChange={e => {
                                const ticket = tickets.find(t => t.id === e.target.value);
                                setCurrentVisit(ticket ? { ...currentVisit, ticketId: ticket.id, visitType: 'corrective',
                                    contractId: ticket.contractId || currentVisit.contractId,
                                    assetId: ticket.assetId || ticket.elevatorId,
                                    technicianId: currentVisit.technicianId || ticket.technicianId,
                                    location: ticket.elevatorLocation || currentVisit.location,
                                } : { ...currentVisit, ticketId: undefined });
                            }} className="w-full p-3 border rounded-xl font-bold bg-red-50"><option value="">-- بدون تذكرة --</option>{visitTickets.map(t => <option key={t.id} value={t.id}>{t.number} · {getCustomerName(t.customerId)}</option>)}</select></div>
                            <label className="block text-sm font-bold text-slate-700">حالة أمر العمل
                                <select disabled={currentVisit.status === 'completed' || currentVisit.status === 'cancelled'}
                                    value={currentVisit.status === 'completed' || currentVisit.status === 'cancelled' ? currentVisit.status : currentVisit.workOrderStatus === 'in_progress' || currentVisit.workOrderStatus === 'on_hold' ? currentVisit.workOrderStatus : 'not_started'}
                                    onChange={event => setCurrentVisit({ ...currentVisit, workOrderStatus: event.target.value as MaintenanceVisit['workOrderStatus'] })}
                                    className="mt-1 block w-full rounded-xl border p-3 disabled:bg-slate-100">
                                    {currentVisit.status === 'completed' ? <option value="completed">مكتمل</option>
                                        : currentVisit.status === 'cancelled' ? <option value="cancelled">ملغى</option>
                                            : <><option value="not_started">لم يبدأ</option><option value="in_progress">قيد التنفيذ</option><option value="on_hold">معلق</option></>}
                                </select>
                            </label>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4"><AssetSelect id="maintenance-work-field-26" value={currentVisit.assetId} assets={assets.filter(asset => asset.customerId === visitContract?.customerId && (!asset.contractId || asset.contractId === currentVisit.contractId) && (asset.status === 'active' || asset.id === currentVisit.assetId))} onChange={id => setCurrentVisit({ ...currentVisit, assetId: id || undefined, location: assets.find(asset => asset.id === id)?.location || currentVisit.location })} /><div><label htmlFor="maintenance-work-field-27" className="block text-xs font-bold text-gray-700 mb-1">موقع التنفيذ</label><input id="maintenance-work-field-27" title="موقع التنفيذ" value={currentVisit.location || ''} onChange={e => setCurrentVisit({ ...currentVisit, location: e.target.value })} className="w-full p-3 border rounded-xl text-sm" placeholder="المبنى / الموقع" /></div></div>
                            <label className="flex items-center gap-2 text-sm font-bold">
                                <input type="checkbox" checked={!!currentVisit.technicianContactAllowed}
                                  onChange={e => setCurrentVisit({...currentVisit, technicianContactAllowed:e.target.checked})} />
                                السماح للفني المسند إليه بالاطلاع على هاتف العميل أثناء العمل
                            </label>
                            <div><label htmlFor="maintenance-work-field-28" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات أمر العمل</label><textarea id="maintenance-work-field-28" title="ملاحظات أمر العمل" value={currentVisit.workOrderNotes || ''} onChange={e => setCurrentVisit({ ...currentVisit, workOrderNotes: e.target.value })} className="w-full p-3 border rounded-xl text-sm resize-none" rows={2} placeholder="المهام المطلوبة من الفني..." /></div>
                            <div><label htmlFor="maintenance-work-field-29" className="block text-xs font-bold text-gray-700 mb-1">ملاحظات الموعد</label><textarea id="maintenance-work-field-29" title="ملاحظات الموعد" value={currentVisit.notes || ''} onChange={e => setCurrentVisit({ ...currentVisit, notes: e.target.value })} className="w-full p-3 border rounded-xl text-sm resize-none" rows={3} placeholder="تفاصيل الزيارة أو متطلبات العميل..." /></div>
                            {currentVisit.status === 'completed' && <label className="block text-sm font-bold text-slate-700">نتيجة الزيارة
                                <textarea value={currentVisit.workOrderResult || ''} onChange={event => setCurrentVisit({ ...currentVisit, workOrderResult: event.target.value })}
                                    className="mt-1 block w-full rounded-xl border p-3 text-sm" rows={3} placeholder="صف ما تم تنفيذه ونتيجة الفحص…" />
                            </label>}
                            {currentVisit.status === 'rescheduled' && <div><label htmlFor="maintenance-work-field-30" className="block text-xs font-bold text-gray-700 mb-1">سبب التأجيل</label><input id="maintenance-work-field-30" title="سبب التأجيل" value={currentVisit.rescheduleReason || ''} onChange={e => setCurrentVisit({ ...currentVisit, rescheduleReason: e.target.value })} className="w-full p-3 border rounded-xl text-sm" placeholder="سبب تأجيل الزيارة" /></div>}
                            {currentVisit.status === 'completed' && <label className="block text-sm font-bold text-slate-700">تاريخ التنفيذ الفعلي<input type="date" max={today} value={currentVisit.completedDate || today} onChange={e => setCurrentVisit({ ...currentVisit, completedDate: e.target.value })} className="mt-1 block w-full rounded-xl border p-3" /></label>}
                        </div>
                        {visitSaveError && <p role="alert" className="border-t border-rose-100 bg-rose-50 px-4 py-3 text-sm font-bold text-rose-800">{visitSaveError}</p>}
                        <div className="flex shrink-0 flex-col-reverse justify-end gap-3 border-t bg-white p-4 sm:flex-row">
                            <button type="button" disabled={savingVisit} onClick={() => setShowVisitCreator(false)} className="rounded-xl border px-5 py-3 text-sm font-bold disabled:opacity-50">إلغاء</button>
                            <button type="button" disabled={savingVisit} onClick={handleSaveVisit} className="rounded-xl bg-jilco-900 px-6 py-3 font-bold text-white hover:bg-jilco-700 disabled:opacity-50">{savingVisit ? 'جارٍ الحفظ…' : 'حفظ أمر العمل'}</button>
                        </div>
                    </div>
                </div>
            )}

        </>
    );
};

