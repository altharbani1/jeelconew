import React, { useState } from 'react';
import { CompanyConfig, Customer } from '../types';
import './elevatorSurveyForm.css';

export interface ElevatorSurveyData {
  [key: string]: string;
  customerId?: string;
  customer?: string;
  project?: string;
  site?: string;
}

interface FieldProps {
  fieldKey: string;
  value: string;
  onChange: (key: string, value: string) => void;
  label: string;
  numeric?: boolean;
  limit?: number;
  compact?: boolean;
}

const SurveyField = ({ fieldKey, label, value, onChange, numeric, limit = 48, compact }: FieldProps) => {
  return (
    <label className={compact ? 'survey-field survey-compact' : 'survey-field'}>
      <span>{label}</span>
      <input
        type="text"
        inputMode={numeric ? 'decimal' : undefined}
        maxLength={numeric ? 8 : limit}
        value={value}
        onChange={event => onChange(fieldKey, event.target.value)}
      />
      <span className="survey-value" dir="auto">{value}</span>
    </label>
  );
};

const SurveyChoice = ({ fieldKey, label, value, onChange, options }: Omit<FieldProps, 'numeric' | 'limit' | 'compact'> & { options: string[] }) => (
  <label className="survey-field">
    <span>{label}</span>
    <select value={value} onChange={event => onChange(fieldKey, event.target.value)}>
      <option value="">—</option>
      {value && !options.includes(value) && <option value={value}>{value}</option>}
      {options.map(option => <option key={option} value={option}>{option}</option>)}
    </select>
    <span className="survey-value" dir="auto">{value}</span>
  </label>
);

const landingColumns = ['الطابق', 'جهة الدخول', 'عرض الفتحة', 'ارتفاع الفتحة', 'العرض الصافي للبئر', 'العمق الصافي للبئر'];

const englishLabels: Record<string, string> = {
  "بيانات المشروع والزيارة": "Project and Site Visit",
  "المشروع": "Project",
  "العميل": "Customer",
  "الموقع": "Site",
  "تاريخ القياس": "Survey Date",
  "رقم المقايسة": "Survey No.",
  "رمز المصعد": "Elevator ID",
  "بيانات المصعد والمقاسات بالمليمتر": "Elevator Details and Dimensions (mm)",
  "نوع المصعد": "Elevator Type",
  "عدد الوقفات": "Number of Stops",
  "الحمولة المطلوبة (كجم)": "Required Load (kg)",
  "مشوار المصعد بين منسوبي التشطيب": "Travel Between Finished Floors",
  "عمق الحفرة من تشطيب أدنى وقفة": "Pit Depth from Lowest Finished Landing",
  "العلو الصافي من تشطيب أعلى وقفة": "Headroom from Top Finished Landing",
  "رفع المقاسات عند الوقفات": "Landing Measurements",
  "حالة الموقع والملاحظات": "Site Readiness and Notes",
  "موقع الماكينة أو لوحة التحكم": "Machine or Controller Location",
  "التغذية الكهربائية والتأريض": "Power Supply and Grounding",
  "حالة الحفرة والعزل": "Pit Condition and Waterproofing",
  "العوائق المرصودة": "Observed Obstructions",
  "الأعمال المطلوبة قبل التركيب": "Work Required Before Installation",
  "مرجع المخطط أو المرفقات": "Drawing or Attachment Reference",
  "التوقيعات": "Signatures",
  "اسم وتوقيع القائم بالمقايسة": "Surveyor Name and Signature",
  "اسم وتوقيع ممثل الموقع": "Site Representative Name and Signature",
  "يُقاس العلو حتى أدنى عائق علوي. تُسجّل الأبعاد الصافية بعد احتساب التشطيبات.": "Measure headroom to the lowest overhead obstruction. Record clear dimensions after allowing for finishes.",
  "عند اختلاف المقاسات بين وقفات إضافية، تُرفق قراءات تلك الوقفات مع تحديد مرجعها أدناه.": "If dimensions vary at additional landings, attach their readings and record the reference below.",
  "تُراجع المقايسة مع المخطط التنفيذي قبل اعتماد التصنيع أو التركيب.": "Check the survey against the installation drawings before approving manufacture or installation."
};

