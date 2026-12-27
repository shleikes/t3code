import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import * as Schema from "effect/Schema";
import { useEffect, useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { SidebarSection } from "../Sidebar.logic";
import { arrangeForkTree, forkParentKey, type ForkTreeRow } from "./sidebarForkTree";

type Thread = EnvironmentThreadShell;

const COLLAPSED_FORKS_KEY = "t3code:sidebar:collapsed-forks";
const CollapsedForkKeys = Schema.Array(Schema.String);
const MAX_COLLAPSED_FORKS = 200;
const NO_COLLAPSED_FORKS: ReadonlyArray<string> = [];

const threadKey = (thread: Thread) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** Every thread above `key`, by lineage. */
function forkAncestors(key: string, threadByKey: ReadonlyMap<string, Thread>) {
  const ancestors = new Set<string>();
  for (let thread = threadByKey.get(key); thread;) {
    const parent = forkParentKey(thread);
    if (parent === null || ancestors.has(parent)) break;
    ancestors.add(parent);
    thread = threadByKey.get(parent);
  }
  return ancestors;
}

/** Nests forks in the sidebar's lists, and holds which parents are collapsed on this device. */
export function useSidebarForkTree<Folder extends { readonly threads: readonly Thread[] }>(input: {
  readonly lists: Readonly<Record<SidebarSection, readonly Thread[]>>;
  readonly projectFolders: readonly Folder[] | null;
  readonly threads: readonly Thread[];
  readonly routeKey: string | null;
}) {
  const { lists, projectFolders, threads, routeKey } = input;
  const [stored, setStored] = useLocalStorage(
    COLLAPSED_FORKS_KEY,
    NO_COLLAPSED_FORKS,
    CollapsedForkKeys,
  );
  const threadByKey = new Map(threads.map((thread) => [threadKey(thread), thread]));
  // Opening a fork expands its parents until the saved list changes: the effect below saves it
  // without them, and the user can then collapse them around the open fork.
  const [opened, setOpened] = useState<{
    readonly key: string | null;
    readonly stored: ReadonlyArray<string>;
  }>({ key: null, stored });
  if (routeKey !== opened.key && (routeKey === null || threadByKey.has(routeKey)))
    setOpened({ key: routeKey, stored });
  const ancestors =
    opened.key !== null && opened.stored === stored
      ? forkAncestors(opened.key, threadByKey)
      : new Set<string>();
  const collapsed = stored.filter((key) => !ancestors.has(key));
  const expands = collapsed.length !== stored.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the route opens a fork from history, links and search, so no one handler can save the expanded parents
  useEffect(() => {
    if (expands) setStored(collapsed);
  }, [expands, collapsed, setStored]);

  const rows = new Map<string, ForkTreeRow>();
  const options = { collapsedKeys: new Set(collapsed), openKey: routeKey };
  const pinned = arrangeForkTree(lists.pinned, options, rows);
  const active =
    projectFolders === null ? arrangeForkTree(lists.active, options, rows) : lists.active;
  const folders =
    projectFolders?.map((folder) => ({
      ...folder,
      threads: arrangeForkTree(folder.threads, { ...options, ignoreGroups: true }, rows),
    })) ?? null;
  const working = arrangeForkTree(lists.working, options, rows);
  const snoozed = arrangeForkTree(lists.snoozed, options, rows);
  const settled = arrangeForkTree(lists.settled, options, rows);
  const listed = [
    ...pinned,
    ...(folders?.flatMap((folder) => folder.threads) ?? active),
    ...working,
    ...snoozed,
    ...settled,
  ];
  // The title of each listed fork's parent when the parent is not above it. Null when not loaded.
  const forkSources = new Map<string, string | null>();
  for (const thread of listed) {
    const parent = forkParentKey(thread);
    const key = threadKey(thread);
    if (parent !== null && parent !== key && rows.get(key)?.parentKey !== parent)
      forkSources.set(key, threadByKey.get(parent)?.title ?? null);
  }
  return {
    lists: { pinned, active, working, snoozed, settled },
    projectFolders: folders,
    forkRows: rows as ReadonlyMap<string, ForkTreeRow>,
    forkSources: forkSources as ReadonlyMap<string, string | null>,
    orderedThreadKeys: listed.map(threadKey).filter((key) => !rows.get(key)?.hidden),
    // The lists can leave out saved threads, so their keys stay. The cap bounds storage.
    toggleForks: (key: string) =>
      setStored((keys) =>
        keys.includes(key)
          ? keys.filter((candidate) => candidate !== key)
          : [...keys, key].slice(-MAX_COLLAPSED_FORKS),
      ),
  };
}
