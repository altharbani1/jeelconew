import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useMaintenance } from '../contexts/MaintenanceContext';
import { useProject } from '../contexts/ProjectContext';
import { useSales } from '../contexts/SalesContext';
import type { Customer, WarrantyData } from '../types';

interface SiteDocument {
  key: string;
  site: string;
  title: string;
  date?: string;
  fields: Array<[string, string | number | undefined]>;
}

export function CustomerSites({ customer }: { customer: Customer }) {
  const { customers, quotes } = useSales();
  const { contracts } = useMaintenance();
  const { warranties } = useProject();
  const { hasPermission } = useAuth();
  const name = customer.fullName.trim();
  const uniqueName = name && customers.filter(entry => entry.fullName?.trim() === name).length === 1;
  const documents: SiteDocument[] = [];
  const siteLabel = (project?: string, address?: string) =>
    [project?.trim(), address?.trim()].filter(Boolean).join(' · ') || 'موقع غير محدد';

  if (hasPermission('view_maintenance')) {
    for (const contract of contracts.filter(entry => entry.customerId === customer.id)) {
      documents.push({
        key: 'contract-' + contract.id, title: 'عقد صيانة ' + contract.number, date: contract.startDate,
        site: siteLabel(contract.projectName, contract.location),
        fields: [['نوع المصعد', contract.elevatorType], ['عدد المصاعد', contract.elevatorCount],
          ['رقم الماكينة', contract.machineNumber], ['الوقفات', contract.stops], ['الحمولة', contract.capacity],
          ['نهاية العقد', contract.endDate], ['الزيارات السنوية', contract.visitsPerYear]],
      });
    }
  }
  if (hasPermission('view_warranties')) {
    for (const warranty of warranties as WarrantyData[]) {
      const linked = contracts.filter(entry => entry.warrantyId === warranty.id);
      if (linked.length ? !linked.every(entry => entry.customerId === customer.id)
        : !(uniqueName && warranty.customerName?.trim() === name)) continue;
      documents.push({
        key: 'warranty-' + warranty.id, title: 'شهادة ضمان ' + warranty.certificateNumber, date: warranty.date,
        site: siteLabel(warranty.projectName, warranty.location),
        fields: [['نوع المصعد', warranty.elevatorType], ['عدد المصاعد', warranty.elevatorCount],
          ['رقم الماكينة', warranty.machineNumber], ['الوقفات', warranty.stops], ['الحمولة', warranty.capacity],
          ['بداية الضمان', warranty.warrantyStartDate], ['نهاية الضمان', warranty.warrantyEndDate]],
      });
    }
  }
  if (hasPermission('view_quotes')) {
    for (const quote of quotes.filter(entry => entry.details?.customerId ? entry.details.customerId === customer.id : entry.customerId ? entry.customerId === customer.id : uniqueName && entry.details?.customerName?.trim() === name)) {
      documents.push({
        key: 'quote-' + quote.id, title: 'عرض سعر ' + quote.details.number, date: quote.details.date,
        site: siteLabel(quote.details.projectName),
        fields: [['نوع المصعد', quote.techSpecs?.elevatorType], ['الوقفات', quote.techSpecs?.stops],
          ['الحمولة', quote.techSpecs?.capacity], ['عدد البنود', quote.items?.length]],
      });
    }
  }
  const sites = new Map<string, { label: string; records: SiteDocument[] }>();
  for (const doc of documents) {
    // A quote often carries only the project name while its contract also
    // carries the address; group both under the same site.
    const key = doc.site.split(' · ')[0].trim();
    const group = sites.get(key);
    if (group) {
      group.records.push(doc);
      if (doc.site.length > group.label.length) group.label = doc.site;
    } else sites.set(key, { label: doc.site, records: [doc] });
  }
  return <section className="space-y-3">
    {!uniqueName && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[13px] font-bold text-amber-900">لتشابه أسماء العملاء، نعرض المستندات المرتبطة بمعرّف العميل فقط.</p>}
    {!sites.size && <p className="rounded-md border border-slate-300 bg-white p-6 text-center font-bold text-slate-500">لا توجد مستندات مواقع مرتبطة بهذا العميل ضمن صلاحياتك.</p>}
    {Array.from(sites, ([site, { label, records }]) => <article key={site} className="rounded-md border border-slate-300 bg-white p-3">
      <h2 className="mb-2.5 inline-block border-b-2 border-brand-teal pb-2 text-sm font-black text-brand-navy">{label}</h2>
      {records.map(doc => <details key={doc.key} className="border-t border-slate-200 py-2">
        <summary className="cursor-pointer text-[13px] font-extrabold text-slate-800">{doc.title} <small className="font-normal">{doc.date}</small></summary>
        <dl className="mt-3 grid grid-cols-2 gap-3 rounded-md bg-slate-50 p-3 sm:grid-cols-3">
          {doc.fields.filter(([, value]) => value != null && value !== '').map(([label, value]) =>
            <div key={label}><dt className="text-xs font-extrabold text-slate-500">{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </details>)}
    </article>)}
  </section>;
}
