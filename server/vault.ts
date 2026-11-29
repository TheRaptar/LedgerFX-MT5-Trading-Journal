import crypto from 'node:crypto';

// Credential vault: AES-256-GCM with a per-record subkey and the record's identity (store + account + password
// type) bound in as both key-derivation input and GCM additional data. A ciphertext copied to another account,
// user or password type cannot be decrypted. The master key comes from the environment (Worker secret / server
// env file) and is never written to the database.

const VERSION = 'v2';

export function getVaultMasterKey(): string {
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() ?? '';
  if (key.length < 32) {
    throw new Error(
      'CREDENTIAL_ENCRYPTION_KEY is missing or shorter than 32 characters. Generate one with `openssl rand -base64 48` and store it as a secret, never in the database or Git.',
    );
  }
  return key;
}

function subKey(master: string, aad: string): Buffer {
  return crypto.createHmac('sha256', master).update(`ledgerfx-vault-${VERSION}|${aad}`).digest();
}

export function sealSecret(plaintext: string, aad: string, master = getVaultMasterKey()): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', subKey(master, aad), iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('$');
}

export function openSecret(sealed: string, aad: string, master = getVaultMasterKey()): string {
  const parts = sealed.split('$');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unsupported credential envelope.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', subKey(master, aad), Buffer.from(parts[1], 'base64url'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
}

export function credentialAad(storeName: string, accountId: string, passwordType: string): string {
  return `${storeName}|${accountId}|${passwordType}`;
}
