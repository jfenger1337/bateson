// Who may talk to the server. It listens on this machine only, but every account on the machine can reach that:
// without a key, another person logged in here could read your queue, answer for you (and an answer is an
// instruction to your agent) or start an update. So the server keeps a key in the queue's folder, which only you
// can read, and answers the API only to who has it: the command and the Mac app read the file and send it as a
// header, once the server has shown it holds the key too (serverProof), so the key never goes to another account's
// program that took the port while bateson was down. A page is given a token of its own (pageToken) when `bateson
// open` (or a send, on Windows) opens it with a ticket: a one-time address good for half a minute, so the key
// itself is never on a command line for other accounts to see. The page keeps the token in its own storage and
// sends it as a header. Not as a cookie: a browser sends a cookie for localhost to every port on localhost, so
// any page served there (an agent's dev server, another account's) would be sent it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import store, { PORT } from './store.ts';

const FILE = () => path.join(store.ROOT, 'key');

/** The key, made the first time it is asked for. Two processes asking at once agree on the one that got there first. */
export function accessKey(): string {
  const read = () => { try { return fs.readFileSync(FILE(), 'utf8').trim(); } catch { return ''; } };
  const had = read();
  if (had) return had;
  store.ensureDirs();
  // Written whole to a file of its own, then linked into place, which fails if a key is there already: no one ever
  // reads a key file that is there but still empty. An empty one (left by a crash, or a full disk, before this was
  // so) is no key, and is replaced.
  const tmp = `${FILE()}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
    const st = fs.statSync(FILE(), { throwIfNoEntry: false });
    if (st && st.size === 0 && Date.now() - st.mtimeMs > 5000) fs.rmSync(FILE(), { force: true });
    try { fs.linkSync(tmp, FILE()); } catch (e) {
      // A file system without hard links: written in place, if no other got there first.
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') fs.copyFileSync(tmp, FILE(), fs.constants.COPYFILE_EXCL);
    }
  } catch { /* nowhere to write: said below */ } finally { fs.rmSync(tmp, { force: true }); }
  const key = read();
  if (!key) throw new Error(`bateson could not write its key to ${FILE()}.`);
  return key;
}

/** Whether `given` is the key, compared without saying how much of it was right. */
export function sameKey(given: string | undefined, key: string) {
  if (!given) return false;
  const hash = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(hash(given), hash(key));
}

const mac = (key: string, what: string) => crypto.createHmac('sha256', key).update(what).digest('hex');

/** The token a page signs in with: worked out from the key, so a new key signs every page out. */
export const pageToken = (key: string) => mac(key, 'bateson-page');

/**
 * What lets a page load one item's files (its attachments and the pictures pasted into its answer) as plain
 * addresses, in a picture or a video, which carry no header. It is in the address, and opens that item's files only.
 */
export const fileToken = (key: string, id: string) => mac(key, `bateson-files ${id}`).slice(0, 32);

/** A nonce a client may send to ask the server to show it holds the key. */
export const NONCE = /^[\w-]{16,128}$/;
/** The server's answer to a nonce: what only who holds the key can work out. */
export const serverProof = (key: string, nonce: string) => mac(key, `bateson-server ${nonce}`);

/**
 * Whether what answers on the port is bateson's own server: it works out the proof for a fresh nonce, which only who
 * holds the key can. Asked before the key is sent, so another account that listens on the port while bateson is
 * down (or on ::1 while bateson is on 127.0.0.1) is never sent it.
 */
export async function isOurServer(key = accessKey(), base = `http://127.0.0.1:${PORT}`): Promise<boolean> {
  try {
    const nonce = crypto.randomBytes(24).toString('hex');
    const res = await fetch(`${base}/api/hello?nonce=${nonce}`, { signal: AbortSignal.timeout(2000), headers: { host: `localhost:${PORT}` } });
    const { proof } = (res.ok ? await res.json() : {}) as { proof?: unknown };
    return typeof proof === 'string' && sameKey(proof, serverProof(key, nonce));
  } catch { return false; }
}

/**
 * An address that opens bateson signed in, from the running server: null when it does not answer, or is a version
 * from before it asked who is there (its plain address opens it then).
 */
export async function ticketUrl(): Promise<string | null> {
  try {
    const key = accessKey();
    if (!await isOurServer(key)) return null;
    // 127.0.0.1, where the server listens (cli/bateson.ts appStatus says why not localhost).
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ticket`, {
      method: 'POST', signal: AbortSignal.timeout(2000),
      headers: { host: `localhost:${PORT}`, 'content-type': 'application/json', authorization: `Bearer ${key}` },
    });
    const { ticket } = (res.ok ? await res.json() : {}) as { ticket?: unknown };
    return typeof ticket === 'string' ? `http://localhost:${PORT}/?ticket=${ticket}` : null;
  } catch { return null; }
}
