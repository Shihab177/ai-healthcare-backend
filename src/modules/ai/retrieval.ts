import { prisma } from '../../database/prisma.js';
import { CHUNK_TARGET_CHARS, INDEX_TTL_MS } from './ai.policy.js';

// ───────────────────────────── Tokenising ─────────────────────────────

const EN_STOPWORDS = new Set(
  ('a an and are as at be but by can do does for from has have how i if in is it its me my of on or ' +
    'should so that the their them there these they this to was what when where which who why will with ' +
    'you your am im ive dont doesnt').split(' '),
);
const BN_STOPWORDS = new Set(
  'আমি আমার আমাকে কি কী কেন কিভাবে কীভাবে এবং ও বা হয় হচ্ছে হলে করে করব করবো কি না এর এই সেই যে তার আছে নেই থেকে জন্য দিয়ে'.split(
    ' ',
  ),
);

/**
 * Letters, combining marks and digits in any script. Bangla vowel signs are
 * combining marks, so \p{M} keeps words like "শ্বাসকষ্ট" in one piece.
 */
export function tokenize(text: string): string[] {
  const words = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const out: string[] = [];
  for (const w of words) {
    if (EN_STOPWORDS.has(w) || BN_STOPWORDS.has(w)) continue;
    if (!/[\u0980-\u09FF]/.test(w) && w.length < 2) continue;
    out.push(stemEnglish(w));
  }
  return out;
}

/** Light plural folding so "hands" matches "hand". Bangla is left as written. */
function stemEnglish(w: string): string {
  if (!/^[a-z]+$/.test(w) || w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) return w.slice(0, -1);
  return w;
}

// ───────────────────────────── Chunking ─────────────────────────────

export interface ChunkDraft {
  ordinal: number;
  heading: string | null;
  content: string;
}

/**
 * Split reviewed source text into passages. Markdown-style "#" headings start a
 * section; paragraphs are packed up to the target size; a paragraph longer
 * than that is split on sentence ends.
 */
export function chunkText(text: string, target = CHUNK_TARGET_CHARS): ChunkDraft[] {
  const sections: { heading: string | null; paragraphs: string[] }[] = [{ heading: null, paragraphs: [] }];
  let paragraph: string[] = [];

  const flush = () => {
    const p = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    if (p) sections[sections.length - 1]!.paragraphs.push(p);
    paragraph = [];
  };

  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const heading = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (heading) {
      flush();
      sections.push({ heading: heading[1]!.trim().slice(0, 255), paragraphs: [] });
    } else if (line.trim() === '') {
      flush();
    } else {
      paragraph.push(line.trim());
    }
  }
  flush();

  const chunks: ChunkDraft[] = [];
  for (const section of sections) {
    let current = '';
    const push = () => {
      if (current.trim()) chunks.push({ ordinal: chunks.length, heading: section.heading, content: current.trim() });
      current = '';
    };
    for (const p of section.paragraphs) {
      for (const piece of splitLong(p, target)) {
        if (current && current.length + piece.length + 2 > target) push();
        current = current ? `${current}\n\n${piece}` : piece;
      }
    }
    push();
  }
  return chunks;
}