export const ElevatorSurveyForm = ({ config, data, onChange, customers = [] }: { config: CompanyConfig; data?: ElevatorSurveyData; onChange?: (data: ElevatorSurveyData) => void; customers?: Customer[] }) => {
  const [localData, setLocalData] = useState<ElevatorSurveyData>({});
  const values = data ?? localData;
  const update = (key: string, value: string) => {
    const next = { ...values, [key]: value };
    if (onChange) onChange(next);
    else setLocalData(next);
  };
  const selectCustomer = (customerId: string) => {
    const customer = customers.find(entry => entry.id === customerId);
    const next = { ...values, customerId, customer: customer?.fullName || '', site: customer?.address || values.site || '' };
    if (onChange) onChange(next);
    else setLocalData(next);
  };
  const [english, setEnglish] = useState(false);
  const label = (arabic: string) => english ? englishLabels[arabic] ?? arabic : arabic;
  const columns = english ? ["Landing", "Entrance Side", "Opening Width", "Opening Height", "Clear Shaft Width", "Clear Shaft Depth"] : landingColumns;
  const companyName = english ? config.headerSubtitle || "JILCO ELEVATORS" : config.headerTitle || "جيلكو للمصاعد";
  return <>
    <div className="mb-3 flex items-center gap-2 print:hidden">
      <label htmlFor="survey-language">لغة النموذج / Form language</label>
      <select id="survey-language" value={english ? "en" : "ar"} onChange={event => setEnglish(event.target.value === "en")} className="rounded border bg-white px-2 py-1">
        <option value="ar">العربية</option>
        <option value="en">English</option>
      </select>
    </div>
  <article className="elevator-survey" dir={english ? "ltr" : "rtl"} lang={english ? "en" : "ar"}>
    <header className="survey-header">
      <div>
        <p>{companyName}</p>
        <h2>{english ? "Elevator Site Survey" : "نموذج مقايسة مصعد"}</h2>
        {!english && <span lang="en">Elevator Site Survey</span>}
      </div>
      {config.logo && <img src={config.logo} alt={companyName} />}
    </header>

    <section>
      <h3>{label("بيانات المشروع والزيارة")}</h3>
      <div className="survey-grid">
        <SurveyField fieldKey="project" value={values.project || ''} onChange={update} label={label("المشروع")} />
        <label className="survey-field"><span>{label("العميل")}</span><select value={values.customerId || ""} onChange={event => selectCustomer(event.target.value)}><option value="">{english ? "Select customer" : "اختر العميل"}</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.fullName}</option>)}</select><span className="survey-value">{values.customer || ""}</span></label>
        <SurveyField fieldKey="site" value={values.site || ''} onChange={update} label={label("الموقع")} />
        <SurveyField fieldKey="surveyDate" value={values.surveyDate || ''} onChange={update} label={label("تاريخ القياس")} limit={20} />
        <SurveyField fieldKey="surveyNumber" value={values.surveyNumber || ''} onChange={update} label={label("رقم المقايسة")} limit={24} />
        <SurveyField fieldKey="elevatorId" value={values.elevatorId || ''} onChange={update} label={label("رمز المصعد")} limit={24} />
      </div>
    </section>

    <section>
      <h3>{label("بيانات المصعد والمقاسات بالمليمتر")}</h3>
      <div className="survey-grid">
        <SurveyChoice fieldKey="elevatorType" value={values.elevatorType || ''} onChange={update} label={label("نوع المصعد")} options={english ? ['Passenger', 'Service', 'Freight', 'Hospital', 'Home'] : ['ركاب', 'خدمة', 'بضائع', 'مستشفى', 'منزلي']} />
        <SurveyChoice fieldKey="stops" value={values.stops || ''} onChange={update} label={label("عدد الوقفات")} options={Array.from({ length: 30 }, (_, index) => String(index + 1))} />
        <SurveyChoice fieldKey="capacity" value={values.capacity || ''} onChange={update} label={label("الحمولة المطلوبة (كجم)")} options={['320', '400', '450', '630', '800', '1000', '1275', '1600', '2000']} />
        <SurveyField fieldKey="travel" value={values.travel || ''} onChange={update} label={label("مشوار المصعد بين منسوبي التشطيب")} numeric />
        <SurveyField fieldKey="pit" value={values.pit || ''} onChange={update} label={label("عمق الحفرة من تشطيب أدنى وقفة")} numeric />
        <SurveyField fieldKey="headroom" value={values.headroom || ''} onChange={update} label={label("العلو الصافي من تشطيب أعلى وقفة")} numeric />
      </div>
      <p className="survey-note">{label("يُقاس العلو حتى أدنى عائق علوي. تُسجّل الأبعاد الصافية بعد احتساب التشطيبات.")}</p>
    </section>

    <section>
      <h3>{label("رفع المقاسات عند الوقفات")}</h3>
      <table>
        <thead><tr>{columns.map((label, column) => <th key={column} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: 6 }, (_, index) => (
            <tr key={index}>
              {columns.map((label, column) => (
                <td key={column}><SurveyField fieldKey={`landing.${index}.${column}`} value={values[`landing.${index}.${column}`] || ''} onChange={update} label={english ? `Row ${index + 1}, ${label}` : `صف ${index + 1}، ${label}`} numeric={column >= 2} limit={15} compact /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="survey-note">{label("عند اختلاف المقاسات بين وقفات إضافية، تُرفق قراءات تلك الوقفات مع تحديد مرجعها أدناه.")}</p>
    </section>

    <section>
      <h3>{label("حالة الموقع والملاحظات")}</h3>
      <div className="survey-grid">
        <SurveyField fieldKey="controller" value={values.controller || ''} onChange={update} label={label("موقع الماكينة أو لوحة التحكم")} />
        <SurveyField fieldKey="power" value={values.power || ''} onChange={update} label={label("التغذية الكهربائية والتأريض")} />
        <SurveyField fieldKey="pitCondition" value={values.pitCondition || ''} onChange={update} label={label("حالة الحفرة والعزل")} />
        <SurveyField fieldKey="obstacles" value={values.obstacles || ''} onChange={update} label={label("العوائق المرصودة")} />
        <SurveyField fieldKey="siteWork" value={values.siteWork || ''} onChange={update} label={label("الأعمال المطلوبة قبل التركيب")} />
        <SurveyField fieldKey="attachment" value={values.attachment || ''} onChange={update} label={label("مرجع المخطط أو المرفقات")} />
      </div>
    </section>

    <section>
      <h3>{label("التوقيعات")}</h3>
      <div className="survey-signatures">
        <SurveyField fieldKey="surveyor" value={values.surveyor || ''} onChange={update} label={label("اسم وتوقيع القائم بالمقايسة")} />
        <SurveyField fieldKey="siteRepresentative" value={values.siteRepresentative || ''} onChange={update} label={label("اسم وتوقيع ممثل الموقع")} />
      </div>
      <p className="survey-note">{label("تُراجع المقايسة مع المخطط التنفيذي قبل اعتماد التصنيع أو التركيب.")}</p>
    </section>
  </article>
  </>;
};
