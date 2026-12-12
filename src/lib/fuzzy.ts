export interface FuzzyMatch {
  score: number;
  positions: number[];
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

export const MAX_FUZZY_TEXT = 512;
export const MAX_FUZZY_QUERY = 64;

const SCORE_MIN = Number.NEGATIVE_INFINITY;
const GAP_LEADING = -0.005;
const GAP_TRAILING = -0.005;
const GAP_INNER = -0.01;
const CONSECUTIVE = 1;
const BONUS_START = 1;
const BONUS_WORD = 0.8;
const BONUS_CAPITAL = 0.7;
const BONUS_DOT = 0.6;
const EXACT = 1000;
const PREFIX = 100;

const SEPARATOR = /[\s\-_/\\:()[\]{}"'`,;!?|—–·]/u;

function lowerUnit(char: string): string {
  return char.toLowerCase().charAt(0) || char;
}

function characterBonus(text: string, index: number): number {
  if (index === 0) return BONUS_START;
  const previous = text[index - 1];
  const current = text[index];
  if (SEPARATOR.test(previous)) return BONUS_WORD;
  if (previous === ".") return BONUS_DOT;
  if (previous === previous.toLowerCase() && current !== current.toLowerCase())
    return BONUS_CAPITAL;
  return 0;
}

function fold(text: string): string {
  let folded = "";
  for (let index = 0; index < text.length; index++) folded += lowerUnit(text[index]);
  return folded;
}

export function foldQuery(query: string): string {
  return fold(query.replace(/\s+/g, "")).slice(0, MAX_FUZZY_QUERY);
}

function isSubsequence(needle: string, haystack: string): boolean {
  let index = 0;
  for (let i = 0; i < haystack.length && index < needle.length; i++) {
    if (haystack[i] === needle[index]) index++;
  }
  return index === needle.length;
}

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const needle = foldQuery(query);
  if (needle === "") return { score: 0, positions: [] };
  const source = text.slice(0, MAX_FUZZY_TEXT);
  const haystack = fold(source);
  if (!isSubsequence(needle, haystack)) return null;
  const n = needle.length;
  const m = haystack.length;
  const bonus = new Float64Array(m);
  for (let j = 0; j < m; j++) bonus[j] = characterBonus(source, j);
  const best: Float64Array[] = [];
  const ending: Float64Array[] = [];
  for (let i = 0; i < n; i++) {
    const bestRow = new Float64Array(m);
    const endingRow = new Float64Array(m);
    const gap = i === n - 1 ? GAP_TRAILING : GAP_INNER;
    let previous = SCORE_MIN;
    for (let j = 0; j < m; j++) {
      if (needle[i] === haystack[j]) {
        let score = SCORE_MIN;
        if (i === 0) score = j * GAP_LEADING + bonus[j];
        else if (j > 0)
          score = Math.max(best[i - 1][j - 1] + bonus[j], ending[i - 1][j - 1] + CONSECUTIVE);
        endingRow[j] = score;
        previous = Math.max(score, previous + gap);
      } else {
        endingRow[j] = SCORE_MIN;
        previous = previous + gap;
      }
      bestRow[j] = previous;
    }
    best.push(bestRow);
    ending.push(endingRow);
  }
  const positions = Array.from({ length: n }, () => 0);
  let required = false;
  let j = m - 1;
  for (let i = n - 1; i >= 0; i--) {
    for (; j >= 0; j--) {
      const score = ending[i][j];
      if (score !== SCORE_MIN && (required || score === best[i][j])) {
        required = i > 0 && j > 0 && score === ending[i - 1][j - 1] + CONSECUTIVE;
        positions[i] = j;
        j--;
        break;
      }
    }
  }
  let score = best[n - 1][m - 1];
  if (haystack === needle) score += EXACT;
  else if (haystack.startsWith(needle)) score += PREFIX;
  return { score, positions };
}

export function highlightSegments(text: string, positions: readonly number[]): HighlightSegment[] {
  const marked = new Set(positions);
  const segments: HighlightSegment[] = [];
  for (let index = 0; index < text.length; index++) {
    const match = marked.has(index);
    const last = segments[segments.length - 1];
    if (last && last.match === match) last.text += text[index];
    else segments.push({ text: text[index], match });
  }
  return segments;
}
