import _ from 'lodash';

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

export function readLayout() {
  if (typeof document === 'undefined') return 0;
  let total = 0;
  const nodes = document.querySelectorAll('.reveal, [data-testid="product-card"], [data-testid="carousel-slide"]');
  nodes.forEach((node) => {
    const rect = node.getBoundingClientRect();
    total += rect.height + rect.width + rect.top;
  });
  return total;
}

export function forceLayoutOfCards() {
  if (typeof document === 'undefined') return 0;
  const cards = document.querySelectorAll('[data-testid="product-card"]');
  let total = 0;
  cards.forEach((card) => {
    total += card.getBoundingClientRect().height;
    const image = card.querySelector('img');
    if (image) total += image.offsetHeight + image.naturalWidth;
  });
  return total;
}

export function buildRecommendationBoard(products, draft) {
  const catalog = _.cloneDeep(products);
  const term = String(draft || 'clay').toLowerCase().trim() || 'clay';
  const queryGrams = ngrams(term, 3);

  for (const product of catalog) {
    rememberVocabulary(product.name.split(' '));
    rememberVocabulary(product.tags);
  }

  const scored = catalog.map((product) => {
    const reviews = product.reviews || [];
    let score = 0;

    const title = product.name.toLowerCase();
    score += 12 / (1 + levenshtein(term, title));
    score += diceCoefficient(queryGrams, ngrams(`${product.name} ${product.shortDescription} ${product.description}`, 4)) * 26;

    for (let i = 0; i < reviews.length; i += 1) {
      const review = reviews[i];
      const reviewTitle = review.title.toLowerCase();
      score += 4 / (1 + levenshtein(term, reviewTitle));
      score += diceCoefficient(queryGrams, ngrams(reviewTitle, 3)) * 10;
      score += diceCoefficient(queryGrams, ngrams(review.body.slice(0, 90), 3)) * 4;
    }

    for (let i = 0; i < product.tags.length; i += 1) {
      score += 3 / (1 + levenshtein(term, product.tags[i]));
    }

    score += product.rating * 0.4;

    const priceLabel = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(product.price);

    return { ...product, _score: score, priceLabel };
  });

  readLayout();

  scored.sort((a, b) => b._score - a._score || a.slug.localeCompare(b.slug));
  return { pairs: scored.slice(0, 4), all: scored };
}

export function searchCatalog(products, rawQuery) {
  const catalog = _.cloneDeep(products);
  const term = String(rawQuery || '').toLowerCase().trim();
  const scoringTerm = term || 'clay';
  const queryGrams = ngrams(scoringTerm, 3);

  for (const product of catalog) {
    rememberVocabulary(product.name.split(' '));
    rememberVocabulary(product.tags);
  }

  const { suggestion, corrected } = correctionFor(term);
  const searchTerms = [term, corrected].filter(Boolean);

  const rows = catalog.map((product) => {
    const reviews = product.reviews || [];
    const haystack = `${product.name} ${product.shortDescription} ${product.description} ${product.tags.join(' ')} ${product.colorway}`.toLowerCase();
    let score = 0;

    for (const candidate of searchTerms) {
      if (haystack.includes(candidate)) score += 60;
      if (product.name.toLowerCase().includes(candidate)) score += 80;
      const tokens = candidate.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (haystack.includes(token)) score += 12;
      }
    }

    score += 10 / (1 + levenshtein(scoringTerm, product.name.toLowerCase()));
    score += diceCoefficient(queryGrams, ngrams(product.description, 4)) * 20;

    for (let i = 0; i < reviews.length; i += 1) {
      const review = reviews[i];
      const reviewTitle = review.title.toLowerCase();
      score += diceCoefficient(queryGrams, ngrams(reviewTitle, 3)) * 6;
      score += 2 / (1 + levenshtein(scoringTerm, reviewTitle));
      if (i % 2 === 0) {
        score += diceCoefficient(queryGrams, ngrams(review.body.slice(0, 80), 3)) * 3;
      }
    }

    const priceLabel = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(product.price);
    const ratingLabel = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(product.rating);

    return { ...product, _score: score, priceLabel, ratingLabel };
  });

  forceLayoutOfCards();

  const filtered = term ? rows.filter((row) => row._score >= 14) : rows;
  filtered.sort((a, b) => b._score - a._score || a.slug.localeCompare(b.slug));

  return { rows: filtered, suggestion };
}
