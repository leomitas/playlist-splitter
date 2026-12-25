import { describe, expect, it } from "vitest";
import {
  buildArtistIndex,
  fromPlaylistTrack,
  searchArtists,
  tracksForArtists,
  type ArtistTrack,
  type TrackSource,
} from "@/lib/artist-playlist";
import { LIKED_ID } from "@/lib/spotify";

let n = 0;
const tr = (artist: string, over: Partial<ArtistTrack> = {}): ArtistTrack => {
  n++;
  return { key: `k${n}`, uri: `spotify:track:${`k${n}`.padEnd(22, "x")}`, name: `Song ${n}`, artist, ...over };
};
const liked = (tracks: ArtistTrack[]): TrackSource => ({ id: LIKED_ID, origin: "liked", tracks });
const pl = (id: string, tracks: ArtistTrack[]): TrackSource => ({ id, origin: "playlist", tracks });

const MARIAS = "id-marias";
const BEA = "id-bea";
const CLAIRO = "id-clairo";

describe("artist index", () => {
  it("lists every artist with unique track counts and where the tracks came from", () => {
    const shared = tr("The Marías", { artistId: MARIAS, key: "same" });
    const index = buildArtistIndex([
      liked([shared, tr("beabadoobee", { artistId: BEA })]),
      pl("p1", [{ ...shared }, tr("The Marías", { artistId: MARIAS }), tr("Clairo", { artistId: CLAIRO })]),
    ]);
    const byId = new Map(index.artists.map((a) => [a.id, a]));
    expect(byId.get(MARIAS)).toMatchObject({ name: "The Marías", count: 2, liked: 1, inPlaylists: 2 });
    expect(byId.get(BEA)).toMatchObject({ count: 1, liked: 1, inPlaylists: 0 });
    expect(byId.get(CLAIRO)).toMatchObject({ count: 1, liked: 0, inPlaylists: 1 });
    // most tracks first
    expect(index.artists[0].id).toBe(MARIAS);
  });

  it("is empty without sources or tracks", () => {
    expect(buildArtistIndex([]).artists).toEqual([]);
    expect(buildArtistIndex([liked([]), pl("p", [])]).artists).toEqual([]);
    expect(tracksForArtists(buildArtistIndex([]), ["x"])).toEqual([]);
    // unavailable tracks come with an empty artist
    expect(buildArtistIndex([pl("p", [tr("")])]).artists).toEqual([]);
  });

  it("leaves out the playlists created by the app", () => {
    const index = buildArtistIndex(
      [pl("mine", [tr("Clairo", { artistId: CLAIRO })]), pl("app", [tr("Clairo", { artistId: CLAIRO }), tr("Other")])],
      new Set(["app"]),
    );
    expect(index.artists.map((a) => [a.name, a.count])).toEqual([["Clairo", 1]]);
  });

  it("groups by artist id; old caches without id borrow it by name, homonyms don't", () => {
    const index = buildArtistIndex([
      pl("p", [
        tr("Clairo", { artistId: CLAIRO }),
        // cached before ids were stored
        tr("CLAIRO"),
        // two different artists called "Nova"
        tr("Nova", { artistId: "nova-1" }),
        tr("Nova", { artistId: "nova-2" }),
        tr("nova"),
        // no id anywhere: grouped by name
        tr("Chloe Moriondo"),
        tr("chloe moriondo"),
      ]),
    ]);
    const counts = Object.fromEntries(index.artists.map((a) => [a.id, a.count]));
    expect(counts).toEqual({
      [CLAIRO]: 2,
      "nova-1": 1,
      "nova-2": 1,
      "name:nova": 1,
      "name:chloemoriondo": 2,
    });
  });

  it("keeps names in other scripts apart (they don't normalize to the same empty key)", () => {
    const index = buildArtistIndex([
      pl("p", [tr("ヨルシカ"), tr("ずっと真夜中でいいのに。"), tr("아이유"), tr("ヨルシカ")]),
    ]);
    expect(new Map(index.artists.map((a) => [a.name, a.count]))).toEqual(
      new Map([
        ["ヨルシカ", 2],
        ["ずっと真夜中でいいのに。", 1],
        ["아이유", 1],
      ]),
    );
  });

  it("reads tracks as cached (first artist and its id)", () => {
    expect(fromPlaylistTrack({ key: "k", uri: "u", name: "Song", artists: ["A", "B"], artistId: "a" })).toEqual({
      key: "k",
      uri: "u",
      name: "Song",
      artist: "A",
      artistId: "a",
    });
  });
});

describe("tracks of the chosen artists", () => {
  it("returns only the chosen artists' tracks, in the order they were chosen", () => {
    const a = tr("The Marías", { artistId: MARIAS });
    const b = tr("beabadoobee", { artistId: BEA });
    const c = tr("Clairo", { artistId: CLAIRO });
    const index = buildArtistIndex([pl("p", [a, b, c])]);
    expect(tracksForArtists(index, [CLAIRO, MARIAS]).map((t) => t.key)).toEqual([c.key, a.key]);
    expect(tracksForArtists(index, [])).toEqual([]);
    expect(tracksForArtists(index, ["unknown"])).toEqual([]);
  });

  it("dedupes across liked songs and playlists: same id, or same artist + title", () => {
    const song = tr("Clairo", { artistId: CLAIRO, name: "Sofia" });
    const index = buildArtistIndex([
      liked([song]),
      pl("p1", [
        // same Spotify id
        { ...song },
        // another upload of the same song (album vs single)
        tr("clairo", { artistId: CLAIRO, name: "Sofía", key: "other-id" }),
        // versions stay distinct
        tr("Clairo", { artistId: CLAIRO, name: "Sofia - Remix" }),
        tr("Clairo", { artistId: CLAIRO, name: "Sofia (Slowed)" }),
        tr("Clairo", { artistId: CLAIRO, name: "Sofia - Ao Vivo" }),
      ]),
    ]);
    const names = tracksForArtists(index, [CLAIRO]).map((t) => t.name);
    expect(names).toEqual(["Sofia", "Sofia - Remix", "Sofia (Slowed)", "Sofia - Ao Vivo"]);
    const clairo = index.artists.find((a) => a.id === CLAIRO)!;
    expect(clairo).toMatchObject({ count: 4, liked: 1, inPlaylists: 4 });
  });
});

describe("artist search", () => {
  const index = buildArtistIndex([
    pl("p", [
      tr("The Marías", { artistId: MARIAS }),
      tr("beabadoobee", { artistId: BEA }),
      tr("Clairo", { artistId: CLAIRO }),
      tr("Chloe Moriondo"),
      tr("Céu"),
      tr("ヨルシカ"),
      tr("Beyoncé"),
    ]),
  ]);
  const names = (q: string) => searchArtists(index.artists, q).map((a) => a.name);

  it("ignores accents and case", () => {
    expect(names("marias")).toEqual(["The Marías"]);
    expect(names("MARÍAS")).toEqual(["The Marías"]);
    expect(names("ceu")).toEqual(["Céu"]);
    expect(names("beyonce")).toEqual(["Beyoncé"]);
    expect(names("BEA")).toEqual(["beabadoobee"]);
  });

  it("finds names in other scripts", () => {
    expect(names("ヨル")).toEqual(["ヨルシカ"]);
  });

  it("an empty query lists everything; no match lists nothing", () => {
    expect(names("  ")).toHaveLength(index.artists.length);
    expect(names("zzz")).toEqual([]);
  });
});
