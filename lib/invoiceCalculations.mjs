// Halala rounding is decimal and sign-symmetric everywhere (E07/E08):
// 1.005 -> 1.01, -1.005 -> -1.01, 2.675 -> 2.68. The string exponent
// shift rounds the typed decimal, not its binary approximation.
const roundMoney = value => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !numeric) return 0;
  const sign = numeric < 0 ? -1 : 1;
  const abs = Math.abs(numeric);
  const shifted = abs < 1e15 && !String(abs).includes('e')
    ? Number(`${Math.round(`${abs}e2`)}e-2`)
    : Math.round(abs * 100) / 100;
  return sign * shifted;
};
export const roundInvoiceMoney = roundMoney;

// Tax-inclusive default (E06): only an explicit `true` means prices
// include VAT. `false` and a missing/undefined flag (legacy records)
// both mean VAT-exclusive, matching the invoice screen default and
// calculateTaxNoteAmounts.
export const isTaxInclusiveFlag = value => value === true;

export const formatInvoiceMoney = value => roundMoney(value).toLocaleString('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const calculateInvoiceAmounts = (items, discountAmount, isTaxInclusive) => {
  const inclusive = isTaxInclusiveFlag(isTaxInclusive);
  const subtotal = roundMoney((items || []).reduce((sum, item) => sum + roundMoney(item?.total), 0));
  const discount = roundMoney(Math.min(subtotal, Math.max(0, Number(discountAmount) || 0)));
  const taxableAmount = roundMoney(Math.max(0, subtotal - discount));
  const baseAmount = inclusive
    ? roundMoney(taxableAmount / 1.15)
    : taxableAmount;
  const taxAmount = inclusive
    ? roundMoney(taxableAmount - baseAmount)
    : roundMoney(baseAmount * 0.15);
  const grandTotal = inclusive
    ? taxableAmount
    : roundMoney(baseAmount + taxAmount);

  return { subtotal, discount, taxableAmount, baseAmount, taxAmount, grandTotal };
};

const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const teens = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const hundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

function underThousand(number, feminine = false) {
  const parts = [];
  const unitWords = feminine ? ['', 'واحدة', 'اثنتان', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثمان', 'تسع'] : ones;
  const teenWords = feminine
    ? ['عشر', 'إحدى عشرة', 'اثنتا عشرة', 'ثلاث عشرة', 'أربع عشرة', 'خمس عشرة', 'ست عشرة', 'سبع عشرة', 'ثماني عشرة', 'تسع عشرة']
    : teens;
  const hundred = Math.floor(number / 100);
  const remainder = number % 100;
  if (hundred) parts.push(hundreds[hundred]);
  if (remainder >= 10 && remainder < 20) parts.push(teenWords[remainder - 10]);
  else if (remainder >= 20) {
    const unit = remainder % 10;
    if (unit) parts.push(unitWords[unit]);
    parts.push(tens[Math.floor(remainder / 10)]);
  } else if (remainder > 0) parts.push(unitWords[remainder]);
  return parts.join(' و ');
}

const scales = [
  { singular: 'ألف', dual: 'ألفان', few: 'آلاف', many: 'ألفاً' },
  { singular: 'مليون', dual: 'مليونان', few: 'ملايين', many: 'مليوناً' },
  { singular: 'مليار', dual: 'ملياران', few: 'مليارات', many: 'ملياراً' },
];

function integerWords(number, feminine = false) {
  if (number === 0) return 'صفر';
  const groups = [];
  let remaining = number;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }
  if (groups.length > scales.length + 1) return String(number);

  const words = [];
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index];
    if (!group) continue;
    if (index === 0) words.push(underThousand(group, feminine));
    else {
      const scale = scales[index - 1];
      const scaleWord = group === 1 ? scale.singular
        : group === 2 ? scale.dual
          : group <= 10 ? `${underThousand(group)} ${scale.few}`
            : `${underThousand(group)} ${scale.many}`;
      words.push(scaleWord);
    }
  }
  return words.join(' و ');
}

function currencyUnitWords(number, singular, dual, few, many) {
  if (number === 0) return singular;
  const lastTwo = number % 100;
  if (number === 1) return singular;
  if (number === 2) return dual;
  if (lastTwo >= 3 && lastTwo <= 10) return few;
  return many;
}