function splitLong(paragraph: string, target: number): string[] {
  if (paragraph.length <= target) return [paragraph];
  // Sentence ends in English and Bangla (দাঁড়ি "।").
  const sentences = paragraph.match(/[^.!?।]+[.!?।]*\s*/g) ?? [paragraph];
  const out: string[] = [];
  let current = '';
  for (const s of sentences) {
    if (current && current.length + s.length > target) {
      out.push(current.trim());
      current = '';
    }
    current += s;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

// ───────────────────────────── BM25 index ─────────────────────────────

export interface IndexedChunk {
  chunkId: string;
  sourceId: string;
  title: string;
  publisher: string | null;
  sourceUrl: string | null;
  language: 'EN' | 'BN';
  heading: string | null;
  content: string;
}

export interface RetrievedPassage extends IndexedChunk {
  /** BM25 score: used for ranking only, its scale depends on the corpus. */
  score: number;
  /** Share of the question's distinct terms found in the passage, 0..1. */
  coverage: number;
}

/** Swap this for a vector store (e.g. Qdrant + an embedding model) without touching the assistant. */
export interface Retriever {
  search(query: string, limit: number, minCoverage: number): Promise<RetrievedPassage[]>;
}

const K1 = 1.2;
const B = 0.75;
/**
 * Coverage is measured against at most this many question terms, so a long,
 * chatty question still matches when it shares several key words with a
 * passage (with 0.5 coverage: at least 3 of them).
 */
const COVERAGE_TERMS_CAP = 6;

export class Bm25Index {
  private readonly termFreqs: Map<string, number>[] = [];
  private readonly lengths: number[] = [];
  private readonly docFreq = new Map<string, number>();
  private readonly avgLength: number;

  constructor(private readonly chunks: IndexedChunk[]) {
    for (const chunk of chunks) {
      const tokens = tokenize(`${chunk.title} ${chunk.heading ?? ''} ${chunk.content}`);
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.docFreq.set(t, (this.docFreq.get(t) ?? 0) + 1);
      this.termFreqs.push(tf);
      this.lengths.push(tokens.length);
    }
    const total = this.lengths.reduce((a, b) => a + b, 0);
    this.avgLength = chunks.length ? total / chunks.length : 0;
  }

  get size() {
    return this.chunks.length;
  }

  /**
   * Rank by BM25, but only keep passages that contain at least `minCoverage`
   * of the question's terms. Raw BM25 scores are not comparable across corpus
   * sizes, so they make a poor "is this relevant at all" gate.
   */
  search(query: string, limit: number, minCoverage: number): RetrievedPassage[] {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.chunks.length) return [];
    const n = this.chunks.length;
    const results: RetrievedPassage[] = [];

    this.chunks.forEach((chunk, i) => {
      const tf = this.termFreqs[i]!;
      const len = this.lengths[i]!;
      let score = 0;
      let matched = 0;
      for (const term of terms) {
        const f = tf.get(term);
        if (!f) continue;
        matched++;
        const df = this.docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * len) / (this.avgLength || 1)));
      }
      const coverage = Math.min(1, matched / Math.min(terms.length, COVERAGE_TERMS_CAP));
      if (matched > 0 && coverage >= minCoverage) results.push({ ...chunk, score, coverage });
    });

    return results.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/**
 * BM25 over every chunk of APPROVED sources, held in memory. Fine for a
 * curated knowledge base of a few thousand passages. Rebuilt when this process
 * changes a source, and at least every INDEX_TTL_MS so other instances catch up.
 */
class ApprovedSourceRetriever implements Retriever {
  private index: Bm25Index | null = null;
  private builtAt = 0;
  private building: Promise<Bm25Index> | null = null;

  invalidate() {
    this.index = null;
  }

  private async load(): Promise<Bm25Index> {
    if (this.index && Date.now() - this.builtAt < INDEX_TTL_MS) return this.index;
    this.building ??= (async () => {
      const rows = await prisma.aiSourceChunk.findMany({
        where: { source: { status: 'APPROVED' } },
        include: { source: { select: { title: true, publisher: true, sourceUrl: true, language: true } } },
        orderBy: [{ sourceId: 'asc' }, { ordinal: 'asc' }],
      });
      const index = new Bm25Index(
        rows.map((r) => ({
          chunkId: r.id,
          sourceId: r.sourceId,
          title: r.source.title,
          publisher: r.source.publisher,
          sourceUrl: r.source.sourceUrl,
          language: r.source.language,
          heading: r.heading,
          content: r.content,
        })),
      );
      this.index = index;
      this.builtAt = Date.now();
      return index;
    })().finally(() => {
      this.building = null;
    });
    return this.building;
  }

  async search(query: string, limit: number, minCoverage: number) {
    return (await this.load()).search(query, limit, minCoverage);
  }
}

export const retriever = new ApprovedSourceRetriever();
