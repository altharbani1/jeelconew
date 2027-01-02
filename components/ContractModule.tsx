import React, { useEffect, useMemo, useRef, useState } from 'react';
import { printDocument } from '../lib/pdfShareService';
import {
  ArrowRight, CheckCircle2, Download, Eye, FileSignature, Import, Pencil,
  Plus, Printer, Save, Search, Trash2, X,
} from 'lucide-react';
import { CompanyConfig, ContractAmendment, ContractData, ContractStatus, FinancialClaim, SpecsDatabase, TechnicalSpecs } from '../types';
import { useData } from '../contexts/DataContext.tsx';
import { useSales } from '../contexts/SalesContext.tsx';
import { useProject } from '../contexts/ProjectContext.tsx';
import {
  voucherBtnClass, voucherBtnNavyClass, voucherBtnPrimaryClass, voucherFontStyle,
  voucherIconBtnClass, voucherInputClass, voucherLabelClass, voucherSectionClass,
  voucherSectionTitleClass, voucherTdClass, voucherThClass,
} from './VoucherPrint.tsx';
import { ListPager, pageSlice } from './PagedList.tsx';
import { useConfirm } from './AppFeedback.tsx';
import {
  CONTRACT_STATUS_LABELS, amendmentChangeSummary, canEditContract, contractAmountsFromBeforeTax,
  contractClaimTotals, contractNumberTaken, createAmendment, hasOpenAmendment,
  nextContractNumber, normalizeContractData, paymentTermAmounts,
  paymentTermsPercentageTotal, validatePaymentTerms,
} from '../lib/contracts.mjs';
import { useApprovalGate } from '../lib/useApprovalGate.ts';
import { ShareButton } from './ShareButton.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import {
  ChangeRequestModal, DocumentPermissionStrip, MyChangeRequests,
  type ChangeAction,
} from './ChangeRequests.tsx';

const DEFAULT_OPTIONS: SpecsDatabase = {
  elevatorType: ['مصعد ركاب (Passenger)', 'مصعد بضائع (Freight)', 'مصعد طعام (Dumbwaiter)', 'مصعد بانوراما (Panoramic)', 'مصعد منزلي (Home Lift)'],
  capacity: ['320 كجم - 4 أشخاص', '450 كجم - 6 أشخاص', '630 كجم - 8 أشخاص', '800 كجم - 10 أشخاص', '1000 كجم - 13 شخص', '1250 كجم - 16 شخص'],
  speed: ['0.5 متر/ثانية', '1.0 متر/ثانية', '1.6 متر/ثانية', '2.0 متر/ثانية'],
  stops: ['2 وقفات / 2 فتحات', '3 وقفات / 3 فتحات', '4 وقفات / 4 فتحات', '5 وقفات / 5 فتحات', '6 وقفات / 6 فتحات', '7 وقفات / 7 فتحات', '8 وقفات / 8 فتحات'],
  driveType: ['Gearless Machine (Montanari Italy)', 'Gearless Machine (Sicor Italy)', 'Geared Machine (Alberto Sassi)', 'Geared Machine (Torin Drive)', 'Hydraulic System', 'FUJI Gearless Machine'],
  controlSystem: ['Microprocessor Full Collective (VVVF)', 'Monarch Nice 3000+', 'Step Control System', 'INVT System'],
  powerSupply: ['3 Phase, 380V, 60Hz', '3 Phase, 220V, 60Hz', 'Single Phase, 220V, 60Hz'],
  cabin: ['ستانلس ستيل مع ديكورات ليزر ومرايا', 'ستانلس ستيل ذهبي (Ti-Gold)', 'بانوراما زجاجي كامل', 'تشطيب خشبي فاخر'],
  doors: ['أوتوماتيكية بالكامل (Center Opening)', 'أوتوماتيكية بالكامل (Telescopic)', 'نصف أوتوماتيك (Semi-Auto)', 'أبواب يدوية (Manual)'],
  machineRoom: ['غرفة ماكينة علوية (MR)', 'بدون غرفة ماكينة (MRL)', 'غرفة ماكينة جانبية'],
  rails: ['سكك مسحوبة على البارد (Marazzi Italy)', 'سكك مشغولة (Machined)'],
  ropes: ['حبال صلب (Drako German)', 'حبال صلب (Italian)'],
  safety: ['نظام باراشوت تدريجي (Progressive)', 'نظام باراشوت فوري', 'منظم سرعة (Overspeed Governor)'],
  emergency: ['نظام الطوارئ الأوتوماتيكي (ARD/UPS)', 'بطارية طوارئ للإضاءة والجرس', 'لا يوجد'],
};

const SPEC_LABELS: Record<string, string> = {
  elevatorType: 'نوع المصعد', capacity: 'الحمولة', speed: 'السرعة', stops: 'الوقفات / الفتحات',
  driveType: 'نظام الحركة', controlSystem: 'لوحة التحكم', powerSupply: 'مصدر الكهرباء',
  cabin: 'تشطيب الكابينة', doors: 'الأبواب الداخلية', externalDoors: 'الأبواب الخارجية',
  machineRoom: 'غرفة الماكينة', rails: 'السكك والمسارات', ropes: 'الحبال والأسلاك',
  safety: 'أنظمة الأمان', emergency: 'جهاز الطوارئ',
};

const ACCESS_CONTROL_OPTIONS = [
  'بطاقة ذكية (Smart Card)', 'بصمة إصبع (Fingerprint)', 'رمز سري (PIN Code)',
  'التعرف على الوجه (Face Recognition)', 'مفتاح تشغيل (Key Switch)',
  'تطبيق موبايل (Mobile App)', 'بطاقة ذكية + رمز سري (Card + PIN)',
];

const DEFAULT_FIRST_PARTY = `توريد وتركيب وتشغيل المصاعد بحسب المواصفات الفنية المعتمدة وذلك بحسب المدة المتفق عليها.
فتح الفتحات اللازمة لعلب الطلبات الخارجية.
عمل الاختبارات المطلوبة بعد الانتهاء من التركيب والتشغيل للتأكد من سلامة المصاعد وتقديم شهادة بذلك.
تقديم شهادة الضمان للمصاعد بعد تشغيل المصاعد واستلام الدفعة الأخيرة.
توفير طرف ثالث لفحص المصاعد بعد الانتهاء من التركيب والتشغيل عند الطلب.`;

const DEFAULT_SECOND_PARTY = `تجهيز البئر بالكامل قبل البدء في التركيب بأسبوع على الأقل.
تركيب كابل ١٦ مم وقاطع ٦٠ أمبير بالدور الأخير للمصعد.
تحديد المنسوب النهائي للبلاط قبل تركيب الأبواب.
جميع أعمال التكسير والتشطيب والتلييس والتقفيل على الأبواب وجوانبها وأعمال الجسور المعدنية داخل بئر المصعد.
تأمين مكان جاف لحفظ المواد طوال فترة التركيب.
تأمين السكن المناسب للفنيين ومهندس المشروع خلال فترة التركيب والتشغيل.`;

const DEFAULT_HANDOVER = `1. تقوم الشركة بإخطار العميل بانتهاء أعمال التركيب والتشغيل للمصعد وأنه جاهز للاستخدام ويتم تسليم المصعد للعميل عن طريق كتاب خطي للتوقيع من الطرفين.

2. في حال عدم قيام العميل باستلام المصعد في مدة أقصاها ثلاثون يوماً (٣٠) يوم من تاريخ إخطار العميل سواء بالاتصال أو عن طريق رسالة واتس أب للجوال المدون في العقد حينها تعتبر المدة التي تليها من الصيانة المجانية ويعتبر المصعد قد سلم للعميل.

3. تخلي الشركة مسؤوليتها عن أي أضرار ناتجة عن عدم تمكين فريق الصيانة من عمل الصيانة الدورية للمصعد أو أي أضرار تنتج للمصعد.

4. مدة الضمان والصيانة المجانية (عامين) من تاريخ تسليم المصعد شاملاً قطع الغيار ضد عيوب الصنع بواقع زيارة كل شهرين.

5. مدة ضمان الماكينة (حسب المدة المحددة في جدول فترات الضمان) ضد عيوب الصنع من تاريخ تسليم المصعد بشرط أن تتم الصيانة للمصعد عن طريق الشركة بعد انتهاء الفترة المجانية بعقود منفصلة.

6. عند عدم تجديد عقد الصيانة بمدة أقصاها ثلاثون يوماً (٣٠) يوم من انتهاء الفترة المجانية يسقط حق العميل في ضمان الماكينة ويتحمل العميل نفقات الإصلاح، يستمر الضمان عن طريق عقود سنوية يتفق عليها.

7. لا تضمن الشركة الأضرار التي يسببها الغير بشكل مقصود أو في حال وصول الماء لأجزاء المصعد أو في حال استخدام مواد كيميائية في التنظيف.`;

const DEFAULT_PAYMENT_TERMS = [
  { name: 'الدفعة الأولى (توقيع العقد)', percentage: 40, status: 'upcoming' as const },
  { name: 'الدفعة الثانية (عند توريد السكك)', percentage: 30, status: 'upcoming' as const },
  { name: 'الدفعة الثالثة (عند توريد الماكينة)', percentage: 20, status: 'upcoming' as const },
  { name: 'الدفعة الرابعة (التسليم والتشغيل)', percentage: 10, status: 'upcoming' as const },
];

const EMPTY_SPECS: TechnicalSpecs = {
  elevatorType: '', capacity: '', speed: '', stops: '', driveType: '', controlSystem: '',
  powerSupply: '', cabin: '', doors: '', externalDoors: '', machineRoom: '', rails: '',
  ropes: '', safety: '', emergency: '',
};

