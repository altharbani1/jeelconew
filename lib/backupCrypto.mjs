// B-04: in-app backups are encrypted client-side with a key derived
// from an admin passphrase (PBKDF2-SHA256 -> AES-GCM). The passphrase
// and plaintext never leave the browser; the server stores ciphertext.
const ITERATIONS = 210000;

const toB64 = bytes => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};
const fromB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']);
}

export async function encryptBackup(plaintext, passphrase) {
  if (!passphrase || passphrase.length < 12) {
    throw new Error('عبارة مرور النسخة الاحتياطية يجب أن تكون 12 حرفًا على الأقل');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return JSON.stringify({
    v: 1,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: toB64(salt),
    iv: toB64(iv),
    data: toB64(new Uint8Array(cipher)),
  });
}

export function isEncryptedBackup(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed?.v === 1 && parsed?.alg === 'AES-GCM' && typeof parsed?.data === 'string';
  } catch { return false; }
}

export async function decryptBackup(payloadText, passphrase) {
  const payload = JSON.parse(payloadText);
  if (!isEncryptedBackup(payloadText)) throw new Error('صيغة النسخة الاحتياطية غير مدعومة');
  const key = await deriveKey(passphrase, fromB64(payload.salt));
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(payload.iv) }, key, fromB64(payload.data));
  return new TextDecoder().decode(plain);
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
