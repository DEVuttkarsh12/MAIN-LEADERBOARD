import type { Metadata } from "next";
import LeaderboardBoard from "../leaderboard-board";
import { SiteFooter, SiteHeader } from "../site-shell";

export const metadata: Metadata = {
  title: "CSBolt | DirtyGamblers",
  description: "CSBolt leaderboard rankings and prizes from DirtyGamblers.",
};

export default function CsboltPage() {
  return (
    <main className="site-root leaderboard-page">
      <SiteHeader active="csbolt" />
      <LeaderboardBoard platformId="csbolt" />
      <SiteFooter />
    </main>
  );
}
