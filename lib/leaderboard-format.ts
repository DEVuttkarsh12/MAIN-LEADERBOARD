export function formatLeaderboardAmount(value: number, unit?: "points" | "coins", compact = false): string {
  const options: Intl.NumberFormatOptions = {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
    notation: compact && value >= 10000 ? "compact" : "standard",
    ...(unit ? {} : { style: "currency", currency: "USD" }),
  };
  const amount = new Intl.NumberFormat("en-US", options).format(value);
  return unit ? `${amount} ${unit === "points" ? "Points" : "Coins"}` : amount;
}
