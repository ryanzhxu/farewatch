const COUNTRY_CITIES: Record<string, string[]> = {
  japan: ["NRT", "KIX", "CTS"],
  france: ["CDG", "NCE", "LYS"],
  italy: ["FCO", "MXP", "VCE"],
  spain: ["MAD", "BCN", "AGP"],
  mexico: ["MEX", "CUN", "GDL"],
};

export function resolveCountryCities(country: string): string[] {
  return COUNTRY_CITIES[country.toLowerCase()] ?? [];
}
