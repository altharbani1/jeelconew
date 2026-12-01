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

export const ElevatorSurveyForm = ({ config }: { config: CompanyConfig }) => (
  <article className="elevator-survey" dir="rtl" lang="ar">
    <header className="survey-header">
      <div>
        <p>{config.headerTitle || 'جيلكو للمصاعد'}</p>
        <h2>نموذج مقايسة مصعد</h2>
        <span lang="en">Elevator Site Survey</span>
      </div>
      {config.logo && <img src={config.logo} alt={config.headerTitle || 'جيلكو للمصاعد'} />}
    </header>

    <section>
      <h3>بيانات المشروع والزيارة</h3>
      <div className="survey-grid">
        <SurveyField label="المشروع" />
        <SurveyField label="العميل" />
        <SurveyField label="الموقع" />
        <SurveyField label="تاريخ القياس" limit={20} />
        <SurveyField label="رقم المقايسة" limit={24} />
        <SurveyField label="رمز المصعد" limit={24} />
      </div>
    </section>

    <section>
      <h3>بيانات المصعد والمقاسات بالمليمتر</h3>
      <div className="survey-grid">
        <SurveyField label="نوع المصعد" />
        <SurveyField label="عدد الوقفات" numeric />
        <SurveyField label="الحمولة المطلوبة (كجم)" numeric />
        <SurveyField label="مشوار المصعد بين منسوبي التشطيب" numeric />
        <SurveyField label="عمق الحفرة من تشطيب أدنى وقفة" numeric />
        <SurveyField label="العلو الصافي من تشطيب أعلى وقفة" numeric />
      </div>
      <p className="survey-note">يُقاس العلو حتى أدنى عائق علوي. تُسجّل الأبعاد الصافية بعد احتساب التشطيبات.</p>
    </section>

    <section>
      <h3>رفع المقاسات عند الوقفات</h3>
      <table>
        <thead><tr>{landingColumns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {Array.from({ length: 6 }, (_, index) => (
            <tr key={index}>
              {landingColumns.map((label, column) => (
                <td key={label}><SurveyField label={`صف ${index + 1}، ${label}`} numeric={column >= 2} limit={15} compact /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="survey-note">عند اختلاف المقاسات بين وقفات إضافية، تُرفق قراءات تلك الوقفات مع تحديد مرجعها أدناه.</p>
    </section>

    <section>
      <h3>حالة الموقع والملاحظات</h3>
      <div className="survey-grid">
        <SurveyField label="موقع الماكينة أو لوحة التحكم" />
        <SurveyField label="التغذية الكهربائية والتأريض" />
        <SurveyField label="حالة الحفرة والعزل" />
        <SurveyField label="العوائق المرصودة" />
        <SurveyField label="الأعمال المطلوبة قبل التركيب" />
        <SurveyField label="مرجع المخطط أو المرفقات" />
      </div>
    </section>

    <section>
      <h3>التوقيعات</h3>
      <div className="survey-signatures">
        <SurveyField label="اسم وتوقيع القائم بالمقايسة" />
        <SurveyField label="اسم وتوقيع ممثل الموقع" />
      </div>
      <p className="survey-note">تُراجع المقايسة مع المخطط التنفيذي قبل اعتماد التصنيع أو التركيب.</p>
    </section>
  </article>
);
