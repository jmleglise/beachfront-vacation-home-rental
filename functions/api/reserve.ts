import { nightsBetween, parseDayKey } from "../../src/lib/utils/dayKey";
import { CLEANING_FEE, MAX_TRAVELERS, MIN_NIGHTS, TOWEL_RATE } from "../../src/config/bookingConstants";
import { computePrice, ROOM_BED_OPTIONS, SUITE_BED_OPTIONS } from "../../src/lib/pricing";

type CFContext = {
  request: Request;
  env: { TURNSTILE_SECRET_KEY?: string; TURNSTILE_HOSTNAMES?: string; RESEND_API_KEY: string };
};

// Doit correspondre a data-action / action du widget cote client (BookingConfigurator).
const TURNSTILE_ACTION = "reserve";
// Hostnames de production acceptes si TURNSTILE_HOSTNAMES n'est pas defini.
const DEFAULT_TURNSTILE_HOSTNAMES = ["www.location-maison-mer.fr", "location-maison-mer.fr"];

// Borne haute de sécurité sur la durée d'un séjour (le calendrier n'en impose pas).
const MAX_NIGHTS = 365;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/**
 * Validation serveur du token Turnstile (navigateur -> /api/reserve -> siteverify).
 * Echec ferme : secret absent, token invalide, timeout ou reponse non conforme => refus.
 */
