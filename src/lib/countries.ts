const COUNTRY_CITIES: Record<string, string[]> = {
  japan: ["NRT", "KIX", "CTS"],
  france: ["CDG", "NCE", "LYS"],
  italy: ["FCO", "MXP", "VCE"],
  spain: ["MAD", "BCN", "AGP"],
  mexico: ["MEX", "CUN", "GDL"],
  canada: ["YYZ", "YUL", "YYC", "YEG", "YOW", "YHZ", "YWG", "YQB"],
};

export function resolveCountryCities(country: string): string[] {
  return COUNTRY_CITIES[country.toLowerCase()] ?? [];
}

// Standardizes casing for display/storage (e.g. "canada" -> "Canada") so
// watches created with inconsistent casing still read the same way.
export function canonicalCountryName(country: string): string {
  return country
    .trim()
    .replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
}
