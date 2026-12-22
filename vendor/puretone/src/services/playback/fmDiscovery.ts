import { isNonStandardFmVersion } from './fmVersions';
export { isNonStandardFmVersion } from './fmVersions';
import type { FmSource, Song } from '@/types/music';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { fmArtists, fmTags } from './fmProfile';
import { withDeadline } from './streamPreparation';

const sources = [
  ['melune-netease-cloud', 'netease', 'ncm_'],
  ['melune-qq-music', 'qq', 'qqm_'],
  ['melune-qishui-music', 'qishui', 'qishui_'],
] as const;

export function availableFmSources() {
  const plugins = new Set(pluginRuntime.listSearchProviders?.().map(p => p.pluginId));
  return sources.filter(([id]) => plugins.has(id));
}

export function isPrimaryArtistMatch(song: Song, seed: Song): boolean {
  const songArtists = fmArtists(song);
  const seedArtists = fmArtists(seed);
  if (!songArtists.length || !seedArtists.length) return false;
  return songArtists[0] === seedArtists[0];
}

const MAX_SEED_SEARCH_PER_ARTIST = 2;

// Mix provider recommendations, public charts and artist results. Never send local history,
// dislikes, or a list of favorites to a plugin. Reject relabelled KuGou/QQ fallbacks.
export function externalFmRequests(round: number, suggestions: Song[], scores: ReadonlyMap<string, number>,
  receive: (songs: Song[]) => void | Promise<void>): Promise<void>[] {
  const requests: Promise<void>[] = [];
  const seeds = [...new Map(suggestions.filter(s => fmArtists(s).length).map(s => [fmArtists(s)[0], s])).values()];
  // One budget per primary artist across every provider and its internal expansions.
  const expanded = new Map<string, number>();
  const active = availableFmSources();
  for (const [index, [id, source, prefix]] of active.entries()) {
    const deliver = (list: Song[], collection?: string, seed?: Song) => {
      if (!availableFmSources().some(([key]) => key === id)) return;
      const songs: Song[] = [];
      for (const song of list) {
        if (!song.id?.startsWith(prefix) || song.id.startsWith('qishui_trend_') || !song.title || !song.artist) continue;
        const artists = fmArtists(song);
        if (isNonStandardFmVersion(song.title) || (seed && !isPrimaryArtistMatch(song, seed))) continue;
        const expansion = Boolean(seed || song.fm?.artistSearch);
        if (expansion) {
          const count = expanded.get(artists[0]) || 0;
          if (!artists[0] || count >= MAX_SEED_SEARCH_PER_ARTIST) continue;
          expanded.set(artists[0], count + 1);
        }
        const familiar = artists.some(a => (scores.get('artist:' + a) || 0) > 0);
        const similar = fmTags(song).some(t => (scores.get(t) || 0) > 0);
        const lane = familiar ? 'taste' : seed?.fm?.lane || (similar ? 'style' : 'explore');
        songs.push({ ...song, sourcePluginId: id, fm: { source, lane, artistSearch: expansion, collection: collection ? source + ':' + collection : undefined } });
      }
      // On cold start, keep the feed alive until a pending stream check settles.
      if (songs.length) return receive(songs);
    };
    requests.push(withDeadline(pluginRuntime.discoverFm(id, round), 4000)
      .then(page => deliver(page.songs, page.collection)));
    // Use different artists from the current recommendation page, never the song title.
    // Qishui's generic search may transparently fall back to the primary catalogue.
    if (source === 'qishui' || !seeds.length) continue;
    const seed = seeds[(round + index) % seeds.length];
    const artist = seed.artist.split(/[/、&，,]/)[0].trim();
    if (artist) requests.push(withDeadline(pluginRuntime.searchViaProvider(id, artist, 1, 12), 3500)
      .then(page => deliver(page.songs, undefined, seed)));
  }
  return requests;
}

export function fmSourceAvailable(source?: FmSource) {
  return !source || source === 'kugou' || availableFmSources().some(([, name]) => name === source);
}
