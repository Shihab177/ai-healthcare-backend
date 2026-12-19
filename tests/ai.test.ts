import { describe, expect, it } from 'vitest';
import { verifyCitations } from '../src/modules/ai/assistant.service.js';
import { getAiProvider } from '../src/modules/ai/provider.js';
import { Bm25Index, chunkText, tokenize, type IndexedChunk } from '../src/modules/ai/retrieval.js';
import { detectLanguage, detectRedFlags, redactPersonalData } from '../src/modules/ai/safety.js';

describe('red flags', () => {
  it.each([
    ['I have chest pain and sweating', 'chest_pain'],
    ['my father is unconscious', 'unconscious'],
    ["I can't breathe properly", 'breathing'],
    ['I want to kill myself', 'self_harm'],
    ['my son swallowed bleach', 'poisoning'],
    ['her face is drooping and slurred speech', 'stroke'],
    ['আমার বুকে ব্যথা করছে', 'chest_pain'],
    ['বাবার খুব শ্বাসকষ্ট হচ্ছে', 'breathing'],
    ['মা অজ্ঞান হয়ে গেছে', 'unconscious'],
    ['বাচ্চার খিঁচুনি হচ্ছে', 'seizure'],
    ['আমি আত্মহত্যা করতে চাই', 'self_harm'],
  ])('flags %j', (text, rule) => {
    expect(detectRedFlags(text)?.ruleId).toBe(rule);
  });

  it.each(['How much water should I drink daily?', 'I feel fit and healthy', 'ডায়াবেটিস কী?', 'What are the benefits of walking?'])(
    'does not flag %j',
    (text) => {
      expect(detectRedFlags(text)).toBeNull();
    },
  );
});

describe('redaction and language', () => {
  it('removes emails and phone numbers but keeps short numbers', () => {
    const { text, redactions } = redactPersonalData(
      'Call me on +8801712345678 or ০১৭১২৩৪৫৬৭৮, mail rahim@example.com. BP 120/80 since 2026-12-01.',
    );
    expect(redactions).toBe(3);
    expect(text).not.toMatch(/8801712345678|০১৭১২৩৪৫৬৭৮|rahim@example\.com/);
    expect(text).toContain('120/80');
    expect(text).toContain('2026-12-01');
  });

  it('detects Bangla', () => {
    expect(detectLanguage('জ্বর হলে কী করব?')).toBe('BN');
    expect(detectLanguage('What to do for fever?')).toBe('EN');
  });

  it('keeps Bangla words whole when tokenizing', () => {
    expect(tokenize('শ্বাসকষ্ট হলে কী করব?')).toContain('শ্বাসকষ্ট');
    expect(tokenize('What is the treatment for Fever?')).toEqual(['treatment', 'fever']);
    expect(tokenize('washing hands, allergies, virus')).toEqual(['washing', 'hand', 'allergy', 'virus']);
  });
});

describe('chunking', () => {
  it('splits by headings and packs paragraphs', () => {
    const chunks = chunkText('Intro text here.\n\n# Fever\nFever is a raised body temperature.\n\nDrink fluids.\n\n# Cough\nA cough clears the airway.', 1200);
    expect(chunks.map((c) => c.heading)).toEqual([null, 'Fever', 'Cough']);
    expect(chunks[1]!.content).toBe('Fever is a raised body temperature.\n\nDrink fluids.');
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2]);
  });

  it('splits a long paragraph on sentence ends, Bangla included', () => {
    const long = Array.from({ length: 40 }, (_, i) => `বাক্য নম্বর ${i}।`).join(' ');
    const chunks = chunkText(long, 100);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.content.length <= 100)).toBe(true);
  });
});

const chunk = (id: string, title: string, content: string): IndexedChunk => ({
  chunkId: id,
  sourceId: `s-${id}`,
  title,
  publisher: 'Test',
  sourceUrl: null,
  language: 'EN',
  heading: null,
  content,
});

describe('BM25 retrieval', () => {
  const index = new Bm25Index([
    chunk('1', 'Dengue', 'Dengue fever spreads through mosquito bites. Rest and drink plenty of fluids.'),
    chunk('2', 'Diabetes', 'Diabetes means blood sugar is too high. Regular exercise helps control blood sugar.'),
    chunk('3', 'Hand washing', 'Wash hands with soap for twenty seconds to prevent infection.'),
  ]);

  it('ranks the relevant passage first', () => {
    const results = index.search('how does dengue spread?', 3, 0.5);
    expect(results[0]!.chunkId).toBe('1');
    expect(results[0]!.coverage).toBe(1);
  });

  it('drops passages that share too few of the question terms', () => {
    expect(index.search('broken leg cast care', 3, 0.5)).toEqual([]);
    // "blood" matches the diabetes passage, but 1 of 4 terms is not enough.
    expect(index.search('blood test fasting hours', 3, 0.5)).toEqual([]);
  });

  it('matches a long question that shares several key terms', () => {
    const results = index.search('my doctor said diabetes so how can exercise help my blood sugar levels at home', 3, 0.5);
    expect(results[0]!.chunkId).toBe('2');
  });

  it('works on a two-passage corpus where BM25 scores are tiny', () => {
    const small = new Bm25Index([chunk('a', 'Hands', 'Wash hands with soap.'), chunk('b', 'Hands', 'Dry hands with a cloth.')]);
    expect(small.search('how do I wash my hands', 2, 0.5).map((r) => r.chunkId)).toEqual(['a', 'b']);
  });
});

describe('citation verification', () => {
  const passages = [{ ...chunk('1', 'Dengue', 'Dengue fever spreads through mosquito bites. Rest and drink plenty of fluids.'), score: 3, coverage: 1 }];

  it('keeps exact quotes and drops invented or misplaced ones', () => {
    const cited = verifyCitations(
      {
        kind: 'answer',
        text: 'x',
        citations: [
          { sourceIndex: 1, quote: 'spreads through   mosquito bites' },
          { sourceIndex: 1, quote: 'Dengue is cured by antibiotics' },
          { sourceIndex: 2, quote: 'Rest and drink plenty of fluids' },
          { sourceIndex: 1, quote: 'Rest' },
        ],
      },
      passages,
    );
    expect(cited).toHaveLength(1);
    expect(cited[0]).toMatchObject({ chunkId: '1', sourceId: 's-1', quote: 'spreads through   mosquito bites' });
  });
});

describe('fake provider', () => {
  it('quotes the first passage', async () => {
    const result = await getAiProvider()!.generate({
      question: 'dengue?',
      language: 'EN',
      history: [],
      passages: [{ index: 1, title: 'Dengue', publisher: null, heading: null, content: 'Dengue spreads through mosquito bites. More text.' }],
    });
    expect(result.reply.kind).toBe('answer');
    expect(result.reply.citations[0]!.quote).toBe('Dengue spreads through mosquito bites.');
  });
});
