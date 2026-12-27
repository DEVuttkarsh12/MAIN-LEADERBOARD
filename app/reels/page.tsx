import type { Metadata } from "next";
import LeaderboardBoard from "../leaderboard-board";
import { SiteFooter, SiteHeader } from "../site-shell";

export const metadata: Metadata = {
  title: "Reels.IO | DirtyGamblers",
  description: "Reels.IO monthly leaderboard rankings and $1,000 in prizes from DirtyGamblers.",
};

export default function ReelsPage() {
  return (
    <main className="site-root leaderboard-page">
      <SiteHeader active="reels" />
      <LeaderboardBoard platformId="reels" />
      <SiteFooter />
    </main>
  );
}
