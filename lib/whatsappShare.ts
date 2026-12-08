/** WhatsApp click-to-chat expects an international number containing digits only. */
export function normalizeWhatsAppPhone(value: string): string | null {
    const digits = value.trim()
        .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660))
        .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x6f0))
        .replace(/\D/g, '')
        .replace(/^00/, '');
    if (!digits) return null;
    const international = /^05\d{8}$/.test(digits) ? `966${digits.slice(1)}`
        : /^5\d{8}$/.test(digits) ? `966${digits}` : digits;
    return /^[1-9]\d{7,14}$/.test(international) ? international : null;
}

export function whatsappMessageUrl(phone: string | null, message: string): string {
    const text = encodeURIComponent(message);
    return phone ? `https://wa.me/${phone}?text=${text}` : `https://web.whatsapp.com/send?text=${text}`;
}
