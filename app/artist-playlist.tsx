"use client";

// "Playlist por artistas": choose artists, get one new playlist with every track of theirs
// already in the analyzed playlists and liked songs. Reads only the local caches (IndexedDB);
// the only Spotify writes go through CreatePlaylists, after its confirmation.

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  buildArtistIndex,
  fromPlaylistTrack,
  searchArtists,
  tracksForArtists,
  type ArtistEntry,
  type TrackSource,
} from "@/lib/artist-playlist";
import type { ClassifiedTrack } from "@/lib/classify";
import { isSplitterPlaylist } from "@/lib/playlist-plan";
import type { Group } from "@/lib/preview-state";
import { LIKED_ID, type Playlist } from "@/lib/spotify";
import { CreatePlaylists, type CreatePhase } from "./create-playlists";
import { useI18n } from "./i18n";
import { getCachedTracks } from "./track-cache";

// artists shown per step
const PAGE = 100;
// names in the suggested playlist name before "and N more"
const NAMED = 4;
// group id of the one playlist this view creates (also picks its color in the dialog)
export const ARTIST_GROUP = "\u0000artists";

export type AnalyzedSource = { id: string; snapshotId: string };

const toolLink =
  "text-areia underline-offset-4 transition-colors hover:text-papel hover:underline disabled:opacity-40 disabled:hover:no-underline";

