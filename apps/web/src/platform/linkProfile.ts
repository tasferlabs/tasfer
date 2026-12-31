import type { PeerProfile } from "./sync";
import type { LinkProfile, PairCallbacks } from "./types";

/**
 * Settle whose name and photo two devices keep once they are linked.
 *
 * Only two different names are worth a question. With one name, or the same
 * one twice, there is nothing to choose, and a photo only one of them has is
 * kept rather than dropped without a word.
 *
 * Returns the profile the code-showing device should take over, or null when
 * its own stays as it is.
 */
export async function settleLinkProfile(
  theirs: PeerProfile,
  mine: LinkProfile,
  ask: PairCallbacks["onChooseName"],
): Promise<LinkProfile | null> {
  const theirName = theirs.name.trim();
  const myName = mine.name.trim();

  if (theirName && myName && theirName !== myName) {
    const choice = await ask?.({
      theirs: { name: theirs.name, avatar: theirs.avatar ?? null },
      mine,
    });
    return choice === "mine" ? mine : null;
  }

  if (myName && !theirName) {
    return { name: mine.name, avatar: mine.avatar ?? theirs.avatar ?? null };
  }

  // Null is "no photo"; undefined is an older build that did not say.
  return theirs.avatar === null && mine.avatar
    ? { name: theirs.name, avatar: mine.avatar }
    : null;
}
