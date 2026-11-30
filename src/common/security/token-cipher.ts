import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const CIPHER_PREFIX = 'enc:v1:';
const HKDF_SALT = Buffer.from('acceent-mentoring-oauth-token-salt-v1', 'utf8');
const HKDF_INFO = Buffer.from('google-calendar-oauth-aes-256-gcm', 'utf8');

function deriveAes256Key(rawMaterial: string): Buffer {
  const normalized = rawMaterial.trim();
  if (!normalized) {
    throw new Error('Clé de chiffrement OAuth manquante.');
  }
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(normalized, 'utf8'), HKDF_SALT, HKDF_INFO, 32),
  );
}

export function encryptOAuthSecret(
  plaintext: string | null | undefined,
  rawKeyMaterial: string,
): string | null {
  if (!plaintext) {
    return null;
  }
  if (plaintext.startsWith(CIPHER_PREFIX)) {
    return plaintext;
  }

  const key = deriveAes256Key(rawKeyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${CIPHER_PREFIX}${iv.toString('base64url')}:${authTag.toString(
    'base64url',
  )}:${encrypted.toString('base64url')}`;
}

export function decryptOAuthSecret(
  stored: string | null | undefined,
  rawKeyMaterial: string,
): string | null {
  if (!stored) {
    return null;
  }
  if (!stored.startsWith(CIPHER_PREFIX)) {
    // Rétrocompatibilité transparente pour les jetons historiques non chiffrés
    return stored;
  }

  const payload = stored.slice(CIPHER_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Format de jeton OAuth chiffré invalide.');
  }

  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const encrypted = Buffer.from(dataB64, 'base64url');

  const key = deriveAes256Key(rawKeyMaterial);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
