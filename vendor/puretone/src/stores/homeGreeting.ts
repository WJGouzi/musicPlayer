import { defineStore } from 'pinia';
import { ref } from 'vue';
import { nativeHttpRequest } from '@/native/echoHttp';
import { echoSystem } from '@/native/echoSystem';

const RECENT_KEY = 'home.recentSentenceHashes.v1';
const SOURCES = [
  'https://v1.hitokoto.cn/?c=i&c=d&min_length=8&max_length=20&encode=json',
  'https://international.v1.hitokoto.cn/?c=i&min_length=8&max_length=20&encode=json',
  'https://v1.hitokoto.cn/?c=d&min_length=8&max_length=20&encode=json',
];

function parseSentence(body: string) {
  const value = JSON.parse(body)?.hitokoto;
  if (typeof value !== 'string') return '';
  const line = value.trim();
  // Accept a whole, short Chinese line. Reject markup, emoji, fragments and control characters.
  if (!/^[\p{Script=Han}，。！？、；：“”‘’《》·—…]{8,20}$/u.test(line) ||
      /\p{Extended_Pictographic}/u.test(line) || /[，、；：…]$/.test(line)) return '';
  return line.replace(/[^\p{Script=Han}]/gu, '').length >= 6 ? line : '';
}

// Punctuation-only variations count as repeats. Never store a local bank of sentences.
function fingerprint(line: string) {
  let hash = 2166136261;
  for (const ch of line.replace(/[^\p{Script=Han}]/gu, '')) {
    hash = Math.imul(hash ^ ch.codePointAt(0)!, 16777619);
  }
  return hash >>> 0;
}

export const useHomeGreetingStore = defineStore('homeGreeting', () => {
  const text = ref('');
  let generation = 0;
  let history: number[] | undefined;
  let nextRequestAt = 0;

  async function refresh() {
    const entry = ++generation;
    text.value = '';
    if (!history) {
      const saved = await echoSystem.kvGetJson<number[]>(RECENT_KEY, []);
      if (entry !== generation) return;
      history = Array.isArray(saved) ? saved.filter(Number.isInteger).slice(0, 64) : [];
    }
    for (const url of SOURCES) {
      const delay = nextRequestAt - Date.now();
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      if (entry !== generation) return;
      nextRequestAt = Date.now() + 550;
      try {
        const response = await nativeHttpRequest({
          method: 'GET', url, connectTimeoutMs: 1800, readTimeoutMs: 2200, callTimeoutMs: 3000,
        });
        if (entry !== generation) return;
        if (response.status !== 200) continue;
        const line = parseSentence(response.body);
        if (!line) continue;
        const id = fingerprint(line);
        if (history.includes(id)) continue;
        text.value = line;
        history = [id, ...history.slice(0, 63)];
        await echoSystem.kvSetJson(RECENT_KEY, history).catch(() => {});
        return;
      } catch {
        // A blocked provider or invalid response must never hold up Home or playback.
        if (entry !== generation) return;
      }
    }
  }
  return { text, refresh };
});
