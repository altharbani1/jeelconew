// Single money-rounding rule for JEELCO Finance (audit A-21).
// Decimal, sign-symmetric halala rounding: 1.005 -> 1.01 and
// -1.005 -> -1.01. The string exponent shift rounds the decimal the
// user typed, not its binary approximation (1.005 * 100 = 100.4999...).
export const roundMoney = value => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || !numeric) return 0;
  const cents = numeric * 100;
  if (Math.abs(cents - Math.round(cents)) < 1e-6) return Math.round(cents) / 100;
  const sign = numeric < 0 ? -1 : 1;
  const abs = Math.abs(numeric);
  const shifted = abs < 1e15 && !String(abs).includes('e')
    ? Number(`${Math.round(`${abs}e2`)}e-2`)
    : Math.round(abs * 100) / 100;
  return sign * shifted;
};
export default roundMoney;
