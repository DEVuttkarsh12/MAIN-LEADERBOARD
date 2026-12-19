"use client";

import Image from "next/image";
import Link from "next/link";
import { leaderboardPeriods, type LeaderboardPeriod } from "../lib/leaderboard-periods";
import { isPlatformActive, PLATFORM_BY_ID, prizePoolFor, type LeaderboardPlatform, type PlatformId } from "../lib/platforms";
import { formatLeaderboardAmount } from "../lib/leaderboard-format";
import { fetchLeaderboard, leaderboardRefreshMsFor, type Player, type SourceWindow, type LeaderboardResponse } from "./leaderboard-request";
import { useEffect, useMemo, useState } from "react";
import { PlatformLogo } from "./site-shell";

function configuredSourceWindow(platform: LeaderboardPlatform): SourceWindow {
  if (platform.periodKind === "upstream") return {};
  const current = leaderboardPeriods(platform.defaultPeriodStart).current;
  return { from: current.from, to: current.to };
}

function movementSymbol(value: Player["movement"]) {
  return value === "up" ? "^" : value === "down" ? "v" : "-";
}

function formatDate(value?: number) {
  if (!value || !Number.isFinite(value)) {
    return "Live";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

function validSourceWindow(sourceWindow: SourceWindow | undefined, platform: LeaderboardPlatform): SourceWindow {
  if (
    sourceWindow &&
    Number.isFinite(sourceWindow.from) &&
    Number.isFinite(sourceWindow.to) &&
    Number(sourceWindow.to) > Number(sourceWindow.from)
  ) {
    return sourceWindow;
  }

  return configuredSourceWindow(platform);
}

function formatDateRange(sourceWindow: SourceWindow, platform: LeaderboardPlatform) {
  const validWindow = validSourceWindow(sourceWindow, platform);
  if (!Number.isFinite(validWindow.from) || !Number.isFinite(validWindow.to)) return "Live leaderboard";
  return `${formatDate(validWindow.from)} - ${formatDate(Number(validWindow.to) - 1)}`;
}

function formatUpdatedAt(value?: number) {
  if (!value || !Number.isFinite(value)) {
    return "Checking";
  }

  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(value));
}

function periodCountdown(now: Date, sourceWindow: SourceWindow, platform: LeaderboardPlatform, status: NonNullable<LeaderboardResponse["leaderboardStatus"]>, secondsLeft?: number) {
  const validWindow = validSourceWindow(sourceWindow, platform);
  if (!Number.isFinite(validWindow.from) || !Number.isFinite(validWindow.to)) return "--D : --H";
  if (status === "paused" && secondsLeft === undefined) return "--D : --H";
  const remainingMs = status === "ended" ? 0 : status === "paused"
    ? Math.max(0, Number(secondsLeft) * 1000)
    : Math.max(0, Number(status === "upcoming" ? validWindow.from : validWindow.to) - now.getTime());
  const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));

  return `${String(days).padStart(2, "0")}D : ${String(hours).padStart(2, "0")}H`;
}

function maskedPlayerName(name: string) {
  const characters = Array.from(name.trim());
  const visibleCharacters = characters.filter((character) => /[a-z0-9]/i.test(character)).length;

  if (visibleCharacters <= 1) {
    return name.trim();
  }

  const visibleLimit = Math.min(3, visibleCharacters - 1);
  let revealed = 0;

  return characters
    .map((character) => {
      if (!/[a-z0-9]/i.test(character)) {
        return character;
      }

      revealed += 1;
      return revealed <= visibleLimit ? character : "*";
    })
    .join("");
}

export default function LeaderboardBoard({ embedded = false, platformId = "luxdrop" }: { embedded?: boolean; platformId?: PlatformId }) {
  const platform = PLATFORM_BY_ID[platformId];

  if (!isPlatformActive(platform)) {
    return (
      <div id={`live-leaderboard-${platformId}`} className={embedded ? "leaderboard-content leaderboard-embedded" : "leaderboard-content"}>
        <section className="leaderboard-hero">
          <div className="leaderboard-hero-copy">
            <h2 className="leaderboard-title">LEADERBOARD</h2>
            <p className="leaderboard-period">This leaderboard has ended and has been removed.</p>
          </div>
        </section>
      </div>
    );
  }

  return <LiveLeaderboard key={platform.id} platform={platform} embedded={embedded} />;
}

