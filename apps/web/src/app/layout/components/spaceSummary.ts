import { useQuery } from "@tanstack/react-query";
import { getPages, type IListPage } from "../../api/pages.api";
import { useGetSpaceMembers, type ISpace } from "../../api/spaces.api";
import { useAuth } from "../../contexts/AuthContext";

/** Someone seen this recently counts as online, as in the space's member list. */
const ONLINE_WINDOW_MS = 30 * 60 * 1000;

/**
 * How many other people in a shared space are online now. Zero for a personal
 * space, which only ever holds this person's own devices.
 */
export function useSpaceOnlineCount(space: ISpace): number {
  const { user } = useAuth();
  const { data: members } = useGetSpaceMembers(
    space.personal ? undefined : space.id,
  );
  if (!members) return 0;
  const now = Date.now();
  return members.filter((person) => {
    if (person.devices.some((device) => device.id === user?.id)) return false;
    if (!person.lastSeen) return false;
    const elapsed = now - new Date(person.lastSeen).getTime();
    return !Number.isNaN(elapsed) && elapsed <= ONLINE_WINDOW_MS;
  }).length;
}

/** Every page of a space, subpages included, read list by list. */
async function getAllPages(spaceId: string): Promise<IListPage[]> {
  const all: IListPage[] = [];
  let level = await getPages(spaceId, null);
  while (level.length > 0) {
    all.push(...level);
    const parents = level.filter((page) => page.hasChildren);
    const lists = await Promise.all(
      parents.map((page) => getPages(spaceId, page.id)),
    );
    level = lists.flat();
  }
  return all;
}

/**
 * Every page of a space as one flat list, for the counts the phone screens
 * show. Keyed under "pages" and held as a plain array, so everything that
 * refreshes or optimistically edits the page lists covers this one too.
 */
export function useSpacePagesFlat(spaceId: string | null | undefined) {
  return useQuery({
    queryKey: ["pages", { spaceId: spaceId ?? null, flat: true }],
    queryFn: () => getAllPages(spaceId!),
    enabled: !!spaceId,
  });
}
