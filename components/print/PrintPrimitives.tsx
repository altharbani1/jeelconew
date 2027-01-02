import React from 'react';

/** Shared Print Design System primitives: one header, stamp and
 *  signature block for every document (identity: navy #1b2b5b,
 *  teal #087474, Cairo). New documents must compose these instead
 *  of hand-building their own header/stamp markup. */
export const PRINT_NAVY = '#1b2b5b';
export const PRINT_TEAL = '#087474';

export const PrintStamp: React.FC<{ src?: string | null; sizeMm?: number }> = ({ src, sizeMm = 28 }) => (
  src ? <img src={src} alt="ختم الشركة" style={{ width: `${sizeMm}mm`, height: `${sizeMm}mm`, maxWidth: '100%', objectFit: 'contain', mixBlendMode: 'multiply', opacity: 0.92 }} /> : null
);

export const PrintLogo: React.FC<{ src?: string | null; title: string }> = ({ src, title }) => (
  src
    ? <img src={src} alt="شعار الشركة" style={{ width: '34mm', height: '13mm', maxWidth: '100%', objectFit: 'contain', flex: 'none' }} />
    : <div aria-label={title} style={{ width: '13mm', height: '13mm', background: PRINT_NAVY, borderRadius: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 900, fontSize: '6mm', fontStyle: 'italic', flex: 'none' }}>J</div>
);

export const PrintSignatures: React.FC<{ stamp?: string | null; left: string; right: string }> = ({ stamp, left, right }) => (
  <div className="jf-keep" style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '6mm', alignItems: 'end', borderTop: '1px solid #e5e7eb', paddingTop: '3mm' }}>
    <div style={{ textAlign: 'center' }}><div style={{ height: '12mm' }} /><div style={{ borderBottom: '2px solid #374151', width: '32mm', margin: '0 auto' }} /><p style={{ fontSize: '2.5mm', fontWeight: 700, margin: '1.5mm 0 0' }}>{right}</p></div>
    <PrintStamp src={stamp} />
    <div style={{ textAlign: 'center' }}><div style={{ height: '12mm' }} /><div style={{ borderBottom: '2px solid #374151', width: '32mm', margin: '0 auto' }} /><p style={{ fontSize: '2.5mm', fontWeight: 700, margin: '1.5mm 0 0' }}>{left}</p></div>
  </div>
);
