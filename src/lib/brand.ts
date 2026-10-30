/**
 * The group and its trading divisions, as they appear to staff.
 *
 * The colours are taken from the logos themselves: the red of the Avemel
 * diamond and the gold of the EAN swoosh. They are what tells somebody which
 * company they are looking at, so they are used for identity — never for
 * status, where red already means something else.
 */

export interface Brand {
  /** Division code, matching the `divisions` table. */
  code: string;
  name: string;
  legalName: string;
  tagline: string;
  logo: string;
  /** Square mark on its own, for tight spaces. */
  colour: string;
  colourDark: string;
  /** Tailwind classes for a card in this division's colour. */
  accentText: string;
  accentBorder: string;
  accentBg: string;
}

export const GROUP = {
  name: "Avemel Group",
  logo: "/brand/avemel-group.svg",
  tagline: "Staff and HR portal",
};

export const BRANDS: Brand[] = [
  {
    code: "AVE",
    name: "Avemel Logistics",
    legalName: "Deep Blue Ocean Trading 787 CC",
    tagline: "The Leader in Logistics",
    logo: "/brand/avemel-logistics.svg",
    colour: "#ea2127",
    colourDark: "#b0161b",
    accentText: "text-avemel-600",
    accentBorder: "border-avemel-500",
    accentBg: "bg-avemel-50",
  },
  {
    code: "EAN",
    name: "EAN Group",
    legalName: "EAN Group",
    tagline: "",
    logo: "/brand/ean-group.svg",
    colour: "#d59d29",
    colourDark: "#96691a",
    accentText: "text-ean-600",
    accentBorder: "border-ean-500",
    accentBg: "bg-ean-50",
  },
];

export function brandFor(code: string | null | undefined): Brand | undefined {
  if (!code) return undefined;
  return BRANDS.find((b) => b.code === code.toUpperCase());
}

/** The cookie remembering which company somebody came in through. */
export const COMPANY_COOKIE = "avemel_company";