// Settings are authoritative; these defaults only fill an empty profile so a
// contract never prints the old wrong registration/tax numbers.
const DEFAULT_CONFIG: CompanyConfig = {
  logo: null, stamp: null, headerTitle: 'جيلكو للمصاعد', headerSubtitle: 'JEELCO ELEVATORS',
  taxNumber: '311834758800003', commercialRegistration: '1010925780',
  footerText: 'الرياض - المملكة العربية السعودية', contactPhone: '', contactEmail: '', bankAccounts: [],
};
const LEGAL_NAME = 'شركة الجيل الحديث للأمن والسلامة';

const money = (value: number) => `${(Number(value) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
// Business dates follow Asia/Riyadh regardless of the device timezone.
const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());

const STATUS_BADGE: Record<ContractStatus, string> = {
  draft: 'bg-amber-100 text-amber-800',
  approved: 'bg-teal-100 text-teal-800',
  active: 'bg-blue-100 text-blue-800',
  ended: 'bg-slate-200 text-slate-700',
  cancelled: 'bg-red-100 text-red-700',
};
const StatusBadge = ({ status }: { status: ContractStatus }) => (
  <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-black ${STATUS_BADGE[status]}`}>
    {CONTRACT_STATUS_LABELS[status] || status}
  </span>
);

type ViewMode = 'list' | 'editor' | 'details';
type EditorTab = 'details' | 'specs' | 'payments' | 'legal';

const blankContract = (firstPartyName: string): ContractData => ({
  number: '', date: today(), status: 'draft', contractType: 'توريد وتركيب',
  firstPartyName, secondPartyName: '', secondPartyId: '', location: '',
  valueBeforeTax: 0, taxAmount: 0, totalValue: 0, elevatorType: '', stops: 2,
  durationMonths: 2, elevatorCount: 1, internalDoorsCount: 1, externalDoorsCount: 1,
  accessControl: '', paymentTerms: DEFAULT_PAYMENT_TERMS.map(term => ({ ...term })),
  firstPartyObligations: DEFAULT_FIRST_PARTY, secondPartyObligations: DEFAULT_SECOND_PARTY,
  handoverAndWarranty: DEFAULT_HANDOVER, worksDuration: '60 يوماً', amendments: [],
});

