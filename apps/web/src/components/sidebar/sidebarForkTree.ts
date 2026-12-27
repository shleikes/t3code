import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  type SidebarListItem,
  type SidebarSection,
} from "../Sidebar.logic";

type ForkThread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "lineage" | "group">;

export interface ForkTreeRow {
  readonly parentKey: string | null;
  readonly depth: number;
  readonly descendantCount: number;
  readonly collapsed: boolean;
  /** Under a collapsed parent. The row keeps its place in the list and is not drawn. */
  readonly hidden: boolean;
}

const keyOf = (thread: ForkThread) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export function forkParentKey(thread: ForkThread): string | null {
  const { parentThreadId, relationshipToParent } = thread.lineage;
  return relationshipToParent === "fork" && parentThreadId !== null
    ? scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId))
    : null;
}

/**
 * Puts each fork after its parent. The list's own order still orders roots and siblings. A fork
 * nests only under a parent in the same list and thread group, so group members stay together.
 * Returns every thread, and adds a row to `rows` for each one in a tree.
 */
export function arrangeForkTree<T extends ForkThread>(
  list: readonly T[],
  options: {
    readonly collapsedKeys: ReadonlySet<string>;
    /** The open thread, which a collapsed parent does not hide. */
    readonly openKey: string | null;
    /** Project folders draw no group headings, so a fork there nests across groups. */
    readonly ignoreGroups?: boolean;
  },
  rows: Map<string, ForkTreeRow>,
): readonly T[] {
  if (!list.some((thread) => forkParentKey(thread) !== null)) return list;

  type Node = { thread: T; key: string; parent: Node | null; children: Node[]; depth: number };
  const nodes = new Map<string, Node>();
  for (const thread of list) {
    const key = keyOf(thread);
    nodes.set(key, { thread, key, parent: null, children: [], depth: 0 });
  }
  for (const node of nodes.values()) {
    const key = forkParentKey(node.thread);
    const parent = key === null ? undefined : nodes.get(key);
    if (
      parent &&
      parent !== node &&
      (options.ignoreGroups || parent.thread.group?.id === node.thread.group?.id)
    ) {
      node.parent = parent;
      parent.children.push(node);
    }
  }

  const ordered: Node[] = [];
  const visited = new Set<Node>();
  const visit = (root: Node) => {
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (visited.has(node)) continue;
      visited.add(node);
      node.depth = node.parent === null ? 0 : node.parent.depth + 1;
      ordered.push(node);
      stack.push(...node.children.toReversed());
    }
  };
  for (const node of nodes.values()) if (node.parent === null) visit(node);
  // Damaged lineage can hold a cycle, which no root reaches. Break it, so every thread keeps a row.
  for (const node of nodes.values()) {
    if (visited.has(node)) continue;
    node.parent = null;
    visit(node);
  }

  const descendants = new Map<Node, number>();
  for (const node of ordered.toReversed()) {
    if (node.parent === null) continue;
    const count = (descendants.get(node) ?? 0) + 1;
    descendants.set(node.parent, (descendants.get(node.parent) ?? 0) + count);
  }
  const closed = new Set<Node>();
  for (const node of ordered) {
    const descendantCount = descendants.get(node) ?? 0;
    if (node.parent === null && descendantCount === 0) continue;
    const collapsed = descendantCount > 0 && options.collapsedKeys.has(node.key);
    const inClosed = node.parent !== null && closed.has(node.parent);
    if (collapsed || inClosed) closed.add(node);
    rows.set(node.key, {
      parentKey: node.parent?.key ?? null,
      depth: node.depth,
      descendantCount,
      collapsed,
      hidden: inClosed && node.key !== options.openKey,
    });
  }
  return ordered.map((node) => node.thread);
}

type DropTarget = NonNullable<ReturnType<typeof resolveSidebarDropTarget>>;

/** The fork parent of each nested row, from the depths in the list. */
function parentsOf(items: readonly SidebarListItem[]) {
  const parents = new Map<string, string>();
  const path: string[] = [];
  for (const item of items) {
    if (item.kind !== "thread") continue;
    const depth = item.depth ?? 0;
    path.length = depth;
    path.push(item.key);
    if (depth > 0) parents.set(item.key, path[depth - 1]!);
  }
  return parents;
}

/** Whether forks stay under the dragged row: the drop keeps it in the same section and group. */
export function dropKeepsForks(
  active: SidebarListItem | undefined,
  target: Pick<DropTarget, "section" | "group">,
) {
  return (
    active?.kind === "thread" &&
    active.section === target.section &&
    (active.group ?? null) === target.group
  );
}

/** The listed forks under a thread row, at every depth. */
export function forkRowsUnder(items: readonly SidebarListItem[], index: number) {
  const row = items[index];
  if (row?.kind !== "thread") return [];
  const under: Extract<SidebarListItem, { kind: "thread" }>[] = [];
  for (const item of items.slice(index + 1)) {
    if (item.kind !== "thread" || (item.depth ?? 0) <= (row.depth ?? 0)) break;
    under.push(item);
  }
  return under;
}

/**
 * Where a drag over `overId` shows the dragged row. A row passes another thread and its forks as
 * one block. A fork moves among its siblings, or to another section or group.
 */
