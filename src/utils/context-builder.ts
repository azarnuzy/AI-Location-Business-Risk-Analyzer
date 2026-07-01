export function buildContext(input: {
  locationName: string;
  businessType: string;
  targetSegment?: string;
  investmentScale?: string;
  additionalContext?: string;
  coordinates: { lat: number; lng: number } | null;
  umkData: string; // hasil Tavily search UMK
  areaNewsData: string; // hasil Tavily search berita kawasan
  poiData: string; // hasil Overpass
  bpsStatistics: string; // hasil fetchBpsStatistics(...).contextText
}): string {
  const {
    locationName,
    businessType,
    targetSegment,
    investmentScale,
    additionalContext,
    coordinates,
    umkData,
    areaNewsData,
    poiData,
    bpsStatistics,
  } = input;

  let context = `### Informasi Profil Bisnis & Lokasi\n`;
  context += `- **Lokasi Target**: ${locationName}\n`;
  context += `- **Jenis Bisnis**: ${businessType}\n`;

  if (coordinates) {
    context += `- **Koordinat**: Lat ${coordinates.lat}, Lng ${coordinates.lng}\n`;
  }

  if (targetSegment) {
    context += `- **Target Segmen**: ${targetSegment}\n`;
  }

  if (investmentScale) {
    context += `- **Skala Investasi**: ${investmentScale}\n`;
  }

  if (additionalContext) {
    context += `- **Konteks Tambahan**: ${additionalContext}\n`;
  }

  context += `\n### 1. Data Point of Interest (POI) Sekitar (Radius 1km)\n`;
  context += `${poiData}\n`;

  context += `\n### 2. Informasi Ekonomi & UMK\n`;
  context += `${umkData}\n`;

  context += `\n### 3. Berita Kawasan & Sentimen Lingkungan\n`;
  context += `${areaNewsData}\n`;

  context += `\n### 4. Statistik Resmi BPS\n`;
  context += `${bpsStatistics}\n`;

  return context;
}

