import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWhatsAppPhone, whatsappMessageUrl } from '../lib/whatsappShare.ts';

test('normalizes Saudi and international WhatsApp numbers', () => {
    for (const phone of ['+966 50 123 4567', '00966501234567', '0501234567', '501234567', '٩٦٦٥٠١٢٣٤٥٦٧']) {
        assert.equal(normalizeWhatsAppPhone(phone), '966501234567');
    }
    assert.equal(normalizeWhatsAppPhone('+44 7700 900123'), '447700900123');
    assert.equal(normalizeWhatsAppPhone('123'), null);
    assert.equal(normalizeWhatsAppPhone(''), null);
});

test('encodes message in click-to-chat without promising a PDF attachment', () => {
    assert.equal(whatsappMessageUrl('966501234567', 'عرض سعر #1'),
        `https://wa.me/966501234567?text=${encodeURIComponent('عرض سعر #1')}`);
});