const verifyTurnstile = async (context: CFContext, token: unknown): Promise<boolean> => {
  const secret = context.env.TURNSTILE_SECRET_KEY;
  if (!secret) return false;
  if (typeof token !== "string" || token.length === 0 || token.length > 2048) return false;

  const allowedHostnames = (context.env.TURNSTILE_HOSTNAMES || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const hostnames = allowedHostnames.length > 0 ? allowedHostnames : DEFAULT_TURNSTILE_HOSTNAMES;

  const body = new URLSearchParams({ secret, response: token });
  const remoteip = context.request.headers.get("CF-Connecting-IP");
  if (remoteip) body.append("remoteip", remoteip);

  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const outcome = (await res.json()) as { success?: boolean; action?: string; hostname?: string };
    return (
      outcome.success === true &&
      outcome.action === TURNSTILE_ACTION &&
      typeof outcome.hostname === "string" &&
      hostnames.includes(outcome.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
};

export const onRequestPost = async (context: CFContext) => {
  if (!context.env.TURNSTILE_SECRET_KEY) {
    return jsonResponse({ error: "Captcha not configured" }, 500);
  }
  try {
    const data = (await context.request.json()) as any;

    if (!(await verifyTurnstile(context, data?.turnstileToken))) {
      return jsonResponse({ error: "Invalid captcha response" }, 403);
    }

    // Dates calendaires "YYYY-MM-DD" (cf. src/lib/utils/dayKey.ts). Le Worker tourne en UTC :
    // toutes les lectures se font en UTC pour conserver le jour choisi par le client.
    const fromDate = parseDayKey(data?.fromDate);
    const toDate = parseDayKey(data?.toDate);
    if (!fromDate || !toDate) return jsonResponse({ error: "Invalid dates" }, 400);
    const nightsCount = nightsBetween(fromDate, toDate);
    if (nightsCount < MIN_NIGHTS || nightsCount > MAX_NIGHTS) return jsonResponse({ error: "Invalid dates" }, 400);

    // Toutes les valeurs du prix sont recalculées ici ; seules les entrées brutes du formulaire sont lues.
    const guests = data.guests;
    if (!Number.isInteger(guests) || guests < 1 || guests > MAX_TRAVELERS) return jsonResponse({ error: "Invalid guests" }, 400);
    const { suiteBed, room2Bed, room3Bed } = data;
    if (!SUITE_BED_OPTIONS.includes(suiteBed) || !ROOM_BED_OPTIONS.includes(room2Bed) || !ROOM_BED_OPTIONS.includes(room3Bed)) {
      return jsonResponse({ error: "Invalid beds" }, 400);
    }
    const linens = data.linens === true;
    const towels = data.towels === true;

    const price = computePrice({
      nightMonths: Array.from({ length: nightsCount }, (_, i) => {
        const d = new Date(fromDate);
        d.setUTCDate(fromDate.getUTCDate() + i);
        return d.getUTCMonth();
      }),
      guests,
      suiteBed,
      room2Bed,
      room3Bed,
      linens,
      towels,
    });
    const { highNights, lowNights, hRate, lRate, totalNightsPrice, doubleBeds, singleBeds, beddingPrice, towelsPrice, total } = price;

    const nightsBreakdownText =
      highNights > 0 && lowNights > 0
        ? `${highNights} x ${hRate}€ (Haute Saison) + ${lowNights} x ${lRate}€ (Basse Saison)`
        : highNights > 0
          ? `${nightsCount} x ${hRate}€ (Haute Saison)`
          : `${nightsCount} x ${lRate}€ (Basse Saison)`;

    // Écart avec le total affiché au client : signalé dans le mail, sans bloquer la demande.
    const clientTotal = data.totalPrice;
    const totalMismatchHtml =
      clientTotal !== total
        ? `<p style="color: #b00020;"><strong>Attention :</strong> total affiché au client ${escapeHtml(String(clientTotal))}€, différent du total recalculé ${total}€.</p>`
        : "";

    // Formatage des dates identique à l'affichage du formulaire
    const formatDateFr = (d: Date) =>
      new Intl.DateTimeFormat("fr-FR", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(d);
    const datesText = `Du ${formatDateFr(fromDate)} au ${formatDateFr(toDate)} (${nightsCount} nuits)`;

    // Champs libres saisis par le client : échappés avant insertion dans le HTML du mail.
    const text = (v: unknown) => escapeHtml(typeof v === "string" || typeof v === "number" ? String(v) : "");
    const multiline = (v: unknown) => text(v).replace(/\r?\n/g, "<br>") || "-";

    const emailHtml = `
<div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
  <h2 style="border-bottom: 2px solid #eee; padding-bottom: 10px;">Nouvelle Réservation</h2>
  <p><strong>Dates du séjour:</strong> ${datesText}</p>
  <p><strong>Nom:</strong> ${text(data.firstName)} ${text(data.lastName)}<br><strong>Email:</strong> ${text(data.email)}<br><strong>Téléphone:</strong> ${text(data.phone)}<br><strong>Adresse Postale:</strong><br>${multiline(data.postalAddress)}</p>
  <p><strong>Configuration des chambres:</strong><br>Suite: ${suiteBed}<br>Chambre 2: ${room2Bed}<br>Chambre 3: ${room3Bed}<br>Total: ${doubleBeds} lit(s) double(s), ${singleBeds} lit(s) simple(s)</p>
  <table style="width: 100%; border-collapse: collapse; margin: 20px 0;"><tbody>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Nuitées (${nightsCount} nuits)</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${nightsBreakdownText}</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${totalNightsPrice}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Ménage</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">Inclus</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${CLEANING_FEE}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Lits</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${doubleBeds}xDB + ${singleBeds}xSB</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${beddingPrice}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Serviettes</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${towels ? guests + " x " + TOWEL_RATE + "€" : "-"}</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${towelsPrice}€</td></tr>
      <tr style="font-weight: bold;"><td colspan="2" style="padding: 10px;">TOTAL</td><td style="padding: 10px; text-align: right;">${total}€</td></tr>
  </tbody></table>
  ${totalMismatchHtml}
  <p><strong>Message:</strong><br>${multiline(data.message)}</p>
</div>`;

    const sendEmailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${context.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "onboarding@resend.dev", to: "jmleglise@gmail.com", subject: `✨ Nouvelle Réservation - ${String(data.firstName ?? "")} ${String(data.lastName ?? "")}`.replace(/[\r\n]+/g, " "), html: emailHtml }),
    });

    if (!sendEmailResponse.ok) throw new Error("Failed to dispatch email via Resend");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  } catch {
    return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
  }
};