const ContractPrintDocument: React.FC<{
  contract: ContractData; specs: TechnicalSpecs; config: CompanyConfig;
}> = ({ contract, specs, config }) => {
  const terms = paymentTermAmounts(contract.paymentTerms || [], contract.totalValue);
  const approvedAmendments = (contract.amendments || []).filter(a => a.status === 'approved');
  const specRows: Array<[string, string]> = [
    ['نوع المصعد', specs.elevatorType], ['الحمولة', specs.capacity], ['السرعة', specs.speed],
    ['الوقفات / الفتحات', specs.stops], ['نظام الحركة', specs.driveType],
    ['لوحة التحكم', specs.controlSystem], ['مصدر الكهرباء', specs.powerSupply],
    ['تشطيب الكابينة', specs.cabin],
    ['الأبواب الداخلية', specs.doors ? `${specs.doors} — عدد: ${contract.internalDoorsCount || 1} باب` : ''],
    ['الأبواب الخارجية', specs.externalDoors ? `${specs.externalDoors} — عدد: ${contract.externalDoorsCount || 1} باب` : ''],
    ['غرفة الماكينة', specs.machineRoom], ['السكك والمسارات', specs.rails],
    ['الحبال والأسلاك', specs.ropes], ['أنظمة الأمان', specs.safety], ['جهاز الطوارئ', specs.emergency],
    ...(contract.accessControl ? [['نظام التحكم بالوصول', contract.accessControl] as [string, string]] : []),
  ];
  const header = (
    <div className="flex items-start justify-between gap-4 bg-brand-navy px-6 py-4 text-white print:py-2.5" style={{ borderBottom: '4px solid #087474' }}>
      <div>
        <div className="text-xl font-black">{config.headerTitle || 'جيلكو للمصاعد'}</div>
        <div className="mt-0.5 text-xs font-bold opacity-90">{LEGAL_NAME}</div>
        <div className="text-[11px] font-bold opacity-75">جيلكو المالية | JEELCO Finance</div>
      </div>
      <div className="text-left text-[11px] font-bold leading-5" dir="ltr">
        <div className="text-sm font-black tracking-wide">JEELCO ELEVATORS</div>
        <div>Tax No. {config.taxNumber || '—'}</div>
        <div>C.R. {config.commercialRegistration || '—'}</div>
        {config.contactPhone && <div>{config.contactPhone}</div>}
      </div>
    </div>
  );
  const footer = (page: number) => (
    <div className="mt-auto flex items-center justify-between border-t border-slate-200 px-6 py-3 text-[11px] font-bold text-slate-500 print:py-2">
      <span>{config.footerText || 'الرياض - المملكة العربية السعودية'}</span>
      <span>عقد {contract.number || '—'} — الجزء {page} من 3</span>
    </div>
  );
  const signatures = (
    <div className="jf-keep relative mt-6 grid grid-cols-2 gap-16 px-2 text-center print:mt-3">
      <div className="relative">
        <p className="mb-2 text-sm font-black text-brand-navy">توقيع الطرف الأول</p>
        <div className="flex h-24 items-center justify-center print:h-10">
          {config.stamp && contract.status !== 'draft' && (
            <img src={config.stamp} alt="ختم الشركة" className="max-h-24 w-24 object-contain print:max-h-10 print:w-14 opacity-90 mix-blend-multiply" />
          )}
        </div>
        <div className="mx-auto w-44 border-b-2 border-brand-navy" />
        <p className="mt-2 text-[11px] font-bold text-slate-500">{LEGAL_NAME}</p>
      </div>
      <div>
        <p className="mb-2 text-sm font-black text-brand-navy">توقيع الطرف الثاني (العميل)</p>
        <div className="h-24 print:h-10" />
        <div className="mx-auto w-44 border-b-2 border-slate-400" />
        <p className="mt-2 text-[11px] font-bold text-slate-500">{contract.secondPartyName || '—'}</p>
      </div>
    </div>
  );
  const pageClass = 'jf-contract-page relative mx-auto flex w-full max-w-[718px] flex-col overflow-hidden rounded-md border border-slate-300 bg-white text-brand-ink print:max-w-none print:rounded-none print:border-0';

  return (
    <div id="printable-area" className="print-document jf-print-doc jf-contract-document flex flex-col items-center gap-8 print:gap-0" style={voucherFontStyle}>
      {/* Page 1: contract */}
      <section className={pageClass}>
        {header}
        {contract.status === 'draft' && (
          <div className="jf-draft-banner border-b border-amber-200 bg-amber-50 p-2 text-center text-[13px] font-black text-amber-900">
            مسودة غير معتمدة — لا تُعتمد للتوقيع أو التنفيذ
          </div>
        )}
        {contract.status === 'cancelled' && (
          <div className="border-b border-red-200 bg-red-50 p-2 text-center text-[13px] font-black text-red-800">
            عقد ملغي{contract.cancelledReason ? ` — ${contract.cancelledReason}` : ''}
          </div>
        )}
        <div className="px-6 py-4 text-[13px] leading-6 print:py-2.5">
          <h2 className="mb-3 text-center text-2xl font-black text-brand-navy">عقد توريد وتركيب مصعد</h2>
          <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <dl className="overflow-hidden rounded border border-slate-300">
              {[
                ['رقم العقد', contract.number || '—'], ['تاريخ العقد', contract.date || '—'],
                ['مرجع عرض السعر', contract.quoteNumber || '—'],
                ['حالة العقد', CONTRACT_STATUS_LABELS[contract.status || 'approved'] || contract.status],
              ].map(([label, value]) => (
                <div key={label} className="flex border-b border-slate-200 last:border-0">
                  <dt className="w-2/5 bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">{label}</dt>
                  <dd className="w-3/5 px-3 py-1.5 font-black">{value}</dd>
                </div>
              ))}
            </dl>
            <dl className="overflow-hidden rounded border border-slate-300">
              {[
                ['الطرف الثاني', contract.secondPartyName || '—'],
                ['الموقع', contract.location || '—'],
                ['عدد المصاعد', `${contract.elevatorCount || 1} مصعد ${specs.elevatorType || ''}`],
                ['مدة التنفيذ', contract.worksDuration || `${contract.durationMonths} شهر`],
              ].map(([label, value]) => (
                <div key={label} className="flex border-b border-slate-200 last:border-0">
                  <dt className="w-2/5 bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-600">{label}</dt>
                  <dd className="w-3/5 px-3 py-1.5 font-black">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <p className="mb-3">إنه في يوم <b>{contract.date}</b> تم الاتفاق بين كل من:</p>
          <p className="mb-2"><b className="underline">الطرف الأول (المقاول):</b> {LEGAL_NAME} ({config.headerTitle || 'جيلكو للمصاعد'})، سجل تجاري {config.commercialRegistration || '—'}، الرقم الضريبي {config.taxNumber || '—'}، ويمثلها في هذا العقد الإدارة المختصة.</p>
          <p className="mb-4"><b className="underline">الطرف الثاني (العميل):</b> {contract.secondPartyName || '—'}
            {contract.secondPartyRepresentative ? `، ويمثله ${contract.secondPartyRepresentative}` : ''}
            {contract.secondPartyNationalId ? `، هوية/سجل رقم ${contract.secondPartyNationalId}` : ''}
            {contract.location ? `، ومقره في ${contract.location}` : ''}.</p>
          <p className="mb-4">
            اتفق الطرفان على قيام الطرف الأول بتوريد وتركيب عدد (<b>{contract.elevatorCount || 1}</b>) مصعد
            ({specs.elevatorType || 'محدد بالمواصفات المرفقة'}) للطرف الثاني بقيمة قبل ضريبة القيمة المضافة
            قدرها <b>{money(contract.valueBeforeTax || 0)}</b>، تضاف إليها ضريبة قيمة مضافة 15%
            قدرها <b>{money(contract.taxAmount || 0)}</b>، ليصبح الإجمالي شامل الضريبة
            <b className="text-brand-navy"> {money(contract.totalValue)}</b>،
            وذلك وفق المواصفات الفنية وجدول الدفعات والملحق القانوني المرفقة بهذا العقد.
            {contract.expectedDeliveryDate ? ` التسليم المتوقع بتاريخ ${contract.expectedDeliveryDate}.` : ''}
          </p>
          <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">جدول الدفعات</h3>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead><tr>
                <th className={voucherThClass}>الدفعة</th><th className={voucherThClass}>النسبة</th>
                <th className={voucherThClass}>المبلغ شامل الضريبة</th><th className={voucherThClass}>الحالة</th>
              </tr></thead>
              <tbody>
                {terms.map((term: any, index: number) => (
                  <tr key={index}>
                    <td className={voucherTdClass + ' font-bold'}>{term.name}</td>
                    <td className={voucherTdClass + ' whitespace-nowrap'}>{term.percentage}%</td>
                    <td className={voucherTdClass + ' whitespace-nowrap font-black'}>{money(term.amount)}</td>
                    <td className={voucherTdClass}>{({ upcoming: 'قادمة', due: 'مستحقة', claimed: 'مطالب بها', paid: 'مدفوعة' } as any)[term.status || 'upcoming']}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {signatures}
        </div>
        {footer(1)}
      </section>

      {/* Page 2: technical specifications */}
      <section className={pageClass}>
        {header}
        <div className="px-6 py-4 text-[13px] leading-6 print:py-2.5">
          <h2 className="mb-3 text-center text-xl font-black text-brand-navy">جدول المواصفات الفنية المعتمدة</h2>
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {specRows.map(([label, value], index) => (
                <tr key={label} className={index % 2 ? 'bg-white' : 'bg-slate-50'}>
                  <td className="w-1/3 border-b border-slate-200 px-3 py-2 text-xs font-black text-slate-600">{label}</td>
                  <td className="border-b border-slate-200 px-3 py-2 font-black">{value || 'سيتم التحديد لاحقًا'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {signatures}
        </div>
        {footer(2)}
      </section>

      {/* Page 3: legal annex + approved amendments */}
      <section className={pageClass}>
        {header}
        <div className="px-6 py-4 text-[13px] leading-6 print:py-2.5">
          <h2 className="mb-3 text-center text-xl font-black text-brand-navy">الملحق القانوني (الشروط والضمان)</h2>
          {[
            ['التزامات الطرف الأول (المقاول)', contract.firstPartyObligations],
            ['التزامات الطرف الثاني (العميل)', contract.secondPartyObligations],
            ['شروط التسليم والضمان والصيانة', contract.handoverAndWarranty],
          ].map(([title, body]) => (
            <div key={title as string} className="mb-5">
              <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">{title}</h3>
              <div className="whitespace-pre-line">{body || '—'}</div>
            </div>
          ))}
          {approvedAmendments.length > 0 && (
            <div className="mb-5">
              <h3 className="mb-2 inline-block border-b-2 border-brand-teal pb-1 text-sm font-black text-brand-navy">ملاحق التعديل المعتمدة</h3>
              <table className="w-full border-collapse text-[13px]">
                <thead><tr>
                  <th className={voucherThClass}>رقم الملحق</th><th className={voucherThClass}>التاريخ</th>
                  <th className={voucherThClass}>سبب التعديل</th><th className={voucherThClass}>التغييرات</th>
                  <th className={voucherThClass}>القيمة بعد التعديل</th>
                </tr></thead>
                <tbody>
                  {approvedAmendments.map(amendment => (
                    <tr key={amendment.id}>
                      <td className={voucherTdClass + ' font-black'}>{amendment.number}</td>
                      <td className={voucherTdClass + ' whitespace-nowrap'}>{amendment.date}</td>
                      <td className={voucherTdClass + ' whitespace-normal'}>{amendment.reason}</td>
                      <td className={voucherTdClass + ' whitespace-normal'}>{(amendment.changes || []).join('، ') || '—'}</td>
                      <td className={voucherTdClass + ' whitespace-nowrap font-black'}>{money(amendment.newTotalValue ?? contract.totalValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {signatures}
        </div>
        {footer(3)}
      </section>
    </div>
  );
};

export const ContractModule: React.FC = () => {
  const confirmAction = useConfirm();
  const { config: globalConfig, specsDb: globalSpecsDb } = useData();
  const { contracts, claims, projects, saveProjectRecord, deleteProjectRecord } = useProject();
  const { customers, quotes: savedQuotes } = useSales();
  const { checkApproval, recordApproval } = useApprovalGate();
  const { hasPermission } = useAuth();
  const canCreateContract = hasPermission('create_contracts');
  const canEditContracts = hasPermission('edit_contracts');
  const canDeleteContracts = hasPermission('delete_contracts');
  const canApproveContracts = hasPermission('approve_contracts');
  const [changeRequest, setChangeRequest] = useState<
    { legacyId: string; number?: string; action: ChangeAction; values: Record<string, any> } | null>(null);

  const config: CompanyConfig = { ...DEFAULT_CONFIG, ...(globalConfig || {}) };
  if (!config.commercialRegistration) config.commercialRegistration = DEFAULT_CONFIG.commercialRegistration;
  if (!config.taxNumber) config.taxNumber = DEFAULT_CONFIG.taxNumber;
  const specsDb = globalSpecsDb && Object.keys(globalSpecsDb).length > 0 ? globalSpecsDb : DEFAULT_OPTIONS;

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [listPage, setListPage] = useState(1);
  const [activeTab, setActiveTab] = useState<EditorTab>('details');
  const [statusTab, setStatusTab] = useState<'all' | ContractStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [migrated, setMigrated] = useState(() => localStorage.getItem('jilco_contracts_migrated') === '1');
  const [saving, setSaving] = useState(false);
  const [claimForm, setClaimForm] = useState({ amount: '', description: '', date: today() });
  const [creatingClaim, setCreatingClaim] = useState(false);
  const creatingClaimRef = useRef(false);

  const [recordId, setRecordId] = useState('');
  const [contract, setContract] = useState<ContractData>(() => blankContract(LEGAL_NAME));
  const [specs, setSpecs] = useState<TechnicalSpecs>({ ...EMPTY_SPECS });
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const dirty = savedSnapshot !== JSON.stringify({ contract, specs });
  // Create-only users may draft a new contract but cannot edit a saved
  // one directly; edit/delete then go through a manager change request.
  const editable = canEditContract(contract)
    && (recordId ? (canEditContracts || canApproveContracts) : canCreateContract);
  const openAmendment = (contract.amendments || []).find(a => a.status === 'draft');

  const records = useMemo(() => (contracts || [])
    .filter((record: any) => record?.data)
    .map((record: any) => ({
      id: record.id || record.data.id || record.data.number,
      data: normalizeContractData({ ...record.data, id: record.id || record.data.id }) as ContractData,
      specs: { ...EMPTY_SPECS, ...(record.specs || {}) } as TechnicalSpecs,
    })), [contracts]);

  const totalsFor = (data: ContractData) => contractClaimTotals(claims, { ...data, id: data.id }, projects);
  const stats = useMemo(() => {
    const live = records.filter(r => r.data.status === 'approved' || r.data.status === 'active');
    return {
      activeCount: live.length,
      activeValue: live.reduce((sum, r) => sum + (r.data.totalValue || 0), 0),
      pendingClaims: records.reduce((sum, r) => sum + totalsFor(r.data).claims
        .filter((claim: any) => claim.status === 'pending')
        .reduce((s: number, claim: any) => s + (Number(claim.claimAmount) || 0), 0), 0),
      remaining: live.reduce((sum, r) => sum + totalsFor(r.data).remainingAmount, 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, claims, projects]);

  const elevatorTypes = useMemo(() => Array.from(new Set(
    records.map(r => r.specs.elevatorType).filter(Boolean))), [records]);

  const filtered = records.filter(record => {
    const data = record.data;
    if (statusTab !== 'all' && data.status !== statusTab) return false;
    if (statusFilter && data.status !== statusFilter) return false;
    if (typeFilter && record.specs.elevatorType !== typeFilter) return false;
    if (dateFrom && (data.date || '') < dateFrom) return false;
    if (dateTo && (data.date || '') > dateTo) return false;
    const term = searchTerm.trim();
    return !term || [data.number, data.secondPartyName, data.location, data.quoteNumber]
      .some(value => String(value || '').includes(term));
  });

  const openRecord = (record: { id: string; data: ContractData; specs: TechnicalSpecs }, view: ViewMode) => {
    setRecordId(record.id);
    setContract(record.data);
    setSpecs(record.specs);
    setSavedSnapshot(JSON.stringify({ contract: record.data, specs: record.specs }));
    setActiveTab('details');
    setViewMode(view);
  };

  const createNew = () => {
    const fresh = blankContract(LEGAL_NAME);
    setRecordId('');
    setContract(fresh);
    setSpecs({ ...EMPTY_SPECS });
    setSavedSnapshot('');
    setActiveTab('details');
    setViewMode('editor');
  };

  const update = (patch: Partial<ContractData>) => setContract(prev => ({ ...prev, ...patch }));
  const updateBeforeTax = (value: number) => update(contractAmountsFromBeforeTax(value));

  const validate = (data: ContractData) => {
    if (!data.secondPartyName?.trim()) return 'يرجى تحديد الطرف الثاني (العميل)';
    if (!(Number(data.valueBeforeTax) > 0)) return 'قيمة العقد قبل الضريبة يجب أن تكون أكبر من صفر';
    return validatePaymentTerms(data.paymentTerms || []);
  };

  // Saves with a freshly reserved unique FA number for new contracts,
  // retrying with the next number if another user reserved it first.
  const persist = async (data: ContractData, nextSpecs: TechnicalSpecs): Promise<ContractData | null> => {
    let id = recordId || data.id || crypto.randomUUID();
    let candidate = { ...data, id };
    // Server reservation first; local sequence only when the RPC is absent.
    if (!recordId && !candidate.number) {
      const { cloudService } = await import('../services/cloudService');
      const reserved = await cloudService.reserveDocumentNumber(
        'contract', new Date().getFullYear(), id).catch(() => null);
      if (reserved) candidate = { ...candidate, number: reserved };
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      if (!candidate.number) candidate = { ...candidate, number: nextContractNumber(records) };
      if (attempt > 0) {
        const highest = Number(candidate.number.replace('FA-', '')) || 450;
        candidate = { ...candidate, number: `FA-${highest + 1}` };
      }
      const saved = await saveProjectRecord('jilco_contracts_archive', id, {
        id, data: candidate, specs: nextSpecs,
      });
      if (saved) {
        setRecordId(id);
        setContract(candidate);
        setSpecs(nextSpecs);
        setSavedSnapshot(JSON.stringify({ contract: candidate, specs: nextSpecs }));
        return candidate;
      }
      if (!recordId) {
        // The save may have landed even though it reported failure (its
        // version could not be captured): if the record is already in the
        // list under the same id, adopt it as saved instead of retrying
        // under a new number and duplicating the contract.
        const existing = records.find(record => record.id === id);
        if (existing) {
          setRecordId(id);
          setContract(existing.data);
          setSpecs(existing.specs);
          setSavedSnapshot(JSON.stringify({ contract: existing.data, specs: existing.specs }));
          return existing.data;
        }
      }
      if (recordId) break; // existing record: failure is not a numbering clash
    }
    return null;
  };

  // Ctrl+P must not print a dirty or draft contract preview.
  useEffect(() => {
    const blockDraftPrint = (event: KeyboardEvent) => {
      if ((dirty || contract.status === 'draft')
        && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        alert('احفظ العقد واعتمده أولًا؛ لا تُطبع المسودة.');
      }
    };
    window.addEventListener('keydown', blockDraftPrint);
    return () => window.removeEventListener('keydown', blockDraftPrint);
  });

  const save = async (patch: Partial<ContractData> = {}, message = 'تم حفظ العقد.') => {
    // Refuse stale-session saves: the stored status/amendment state wins.
    if (recordId) {
      const fresh = records.find(record => record.id === recordId);
      if (fresh && (fresh.data.status !== contract.status
        || hasOpenAmendment(fresh.data) !== hasOpenAmendment(contract))) {
        alert('تغيّر العقد في جلسة أخرى؛ حدّث الصفحة قبل المتابعة حتى لا تُتجاوز حالته.');
        return null;
      }
    }
    const candidate = normalizeContractData({ ...contract, ...patch }) as ContractData;
    const error = validate(candidate);
    if (error) { alert(error); return null; }
    setSaving(true);
    try {
      const saved = await persist(candidate, specs);
      if (!saved) { alert('تعذر حفظ العقد. لم يتم إغلاق النموذج حتى لا تفقد تغييراتك.'); return null; }
      if (message) alert(message);
      return saved;
    } finally { setSaving(false); }
  };

  const approveContract = async () => {
    // A-05: same limit/SoD/register as the manager inbox.
    const gateError = checkApproval(contract.totalValue || 0, (contract as any).createdBy || '');
    if (gateError) return alert(gateError);
    if (!(await confirmAction({ title: 'اعتماد العقد نهائيًا', message: 'بعد الاعتماد لا يُعدّل العقد إلا بملحق تعديل معتمد.', confirmLabel: 'اعتماد العقد' }))) return;
    const saved = await save({ status: 'approved', approvedAt: new Date().toISOString() }, 'تم اعتماد العقد.');
    if (saved) {
      await recordApproval({
        documentType: 'contract', documentId: saved.id || recordId,
        title: `عقد ${saved.number || ''}`, amount: saved.totalValue || 0, record: saved,
        requestedById: (saved as any).createdBy || '',
      });
      setViewMode('details');
    }
  };

  const transition = async (status: ContractStatus) => {
    let patch: Partial<ContractData> = { status };
    if (status === 'cancelled') {
      const reason = window.prompt('سبب إلغاء العقد (إلزامي):');
      if (!reason?.trim()) return;
      patch = { status, cancelledReason: reason.trim() };
    }
    if (status === 'ended' && !(await confirmAction({ title: 'إنهاء العقد', message: 'سيصبح العقد للقراءة والطباعة فقط.', confirmLabel: 'إنهاء العقد', danger: true }))) return;
    if (status === 'active' && !(await confirmAction({ title: 'تفعيل العقد', message: 'سيصبح العقد ساريًا / قيد التنفيذ.', confirmLabel: 'تفعيل العقد' }))) return;
    await save(patch, `تم تحديث حالة العقد إلى «${CONTRACT_STATUS_LABELS[status] || status}».`);
  };

  const startAmendment = async () => {
    const reason = window.prompt('سبب ملحق التعديل (إلزامي):');
    if (!reason?.trim()) return;
    const base = createAmendment(contract, reason, today(), crypto.randomUUID());
    const amendment: ContractAmendment = {
      ...base,
      status: 'draft',
      // The shared snapshot omits identity/link fields; carry them here so
      // approving records the change and cancelling restores them.
      snapshot: {
        ...base.snapshot,
        customerId: contract.customerId, secondPartyId: contract.secondPartyId,
        quoteNumber: contract.quoteNumber, quoteId: contract.quoteId,
        date: contract.date, contractType: contract.contractType,
        elevatorType: contract.elevatorType, stops: contract.stops,
        internalNotes: contract.internalNotes,
      },
      specsSnapshot: { ...specs },
    };
    const saved = await save({ amendments: [...(contract.amendments || []), amendment] },
      'فُتح ملحق تعديل مسودة. عدّل ثم اعتمد الملحق.');
    if (saved) setViewMode('editor');
  };

  const approveAmendment = async () => {
    if (!openAmendment) return;
    const gateError = checkApproval(contract.totalValue || 0, (contract as any).createdBy || '');
    if (gateError) return alert(gateError);
    if (!(await confirmAction({ title: `اعتماد ${openAmendment.number} نهائيًا`, message: 'سيُطبق ملحق التعديل على بيانات العقد المعتمدة.', confirmLabel: 'اعتماد الملحق' }))) return;
    const changes = amendmentChangeSummary(openAmendment.snapshot || {}, contract);
    const snapshot: any = openAmendment.snapshot || {};
    const identityLabels: Array<[string, string]> = [
      ['customerId', 'العميل المرتبط'], ['secondPartyId', 'هوية الطرف الثاني'],
      ['quoteNumber', 'مرجع عرض السعر'], ['quoteId', 'ربط عرض السعر'],
      ['date', 'تاريخ العقد'], ['contractType', 'نوع العقد'],
      ['elevatorType', 'نوع المصعد'], ['stops', 'عدد الوقفات'],
      ['internalNotes', 'الملاحظات الداخلية'],
    ];
    for (const [field, label] of identityLabels) {
      if (JSON.stringify(snapshot[field] ?? null) !== JSON.stringify((contract as any)[field] ?? null)
        && !changes.includes(label)) changes.push(label);
    }
    if (JSON.stringify(openAmendment.specsSnapshot || {}) !== JSON.stringify(specs)) changes.push('المواصفات الفنية');
    const amendments = (contract.amendments || []).map(a => a.id === openAmendment.id
      ? { ...a, status: 'approved' as const, newTotalValue: contract.totalValue, changes, approvedAt: new Date().toISOString() }
      : a);
    const saved = await save({ amendments }, 'تم اعتماد ملحق التعديل.');
    if (saved) setViewMode('details');
  };

  const cancelAmendment = async () => {
    if (!openAmendment || !(await confirmAction({ title: 'إلغاء ملحق التعديل', message: 'سيُلغى الملحق ويُرجع إلى بيانات العقد المعتمدة.', confirmLabel: 'إلغاء الملحق', danger: true }))) return;
    const restored = {
      ...contract, ...(openAmendment.snapshot || {}),
      amendments: (contract.amendments || []).map(a => a.id === openAmendment.id
        ? { ...a, status: 'cancelled' as const } : a),
    } as ContractData;
    const restoredSpecs = { ...EMPTY_SPECS, ...(openAmendment.specsSnapshot || {}) };
    setSaving(true);
    try {
      const saved = await persist(normalizeContractData(restored) as ContractData, restoredSpecs);
      if (saved) { alert('أُلغي الملحق ورجعت بيانات العقد المعتمدة.'); setViewMode('details'); }
    } finally { setSaving(false); }
  };

  const deleteDraft = async (record: { id: string; data: ContractData }) => {
    const fresh = records.find(item => item.id === record.id);
    if ((fresh?.data.status || record.data.status) !== 'draft') { alert('لا يُحذف إلا عقد مسودة؛ المعتمد يُلغى بسبب.'); return; }
    if (!(await confirmAction({ title: `حذف مسودة العقد ${record.data.number}`, message: 'سيُحذف العقد المسودة نهائيًا ولا يمكن استعادته.', confirmLabel: 'حذف المسودة', danger: true }))) return;
    const deleted = await deleteProjectRecord('jilco_contracts_archive', record.id);
    if (!deleted) alert('تعذر حذف المسودة.');
  };

  const importQuote = async (quote: any) => {
    if (!quote) return;
    if (quote.details?.status !== 'accepted'
      || (quote.details?.expiryDate && quote.details.expiryDate < today())) {
      alert('لا يُستورد إلى عقد إلا عرض مقبول ساري الصلاحية.');
      return;
    }
    if (!quote.details?.customerId) {
      alert('العرض بلا عميل مسجل؛ اربطه بعميل قبل الاستيراد حتى لا يفقد العقد عميله.');
      return;
    }
    if (!(await confirmAction({ title: 'استيراد بيانات عرض السعر', message: `سيتم استيراد بيانات عرض السعر رقم ${quote.details?.number || quote.id} إلى العقد الحالي.`, confirmLabel: 'استيراد البيانات' }))) return;
    const items = quote.items || [];
    const details = quote.details || {};
    const beforeTax = items.reduce((sum: number, item: any) => sum + (Number(item.total) || 0), 0);
    const totalQty = items.reduce((sum: number, item: any) => sum + (Number(item.quantity) || 1), 0);
    setContract(prev => normalizeContractData({
      ...prev,
      quoteNumber: details.number || quote.id, quoteId: quote.id,
      customerId: details.customerId, secondPartyId: details.customerId,
      secondPartyName: details.customerName || quote.customerName || prev.secondPartyName,
      secondPartyNationalId: details.customerVatNumber || prev.secondPartyNationalId,
      location: details.projectName || quote.projectName || prev.location,
      ...contractAmountsFromBeforeTax(beforeTax),
      paymentTerms: details.paymentTerms?.length ? details.paymentTerms : prev.paymentTerms,
      elevatorCount: totalQty > 0 ? totalQty : prev.elevatorCount,
      firstPartyObligations: details.firstPartyObligations || prev.firstPartyObligations,
      secondPartyObligations: details.secondPartyObligations || prev.secondPartyObligations,
      handoverAndWarranty: details.handoverAndWarranty || prev.handoverAndWarranty,
      worksDuration: details.worksDuration || prev.worksDuration,
    }) as ContractData);
    if (quote.techSpecs) setSpecs({ ...EMPTY_SPECS, ...quote.techSpecs });
    alert('تم استيراد بيانات عرض السعر والمواصفات وعدد المصاعد. القيمة قبل الضريبة ثم 15%.');
  };

  const selectCustomer = (customerId: string) => {
    const customer: any = customers.find((c: any) => c.id === customerId);
    if (!customer) return;
    update({
      customerId: customer.id, secondPartyId: customer.id,
      secondPartyName: customer.fullName,
      secondPartyNationalId: customer.nationalId || customer.vatNumber || contract.secondPartyNationalId || '',
      location: customer.address || contract.location,
    });
  };

  const createClaim = async () => {
    if (creatingClaimRef.current) return;
    const amount = Math.round((Number(claimForm.amount) || 0) * 100) / 100;
    if (!(amount > 0)) { alert('مبلغ المطالبة يجب أن يكون أكبر من صفر'); return; }
    if (!claimForm.description.trim()) { alert('وصف المطالبة مطلوب'); return; }
    if (contract.status === 'draft' || contract.status === 'cancelled') {
      alert('لا تُنشأ مطالبة على عقد مسودة أو ملغي؛ اعتمد العقد أولًا.');
      return;
    }
    const totals = totalsFor(contract);
    if (amount > totals.remainingAmount + 0.005) {
      alert(`المبلغ أكبر من المتبقي للمطالبة (${money(totals.remainingAmount)})؛ خفّض المبلغ.`);
      return;
    }
    const year = Number(today().slice(0, 4));
    let highest = (claims || []).reduce((max: number, claim: any) => {
      const match = String(claim.number || '').match(new RegExp(`^FC-${year}-(\\d+)$`));
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    while ((claims || []).some((claim: any) =>
      String(claim.number || '').toLowerCase() === `fc-${year}-${String(highest + 1).padStart(3, '0')}`)) {
      highest += 1;
    }
    const claim: FinancialClaim = {
      id: crypto.randomUUID(),
      number: `FC-${year}-${String(highest + 1).padStart(3, '0')}`,
      date: claimForm.date || today(),
      customerId: contract.customerId || contract.secondPartyId || '',
      customerName: contract.secondPartyName,
      projectName: contract.location || '',
      claimAmount: amount,
      contractId: recordId || contract.id,
      contractNumber: contract.number,
      description: claimForm.description.trim(),
      notes: `مطالبة مرتبطة بعقد ${contract.number}`,
      status: 'pending',
    };
    creatingClaimRef.current = true;
    setCreatingClaim(true);
    try {
      const saved = await saveProjectRecord('jilco_claims_archive', claim.id, claim);
      if (!saved) { alert('تعذر حفظ المطالبة.'); return; }
      setClaimForm({ amount: '', description: '', date: today() });
      alert(`أُنشئت المطالبة ${claim.number} وربطت بالعقد.`);
    } finally {
      creatingClaimRef.current = false;
      setCreatingClaim(false);
    }
  };

  const exportCsv = () => {
    const rows = [['رقم العقد', 'العميل', 'الموقع', 'القيمة شاملة الضريبة', 'المطالب به', 'المتبقي', 'تاريخ العقد', 'التسليم المتوقع', 'الحالة']];
    for (const record of filtered) {
      const totals = totalsFor(record.data);
      rows.push([record.data.number, record.data.secondPartyName, record.data.location,
        String(record.data.totalValue), String(totals.claimedAmount), String(totals.remainingAmount),
        record.data.date, record.data.expectedDeliveryDate || '', CONTRACT_STATUS_LABELS[record.data.status || 'approved'] || record.data.status || '']);
    }
    const csv = '﻿' + rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'jeelco-contracts.csv';
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const migrateLegacy = async () => {
    if (!(await confirmAction({ title: 'ترحيل العقود', message: 'سيتم ترحيل العقود من قاعدة البيانات القديمة إلى الجدول الجديد.', confirmLabel: 'ترحيل العقود' }))) return;
    const module = await import('../services/cloudService');
    const count = await module.cloudService.migrateLegacyContracts();
    localStorage.setItem('jilco_contracts_migrated', '1');
    setMigrated(true);
    alert(`تم ترحيل ${count} عقد. حدّث الصفحة لرؤية النتيجة.`);
  };

  const shell = (children: React.ReactNode) => (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-[#eef1f4] text-[13px] text-brand-ink" style={voucherFontStyle}>
      <header className="no-print sticky top-0 z-20 flex items-center gap-3 border-b border-slate-300 bg-white px-4 py-2.5 sm:px-6">
        <h1 className="whitespace-nowrap text-lg font-black text-brand-navy">عقود التوريد والتركيب</h1>
        <div className="relative ms-auto w-full max-w-md">
          <Search size={15} className="absolute right-2.5 top-2.5 text-slate-400" />
          <input title="بحث العقود" placeholder="بحث برقم العقد أو العميل أو الموقع…"
            value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
            className={voucherInputClass + ' pr-8'} />
        </div>
      </header>
      <main className="mx-auto max-w-[1320px] px-3 pb-24 pt-4 sm:px-5">
        {children}
        <div className="no-print mt-3"><MyChangeRequests /></div>
      </main>
      {changeRequest && (
        <ChangeRequestModal documentType="contract"
          documentLegacyId={changeRequest.legacyId}
          documentNumber={changeRequest.number}
          initialAction={changeRequest.action}
          currentValues={changeRequest.values}
          onClose={() => setChangeRequest(null)} />
      )}
      <nav className="no-print fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 bg-brand-navy text-white sm:hidden">
        {[
          ['كل العقود', () => { setStatusTab('all'); setViewMode('list'); }],
          ['سارية', () => { setStatusTab('active'); setViewMode('list'); }],
          ['مسودات', () => { setStatusTab('draft'); setViewMode('list'); }],
          ['عقد جديد', createNew],
        ].map(([label, action]: any) => (
          <button key={label} onClick={action} className="min-h-12 px-1 py-2 text-xs font-black">{label}</button>
        ))}
      </nav>
    </div>
  );

  if (viewMode === 'list') {
    return shell(
      <>
        <div className="no-print mb-3 flex flex-wrap gap-2">
          {([['all', 'كل العقود'], ['draft', 'مسودات'], ['approved', 'معتمدة'], ['active', 'سارية'],
            ['ended', 'منتهية'], ['cancelled', 'ملغاة']] as const).map(([value, label]) => (
            <button key={value} onClick={() => setStatusTab(value)}
              className={statusTab === value ? voucherBtnNavyClass : voucherBtnClass}>{label}</button>
          ))}
          <span className="flex-1" />
          {!migrated && <button onClick={migrateLegacy} className={voucherBtnClass}>ترحيل البيانات القديمة</button>}
          {hasPermission('export_contracts') && <button onClick={exportCsv} className={voucherBtnClass}><Download size={14} /> تصدير</button>}
          {canCreateContract && <button onClick={createNew} className={voucherBtnPrimaryClass}><Plus size={14} /> عقد جديد</button>}
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['عقود معتمدة وسارية', String(stats.activeCount), 'text-brand-navy'],
            ['قيمة العقود النشطة شاملة الضريبة', money(stats.activeValue), 'text-brand-teal'],
            ['مطالبات مستحقة على العقود', money(stats.pendingClaims), 'text-red-700'],
            ['المتبقي للمطالبة', money(stats.remaining), 'text-amber-700'],
          ].map(([label, value, color]) => (
            <div key={label} className="rounded-md border border-slate-300 bg-white p-3.5">
              <small className="mb-1 block text-xs font-extrabold text-slate-500">{label}</small>
              <b className={`text-xl font-black ${color}`}>{value}</b>
            </div>
          ))}
        </div>

        <div className={voucherSectionClass + ' no-print mb-3'}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="col-span-2 lg:col-span-1">
              <label className={voucherLabelClass}>بحث</label>
              <input title="بحث" placeholder="رقم العقد، العميل، الموقع…" value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)} className={voucherInputClass} />
            </div>
            <div>
              <label className={voucherLabelClass}>الحالة</label>
              <select title="تصفية بالحالة" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className={voucherInputClass}>
                <option value="">كل الحالات</option>
                {Object.entries(CONTRACT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div>
              <label className={voucherLabelClass}>نوع المصعد</label>
              <select title="تصفية بنوع المصعد" value={typeFilter} onChange={e => setTypeFilter(e.target.value)} className={voucherInputClass}>
                <option value="">الكل</option>
                {elevatorTypes.map(type => <option key={type} value={type}>{type}</option>)}
              </select>
            </div>
            <div>
              <label className={voucherLabelClass}>من تاريخ</label>
              <input title="من تاريخ" type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className={voucherInputClass} />
            </div>
            <div>
              <label className={voucherLabelClass}>إلى تاريخ</label>
              <input title="إلى تاريخ" type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className={voucherInputClass} />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto rounded-md border border-slate-300 bg-white">
          <table className="w-full min-w-[980px] border-collapse text-[13px]">
            <thead><tr>
              {['رقم العقد', 'العميل / الموقع', 'المصاعد', 'قيمة العقد شاملة الضريبة', 'المطالب به',
                'المتبقي', 'تاريخ العقد', 'التسليم المتوقع', 'الحالة', 'إجراءات'].map(head => (
                <th key={head} className={voucherThClass}>{head}</th>
              ))}
            </tr></thead>
            <tbody>
              {pageSlice<any>(filtered, listPage).map(record => {
                const totals = totalsFor(record.data);
                return (
                  <tr key={record.id} className="hover:bg-slate-50">
                    <td className={voucherTdClass + ' font-black text-brand-navy'}>{record.data.number}</td>
                    <td className={voucherTdClass}>
                      <b>{record.data.secondPartyName}</b>
                      <span className="block text-[11px] font-bold text-slate-500">{record.data.location}</span>
                    </td>
                    <td className={voucherTdClass}>{record.data.elevatorCount || 1} {record.specs.elevatorType?.split('(')[0] || ''}</td>
                    <td className={voucherTdClass + ' font-black'}>{money(record.data.totalValue)}</td>
                    <td className={voucherTdClass}>{money(totals.claimedAmount)}</td>
                    <td className={voucherTdClass + ' font-black text-brand-teal'}>{money(totals.remainingAmount)}</td>
                    <td className={voucherTdClass}>{record.data.date}</td>
                    <td className={voucherTdClass}>{record.data.expectedDeliveryDate || '—'}</td>
                    <td className={voucherTdClass}><StatusBadge status={record.data.status || 'approved'} /></td>
                    <td className={voucherTdClass}>
                      <div className="flex gap-1.5">
                        <button title="تفاصيل" aria-label={`تفاصيل العقد ${record.data.number}`} onClick={() => openRecord(record, 'details')} className={voucherIconBtnClass}><Eye size={14} /></button>
                        <button title={canEditContract(record.data) ? 'تعديل' : 'عرض / ملحق'} aria-label={`${canEditContract(record.data) ? 'تعديل' : 'عرض'} العقد ${record.data.number}`} onClick={() => openRecord(record, 'editor')} className={voucherIconBtnClass}><Pencil size={14} /></button>
                        <button title="طباعة" aria-label={`طباعة العقد ${record.data.number}`} onClick={() => { openRecord(record, 'details'); setTimeout(() => { void printDocument(); }, 450); }} className={voucherIconBtnClass}><Printer size={14} /></button>
                        {record.data.status === 'draft' && canDeleteContracts && (
                          <button title="حذف المسودة" aria-label={`حذف مسودة العقد ${record.data.number}`} onClick={() => deleteDraft(record)} className={voucherIconBtnClass + ' text-red-600'}><Trash2 size={14} /></button>
                        )}
                        {!canDeleteContracts && (
                          <button title="طلب حذف بموافقة المدير" aria-label={`طلب حذف العقد ${record.data.number}`}
                            onClick={() => setChangeRequest({ legacyId: record.id, number: record.data.number, action: 'delete', values: {} })}
                            className={voucherIconBtnClass + ' text-red-600'}><Trash2 size={14} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!filtered.length && (
                <tr><td colSpan={10} className="p-10 text-center font-bold text-slate-400">لا توجد عقود مطابقة.</td></tr>
              )}
            </tbody>
          </table>
          <ListPager total={filtered.length} page={listPage} onPage={setListPage} />
        </div>
      </>
    );
  }

  const toolbar = (
    <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-300 bg-white p-3">
      <button onClick={() => setViewMode(recordId ? 'details' : 'list')} className={voucherBtnClass}>
        <ArrowRight size={14} /> {recordId ? 'تفاصيل العقد' : 'رجوع للعقود'}
      </button>
      <StatusBadge status={contract.status || 'approved'} />
      <span className="rounded border border-slate-300 bg-slate-50 px-2 py-1 font-black text-brand-navy">
        {contract.number || 'رقم العقد يُحجز عند الحفظ'}
      </span>
      {openAmendment && <span className="rounded bg-amber-100 px-2 py-1 text-[11px] font-black text-amber-800">ملحق مسودة {openAmendment.number}</span>}
      <DocumentPermissionStrip documentType="contract" />
      <span className="flex-1" />
      {recordId && !canEditContracts && (
        <button onClick={() => setChangeRequest({
          legacyId: recordId, number: contract.number, action: 'edit',
          values: {
            total_value: contract.totalValue, location: contract.location,
            expected_delivery_date: contract.expectedDeliveryDate,
            internal_notes: (contract as any).internalNotes || '',
          },
        })} className={voucherBtnClass}><Pencil size={14} /> طلب تعديل</button>
      )}
      {recordId && !canDeleteContracts && (
        <button onClick={() => setChangeRequest({
          legacyId: recordId, number: contract.number, action: 'delete', values: {},
        })} className={voucherBtnClass + ' border-red-300 text-red-700'}>
          <Trash2 size={14} /> طلب حذف</button>
      )}
      <button title={!recordId || dirty ? 'احفظ العقد أولًا' : 'طباعة A4'}
        disabled={!recordId || dirty}
        onClick={() => { setViewMode('details'); setTimeout(() => { void printDocument(); }, 450); }}
        className={voucherBtnClass}><Printer size={14} /> طباعة</button>
      <ShareButton elementId="printable-area" fileName={`عقد_${contract.number || 'بدون-رقم'}`} documentTitle={`عقد رقم ${contract.number || ''}`} documentType="contract" documentLabel="العقد" documentNumber={contract.number || ''} recipientName={contract.secondPartyName || ''} disabled={!recordId || dirty || saving} disabledTitle="احفظ العقد أولًا لإرساله عبر واتساب" />
      {editable && (
        <button disabled={saving} onClick={() => save()} className={voucherBtnPrimaryClass}>
          <Save size={14} /> {openAmendment ? 'حفظ الملحق' : 'حفظ كمسودة'}
        </button>
      )}
      {contract.status === 'draft' && canApproveContracts && (
        <button disabled={saving} onClick={approveContract} className={voucherBtnNavyClass}>
          <CheckCircle2 size={14} /> اعتماد العقد
        </button>
      )}
      {openAmendment && (
        <>
          <button disabled={saving} onClick={cancelAmendment} className={voucherBtnClass}><X size={14} /> إلغاء الملحق</button>
          <button disabled={saving} onClick={approveAmendment} className={voucherBtnNavyClass}>
            <CheckCircle2 size={14} /> اعتماد الملحق
          </button>
        </>
      )}
      {!editable && canEditContracts && (contract.status === 'approved' || contract.status === 'active') && (
        <button disabled={saving} onClick={startAmendment} className={voucherBtnNavyClass}>
          <FileSignature size={14} /> ملحق تعديل
        </button>
      )}
    </div>
  );

  if (viewMode === 'editor') {
    const termsTotal = paymentTermsPercentageTotal(contract.paymentTerms || []);
    const termsWithAmounts = paymentTermAmounts(contract.paymentTerms || [], contract.totalValue);
    return shell(
      <>
        {toolbar}
        <div className="hidden" aria-hidden="true"><ContractPrintDocument contract={contract} specs={specs} config={config} /></div>
        {!editable && (
          <div className="no-print mb-3 rounded-md border border-amber-300 bg-amber-50 p-3 font-bold text-amber-900">
            {contract.status === 'ended' || contract.status === 'cancelled'
              ? 'هذا العقد منتهٍ أو ملغي، وهو للقراءة والطباعة فقط.'
              : 'العقد المعتمد لا يُعدّل مباشرة؛ التعديل يكون بملحق تعديل معتمد حتى لا يتغير بصمت.'}
          </div>
        )}
        <fieldset disabled={!editable} className="min-w-0">
          <div className="no-print mb-3 flex flex-wrap gap-2">
            {([['details', 'البيانات الأساسية'], ['specs', 'المواصفات الفنية'],
              ['payments', 'الدفعات المالية'], ['legal', 'البنود القانونية']] as const).map(([value, label]) => (
              <button key={value} onClick={() => setActiveTab(value)}
                className={activeTab === value ? voucherBtnNavyClass : voucherBtnClass}>{label}</button>
            ))}
          </div>

          {activeTab === 'details' && (
            <div className="grid gap-3 lg:grid-cols-2">
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>استيراد وربط</h2>
                <label className={voucherLabelClass}>استيراد من عرض سعر</label>
                <select title="استيراد من عرض سعر" defaultValue="" className={voucherInputClass}
                  onChange={e => void importQuote(savedQuotes.find((q: any) => q.id === e.target.value))}>
                  <option value="" disabled>-- اختر عرض سعر لاستيراد بياناته --</option>
                  {savedQuotes
                    .filter((q: any) => q.details?.status === 'accepted'
                      && (!q.details?.expiryDate || q.details.expiryDate >= today()))
                    .map((q: any) => (
                    <option key={q.id} value={q.id}>{q.details?.number || q.id} - {q.details?.customerName || 'عميل'} (مقبول)</option>
                  ))}
                </select>
                <label className={voucherLabelClass + ' mt-3'}>ربط العقد بعميل مسجل</label>
                <select title="اختر العميل" value={contract.customerId || ''} className={voucherInputClass}
                  onChange={e => selectCustomer(e.target.value)}>
                  <option value="">-- اختر العميل --</option>
                  {customers.map((c: any) => <option key={c.id} value={c.id}>{c.fullName}</option>)}
                </select>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div>
                    <label className={voucherLabelClass}>رقم العقد</label>
                    <input title="رقم العقد" value={contract.number || 'يُحجز عند الحفظ'} readOnly
                      className={voucherInputClass + ' bg-slate-100 font-black text-brand-navy'} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>مرجع عرض السعر</label>
                    <input title="مرجع عرض السعر" value={contract.quoteNumber || ''} placeholder="Q-…"
                      onChange={e => update({ quoteNumber: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>تاريخ العقد</label>
                    <input title="تاريخ العقد" type="date" value={contract.date}
                      onChange={e => update({ date: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>التسليم المتوقع</label>
                    <input title="التسليم المتوقع" type="date" value={contract.expectedDeliveryDate || ''}
                      onChange={e => update({ expectedDeliveryDate: e.target.value })} className={voucherInputClass} />
                  </div>
                </div>
              </section>

              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>الطرف الأول (من إعدادات الشركة)</h2>
                <dl className="grid grid-cols-2 gap-2 text-[13px]">
                  {[['الاسم القانوني', LEGAL_NAME], ['الاسم التجاري', config.headerTitle || 'جيلكو للمصاعد'],
                    ['السجل التجاري', config.commercialRegistration || '—'],
                    ['الرقم الضريبي', config.taxNumber || '—']].map(([label, value]) => (
                    <div key={label} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                      <dt className="text-[11px] font-black text-slate-500">{label}</dt>
                      <dd className="font-black text-brand-navy">{value}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-[11px] font-bold text-slate-500">
                  تُقرأ من ملف الشركة في الإعدادات وتطبع كما هي؛ لا تُحرر من العقد.
                </p>
              </section>

              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>الطرف الثاني (العميل)</h2>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className={voucherLabelClass}>اسم العميل *</label>
                    <input title="اسم العميل" value={contract.secondPartyName} placeholder="اسم العميل"
                      onChange={e => update({ secondPartyName: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>الممثل / الصفة</label>
                    <input title="ممثل الطرف الثاني" value={contract.secondPartyRepresentative || ''} placeholder="الاسم والصفة"
                      onChange={e => update({ secondPartyRepresentative: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>الهوية / السجل</label>
                    <input title="هوية الطرف الثاني" value={contract.secondPartyNationalId || ''} placeholder="رقم الهوية أو السجل"
                      onChange={e => update({ secondPartyNationalId: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={voucherLabelClass}>الموقع / المدينة</label>
                    <input title="الموقع" value={contract.location} placeholder="الموقع"
                      onChange={e => update({ location: e.target.value })} className={voucherInputClass} />
                  </div>
                </div>
              </section>

              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>قيمة العقد والتنفيذ</h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={voucherLabelClass}>القيمة قبل الضريبة *</label>
                    <input title="قيمة العقد قبل الضريبة" type="number" min="0" step="0.01"
                      value={contract.valueBeforeTax || ''} placeholder="0.00"
                      onChange={e => updateBeforeTax(Number(e.target.value) || 0)}
                      className={voucherInputClass + ' font-black text-brand-teal'} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>ضريبة القيمة المضافة 15%</label>
                    <input title="ضريبة العقد" value={money(contract.taxAmount || 0)} readOnly
                      className={voucherInputClass + ' bg-slate-100 font-black'} />
                  </div>
                  <div className="col-span-2">
                    <label className={voucherLabelClass}>الإجمالي شامل الضريبة</label>
                    <input title="إجمالي العقد شامل الضريبة" value={money(contract.totalValue)} readOnly
                      className={voucherInputClass + ' bg-brand-navy text-base font-black text-white'} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>عدد المصاعد</label>
                    <input title="عدد المصاعد" type="number" min="1" value={contract.elevatorCount || 1}
                      onChange={e => update({ elevatorCount: Number(e.target.value) || 1 })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>مدة التنفيذ (أشهر)</label>
                    <input title="مدة التنفيذ" type="number" min="0" value={contract.durationMonths}
                      onChange={e => update({ durationMonths: Number(e.target.value) || 0 })} className={voucherInputClass} />
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'specs' && (
            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>المواصفات الفنية</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(specsDb).map(([key, opts]) => (
                  <div key={key}>
                    <label className={voucherLabelClass}>{SPEC_LABELS[key] || key}</label>
                    <div className="flex gap-2">
                      <select title={SPEC_LABELS[key] || key}
                        value={specs[key as keyof TechnicalSpecs] || ''}
                        onChange={e => setSpecs({ ...specs, [key]: e.target.value })}
                        className={voucherInputClass}>
                        <option value="">-- اختر --</option>
                        {(opts as string[]).map(opt => <option key={opt} value={opt}>{opt}</option>)}
                      </select>
                      {(key === 'doors' || key === 'externalDoors') && (
                        <input title="عدد الأبواب" type="number" min="1" className={voucherInputClass + ' w-20 text-center'}
                          value={key === 'doors' ? contract.internalDoorsCount || 1 : contract.externalDoorsCount || 1}
                          onChange={e => update(key === 'doors'
                            ? { internalDoorsCount: Number(e.target.value) || 1 }
                            : { externalDoorsCount: Number(e.target.value) || 1 })} />
                      )}
                    </div>
                  </div>
                ))}
                <div>
                  <label className={voucherLabelClass}>أكسس كنترول (اختياري)</label>
                  <select title="أكسس كنترول" value={contract.accessControl || ''} className={voucherInputClass}
                    onChange={e => update({ accessControl: e.target.value })}>
                    <option value="">بدون</option>
                    {ACCESS_CONTROL_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                </div>
              </div>
            </section>
          )}

          {activeTab === 'payments' && (
            <section className={voucherSectionClass}>
              <h2 className={voucherSectionTitleClass}>جدول الدفعات المالية</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-[13px]">
                  <thead><tr>
                    <th className={voucherThClass}>الدفعة</th><th className={voucherThClass}>النسبة %</th>
                    <th className={voucherThClass}>المبلغ شامل الضريبة</th><th className={voucherThClass}>الحالة</th>
                    <th className={voucherThClass}>إجراء</th>
                  </tr></thead>
                  <tbody>
                    {termsWithAmounts.map((term: any, index: number) => (
                      <tr key={index}>
                        <td className={voucherTdClass}>
                          <input title="اسم الدفعة" value={term.name} className={voucherInputClass}
                            onChange={e => {
                              const paymentTerms = [...(contract.paymentTerms || [])];
                              paymentTerms[index] = { ...paymentTerms[index], name: e.target.value };
                              update({ paymentTerms });
                            }} />
                        </td>
                        <td className={voucherTdClass}>
                          <input title="نسبة الدفعة" type="number" min="0" step="0.01" value={term.percentage}
                            className={voucherInputClass + ' w-24 text-center'}
                            onChange={e => {
                              const paymentTerms = [...(contract.paymentTerms || [])];
                              paymentTerms[index] = { ...paymentTerms[index], percentage: Number(e.target.value) || 0 };
                              update({ paymentTerms });
                            }} />
                        </td>
                        <td className={voucherTdClass + ' whitespace-nowrap font-black'}>{money(term.amount)}</td>
                        <td className={voucherTdClass}>
                          <select title="حالة الدفعة" value={term.status || 'upcoming'} className={voucherInputClass + ' w-32'}
                            onChange={e => {
                              const paymentTerms = [...(contract.paymentTerms || [])];
                              paymentTerms[index] = { ...paymentTerms[index], status: e.target.value as any };
                              update({ paymentTerms });
                            }}>
                            <option value="upcoming">قادمة</option><option value="due">مستحقة</option>
                            <option value="claimed">مطالب بها</option><option value="paid">مدفوعة</option>
                          </select>
                        </td>
                        <td className={voucherTdClass}>
                          <button title="حذف الدفعة" aria-label="حذف الدفعة" className={voucherIconBtnClass + ' text-red-600'}
                            onClick={() => update({ paymentTerms: (contract.paymentTerms || []).filter((_, i) => i !== index) })}>
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button className={voucherBtnClass}
                  onClick={() => update({ paymentTerms: [...(contract.paymentTerms || []), { name: 'دفعة جديدة', percentage: 0, status: 'upcoming' }] })}>
                  <Plus size={14} /> إضافة دفعة
                </button>
                <span className={`font-black ${Math.abs(termsTotal - 100) <= 0.01 ? 'text-brand-teal' : 'text-red-700'}`}>
                  مجموع النسب: {termsTotal}% {Math.abs(termsTotal - 100) <= 0.01 ? '✓' : '— يجب أن يساوي 100% قبل الحفظ'}
                </span>
                <span className="font-black text-brand-navy">إجمالي العقد: {money(contract.totalValue)}</span>
              </div>
            </section>
          )}

          {activeTab === 'legal' && (
            <div className="grid gap-3">
              {([
                ['التزامات الطرف الأول (الشركة)', 'firstPartyObligations'],
                ['التزامات الطرف الثاني (العميل)', 'secondPartyObligations'],
                ['التسليم والضمان والصيانة', 'handoverAndWarranty'],
              ] as const).map(([label, field]) => (
                <section key={field} className={voucherSectionClass}>
                  <h2 className={voucherSectionTitleClass}>{label}</h2>
                  <textarea title={label} value={contract[field] || ''} rows={field === 'handoverAndWarranty' ? 10 : 6}
                    onChange={e => update({ [field]: e.target.value } as Partial<ContractData>)}
                    className={voucherInputClass + ' leading-6'} />
                </section>
              ))}
              <section className={voucherSectionClass}>
                <h2 className={voucherSectionTitleClass}>مدة الأعمال وملاحظات داخلية</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={voucherLabelClass}>مدة تنفيذ الأعمال</label>
                    <input title="مدة تنفيذ الأعمال" value={contract.worksDuration || ''}
                      onChange={e => update({ worksDuration: e.target.value })} className={voucherInputClass} />
                  </div>
                  <div>
                    <label className={voucherLabelClass}>ملاحظات داخلية (لا تطبع)</label>
                    <input title="ملاحظات داخلية" value={contract.internalNotes || ''} placeholder="ملاحظة للمكتب فقط"
                      onChange={e => update({ internalNotes: e.target.value })} className={voucherInputClass} />
                  </div>
                </div>
              </section>
            </div>
          )}
        </fieldset>
      </>
    );
  }

  const totals = totalsFor(contract);
  return shell(
    <>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-300 bg-white p-3">
        <button onClick={() => setViewMode('list')} className={voucherBtnClass}><ArrowRight size={14} /> رجوع للعقود</button>
        <b className="text-brand-navy">تفاصيل العقد {contract.number}</b>
        <StatusBadge status={contract.status || 'approved'} />
        <span className="flex-1" />
        {contract.status === 'approved' && (
          <button disabled={saving} onClick={() => transition('active')} className={voucherBtnClass}>تفعيل (ساري)</button>
        )}
        {contract.status === 'active' && (
          <button disabled={saving} onClick={() => transition('ended')} className={voucherBtnClass}>إنهاء العقد</button>
        )}
        {(contract.status === 'approved' || contract.status === 'active') && !openAmendment && (
          <button disabled={saving} onClick={startAmendment} className={voucherBtnClass}>
            <FileSignature size={14} /> ملحق عقد
          </button>
        )}
        {contract.status !== 'cancelled' && contract.status !== 'ended' && (
          <button disabled={saving} onClick={() => transition('cancelled')} className={voucherBtnClass + ' text-red-700'}>إلغاء العقد</button>
        )}
        <button title={dirty ? 'احفظ العقد أولًا' : 'طباعة A4'} disabled={dirty}
          onClick={() => { void printDocument(); }} className={voucherBtnNavyClass}>
          <Printer size={14} /> طباعة A4
        </button>
        <ShareButton
          elementId="printable-area"
          fileName={`عقد_${contract.number || 'بدون-رقم'}`}
          documentTitle={`عقد رقم ${contract.number || ''}`}
          documentType="contract"
          documentLabel="العقد"
          documentNumber={contract.number || ''}
          recipientName={contract.secondPartyName || ''}
          disabled={dirty || saving}
          disabledTitle="احفظ العقد أولًا لإرساله عبر واتساب"
        />
      </div>

      <div className="no-print mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ['قيمة العقد شاملة الضريبة', money(contract.totalValue), 'text-brand-navy'],
          ['المطالب به حتى الآن', money(totals.claimedAmount), 'text-brand-teal'],
          ['المتبقي للمطالبة', money(totals.remainingAmount), 'text-red-700'],
          ['التسليم المتوقع', contract.expectedDeliveryDate || '—', 'text-brand-navy'],
        ].map(([label, value, color]) => (
          <div key={label} className="rounded-md border border-slate-300 bg-white p-3.5">
            <small className="mb-1 block text-xs font-extrabold text-slate-500">{label}</small>
            <b className={`text-xl font-black ${color}`}>{value}</b>
          </div>
        ))}
      </div>
      <div className="no-print mb-3 rounded-md border border-slate-300 bg-white p-3">
        <div className="mb-1 flex justify-between text-xs font-black text-slate-600">
          <span>نسبة المطالب به من قيمة العقد</span><span>{totals.claimedPercentage.toFixed(1)}%</span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full bg-brand-teal" style={{ width: `${totals.claimedPercentage}%` }} />
        </div>
        <p className="mt-2 text-[11px] font-bold text-slate-500">
          قبل الضريبة {money(contract.valueBeforeTax || 0)} + ضريبة 15% {money(contract.taxAmount || 0)}
          {' '}• مدفوع من المطالبات {money(totals.paidAmount)}
        </p>
      </div>

      <section className={voucherSectionClass + ' no-print mb-3'}>
        <h2 className={voucherSectionTitleClass}>المطالبات المالية المرتبطة بالعقد</h2>
        {contract.status !== 'cancelled' && contract.status !== 'ended' && (
          <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div>
              <label className={voucherLabelClass}>مبلغ المطالبة</label>
              <input title="مبلغ المطالبة" type="number" min="0" step="0.01" value={claimForm.amount}
                onChange={e => setClaimForm({ ...claimForm, amount: e.target.value })} className={voucherInputClass} />
            </div>
            <div className="col-span-2 lg:col-span-1">
              <label className={voucherLabelClass}>وصف الدفعة</label>
              <input title="وصف المطالبة" value={claimForm.description} placeholder="الدفعة الثانية — توريد السكك"
                onChange={e => setClaimForm({ ...claimForm, description: e.target.value })} className={voucherInputClass} />
            </div>
            <div>
              <label className={voucherLabelClass}>التاريخ</label>
              <input title="تاريخ المطالبة" type="date" value={claimForm.date}
                onChange={e => setClaimForm({ ...claimForm, date: e.target.value })} className={voucherInputClass} />
            </div>
            <div className="flex items-end">
              <button onClick={createClaim} disabled={creatingClaim} className={voucherBtnPrimaryClass + ' w-full'}>
                <Plus size={14} /> {creatingClaim ? 'جارٍ الإنشاء…' : 'مطالبة مالية'}
              </button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[13px]">
            <thead><tr>
              {['رقم المطالبة', 'التاريخ', 'الوصف', 'المبلغ', 'الحالة'].map(head => (
                <th key={head} className={voucherThClass}>{head}</th>
              ))}
            </tr></thead>
            <tbody>
              {totals.claims.map((claim: any) => (
                <tr key={claim.id}>
                  <td className={voucherTdClass + ' font-black text-brand-navy'}>{claim.number}</td>
                  <td className={voucherTdClass}>{claim.date}</td>
                  <td className={voucherTdClass + ' whitespace-normal'}>{claim.description}</td>
                  <td className={voucherTdClass + ' font-black'}>{money(claim.claimAmount)}</td>
                  <td className={voucherTdClass}>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${claim.status === 'paid' ? 'bg-teal-100 text-teal-800' : 'bg-amber-100 text-amber-800'}`}>
                      {claim.status === 'paid' ? 'مدفوعة' : 'مستحقة'}
                    </span>
                  </td>
                </tr>
              ))}
              {!totals.claims.length && (
                <tr><td colSpan={5} className="p-6 text-center font-bold text-slate-400">لا مطالبات مرتبطة بهذا العقد بعد.</td></tr>
              )}
              {(() => {
                const unlinked = (claims || []).filter((claim: any) => {
                  const row = claim?.data || claim;
                  return row && row.status !== 'cancelled'
                    && !row.contractId && !row.contractNumber && !row.projectId;
                });
                if (!unlinked.length) return null;
                const total = unlinked.reduce((sum: number, claim: any) =>
                  sum + (Number((claim?.data || claim)?.claimAmount) || 0), 0);
                return (
                  <tr><td colSpan={5} className="bg-amber-50 p-3 text-center text-xs font-bold text-amber-900">
                    يوجد {unlinked.length} مطالبة غير مربوطة بأي عقد ({money(total)}).
                    لا تُربط تلقائيًا؛ اربط كل مطالبة بعقدها من قسم «المطالبات المالية» حتى تظهر هنا.
                  </td></tr>
                );
              })()}
            </tbody>
          </table>
        </div>
      </section>

      {!!(contract.amendments || []).length && (
        <section className={voucherSectionClass + ' no-print mb-3'}>
          <h2 className={voucherSectionTitleClass}>سجل ملاحق التعديل</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-[13px]">
              <thead><tr>
                {['رقم الملحق', 'التاريخ', 'السبب', 'التغييرات', 'القيمة قبل / بعد', 'الحالة'].map(head => (
                  <th key={head} className={voucherThClass}>{head}</th>
                ))}
              </tr></thead>
              <tbody>
                {(contract.amendments || []).map(amendment => (
                  <tr key={amendment.id}>
                    <td className={voucherTdClass + ' font-black text-brand-navy'}>{amendment.number}</td>
                    <td className={voucherTdClass + ' whitespace-nowrap'}>{amendment.date}</td>
                    <td className={voucherTdClass + ' whitespace-normal'}>{amendment.reason}</td>
                    <td className={voucherTdClass + ' whitespace-normal'}>{(amendment.changes || []).join('، ') || '—'}</td>
                    <td className={voucherTdClass}>{money(amendment.previousTotalValue || 0)} ← {money(amendment.newTotalValue ?? contract.totalValue)}</td>
                    <td className={voucherTdClass}>
                      {amendment.status === 'approved' ? 'معتمد' : amendment.status === 'draft' ? 'مسودة مفتوحة' : 'ملغي'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <ContractPrintDocument contract={contract} specs={specs} config={config} />
    </>
  );
};
