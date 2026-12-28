import type { Metadata } from "next";
import LeaderboardBoard from "../leaderboard-board";
import { SiteFooter, SiteHeader } from "../site-shell";

export const metadata: Metadata = {
  title: "GEMBLR | DirtyGamblers",
  description: "GEMBLR live leaderboard rankings, wagers, and prizes from DirtyGamblers.",
};

export default function GemblrPage() {
  return (
    <main className="site-root leaderboard-page">
      <SiteHeader active="gemblr" />
      <LeaderboardBoard platformId="gemblr" />
      <SiteFooter />
    </main>
  );
}
