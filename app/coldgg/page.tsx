import type { Metadata } from "next";
import LeaderboardBoard from "../leaderboard-board";
import { SiteFooter, SiteHeader } from "../site-shell";

export const metadata: Metadata = {
  title: "COLDGG | DirtyGamblers",
  description: "COLDGG live race rankings, points, Coin wagers, and prizes from DirtyGamblers.",
};

export default function ColdggPage() {
  return (
    <main className="site-root leaderboard-page">
      <SiteHeader active="coldgg" />
      <LeaderboardBoard platformId="coldgg" />
      <SiteFooter />
    </main>
  );
}
