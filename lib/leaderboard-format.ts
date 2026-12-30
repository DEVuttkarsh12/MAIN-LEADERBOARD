export function formatLeaderboardAmount(value: number, unit?: "points", compact = false): string {
  const options: Intl.NumberFormatOptions = {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
    notation: compact && value >= 10000 ? "compact" : "standard",
    ...(unit === "points" ? {} : { style: "currency", currency: "USD" }),
  };
  const amount = new Intl.NumberFormat("en-US", options).format(value);
  return unit === "points" ? `${amount} Points` : amount;
}