function LiveLeaderboard({ platform, embedded }: { platform: LeaderboardPlatform; embedded: boolean }) {
  const Title = embedded ? "h2" : "h1";
  const [completedPeriods, setCompletedPeriods] = useState<LeaderboardPeriod[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"all" | "top6">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sourceWindow, setSourceWindow] = useState<SourceWindow>(() => configuredSourceWindow(platform));
  const [updatedAt, setUpdatedAt] = useState<number | undefined>(undefined);
  const [prizePool, setPrizePool] = useState(() => prizePoolFor(platform));
  const [totalWagered, setTotalWagered] = useState(0);
  const [countdown, setCountdown] = useState("--D : --H");
  const [prizePoolLabel, setPrizePoolLabel] = useState(platform.prizePoolLabel);
  const [leaderboardStatus, setLeaderboardStatus] = useState<NonNullable<LeaderboardResponse["leaderboardStatus"]>>("live");
  const [secondsLeft, setSecondsLeft] = useState<number | undefined>(undefined);
  const [payoutNote, setPayoutNote] = useState("");

  useEffect(() => {
    let isActive = true;

    async function loadLeaderboard(showLoading = true) {
      if (showLoading) {
        setIsLoading(true);
      }
      setError(null);

      try {
        const data = await fetchLeaderboard(undefined, platform.id);

        if (isActive) {
          const loadedPlayers = Array.isArray(data.players) ? data.players : [];
          setPlayers(loadedPlayers);
          setTotalWagered(typeof data.totalWagered === "number"
            ? data.totalWagered
            : loadedPlayers.reduce((total, player) => total + player.points, 0));
          setSourceWindow(validSourceWindow(data.sourceWindow, platform));
          setUpdatedAt(data.sourceWindow?.updatedAt);
          setCompletedPeriods(data.completedPeriods ?? []);
          setPrizePool(typeof data.prizePool === "number" ? data.prizePool : prizePoolFor(platform));
          setPrizePoolLabel(data.prizePoolLabel ?? platform.prizePoolLabel);
          setLeaderboardStatus(data.leaderboardStatus ?? "live");
          setSecondsLeft(data.secondsLeft);
          setPayoutNote(data.payoutNote ?? "");
        }
      } catch (loadError) {
        if (isActive) {
          setPlayers([]);
          setTotalWagered(0);
          setError(loadError instanceof Error ? loadError.message : `${platform.label} leaderboard data is unavailable.`);
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    void loadLeaderboard();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadLeaderboard(false);
      }
    }, leaderboardRefreshMsFor(platform.id));

    function refreshWhenVisible() {
      if (document.visibilityState === "visible") {
        void loadLeaderboard(false);
      }
    }

    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      isActive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [platform]);

  useEffect(() => {
    function refreshCountdown() {
      setCountdown(periodCountdown(new Date(), sourceWindow, platform, leaderboardStatus, secondsLeft));
    }

    refreshCountdown();
    const timer = window.setInterval(refreshCountdown, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [sourceWindow, platform, leaderboardStatus, secondsLeft]);

  const podiumOrder = useMemo(() => {
    return [2, 1, 3].map((rank) => players.find((player) => player.rank === rank))
      .filter((player): player is Player => Boolean(player));
  }, [players]);

  const filteredPlayers = useMemo(() => {
    const term = query.trim().toLowerCase();
    return players.filter((player) => {
      const matchesSearch = !term || `${player.name} ${player.handle}`.toLowerCase().includes(term);
      const matchesView = view === "all" || (view === "top6" && player.rank <= 6);
      return matchesSearch && matchesView;
    });
  }, [players, query, view]);

  return (
    <div id={platform.id === "luxdrop" ? "live-leaderboard" : `live-leaderboard-${platform.id}`} className={embedded ? "leaderboard-content leaderboard-embedded" : "leaderboard-content"}>

      <section className="leaderboard-hero" aria-labelledby={`${platform.id}-leaderboard-title`}>
        {!embedded && <div className="leaderboard-floaters" aria-hidden="true">
          <Image className="leaderboard-floater leaderboard-floater-car" src="/floating/leaderboard-sports-car.png" alt="" width={1885} height={628} unoptimized />
          <Image className="leaderboard-floater leaderboard-floater-watch" src="/floating/leaderboard-watch.png" alt="" width={749} height={1000} unoptimized />
          <Image className="leaderboard-floater leaderboard-floater-diamond" src="/floating/leaderboard-diamond.png" alt="" width={1233} height={1233} unoptimized />
          <Image className="leaderboard-floater leaderboard-floater-gold" src="/floating/leaderboard-gold-bars.png" alt="" width={512} height={326} unoptimized />
        </div>}
        <div className="leaderboard-hero-copy">
          <PlatformLogo className="platform-logo-hero" platform={platform} />
          <Title id={`${platform.id}-leaderboard-title`} className="leaderboard-title">LEADERBOARD</Title>
          {platform.leavingSoon && <p className="leaving-soon">Leaving soon</p>}
          <p className="leaderboard-period">{formatDateRange(sourceWindow, platform)}</p>
          <div className="leaderboard-summary">
            <div className="leaderboard-prize"><span>{prizePoolLabel}</span><strong>{formatLeaderboardAmount(prizePool, platform.currency)}</strong></div>
            <div className="leaderboard-countdown"><span>{leaderboardStatus === "upcoming" ? "STARTS IN" : leaderboardStatus === "paused" ? "PAUSED" : leaderboardStatus === "ended" ? "ENDED" : "TIME REMAINING"}</span><strong>{countdown}</strong></div>
          </div>
          <p className="leaderboard-updated">{isLoading ? "Updating rankings..." : error ? "Rankings unavailable" : `Updated ${formatUpdatedAt(updatedAt)} UTC`}</p>
          {payoutNote && <p className="leaderboard-updated">{payoutNote}</p>}
          {embedded && <Link className="leaderboard-full-link" href={platform.leaderboardPath}>Full leaderboard <b aria-hidden="true">-&gt;</b></Link>}
        </div>
      </section>

      <div className="leaderboard-stats" aria-label="Leaderboard statistics">
        <div><span>TOP</span><strong>{platform.maxPlayers}</strong></div>
        <div><span>TOTAL WAGERED</span><strong>{formatLeaderboardAmount(totalWagered, platform.currency, true)}</strong></div>
        <div><span>PRIZE POOL</span><strong>{formatLeaderboardAmount(prizePool, platform.currency)}</strong></div>
        <div className="stats-live"><i /> <span>{isLoading ? "UPDATING" : error ? "OFFLINE" : leaderboardStatus.toUpperCase()}</span></div>
      </div>

      {podiumOrder.length > 0 && <section className="podium-section" aria-labelledby={`${platform.id}-podium-title`}>
        <div className="podium-heading">
          <div><h2 id={`${platform.id}-podium-title`}>TOP <em>THREE.</em></h2></div>
        </div>
        <div className="podium-grid">
          {podiumOrder.length > 0 ? podiumOrder.map((player) => (
            <article className={`podium-card podium-rank-${player.rank}`} key={player.rank}>
              <span className="podium-number">#{player.rank}</span>
              <span className="podium-avatar">{player.initials}</span>
              <div className="podium-player"><strong>{maskedPlayerName(player.name)}</strong></div>
              <div className="podium-score"><span>WAGERED</span><strong>{formatLeaderboardAmount(player.points, platform.currency)}</strong></div>
            </article>
          )) : <div className="no-results">{isLoading ? "LOADING LIVE DATA..." : error ? error.toUpperCase() : "NO LIVE PLAYERS YET."}</div>}
        </div>
      </section>}

      <section className="rankings-section" aria-labelledby={`${platform.id}-rankings-title`}>
        <div className="rankings-topbar">
          <div><h2 id={`${platform.id}-rankings-title`}>ALL <em>PLAYERS.</em></h2></div>
          <label className="funky-search">
            <span aria-hidden="true">?</span>
            <input type="search" aria-label="Find a player" placeholder="FIND PLAYER..." value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>

        <div className="ranking-filters" aria-label="Filter rankings">
          <button type="button" className={view === "all" ? "active" : ""} onClick={() => setView("all")} aria-pressed={view === "all"}>All <span>{players.length}</span></button>
          <button type="button" className={view === "top6" ? "active" : ""} onClick={() => setView("top6")} aria-pressed={view === "top6"}>Top 6 <span>{Math.min(players.length, 6)}</span></button>
        </div>

        <PlayerRows currency={platform.currency} players={filteredPlayers} label={`${platform.label} player rankings`} emptyMessage={isLoading ? "LOADING LIVE DATA..." : error ? error : query ? "NO MATCHING PLAYERS." : "NO PLAYERS THIS PERIOD YET."} />
      </section>

      <PreviousLeaderboards periods={completedPeriods} loading={isLoading} error={error} platform={platform} />
    </div>
  );
}

function PlayerRows({ players, label, emptyMessage, currency }: { players: Player[]; label: string; emptyMessage: string; currency: LeaderboardPlatform["currency"] }) {
  return (
    <>
        <div className="rank-list-header" aria-hidden="true">
          <span>RANKS</span><span>USER</span><span>AMOUNT</span><span>PRIZE</span>
        </div>
        <ol className="rank-list" aria-label={label}>
          {players.map((player) => (
            <li className={`rank-row ${player.rank <= 3 ? "rank-row-top" : ""}`} key={`${player.rank}-${player.handle}-${player.name}`}>
              <span className="rank-number">{player.rank === 1 ? "1st" : player.rank === 2 ? "2nd" : player.rank === 3 ? "3rd" : `${player.rank}th`}</span>
              <div className="rank-identity">
                <span className={`rank-move move-${player.movement}`}>{movementSymbol(player.movement)}</span>
                <span className="rank-avatar">{player.initials}</span>
                <span className="rank-name"><strong>{maskedPlayerName(player.name)}</strong></span>
              </div>
              <span className="rank-stat points-stat"><small>Wagered</small>{formatLeaderboardAmount(player.points, currency)}</span>
              <span className="rank-stat winning-stat"><small>Prize</small>{player.winnings}</span>
            </li>
          ))}
        </ol>
        {players.length === 0 && <div className="no-results">{emptyMessage}</div>}
    </>
  );
}

function PreviousLeaderboards({ periods, loading, error, platform }: { periods: LeaderboardPeriod[]; loading: boolean; error: string | null; platform: LeaderboardPlatform }) {
  const [selected, setSelected] = useState("");
  const period = periods.find((entry) => entry.id === selected) ?? periods[0];

  return (
    <section className="leaderboard-history" aria-labelledby={`${platform.id}-history-title`}>
      <div className="history-inner">
        <div className="history-heading">
          <span className="section-code">PAST PHASES</span>
          <h2 id={`${platform.id}-history-title`}>PREVIOUS <em>LEADERBOARDS.</em></h2>
        </div>
        {period ? (
          <>
            <label className="history-picker">Completed period
              <select value={period.id} onChange={(event) => setSelected(event.target.value)}>
                {periods.map((entry) => <option key={entry.id} value={entry.id}>{formatDateRange(entry, platform)}</option>)}
              </select>
            </label>
            <HistoricalResults key={period.id} period={period} label={platform.label} platform={platform} />
          </>
        ) : (
          <div className="history-empty" role="status">
            <strong>{loading ? "Checking previous leaderboards..." : error ? "Previous leaderboards are unavailable." : platform.periodKind === "upstream" ? "No previous leaderboards available." : "No completed leaderboards yet."}</strong>
            {!loading && !error && <p>{platform.periodKind === "upstream" ? "Only the current CSBolt leaderboard is available." : "The first results will appear here when the current 15-day phase ends."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

function HistoricalResults({ period, label, platform }: { period: LeaderboardPeriod; label: string; platform: LeaderboardPlatform }) {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchLeaderboard(period.id, platform.id).then((result) => {
      if (active) setData(result);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Previous leaderboard is unavailable.");
    });
    return () => { active = false; };
  }, [period.id, platform.id]);

  return (
    <div className="history-results" aria-busy={!data && !error}>
      <p className="history-period">{label} &middot; {formatDateRange(period, platform)} &middot; Completed</p>
      <PlayerRows currency={platform.currency} players={data?.players ?? []} label={`${platform.label} previous player rankings`} emptyMessage={error ?? (data ? "NO PLAYERS IN THIS PERIOD." : "LOADING PREVIOUS RESULTS...")} />
    </div>
  );
}
