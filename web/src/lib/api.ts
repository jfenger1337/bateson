// Asking bateson's server, signed in. The page's token (lib/key.ts pageToken) is kept in this page's own storage,
// which no other address can read (a cookie for localhost would go to every port on it), and sent as a header.
// index.html puts it there, from a ticket or from the Mac app, before this script starts.
import type { Item } from '@lib/types';

/** The token, or '' when this page was never signed in. */
export function token(): string {
  try { return localStorage.getItem('bateson:token') || ''; } catch { return ''; }
}

/** fetch, with the token. */
export function api(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const t = token();
  if (t) headers.set('authorization', `Bearer ${t}`);
  return fetch(url, { ...init, headers });
}

/** Where the item's files of version n are, by an address a picture or a video can load. */
export const filesBase = (item: Pick<Item, 'id' | 'fileToken'>, n: number) => `/api/items/${item.id}/t/${item.fileToken || '0'}/files/${n}/`;
/** Where the pictures pasted into your answer on version n are. */
export const pastedBase = (item: Pick<Item, 'id' | 'fileToken'>, n: number) => `/api/items/${item.id}/t/${item.fileToken || '0'}/pasted/${n}/`;
