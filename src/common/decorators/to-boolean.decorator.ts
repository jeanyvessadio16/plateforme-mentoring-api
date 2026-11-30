import { Transform } from 'class-transformer';

/**
 * Convertit proprement les booléens issus de JSON ou de query-strings ('true'/'false'/'1'/'0')
 * sans subir le piège `Boolean('false') === true` de `enableImplicitConversion`.
 * Toute chaîne invalide est conservée telle quelle afin que `@IsBoolean()` la rejette en 400.
 */
export function ToBoolean(defaultWhenUndefined?: boolean) {
  return Transform(({ obj, key, value }) => {
    const raw = obj && key in obj ? obj[key] : value;
    if (raw === undefined) {
      return defaultWhenUndefined !== undefined ? defaultWhenUndefined : undefined;
    }
    if (raw === null) {
      return null;
    }
    if (typeof raw === 'boolean') {
      return raw;
    }
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') {
        return true;
      }
      if (normalized === 'false' || normalized === '0') {
        return false;
      }
    }
    return raw;
  });
}
