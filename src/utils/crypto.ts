import crypto from 'node:crypto';

export interface EncryptedPayload {
  salt: string;
  iv: string;
  data: string;
}

const PBKDF2_ITERATIONS = 100_000;

/**
 * Encrypts rendered HTML at build time with AES-256-GCM using a key derived via
 * PBKDF2-SHA256. The resulting `data` concatenates ciphertext + 16-byte authTag
 * so Web Crypto API `crypto.subtle.decrypt` can verify & decrypt directly.
 */
export function encryptHtml(html: string, password: string): EncryptedPayload {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(
    Buffer.from(password, 'utf8'),
    salt,
    PBKDF2_ITERATIONS,
    32,
    'sha256',
  );

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(html, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, authTag]);

  return {
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    data: combined.toString('base64'),
  };
}
