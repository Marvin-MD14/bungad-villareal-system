import { api } from './api';

/**
 * Fetch every page of a DRF list endpoint (PAGE_SIZE is 50 on the backend).
 * Works with both paginated ({ results, next }) and plain-array responses.
 *
 *   const txns = await fetchAll('/transactions/');
 */
export async function fetchAll(url, params = {}, maxPages = 60) {
  const out = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const res = await api.get(url, { params: { ...params, page } });
    const data = res.data;
    if (Array.isArray(data)) return data; // not paginated
    out.push(...(data.results || []));
    if (!data.next) break;
  }
  return out;
}

export default fetchAll;