import { argon2Verify } from 'hash-wasm';

/**
 * Checks a PIN against the Argon2id hash synced from the server (SPEC §9.3).
 * The PIN never leaves the device and is never sent to the server.
 */
export async function verifyPin(pin: string, pinHash: string | null | undefined): Promise<boolean> {
  if (!pinHash || !/^\d{4,6}$/.test(pin)) return false;
  try {
    return await argon2Verify({ password: pin, hash: pinHash });
  } catch {
    return false;
  }
}
