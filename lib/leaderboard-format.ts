export function formatLeaderboardAmount(
  value: number,
  currency: "USD" | "coins",
  compact = false,
): string {
  const text = new Intl.NumberFormat("en-US", {
    ...(currency === "USD" ? { style: "currency" as const, currency: "USD" } : {}),
    notation: compact && value >= 10000 ? "compact" : "standard",
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
  return currency === "coins" ? `${text} coins` : text;
}
