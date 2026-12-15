/**
 * Calcul du prix d'une reservation, partage par le formulaire (BookingConfigurator)
 * et par la fonction /api/reserve. Source unique : le total du mail est recalcule
 * cote serveur avec ce module, sans reprendre la valeur envoyee par le navigateur.
 */
import { CLEANING_FEE, DOUBLE_BED_RATE, SEASON_PRICING, SINGLE_BED_RATE, TOWEL_RATE } from "../config/bookingConstants";

export const BED_OPTIONS = {
  none: { doubleBeds: 0, singleBeds: 0 },
  double: { doubleBeds: 1, singleBeds: 0 },
  single: { doubleBeds: 0, singleBeds: 1 },
  single2: { doubleBeds: 0, singleBeds: 2 },
} as const;

export type BedOption = keyof typeof BED_OPTIONS;

/** Valeurs proposees par le formulaire pour chaque chambre. */
export const SUITE_BED_OPTIONS: readonly BedOption[] = ["none", "double"];
export const ROOM_BED_OPTIONS: readonly BedOption[] = ["none", "double", "single", "single2"];

export const countBeds = (suiteBed: BedOption, room2Bed: BedOption, room3Bed: BedOption) => {
  const rooms = [BED_OPTIONS[suiteBed], BED_OPTIONS[room2Bed], BED_OPTIONS[room3Bed]];
  return {
    doubleBeds: rooms.reduce((n, r) => n + r.doubleBeds, 0),
    singleBeds: rooms.reduce((n, r) => n + r.singleBeds, 0),
  };
};

export type PriceInput = {
  /** Mois (0-11) de chaque nuit du sejour, dans l'ordre. */
  nightMonths: readonly number[];
  guests: number;
  suiteBed: BedOption;
  room2Bed: BedOption;
  room3Bed: BedOption;
  linens: boolean;
  towels: boolean;
};

export const computePrice = ({ nightMonths, guests, suiteBed, room2Bed, room3Bed, linens, towels }: PriceInput) => {
  const nights = nightMonths.length;
  const highNights = nightMonths.filter((m) => SEASON_PRICING.HIGH_SEASON_MONTHS.includes(m)).length;
  const lowNights = nights - highNights;
  const isLong = nights >= 7;
  const hRate: number = isLong ? SEASON_PRICING.HIGH_LONG_RATE : SEASON_PRICING.HIGH_SHORT_RATE;
  const lRate: number = isLong ? SEASON_PRICING.LOW_LONG_RATE : SEASON_PRICING.LOW_SHORT_RATE;
  const totalNightsPrice = highNights * hRate + lowNights * lRate;

  const { doubleBeds, singleBeds } = countBeds(suiteBed, room2Bed, room3Bed);
  const beddingPrice = linens ? doubleBeds * DOUBLE_BED_RATE + singleBeds * SINGLE_BED_RATE : 0;
  const towelsPrice = towels ? guests * TOWEL_RATE : 0;

  return {
    nights,
    highNights,
    lowNights,
    hRate,
    lRate,
    hBase: SEASON_PRICING.HIGH_SHORT_RATE as number,
    lBase: SEASON_PRICING.LOW_SHORT_RATE as number,
    totalNightsPrice,
    doubleBeds,
    singleBeds,
    beddingPrice,
    towelsPrice,
    total: totalNightsPrice + CLEANING_FEE + beddingPrice + towelsPrice,
  };
};
