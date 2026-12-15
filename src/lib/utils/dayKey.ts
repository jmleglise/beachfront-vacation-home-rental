/**
 * Dates calendaires (sans heure ni fuseau) echangees entre le formulaire et /api/reserve.
 *
 * Format : "YYYY-MM-DD". Ne pas utiliser toISOString() : un minuit local Europe/Paris
 * devient la veille a 22h/23h UTC, et le Worker (fuseau UTC) affiche alors la veille.
 */

/** Date locale -> "YYYY-MM-DD" (composantes du fuseau du navigateur). */
export const toDayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * "YYYY-MM-DD" -> Date a 12:00 UTC du meme jour calendaire, ou null si invalide.
 * A lire uniquement avec les accesseurs getUTC* ou un formateur en timeZone "UTC".
 */
export const parseDayKey = (key: unknown): Date | null => {
  if (typeof key !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const date = new Date(Date.UTC(y, mo, d, 12));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo || date.getUTCDate() !== d) return null;
  return date;
};

/** Nombre de nuits entre deux dates issues de parseDayKey. */
export const nightsBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / 86_400_000);
