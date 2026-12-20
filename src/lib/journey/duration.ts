/** "45 min", "2h", "4h 41m" or "1d 14h 20m". */
export function formatSpan(minutes: number): string {
  const total = Math.abs(Math.round(minutes));
  const days = Math.floor(total / 1440), hours = Math.floor((total % 1440) / 60), rest = total % 60;
  const label = total < 60 ? `${total} min` : [days && `${days}d`, hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(" ");
  return minutes < 0 ? `−${label}` : label;
}
