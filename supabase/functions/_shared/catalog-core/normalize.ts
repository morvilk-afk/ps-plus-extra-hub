// Text normalisation shared by search, duplicate detection and validation.

const NIQQUD = /[֑-ׇ]/g; // Hebrew points & cantillation marks
const PUNCT = /[^\p{L}\p{N}\s]/gu;
const EDITION_WORDS = [
  'directors cut',
  "director's cut",
  'game of the year edition',
  'goty edition',
  'definitive edition',
  'complete edition',
  'deluxe edition',
  'ultimate edition',
  'remastered',
  'ps4 & ps5',
  'ps4 ps5',
  'ps4',
  'ps5',
];

/** Lower-case, strip niqqud, accents and punctuation, collapse whitespace. Works for Hebrew & Latin. */
export function normalizeText(input: string | undefined | null): string {
  if (!input) return '';
  return input
    .normalize('NFKD')
    .replace(NIQQUD, '')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Key used to detect duplicate titles (edition words and platform suffixes removed). */
export function titleKey(title: string): string {
  let t = (title || '').toLowerCase().replace(/[™®©]/g, '');
  for (const w of EDITION_WORDS) t = t.split(w).join(' ');
  return normalizeText(t);
}

export function slugify(title: string): string {
  return normalizeText(title).replace(/\s+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'game';
}

const YT_HOSTS = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com']);

/** Returns the 11-char YouTube video id for a URL, or null. Used to build privacy-friendly embeds. */
export function youtubeId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !YT_HOSTS.has(u.hostname)) return null;
    let id: string | null = null;
    if (u.hostname === 'youtu.be') id = u.pathname.slice(1);
    else if (u.pathname === '/watch') id = u.searchParams.get('v');
    else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] ?? null;
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function isHttpsUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