// Each analyzed playlist's cached tracks (to know where a track came from); the analysis' own
// list goes last, so tracks of a playlist whose cache was cleared still count
function useSources(analyzed: AnalyzedSource[], fallback: ClassifiedTrack[]) {
  const [cached, setCached] = useState<{ key: string; sources: TrackSource[] } | null>(null);
  const key = analyzed.map((a) => `${a.id}@${a.snapshotId}`).join("|");
  useEffect(() => {
    let live = true;
    void (async () => {
      const sources: TrackSource[] = [];
      for (const a of analyzed) {
        const hit = await getCachedTracks(a.id);
        if (hit)
          sources.push({
            id: a.id,
            origin: a.id === LIKED_ID ? "liked" : "playlist",
            tracks: hit.tracks.map(fromPlaylistTrack),
          });
      }
      if (live) setCached({ key, sources });
    })();
    return () => {
      live = false;
    };
    // `key` stands for `analyzed`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useMemo(
    () => (cached ? [...cached.sources, { id: "\u0000analysis", origin: null, tracks: fallback }] : null),
    [cached, fallback],
  );
}

export const ArtistPlaylist = memo(function ArtistPlaylist({
  tracks,
  analyzed,
  account,
  disabledReason,
  hidden,
  onSpotifyChanged,
}: {
  tracks: ClassifiedTrack[];
  // playlists (and liked songs) the analysis finished
  analyzed: AnalyzedSource[];
  account?: { myId: string; playlists: Playlist[] };
  disabledReason?: string;
  // the genre view is on screen: nothing shown, a running creation keeps going
  hidden: boolean;
  onSpotifyChanged: () => void;
}) {
  const { t, rich, list } = useI18n();
  const sources = useSources(analyzed, tracks);
  // playlists created by the app are never a source
  const exclude = useMemo(
    () => new Set(account?.playlists.filter((p) => isSplitterPlaylist(p, account.myId)).map((p) => p.id)),
    [account],
  );
  const index = useMemo(() => (sources ? buildArtistIndex(sources, exclude) : null), [sources, exclude]);
  const byId = useMemo(() => new Map(index?.artists.map((a) => [a.id, a])), [index]);

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [limit, setLimit] = useState(PAGE);
  // in the order they were picked (chips and the suggested name follow it)
  const [selected, setSelected] = useState<string[]>([]);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [phase, setPhase] = useState<CreatePhase>("idle");
  const phaseRef = useRef<CreatePhase>("idle");
  const onPhase = useCallback((p: CreatePhase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);
  // a finished creation stays on its summary until the choice changes; then a fresh one starts
  const [round, setRound] = useState(0);
  const locked = phase === "checking" || phase === "confirm" || phase === "running";

  const filtered = useMemo(() => (index ? searchArtists(index.artists, deferredQuery) : []), [index, deferredQuery]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const afterChange = useCallback(() => {
    if (phaseRef.current === "done") setRound((r) => r + 1);
  }, []);
  const toggle = useCallback(
    (id: string) => {
      setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      afterChange();
    },
    [afterChange],
  );

  // the summary, the name and the plan follow a frame later, so the checkbox answers first
  const deferredSelected = useDeferredValue(selected);
  const chosen = useMemo(() => (index ? tracksForArtists(index, deferredSelected) : []), [index, deferredSelected]);
  const suggested = useMemo(() => {
    const names = deferredSelected.map((id) => byId.get(id)?.name).filter((x): x is string => !!x);
    if (names.length === 0) return "";
    if (names.length <= NAMED) return list(names);
    return t("artists.nameMore", { names: names.slice(0, NAMED - 1).join(", "), count: names.length - (NAMED - 1) });
  }, [deferredSelected, byId, list, t]);
  const name = nameDraft ?? suggested;
  const group = useMemo<Group[]>(
    () =>
      chosen.length === 0
        ? []
        : [{ id: ARTIST_GROUP, name: name.trim() || suggested, include: true, trackKeys: chosen.map((x) => x.key) }],
    [chosen, name, suggested],
  );
  const trackMap = useMemo(() => new Map(chosen.map((x) => [x.key, x])), [chosen]);

  // CreatePlaylists stays mounted (same place in the tree) while the genre view is shown, so a
  // creation in progress keeps going
  return (
    <>
      {!hidden && (
        <section aria-labelledby="artists-title" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="artists-title" className="text-lg font-bold">
              {t("artists.title")}
            </h2>
            <p className="text-sm text-areia">{t("artists.intro")}</p>
            <p className="text-xs text-areia" role="note">
              {t("artists.mainOnly")}
            </p>
          </div>

          {!index ? (
            <p className="text-sm text-areia">{t("artists.loading")}</p>
          ) : index.artists.length === 0 ? (
            <p className="text-sm text-areia">{t("artists.empty")}</p>
          ) : (
            <>
              <div className="flex flex-col gap-3 rounded-xl border border-fio bg-grafite/60 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="font-bold" aria-live="polite">
                    {rich(
                      "artists.summary",
                      {
                        artists: t("artists.count", { count: deferredSelected.length }),
                        tracks: t("artists.tracksNoDup", { count: chosen.length }),
                      },
                      { muted: (c) => <span className="font-normal text-areia">{c}</span> },
                    )}
                  </p>
                  {selected.length > 0 && (
                    <button
                      className={toolLink}
                      disabled={locked}
                      onClick={() => {
                        setSelected([]);
                        afterChange();
                      }}
                    >
                      {t("preview.clear")}
                    </button>
                  )}
                </div>
                {selected.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5" aria-label={t("artists.selected")}>
                    {selected.map((id) => {
                      const a = byId.get(id);
                      if (!a) return null;
                      return (
                        <li key={id}>
                          <button
                            className="flex items-center gap-1.5 rounded-full border border-fio bg-cafe px-2.5 py-0.5 transition-colors hover:border-papel disabled:opacity-40"
                            disabled={locked}
                            onClick={() => toggle(id)}
                            aria-label={t("artists.remove", { name: a.name })}
                          >
                            <span>{a.name}</span>
                            <span aria-hidden className="text-areia">
                              ×
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <label className="flex flex-col gap-1">
                  <span className="text-areia">{t("artists.nameLabel")}</span>
                  <input
                    type="text"
                    maxLength={100}
                    className="min-w-0 rounded-md border border-fio bg-cafe px-2 py-1"
                    value={name}
                    placeholder={t("artists.namePlaceholder")}
                    disabled={locked}
                    onChange={(e) => {
                      setNameDraft(e.target.value);
                      afterChange();
                    }}
                  />
                </label>
                {nameDraft !== null && suggested && nameDraft !== suggested && (
                  <button
                    className={`self-start ${toolLink}`}
                    disabled={locked}
                    onClick={() => {
                      setNameDraft(null);
                      afterChange();
                    }}
                  >
                    {t("artists.useSuggested", { name: suggested })}
                  </button>
                )}
              </div>

              <input
                type="search"
                className="min-w-0 rounded-md border border-fio bg-cafe px-2 py-1 text-sm sm:max-w-80"
                placeholder={t("artists.search")}
                aria-label={t("artists.searchLabel")}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE);
                }}
              />

              <div className="rounded-xl border border-fio">
                {filtered.length === 0 && <p className="px-4 py-3 text-sm text-areia">{t("artists.noMatch")}</p>}
                <ul className="flex flex-col">
                  {filtered.slice(0, limit).map((a) => (
                    <ArtistRow
                      key={a.id}
                      artist={a}
                      checked={selectedSet.has(a.id)}
                      disabled={locked}
                      onToggle={toggle}
                    />
                  ))}
                </ul>
                {filtered.length > limit && (
                  <button
                    className="m-3 rounded-full border border-fio px-4 py-1.5 text-sm transition-colors hover:border-papel"
                    onClick={() => setLimit(limit + PAGE)}
                  >
                    {t("review.showMore", {
                      more: Math.min(PAGE, filtered.length - limit),
                      shown: limit,
                      total: filtered.length,
                    })}
                  </button>
                )}
              </div>
              <p className="text-xs text-areia">
                {t("artists.total", { count: index.artists.length, shown: filtered.length })}
              </p>
            </>
          )}
        </section>
      )}
      <CreatePlaylists
        key={round}
        variant="artists"
        hidden={hidden}
        groups={group}
        tracks={trackMap}
        disabledReason={disabledReason}
        onDone={onSpotifyChanged}
        onPhase={onPhase}
      />
    </>
  );
});

// Memoized: a click re-renders only the row whose checkbox changed
const ArtistRow = memo(function ArtistRow({
  artist: a,
  checked,
  disabled,
  onToggle,
}: {
  artist: ArtistEntry;
  checked: boolean;
  disabled: boolean;
  onToggle: (id: string) => void;
}) {
  const { t } = useI18n();
  const origin = [
    a.liked > 0 && t("artists.fromLiked", { count: a.liked }),
    a.inPlaylists > 0 && t("artists.fromPlaylists", { count: a.inPlaylists }),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="border-t border-fio/60 first:border-t-0">
      <label className="flex cursor-pointer items-center gap-3 px-4 py-2 hover:bg-grafite-2/60">
        <input
          type="checkbox"
          className="check"
          checked={checked}
          disabled={disabled}
          onChange={() => onToggle(a.id)}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{a.name}</span>
          {origin && <span className="block truncate text-xs text-areia">{origin}</span>}
        </span>
        <span className="flex-none text-sm text-areia">{t("common.tracks", { count: a.count })}</span>
      </label>
    </li>
  );
});