export function resolveForkDropPreview(
  items: readonly SidebarListItem[],
  activeKey: string,
  overId: string,
): DropTarget | null {
  const parents = parentsOf(items);
  if (parents.size === 0) return resolveSidebarDropTarget(items, activeKey, overId);
  const home = parents.get(activeKey);
  // The row that stands for a nested one: the dragged row's sibling above it, else its root.
  const peerOf = (id: string) => {
    let key = id;
    for (let up = parents.get(key); up !== undefined && up !== home; up = parents.get(key))
      key = up;
    return key;
  };
  const peers = items.filter((item) => item.kind !== "thread" || peerOf(item.key) === item.key);
  const over = peerOf(overId);
  const target = resolveSidebarDropTarget(peers, activeKey, over);
  if (target === null) return null;
  const activeIndex = items.findIndex((item) => sidebarListItemId(item) === activeKey);
  const keeps = dropKeepsForks(items[activeIndex], target);
  if (home !== undefined && keeps && parents.get(over) !== home) return null;

  const under = new Map<string, string[]>();
  for (const item of items) {
    if (item.kind !== "thread") continue;
    const peer = peerOf(item.key);
    if (peer !== item.key) under.set(peer, [...(under.get(peer) ?? []), item.key]);
  }
  const rows = target.rows.flatMap((key) =>
    key === activeKey && !keeps ? [key] : [key, ...(under.get(key) ?? [])],
  );
  const left = keeps ? undefined : under.get(activeKey);
  const active = items[activeIndex];
  // A thread that changes group leaves its forks at their place in the section.
  if (left && active?.kind === "thread" && active.section === target.section) {
    const above = items[activeIndex - 1];
    rows.splice(above ? rows.indexOf(sidebarListItemId(above)) + 1 : 0, 0, ...left);
  }
  return { ...target, rows };
}

/** The list as the stored order keys sort it, with no forks nested and every row shown. */
function storedItems(
  items: readonly SidebarListItem[],
  stored: Readonly<Record<"pinned" | "active", readonly string[]>>,
) {
  const byKey = new Map(items.map((item) => [sidebarListItemId(item), item]));
  const headings = new Map(
    items.flatMap((item) => (item.kind === "group" ? [[item.section + item.group, item]] : [])),
  );
  const placed = new Set<SidebarSection>();
  return items.flatMap((item): SidebarListItem[] => {
    if (item.kind === "marker" || (item.section !== "pinned" && item.section !== "active"))
      return [item];
    const { section } = item;
    if (placed.has(section)) return [];
    placed.add(section);
    const opened = new Set<string>();
    return stored[section].flatMap((key): SidebarListItem[] => {
      const row = byKey.get(key);
      if (row?.kind !== "thread") return [];
      const { group } = row;
      if (group === undefined) return [{ kind: "thread", key, section }];
      const thread = { kind: "thread" as const, key, section, group };
      const heading = headings.get(section + group);
      if (opened.has(group) || !heading) return [thread];
      opened.add(group);
      return [{ kind: "group", key: heading.key, section, group }, thread];
    });
  });
}

/**
 * The drop that `resolveForkDropPreview` shows, against the stored order. Nested rows sit away
 * from the threads that bound them in that order, and hold keys that place their group.
 */
export function resolveForkDropTarget(
  items: readonly SidebarListItem[],
  stored: Readonly<Record<"pinned" | "active", readonly string[]>>,
  activeKey: string,
  overId: string,
): DropTarget | null {
  const shown = resolveForkDropPreview(items, activeKey, overId);
  const parents = parentsOf(items);
  if (shown === null || parents.size === 0 || shown.section === "settled") return shown;
  const all = storedItems(items, stored);
  const activeIndex = all.findIndex((item) => sidebarListItemId(item) === activeKey);
  const active = all[activeIndex];
  if (!active || active.kind === "marker") return null;
  const inBlock = (item: SidebarListItem) =>
    item === active ||
    (active.kind === "group" &&
      item.kind === "thread" &&
      item.section === active.section &&
      item.group === active.group);
  const rest = all.filter((item) => !inBlock(item));
  const blockLength = all.length - rest.length;

  // The nearest rows that the drop is ordered against: siblings for a fork, else roots.
  const itemByKey = new Map(rest.map((item) => [sidebarListItemId(item), item]));
  const home = dropKeepsForks(active, shown) ? parents.get(activeKey) : undefined;
  const joined = active.kind === "thread" ? shown.group : null;
  const isPeer = (key: string) => {
    const item = itemByKey.get(key);
    if (!item || item.kind === "marker") return false;
    if (parents.get(key) !== home) return false;
    return joined === null || (item.kind === "thread" && item.group === joined);
  };
  const at = shown.rows.indexOf(activeKey);
  const next = shown.rows.slice(at + 1).find(isPeer);
  const previous = shown.rows.slice(0, at).findLast(isPeer);
  let slot: number;
  if (next !== undefined) slot = rest.indexOf(itemByKey.get(next)!);
  else if (previous !== undefined) {
    const item = itemByKey.get(previous)!;
    const group = item.kind === "marker" ? undefined : item.group;
    slot = rest.indexOf(item) + 1;
    if (joined === null && group !== undefined) {
      for (let row = rest[slot]; row?.kind === "thread" && row.group === group; row = rest[slot])
        slot += 1;
    }
  } else {
    const target = resolveSidebarDropTarget(all, activeKey, overId);
    return target && { ...target, rows: shown.rows };
  }
  const over =
    slot === activeIndex ? active : slot < activeIndex ? all[slot] : all[slot + blockLength - 1];
  const target = over ? resolveSidebarDropTarget(all, activeKey, sidebarListItemId(over)) : null;
  return target && target.section === shown.section && target.group === shown.group
    ? { ...target, rows: shown.rows }
    : null;
}
