// Tracks of each playlist (and the liked songs) as last read, in IndexedDB by snapshot. No
// server actions here, so views that only read the cache (app/artist-playlist.tsx) can import it.

import { idbGet, idbSet } from "@/lib/idb";
import type { ReadResult } from "@/lib/paged-reader";

export type CachedTracks = { snapshotId: string } & ReadResult;

export const getCachedTracks = (id: string) => idbGet<CachedTracks>("cache", `tracks:${id}`);
export const saveCachedTracks = (id: string, value: CachedTracks) => idbSet("cache", `tracks:${id}`, value);
