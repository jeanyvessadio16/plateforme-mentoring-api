import { createHash } from 'node:crypto';

const DEFAULT_TOKEN_TTL_MS = 60 * 60 * 1000; // 1h
const MAX_REVOKED_ENTRIES = 10_000;

const revokedTokenHashes = new Map<string, number>();
const revokedUsersBeforeMs = new Map<string, number>();

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function pruneExpired(now = Date.now()): void {
  if (revokedTokenHashes.size > MAX_REVOKED_ENTRIES) {
    for (const [key, expiresAt] of revokedTokenHashes) {
      if (expiresAt <= now) {
        revokedTokenHashes.delete(key);
      }
    }
  }
  if (revokedUsersBeforeMs.size > MAX_REVOKED_ENTRIES) {
    for (const [uid, revokedAt] of revokedUsersBeforeMs) {
      if (now - revokedAt > 24 * 60 * 60 * 1000) {
        revokedUsersBeforeMs.delete(uid);
      }
    }
  }
}

export function revokeAccessToken(
  token: string | undefined | null,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
): void {
  if (!token || !token.trim()) {
    return;
  }
  const now = Date.now();
  pruneExpired(now);
  revokedTokenHashes.set(hashToken(token.trim()), now + Math.max(1_000, ttlMs));
}

export function revokeAllUserTokensNow(supabaseUid: string | undefined | null): void {
  if (!supabaseUid || !supabaseUid.trim()) {
    return;
  }
  const now = Date.now();
  pruneExpired(now);
  revokedUsersBeforeMs.set(supabaseUid.trim(), now);
}

export function clearUserTokenRevocation(supabaseUid: string | undefined | null): void {
  if (!supabaseUid || !supabaseUid.trim()) {
    return;
  }
  revokedUsersBeforeMs.delete(supabaseUid.trim());
}

export function isAccessTokenRevoked(
  token: string,
  supabaseUid?: string | null,
  iatSeconds?: number,
): boolean {
  const now = Date.now();
  const tokenExp = revokedTokenHashes.get(hashToken(token.trim()));
  if (tokenExp !== undefined) {
    if (tokenExp > now) {
      return true;
    }
    revokedTokenHashes.delete(hashToken(token.trim()));
  }

  if (supabaseUid) {
    const revokedAtMs = revokedUsersBeforeMs.get(supabaseUid);
    if (revokedAtMs !== undefined) {
      if (typeof iatSeconds === 'number') {
        if (iatSeconds * 1000 <= revokedAtMs + 1000) {
          return true;
        }
      } else if (now - revokedAtMs < DEFAULT_TOKEN_TTL_MS) {
        return true;
      }
    }
  }

  return false;
}

export function resetRevocationStoreForTests(): void {
  revokedTokenHashes.clear();
  revokedUsersBeforeMs.clear();
}