export const amountInArabicWords = amount => {
  const safeAmount = Math.max(0, roundMoney(amount));
  const totalHalalas = Math.round(safeAmount * 100);
  const riyals = Math.floor(totalHalalas / 100);
  const halalas = totalHalalas % 100;
  const riyalUnit = riyals % 1000 === 0 ? 'ريال' : currencyUnitWords(riyals, 'ريال واحد', 'ريالان', 'ريالات', 'ريالاً');
  let result = riyals === 0 ? 'صفر ريال'
    : riyals === 1 ? 'ريال واحد'
      : riyals === 2 ? 'ريالان'
        : `${integerWords(riyals)} ${riyalUnit}`;
  if (halalas > 0) {
    const halalaUnit = currencyUnitWords(halalas, 'هللة واحدة', 'هللتان', 'هللات', 'هللة');
    result += ` و ${halalas === 1 || halalas === 2 ? halalaUnit : `${integerWords(halalas, true)} ${halalaUnit}`}`;
  }
  return `${result} فقط لا غير`;
};

export const calculateInvoiceLine = (item, isTaxInclusive) => {
  const inclusive = isTaxInclusiveFlag(isTaxInclusive);
  const gross = roundMoney((Number(item?.quantity) || 0) * (Number(item?.unitPrice) || 0));
  const discount = roundMoney(Math.min(gross, Math.max(0, Number(item?.discount) || 0)));
  const net = roundMoney(gross - discount);
  const taxable = inclusive ? roundMoney(net / 1.15) : net;
  const taxAmount = inclusive ? roundMoney(net - taxable) : roundMoney(taxable * 0.15);
  const total = inclusive ? net : roundMoney(net + taxAmount);
  return { gross, discount, net, taxable, taxAmount, total };
};

// Invoice tax is computed once on the invoice total (the ZATCA amount).
// Rounding each line's tax independently can differ by a halala from
// that total (E07: 3 x 0.05 exclusive -> lines 0.01+0.01+0.01 vs
// invoice 0.02), so line taxes for display are allocated from the
// invoice tax by largest remainder and always sum to it exactly.
export const allocateInvoiceLineTaxes = (items, discountAmount, isTaxInclusive, targetTaxAmount) => {
  const lines = (items || []).map(item => calculateInvoiceLine(item, isTaxInclusive));
  const amounts = calculateInvoiceAmounts(
    lines.map(line => ({ total: line.net })), discountAmount, isTaxInclusive);
  if (targetTaxAmount != null && Number.isFinite(Number(targetTaxAmount))) {
    amounts.taxAmount = roundMoney(Math.max(0, Number(targetTaxAmount)));
  }
  const totalNet = lines.reduce((sum, line) => sum + line.net, 0);
  if (!lines.length || totalNet <= 0 || amounts.taxAmount <= 0) {
    return lines.map(line => ({ ...line, taxAmount: 0, total: roundMoney(line.net) }));
  }
  const exact = lines.map(line => amounts.taxAmount * line.net / totalNet);
  const allocated = exact.map(value => Math.floor(value * 100) / 100);
  let remainderHalalas = Math.round((amounts.taxAmount
    - allocated.reduce((sum, value) => sum + value, 0)) * 100);
  const byRemainder = exact
    .map((value, index) => ({ index, frac: value * 100 - Math.floor(value * 100) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (const { index } of byRemainder) {
    if (remainderHalalas <= 0) break;
    allocated[index] = roundMoney(allocated[index] + 0.01);
    remainderHalalas -= 1;
  }
  return lines.map((line, index) => ({
    ...line,
    taxAmount: roundMoney(allocated[index]),
    total: isTaxInclusiveFlag(isTaxInclusive)
      ? line.net : roundMoney(line.net + allocated[index]),
  }));
};

// ZATCA TLV: each field length is ONE byte, so a value over 255 UTF-8
// bytes must be truncated on a code-point boundary instead of writing
// a length >255 and corrupting/throwing in btoa (A-10/E10).
const truncateUtf8 = (value, maxBytes = 255) => {
  const encoder = new TextEncoder();
  let bytes = 0;
  let out = '';
  for (const char of String(value || '')) {
    const size = encoder.encode(char).length;
    if (bytes + size > maxBytes) break;
    bytes += size;
    out += char;
  }
  return out;
};

export const zatcaQrText = ({ sellerName, vatNumber, timestamp, total, taxAmount }) => {
  const encoder = new TextEncoder();
  const fields = [sellerName, vatNumber, timestamp,
    Math.max(0, Number(total) || 0).toFixed(2),
    Math.max(0, Number(taxAmount) || 0).toFixed(2)];
  const bytes = [];
  fields.forEach((value, index) => {
    const encoded = encoder.encode(truncateUtf8(value));
    bytes.push(index + 1, encoded.length, ...encoded);
  });
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary);
};
