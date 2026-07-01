// Format tanggal mengikuti standar penulisan Indonesia, mis. "Rabu, 1 Juli 2026".
export function formatIndonesianDate(date: Date): string {
  return new Intl.DateTimeFormat("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}
