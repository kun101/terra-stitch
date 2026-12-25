const PRICE_FORMATTER = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const RATING_FORMATTER = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const CATALOG_INDEX_CACHE = new WeakMap();

export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array(n + 1);
  let curr = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const deletion = prev[j] + 1;
      const insertion = curr[j - 1] + 1;
      const substitution = prev[j - 1] + cost;
      curr[j] = deletion < insertion ? (deletion < substitution ? deletion : substitution) : insertion < substitution ? insertion : substitution;
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[n];
}

export function ngrams(text, size = 3) {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ');
  const set = new Set();
  for (let i = 0; i + size <= normalized.length; i += 1) {
    set.add(normalized.slice(i, i + size));
  }
  return set;
}

export function diceCoefficient(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const gram of small) {
    if (large.has(gram)) intersection += 1;
  }
  return (2 * intersection) / (a.size + b.size);
}

const VOCABULARY = new Set();

function rememberVocabulary(words) {
  for (const word of words) {
    const cleaned = word.toLowerCase().replace(/[^a-z]/g, '');
    if (cleaned.length >= 3) VOCABULARY.add(cleaned);
  }
}

function getCatalogIndex(products) {
  if (!Array.isArray(products) || products.length === 0) return [];
  const cached = CATALOG_INDEX_CACHE.get(products);
  if (cached) return cached;

  const indexed = products.map((product) => {
    const name = product.name || '';
    const shortDescription = product.shortDescription || '';
    const description = product.description || '';
    const tags = Array.isArray(product.tags) ? product.tags : [];
    const colorway = product.colorway || '';

    rememberVocabulary(name.split(' '));
    rememberVocabulary(tags);

    return {
      product,
      lowerName: name.toLowerCase(),
      tags,
      haystack: `${name} ${shortDescription} ${description} ${tags.join(' ')} ${colorway}`.toLowerCase(),
      recGrams: null,
      descGrams: null,
      priceLabel: PRICE_FORMATTER.format(product.price),
      ratingLabel: RATING_FORMATTER.format(product.rating),
    };
  });

  CATALOG_INDEX_CACHE.set(products, indexed);
  return indexed;
}

export function warmCatalogIndex(products) {
  getCatalogIndex(products);
}

export function correctionFor(rawQuery) {
  const query = String(rawQuery || '').toLowerCase().trim();
  if (query.length < 3) return { suggestion: '', corrected: '' };
  let best = null;
  let bestDistance = 3;
  for (const word of VOCABULARY) {
    if (Math.abs(word.length - query.length) > 2) continue;
    if (word === query) return { suggestion: '', corrected: '' };
    const distance = levenshtein(query, word);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = word;
    }
  }
  if (best && bestDistance <= 2) {
    return { suggestion: `Did you mean “${best}”?`, corrected: best };
  }
  return { suggestion: '', corrected: '' };
}

export function suggestCorrection(rawQuery) {
  return correctionFor(rawQuery).suggestion;
}

export function buildRecommendationBoard(products, draft) {
  const indexed = getCatalogIndex(products);
  if (indexed.length === 0) return { pairs: [], all: [] };

  const term = String(draft || 'clay').toLowerCase().trim() || 'clay';
  const queryGrams = ngrams(term, 3);

  const scored = indexed.map((entry) => {
    const { product, lowerName, tags, priceLabel } = entry;
    let { recGrams } = entry;
    if (!recGrams) {
      recGrams = ngrams(
        `${product.name || ''} ${product.shortDescription || ''} ${product.description || ''}`,
        4,
      );
      entry.recGrams = recGrams;
    }
    let score = 0;

    score += 12 / (1 + levenshtein(term, lowerName));
    score += diceCoefficient(queryGrams, recGrams) * 26;

    for (let i = 0; i < tags.length; i += 1) {
      score += 3 / (1 + levenshtein(term, tags[i]));
    }

    score += product.rating * 0.4;

    return { ...product, _score: score, priceLabel };
  });

  scored.sort((a, b) => b._score - a._score || a.slug.localeCompare(b.slug));
  return { pairs: scored.slice(0, 4), all: scored };
}

export function searchCatalog(products, rawQuery) {
  const term = String(rawQuery || '').toLowerCase().trim();
  if (!term) {
    return { rows: Array.isArray(products) ? products : [], suggestion: '' };
  }

  const indexed = getCatalogIndex(products);
  if (indexed.length === 0) return { rows: [], suggestion: '' };

  const queryGrams = ngrams(term, 3);

  const { suggestion, corrected } = correctionFor(term);
  const searchCandidates = [term, corrected]
    .filter(Boolean)
    .map((candidate) => ({
      candidate,
      tokens: candidate.split(/\s+/).filter(Boolean),
    }));

  const scored = indexed.map((entry) => {
    const { product, lowerName, haystack } = entry;
    let { descGrams } = entry;
    if (!descGrams) {
      descGrams = ngrams(product.description || '', 4);
      entry.descGrams = descGrams;
    }
    let score = 0;

    for (let c = 0; c < searchCandidates.length; c += 1) {
      const { candidate, tokens } = searchCandidates[c];
      if (haystack.includes(candidate)) score += 60;
      if (lowerName.includes(candidate)) score += 80;
      for (let t = 0; t < tokens.length; t += 1) {
        if (haystack.includes(tokens[t])) score += 12;
      }
    }

    score += 10 / (1 + levenshtein(term, lowerName));
    score += diceCoefficient(queryGrams, descGrams) * 20;
    score += product.rating * 0.4;

    return { product, score };
  });

  const filtered = scored.filter((entry) => entry.score >= 14);
  filtered.sort((a, b) => b.score - a.score || a.product.slug.localeCompare(b.product.slug));

  return { rows: filtered.map((entry) => entry.product), suggestion };
}
