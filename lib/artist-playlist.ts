// "Playlist por artistas", without React or API calls: every artist in the analyzed tracks
// (playlists + liked songs), with track counts and where they came from, and the tracks of a
// chosen set of artists, deduplicated with the rules of lib/dedupe.ts.
//
// v1 goes by the main (first) artist: the cache stores every credited artist's name but only
// the first one's Spotify id, so a featured artist doesn't get the track.

import { dedupe, fold, titleKey } from "@/lib/dedupe";
import { matchName } from "@/lib/musicbrainz";
import type { PlaylistTrack } from "@/lib/spotify";

export type ArtistTrack = {
  key: string;
  uri: string | null;
  name: string;
  // first credited artist
  artist: string;
  artistId?: string;
};

// One analyzed playlist (or the liked songs). `origin: null` is for tracks whose source is
// unknown (the analysis' own list, used when a playlist's cache was cleared).
export type TrackSource = { id: string; origin: "liked" | "playlist" | null; tracks: ArtistTrack[] };

export type ArtistEntry = {
  // Spotify artist id, or "name:<normalized name>" for caches older than the id
  id: string;
  name: string;
  // unique tracks
  count: number;
  // of those, how many are in the liked songs and how many in at least one playlist
  liked: number;
  inPlaylists: number;
  // folded name, for the search
  search: string;
};

export type ArtistIndex = {
  // most tracks first, then by name
  artists: ArtistEntry[];
  tracks: Map<string, ArtistTrack[]>;
};

export const fromPlaylistTrack = (t: PlaylistTrack): ArtistTrack => ({
  key: t.key,
  uri: t.uri,
  name: t.name,
  artist: t.artists[0] ?? "",
  ...(t.artistId && { artistId: t.artistId }),
});

// Keeps letters of every script (a name in Japanese doesn't collapse to ""); the fallbacks are
// for names made only of symbols
const nameKey = (s: string) => matchName(s) || fold(s) || s.trim().toLowerCase();

// Search text: case-, accent- and punctuation-insensitive, any script
export const searchKey = (s: string) => fold(s);

type Entry = { track: ArtistTrack; liked: boolean; playlist: boolean };

export function buildArtistIndex(sources: TrackSource[], exclude: ReadonlySet<string> = new Set()): ArtistIndex {
  // 1. one entry per song across every source: same Spotify id, or same first artist + title
  const byKey = new Map<string, Entry>();
  const byTitle = new Map<string, Entry>();
  const entries: Entry[] = [];
  for (const source of sources) {
    // playlists created by this app are never a source
    if (exclude.has(source.id)) continue;
    for (const t of source.tracks) {
      if (!t.artist.trim()) continue;
      const title = titleKey(t.name, t.artist);
      let e = byKey.get(t.key) ?? (title ? byTitle.get(title) : undefined);
      if (!e) {
        e = { track: t, liked: false, playlist: false };
        entries.push(e);
        if (title) byTitle.set(title, e);
      }
      byKey.set(t.key, e);
      if (source.origin === "liked") e.liked = true;
      if (source.origin === "playlist") e.playlist = true;
    }
  }

  // 2. artist key: the Spotify id; tracks cached before ids were stored borrow the id of a
  // same-named track, unless two ids share the name (homonyms)
  const idByName = new Map<string, string | null>();
  for (const { track } of entries) {
    if (!track.artistId) continue;
    const name = nameKey(track.artist);
    const seen = idByName.get(name);
    idByName.set(name, seen === undefined || seen === track.artistId ? track.artistId : null);
  }
  const keyOf = (t: ArtistTrack) => {
    const name = nameKey(t.artist);
    return t.artistId ?? idByName.get(name) ?? `name:${name}`;
  };

  // 3. group
  const artists = new Map<string, ArtistEntry>();
  const tracks = new Map<string, ArtistTrack[]>();
  for (const { track, liked, playlist } of entries) {
    const id = keyOf(track);
    let a = artists.get(id);
    if (!a) {
      const name = track.artist.trim();
      artists.set(id, (a = { id, name, count: 0, liked: 0, inPlaylists: 0, search: searchKey(name) }));
      tracks.set(id, []);
    }
    a.count++;
    if (liked) a.liked++;
    if (playlist) a.inPlaylists++;
    tracks.get(id)!.push(track);
  }

  const list = [...artists.values()].sort((x, y) => y.count - x.count || x.name.localeCompare(y.name));
  return { artists: list, tracks };
}

// Tracks of the chosen artists, in the order the ids were given, without duplicates
export function tracksForArtists(index: ArtistIndex, ids: Iterable<string>): ArtistTrack[] {
  const all: ArtistTrack[] = [];
  for (const id of new Set(ids)) all.push(...(index.tracks.get(id) ?? []));
  return dedupe(all, (t) => t.artist);
}

// Artists whose name contains the query, ignoring case, accents and punctuation
export function searchArtists(artists: ArtistEntry[], query: string): ArtistEntry[] {
  const q = searchKey(query);
  return q ? artists.filter((a) => a.search.includes(q)) : artists;
}
