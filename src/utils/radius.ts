export const DEFAULT_GENERAL_AREA_RADIUS_METERS = 2000;
export const DEFAULT_SPECIFIC_RADIUS_METERS = 1000;

// Lokasi umum (kecamatan/kelurahan/kota) di-geocode ke titik pusat administratif
// yang bisa berjarak km dari klaster bisnis sebenarnya, jadi radius pencarian
// POI perlu lebih luas dibanding lokasi spesifik (alamat/jalan/POI tunggal).
export function resolveRadiusMeters(
  customRadiusMeters: number | undefined,
  isGeneralArea: boolean,
): number {
  if (customRadiusMeters) {
    return customRadiusMeters;
  }
  return isGeneralArea
    ? DEFAULT_GENERAL_AREA_RADIUS_METERS
    : DEFAULT_SPECIFIC_RADIUS_METERS;
}

export function formatRadiusLabel(radiusMeters: number): string {
  if (radiusMeters % 1000 === 0) {
    return `${radiusMeters / 1000}km`;
  }
  if (radiusMeters >= 1000) {
    return `${(radiusMeters / 1000).toFixed(1)}km`;
  }
  return `${radiusMeters}m`;
}
