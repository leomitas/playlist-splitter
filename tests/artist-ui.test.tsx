// @vitest-environment jsdom
// "Playlist por artistas" in the preview: the Gêneros | Artistas switch, search, selection,
// the summary and the creation. No Spotify calls: the server actions and the caches are
// mocked; creating only happens after "Confirmar e criar".

import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Preview } from "@/app/preview";
import { DESCRIPTION } from "@/lib/playlist-plan";
import { LIKED_ID, type Playlist, type PlaylistTrack } from "@/lib/spotify";
import { track } from "./helpers";

const ME = "me";
const mocks = vi.hoisted(() => ({
  caches: {} as Record<string, { snapshotId: string; tracks: PlaylistTrack[]; skipped: [] }>,
  createPlaylist: vi.fn(),
  addTracks: vi.fn(),
  rememberCreated: vi.fn(),
  rememberGenreTarget: vi.fn(),
}));

vi.mock("@/app/actions", () => ({ createPlaylist: mocks.createPlaylist, addTracks: mocks.addTracks }));
vi.mock("@/app/genre-targets", () => ({
  loadGenreTargets: async () => ({}),
  rememberGenreTarget: mocks.rememberGenreTarget,
}));
vi.mock("@/app/spotify-data", () => ({
  loadMe: async () => ({ ok: true, data: { id: ME, display_name: "Me" } }),
  loadPlaylists: async () => ({ ok: true, data: [] }),
  loadCreatedUris: async () => ({ ok: true, data: [] }),
  rememberCreated: mocks.rememberCreated,
}));
vi.mock("@/app/track-cache", () => ({ getCachedTracks: async (id: string) => mocks.caches[id] }));

const uri = (key: string) => `spotify:track:${key.padEnd(22, "x")}`;
const cached = (key: string, name: string, artist: string, artistId?: string): PlaylistTrack => ({
  key,
  uri: uri(key),
  name,
  artists: [artist],
  ...(artistId && { artistId }),
});

const appPlaylist: Playlist = {
  id: "app1",
  name: "Rock (Playlist Splitter)",
  images: null,
  owner: { id: ME, display_name: null },
  collaborative: false,
  description: DESCRIPTION,
  snapshot_id: "s",
  items: { total: 1 },
};

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

function renderPreview(
  analyzed: { id: string; snapshotId: string }[],
  tracks = [track({ artist: "Clairo", key: "c1" })],
) {
  return render(
    <Preview
      tracks={tracks}
      duplicates={0}
      consensus={{ inferred: 0, fromOther: 0, noLongerLow: 0 }}
      storageKey="artists"
      onSpotifyChanged={() => {}}
      reorderToken={0}
      account={{ myId: ME, playlists: [appPlaylist] }}
      analyzed={analyzed}
    />,
  );
}

beforeAll(() => {
  // jsdom has no modal dialogs
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
beforeEach(() => {
  localStorage.clear();
  mocks.caches = {
    [LIKED_ID]: {
      snapshotId: "l",
      skipped: [],
      tracks: [cached("m1", "Sienna", "The Marías", "marias"), cached("b1", "Coffee", "beabadoobee", "bea")],
    },
    p1: {
      snapshotId: "p",
      skipped: [],
      tracks: [
        // same song as in the liked songs, another upload
        cached("m2", "Sienna", "The Marías", "marias"),
        cached("m3", "Sienna - Slowed", "The Marías", "marias"),
        cached("c1", "Sofia", "Clairo", "clairo"),
      ],
    },
    // created by the app: never a source
    app1: { snapshotId: "s", skipped: [], tracks: [cached("x1", "Song", "Only In App", "app-only")] },
  };
  mocks.createPlaylist.mockReset().mockImplementation(async (name: string) => ({
    ok: true,
    data: { id: "new1", url: "https://open.spotify.com/playlist/new1", name, snapshot_id: "s1" },
  }));
  mocks.addTracks.mockReset().mockResolvedValue({ ok: true, data: { snapshot_id: "s2" } });
  mocks.rememberCreated.mockReset();
  mocks.rememberGenreTarget.mockReset();
});
afterEach(cleanup);

const analyzed = [
  { id: LIKED_ID, snapshotId: "l" },
  { id: "p1", snapshotId: "p" },
  { id: "app1", snapshotId: "s" },
];

async function openArtists() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("radio", { name: "Artistas" }));
  await screen.findByRole("checkbox", { name: /The Marías/ });
  return user;
}

