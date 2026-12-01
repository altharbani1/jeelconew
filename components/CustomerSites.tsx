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
  if (hasPermission('view_quotes') && uniqueName) {
    for (const quote of quotes.filter(entry => entry.details?.customerName?.trim() === name)) {
      documents.push({
        key: 'quote-' + quote.id, title: 'عرض سعر ' + quote.details.number, date: quote.details.date,
        site: siteLabel(quote.details.projectName),
        fields: [['نوع المصعد', quote.techSpecs?.elevatorType], ['الوقفات', quote.techSpecs?.stops],
          ['الحمولة', quote.techSpecs?.capacity], ['عدد البنود', quote.items?.length]],
      });
    }
  }
  const sites = new Map<string, SiteDocument[]>();
  for (const doc of documents) {
    const group = sites.get(doc.site);
    if (group) group.push(doc);
    else sites.set(doc.site, [doc]);
  }
  return <section className="flex-1 overflow-auto space-y-4">
    {!uniqueName && <p className="rounded bg-amber-50 p-3 text-sm">لتشابه أسماء العملاء، نعرض المستندات المرتبطة بمعرّف العميل فقط.</p>}
    {!sites.size && <p className="rounded-xl bg-white p-6">لا توجد مستندات مواقع مرتبطة بهذا العميل ضمن صلاحياتك.</p>}
    {Array.from(sites, ([site, records]) => <article key={site} className="rounded-xl border bg-white p-4">
      <h2 className="mb-3 font-bold text-jilco-900">{site}</h2>
      {records.map(doc => <details key={doc.key} className="border-t py-2">
        <summary className="cursor-pointer font-bold">{doc.title} <small className="font-normal">{doc.date}</small></summary>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {doc.fields.filter(([, value]) => value != null && value !== '').map(([label, value]) =>
            <div key={label}><dt className="text-xs text-gray-500">{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </details>)}
    </article>)}
  </section>;
}
