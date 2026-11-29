/**
 * Op tallies: how catch-up notices an edit that went missing in the middle.
 *
 * A version vector only says "the newest edit I hold from each author". If one
 * edit is lost on the way and a later one from the same author arrives, the
 * vector moves past the hole and nothing ever asks for the lost edit again.
 *
 * A tally closes that. Next to the vector, a pull also says how many edits it
 * holds from each author and a checksum of their clocks. The peer answering
 * the pull compares that with its own copy up to the same clock. If they
 * disagree, somebody is missing something, and it sends that author's edits
 * again in full. Duplicates are dropped on arrival, so sending too much is
 * safe; sending too little is the bug.
 */

/** `[count, checksum]` of the ops held from one author in one scope. */
export type OpTally = [count: number, sum: number];

/** Tallies per author, for a space's own ops and for each of its pages. */
export interface PullTallies {
  space: Record<string, OpTally>;
  pages: Record<string, Record<string, OpTally>>;
}

/**
 * Each clock is reduced by this before it is summed, so the checksum stays an
 * exact integer in JavaScript however many ops there are.
 */
export const TALLY_MOD = 1_000_000_007;

/** The SQL aggregate columns matching {@link tallyOf}: `n` and `s`. */
export const TALLY_SQL = `COUNT(*) AS n, SUM(clock % ${TALLY_MOD}) AS s`;

/** The tally of a list of clocks. */
export function tallyOf(clocks: Iterable<number>): OpTally {
  let count = 0;
  let sum = 0;
  for (const clock of clocks) {
    count++;
    sum += clock % TALLY_MOD;
  }
  return [count, sum];
}

function readTallyMap(raw: unknown): Record<string, OpTally> {
  const out: Record<string, OpTally> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [author, tally] of Object.entries(raw)) {
    if (
      Array.isArray(tally) &&
      typeof tally[0] === "number" &&
      typeof tally[1] === "number"
    ) {
      out[author] = [tally[0], tally[1]];
    }
  }
  return out;
}

/**
 * Read the tallies off a pull that came over the wire. A peer on an older
 * build sends none, and a malformed one is treated the same way: `undefined`
 * means "compare version vectors only", which is what catch-up did before.
 */
export function readPullTallies(raw: unknown): PullTallies | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { space, pages } = raw as { space?: unknown; pages?: unknown };
  const pageTallies: Record<string, Record<string, OpTally>> = {};
  if (pages && typeof pages === "object") {
    for (const [pageId, tallies] of Object.entries(pages)) {
      pageTallies[pageId] = readTallyMap(tallies);
    }
  }
  return { space: readTallyMap(space), pages: pageTallies };
}

/**
 * The authors whose ops the remote must be sent again in full, because its
 * tally shows a hole that its version vector hides.
 *
 * `ops` is everything we hold for the scope. For each author we tally our ops
 * up to the remote's newest clock and compare with the remote's tally:
 *
 *  - equal: the remote holds the same ops up to there. Nothing to resend.
 *  - we are simply behind (our newest is older than theirs and we hold no
 *    more than they do): the difference is ops we lack, which our own pull
 *    fetches. Nothing to resend.
 *  - anything else: one side has a hole. Resend the author in full.
 */
export function gapAuthors(
  ops: Iterable<{ peer: string; clock: number }>,
  remoteVV: Record<string, number>,
  remoteTally: Record<string, OpTally> | undefined,
): Set<string> {
  const resend = new Set<string>();
  if (!remoteTally) return resend;

  const local = new Map<string, { max: number; count: number; sum: number }>();
  for (const { peer, clock } of ops) {
    if (remoteTally[peer] === undefined) continue;
    let entry = local.get(peer);
    if (!entry) {
      entry = { max: -1, count: 0, sum: 0 };
      local.set(peer, entry);
    }
    if (clock > entry.max) entry.max = clock;
    if (clock <= (remoteVV[peer] ?? -1)) {
      entry.count++;
      entry.sum += clock % TALLY_MOD;
    }
  }

  for (const [peer, ours] of local) {
    const [theirCount, theirSum] = remoteTally[peer];
    if (ours.count === theirCount && ours.sum === theirSum) continue;
    const behind = ours.max < (remoteVV[peer] ?? -1);
    if (behind && ours.count <= theirCount) continue;
    resend.add(peer);
  }
  return resend;
}