describe("playlist by artists", () => {
  it("switches views with the segmented control; the genre view is the default", async () => {
    renderPreview(analyzed);
    expect(screen.getByRole("radio", { name: "Gêneros" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("heading", { name: "Gêneros" })).toBeTruthy();
    await openArtists();
    expect(screen.queryByRole("heading", { name: "Gêneros" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Playlist por artistas" })).toBeTruthy();
    // only the artist footer is on screen
    expect(screen.getByRole("button", { name: "Nenhum artista escolhido" })).toBeTruthy();
  });

  it("lists artists with counts and origin, without the app's playlists", async () => {
    renderPreview(analyzed);
    await openArtists();
    const marias = screen.getByRole("checkbox", { name: /The Marías/ }).closest("label")!;
    expect(marias.textContent).toContain("2 faixas");
    expect(marias.textContent).toContain("1 nas curtidas");
    expect(marias.textContent).toContain("2 em playlists");
    expect(screen.queryByText("Only In App")).toBeNull();
    expect(screen.getByText(/participações não entram/)).toBeTruthy();
  });

  it("searches ignoring accents and case, and sums the chosen artists without duplicates", async () => {
    renderPreview(analyzed);
    const user = await openArtists();
    const search = screen.getByRole("searchbox", { name: "Buscar artista por nome" });
    await user.type(search, "MARIAS");
    await settle();
    expect(screen.getAllByRole("checkbox").map((c) => c.closest("label")!.textContent)).toEqual([
      expect.stringContaining("The Marías"),
    ]);
    await user.click(screen.getByRole("checkbox", { name: /The Marías/ }));
    await user.clear(search);
    await user.click(screen.getByRole("checkbox", { name: /Clairo/ }));
    await settle();

    expect(screen.getByText("2 artistas")).toBeTruthy();
    expect(screen.getByText(/3 faixas \(sem duplicatas\)/)).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Nome da playlist" }) as HTMLInputElement).value).toBe(
      "The Marías e Clairo",
    );
    // chips remove an artist
    await user.click(screen.getByRole("button", { name: "Tirar Clairo" }));
    await settle();
    expect(screen.getByText("1 artista")).toBeTruthy();
  });

  it("creates one new private playlist only after the confirmation, and remembers it", async () => {
    renderPreview(analyzed);
    const user = await openArtists();
    await user.click(screen.getByRole("checkbox", { name: /The Marías/ }));
    await settle();
    const name = screen.getByRole("textbox", { name: "Nome da playlist" });
    await user.clear(name);
    await user.type(name, "Bedroom pop");
    await settle();

    await user.click(screen.getByRole("button", { name: "Criar 1 playlist · 2 faixas" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Bedroom pop");
    expect(within(dialog).getByText("Nova playlist privada")).toBeTruthy();
    // nothing was written yet, and no existing playlist was looked up
    expect(mocks.createPlaylist).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Confirmar e criar" }));
    await waitFor(() => expect(mocks.addTracks).toHaveBeenCalled(), { timeout: 3000 });
    expect(mocks.createPlaylist).toHaveBeenCalledTimes(1);
    expect(mocks.createPlaylist).toHaveBeenCalledWith("Bedroom pop", false);
    expect(mocks.addTracks).toHaveBeenCalledWith("new1", [uri("m1"), uri("m3")]);
    await waitFor(() => expect(mocks.rememberCreated).toHaveBeenCalledTimes(2));
    expect(mocks.rememberCreated.mock.calls.at(-1)?.[0]).toMatchObject({ id: "new1", uris: [uri("m1"), uri("m3")] });
    expect(mocks.rememberGenreTarget).not.toHaveBeenCalled();
  });

  it("shows an empty state without analyzed tracks", async () => {
    mocks.caches = {};
    renderPreview([], []);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "Artistas" }));
    expect(await screen.findByText(/Nenhum artista nas faixas analisadas/)).toBeTruthy();
  });
});
