import React, { useState } from 'react';
import { CompanyConfig } from '../types';
import './elevatorSurveyForm.css';

interface FieldProps {
  label: string;
  numeric?: boolean;
  limit?: number;
  compact?: boolean;
}

const SurveyField = ({ label, numeric, limit = 48, compact }: FieldProps) => {
  const [value, setValue] = useState('');
  return (
    <label className={compact ? 'survey-field survey-compact' : 'survey-field'}>
      <span>{label}</span>
      <input
        type="text"
        inputMode={numeric ? 'decimal' : undefined}
        maxLength={numeric ? 8 : limit}
        value={value}
        onChange={event => setValue(event.target.value)}
      />
      <span className="survey-value" dir="auto">{value}</span>
    </label>
  );
};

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

export const ElevatorSurveyForm = ({ config }: { config: CompanyConfig }) => {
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
        <SurveyField label={label("المشروع")} />
        <SurveyField label={label("العميل")} />
        <SurveyField label={label("الموقع")} />
        <SurveyField label={label("تاريخ القياس")} limit={20} />
        <SurveyField label={label("رقم المقايسة")} limit={24} />
        <SurveyField label={label("رمز المصعد")} limit={24} />
      </div>
    </section>

    <section>
      <h3>{label("بيانات المصعد والمقاسات بالمليمتر")}</h3>
      <div className="survey-grid">
        <SurveyField label={label("نوع المصعد")} />
        <SurveyField label={label("عدد الوقفات")} numeric />
        <SurveyField label={label("الحمولة المطلوبة (كجم)")} numeric />
        <SurveyField label={label("مشوار المصعد بين منسوبي التشطيب")} numeric />
        <SurveyField label={label("عمق الحفرة من تشطيب أدنى وقفة")} numeric />
        <SurveyField label={label("العلو الصافي من تشطيب أعلى وقفة")} numeric />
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
                <td key={column}><SurveyField label={english ? `Row ${index + 1}, ${label}` : `صف ${index + 1}، ${label}`} numeric={column >= 2} limit={15} compact /></td>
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
        <SurveyField label={label("موقع الماكينة أو لوحة التحكم")} />
        <SurveyField label={label("التغذية الكهربائية والتأريض")} />
        <SurveyField label={label("حالة الحفرة والعزل")} />
        <SurveyField label={label("العوائق المرصودة")} />
        <SurveyField label={label("الأعمال المطلوبة قبل التركيب")} />
        <SurveyField label={label("مرجع المخطط أو المرفقات")} />
      </div>
    </section>

    <section>
      <h3>{label("التوقيعات")}</h3>
      <div className="survey-signatures">
        <SurveyField label={label("اسم وتوقيع القائم بالمقايسة")} />
        <SurveyField label={label("اسم وتوقيع ممثل الموقع")} />
      </div>
      <p className="survey-note">{label("تُراجع المقايسة مع المخطط التنفيذي قبل اعتماد التصنيع أو التركيب.")}</p>
    </section>
  </article>
  </>;
};
