import { parseDayKey } from "../../src/lib/utils/dayKey";
import { CLEANING_FEE, DOUBLE_BED_RATE, SEASON_PRICING, SINGLE_BED_RATE, TOWEL_RATE } from "../../src/config/bookingConstants";

type CFContext = {
  request: Request;
  env: { TURNSTILE_SECRET_KEY?: string; TURNSTILE_HOSTNAMES?: string; RESEND_API_KEY: string };
};

// Doit correspondre a data-action / action du widget cote client (BookingConfigurator).
const TURNSTILE_ACTION = "reserve";
// Hostnames de production acceptes si TURNSTILE_HOSTNAMES n'est pas defini.
const DEFAULT_TURNSTILE_HOSTNAMES = ["www.location-maison-mer.fr", "location-maison-mer.fr"];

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

    let highNightsCount = 0;
    let lowNightsCount = 0;
    const nightsCount = data.nights || 0;
    const isLongStay = nightsCount >= 7;

    // Dates calendaires "YYYY-MM-DD" (cf. src/lib/utils/dayKey.ts). Le Worker tourne en UTC :
    // toutes les lectures se font en UTC pour conserver le jour choisi par le client.
    const fromDate = data.fromDate ? parseDayKey(data.fromDate) : null;
    const toDate = data.toDate ? parseDayKey(data.toDate) : null;
    if ((data.fromDate && !fromDate) || (data.toDate && !toDate)) {
      return jsonResponse({ error: "Invalid dates" }, 400);
    }

    if (fromDate && toDate && nightsCount > 0) {
      for (let i = 0; i < nightsCount; i++) {
        const d = new Date(fromDate);
        d.setUTCDate(fromDate.getUTCDate() + i);
        if (SEASON_PRICING.HIGH_SEASON_MONTHS.includes(d.getUTCMonth())) highNightsCount++;
        else lowNightsCount++;
      }
    }

    const currentHRate = isLongStay ? SEASON_PRICING.HIGH_LONG_RATE : SEASON_PRICING.HIGH_SHORT_RATE;
    const currentLRate = isLongStay ? SEASON_PRICING.LOW_LONG_RATE : SEASON_PRICING.LOW_SHORT_RATE;
    const totalNightsPrice = highNightsCount * currentHRate + lowNightsCount * currentLRate;

    const nightsBreakdownText =
      highNightsCount > 0 && lowNightsCount > 0
        ? `${highNightsCount} x ${currentHRate}€ (Haute Saison) + ${lowNightsCount} x ${currentLRate}€ (Basse Saison)`
        : highNightsCount > 0
          ? `${nightsCount} x ${currentHRate}€ (Haute Saison)`
          : `${nightsCount} x ${currentLRate}€ (Basse Saison)`;

    const beddingPrice = data.linens ? data.doubleBeds * DOUBLE_BED_RATE + data.singleBeds * SINGLE_BED_RATE : 0;
    const towelsPrice = data.towels ? data.guests * TOWEL_RATE : 0;

    // Formatage des dates identique à l'affichage du formulaire
    const formatDateFr = (d: Date) =>
      new Intl.DateTimeFormat("fr-FR", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(d);
    const datesText = fromDate && toDate
      ? `Du ${formatDateFr(fromDate)} au ${formatDateFr(toDate)} (${nightsCount} nuits)`
      : "-";

    const emailHtml = `
<div style="font-family: sans-serif; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
  <h2 style="border-bottom: 2px solid #eee; padding-bottom: 10px;">Nouvelle Réservation</h2>
  <p><strong>Dates du séjour:</strong> ${datesText}</p>
  <p><strong>Nom:</strong> ${data.firstName} ${data.lastName}<br><strong>Email:</strong> ${data.email}<br><strong>Téléphone:</strong> ${data.phone}<br><strong>Adresse Postale:</strong><br>${(data.postalAddress || "-").replace(/\n/g, "<br>")}</p>
  <p><strong>Configuration des chambres:</strong><br>Suite: ${data.suiteBed}<br>Chambre 2: ${data.room2Bed}<br>Chambre 3: ${data.room3Bed}<br>Total: ${data.doubleBeds} lit(s) double(s), ${data.singleBeds} lit(s) simple(s)</p>
  <table style="width: 100%; border-collapse: collapse; margin: 20px 0;"><tbody>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Nuitées (${data.nights} nuits)</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${nightsBreakdownText}</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${totalNightsPrice}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Ménage</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">Inclus</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${CLEANING_FEE}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Lits</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${data.doubleBeds}xDB + ${data.singleBeds}xSB</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${beddingPrice}€</td></tr>
      <tr><td style="padding: 10px; border-bottom: 1px solid #eee;">Serviettes</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right; color: #666;">${data.towels ? data.guests + " x " + TOWEL_RATE + "€" : "-"}</td><td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">${towelsPrice}€</td></tr>
      <tr style="font-weight: bold;"><td colspan="2" style="padding: 10px;">TOTAL</td><td style="padding: 10px; text-align: right;">${data.totalPrice}€</td></tr>
  </tbody></table>
  <p><strong>Message:</strong><br>${(data.message || "-").replace(/\n/g, "<br>")}</p>
</div>`;

    const sendEmailResponse = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${context.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "onboarding@resend.dev", to: "jmleglise@gmail.com", subject: `✨ Nouvelle Réservation - ${data.firstName} ${data.lastName}`, html: emailHtml }),
    });

    if (!sendEmailResponse.ok) throw new Error("Failed to dispatch email via Resend");
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  } catch {
    return new Response(JSON.stringify({ error: "Internal server error" }), { status: 500 });
  }
};