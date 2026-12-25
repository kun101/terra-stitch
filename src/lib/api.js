export async function apiGet(path, options) {
  const response = await fetch(path, {
    headers: { Accept: 'application/json' },
    ...options,
  });
  if (!response.ok) {
    const error = new Error(`Request failed: ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export async function apiPost(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      payload = null;
    }
    const failure = new Error(payload?.error || `Request failed: ${response.status}`);
    failure.status = response.status;
    failure.payload = payload;
    throw failure;
  }
  if (response.status === 204) return null;
  return response.json();
}

const PRICE_FORMATTERS = new Map();

export function formatPrice(value, currency = 'USD') {
  let formatter = PRICE_FORMATTERS.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency });
    PRICE_FORMATTERS.set(currency, formatter);
  }
  return formatter.format(value);
}
