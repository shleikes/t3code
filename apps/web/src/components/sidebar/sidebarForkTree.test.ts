import { adjacentGroupMembers } from "@t3tools/client-runtime/state/thread-groups";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import {
  planSidebarGroupMove,
  planSidebarThreadDrop,
  sidebarListItemId,
  type SidebarListItem,
} from "../Sidebar.logic";
import {
  arrangeForkTree,
  resolveForkDropPreview,
  resolveForkDropTarget,
  type ForkTreeRow,
} from "./sidebarForkTree";

function thread(id: string, parent: string | null = null, group: string | null = null) {
  return {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("local"),
    group: group === null ? null : { id: group, name: group },
    lineage: {
      rootThreadId: ThreadId.make(parent ?? id),
      parentThreadId: parent === null ? null : ThreadId.make(parent),
      relationshipToParent: parent === null ? null : ("fork" as const),
    },
  };
}
type Fixture = ReturnType<typeof thread>;

function arrange(list: readonly Fixture[], collapsed: readonly string[] = [], open?: string) {
  const rows = new Map<string, ForkTreeRow>();
  const threads = arrangeForkTree(
    list,
    {
      collapsedKeys: new Set(collapsed.map((id) => `local:${id}`)),
      openKey: open === undefined ? null : `local:${open}`,
    },
    rows,
  );
  // Indented by depth, with the rows a collapsed parent hides in parentheses.
  const outline = threads.map(({ id }) => {
    const row = rows.get(`local:${id}`);
    return "-".repeat(row?.depth ?? 0) + (row?.hidden ? `(${id})` : id);
  });
  return { threads, rows, outline: outline.join(" ") };
}

describe("arrangeForkTree", () => {
  it.each([
    {
      name: "nests forks of forks in list order",
      list: [thread("c", "b"), thread("x"), thread("d", "a"), thread("b", "a"), thread("a")],
      expected: "x a -d -b --c",
    },
    {
      name: "keeps a fork whose parent is in another list or group",
      list: [thread("b", "gone"), thread("c", "a", "G"), thread("a")],
      expected: "b c a",
    },
    {
      name: "keeps every thread of a lineage cycle",
      list: [thread("a", "b"), thread("b", "a"), thread("x")],
      expected: "x a -b",
    },
  ])("$name", ({ list, expected }) => {
    expect(arrange(list).outline).toBe(expected);
  });

  it("hides the forks of a collapsed parent, except the open one", () => {
    const list = [thread("a"), thread("b", "a"), thread("c", "b"), thread("d", "a")];
    expect(arrange(list, ["a"], "c").outline).toBe("a -(b) --c -(d)");
    expect(arrange(list, ["a"]).rows.get("local:a")).toMatchObject({ descendantCount: 3 });
  });
});

describe("dragging forks", () => {
  const divider: SidebarListItem = { kind: "marker", marker: "pinned-divider" };
  // In key order. The forks `g2` and `b1` sort above their parents, and `g2` holds G's place.
  const threads = [
    thread("g2", "g1", "G"),
    thread("g1", null, "G"),
    thread("b1", "b"),
    thread("a"),
    thread("b"),
    thread("a1", "a"),
    thread("a2", "a"),
    thread("a11", "a1"),
    thread("c"),
  ];
  const keys = new Map(threads.map(({ id }, index) => [`local:${id}`, "bdfhjlnpr"[index]!]));

  function list(orderKeys: ReadonlyMap<string, string>, collapsed: readonly string[]) {
    const keyOf = (item: Fixture) => orderKeys.get(`local:${item.id}`)!;
    const stored = adjacentGroupMembers(
      threads.toSorted((left, right) => (keyOf(left) < keyOf(right) ? -1 : 1)),
      true,
    );
    const { threads: shown, rows, outline } = arrange(stored, collapsed);
    const items = shown.flatMap((item, index): SidebarListItem[] => {
      const key = `local:${item.id}`;
      const row = rows.get(key);
      const group = item.group?.id;
      const listed: SidebarListItem = {
        kind: "thread",
        key,
        section: "active",
        ...(group === undefined ? {} : { group }),
        ...(row?.depth ? { depth: row.depth } : {}),
        ...(row?.hidden ? { hidden: true } : {}),
      };
      return group === undefined || shown[index - 1]?.group?.id === group
        ? [listed]
        : [{ kind: "group", key: `heading:${group}`, section: "active", group }, listed];
    });
    return { items: [divider, ...items], outline, stored: stored.map(({ id }) => `local:${id}`) };
  }

  it.each([
    {
      name: "a parent past another parent and its forks",
      drag: "local:a",
      over: "local:b1",
      expected: "g1 -g2 b -b1 a -a1 --a11 -a2 c",
    },
    {
      name: "a parent whose forks are hidden",
      collapsed: ["a"],
      drag: "local:a",
      over: "local:c",
      expected: "g1 -g2 b -b1 c a -(a1) --(a11) -(a2)",
    },
    {
      name: "a fork past its sibling",
      drag: "local:a1",
      over: "local:a2",
      expected: "g1 -g2 a -a2 -a1 --a11 b -b1 c",
    },
  ])("saves the order that the preview shows for $name", ({ collapsed = [], ...drop }) => {
    const before = list(keys, collapsed);
    const stored = { pinned: [], active: before.stored };
    const target = resolveForkDropTarget(before.items, stored, drop.drag, drop.over)!;
    const plan = planSidebarThreadDrop({
      activeKey: drop.drag,
      activeSection: "active",
      target,
      pinnedOrder: [],
      activeOrder: before.stored,
      pinnedKeysById: new Map(),
      activeKeysById: keys,
      reorderableKeys: new Set(keys.keys()),
    });
    const written = plan.kind === "move-active" ? plan.assignments : [];
    const after = list(new Map([...keys, ...written.map((a) => [a.id, a.orderKey] as const)]), [
      ...collapsed,
    ]);
    expect(after.outline).toBe(drop.expected);
    expect(after.stored).toEqual(target.activeOrder);
    expect(after.items.slice(1).map(sidebarListItemId)).toEqual(target.rows);
  });

  it("moves a group whose first stored thread is a nested fork", () => {
    const before = list(keys, []);
    const heading = { kind: "group", key: "heading:H", section: "active", group: "H" } as const;
    const items: SidebarListItem[] = [
      divider,
      heading,
      { kind: "thread", key: "local:h1", section: "active", group: "H" },
      ...before.items.slice(1),
    ];
    const stored = { pinned: [], active: ["local:h1", ...before.stored] };
    const target = resolveForkDropTarget(items, stored, "heading:G", "heading:H")!;
    expect(target.activeOrder.slice(0, 3)).toEqual(["local:g2", "local:g1", "local:h1"]);
    expect(
      planSidebarGroupMove({
        members: ["local:g2", "local:g1"],
        target,
        keysById: new Map([["local:h1", "am"], ...keys]),
        reorderableKeys: new Set(keys.keys()),
      })?.map(({ id }) => id),
    ).toEqual(["local:g2", "local:g1"]);
  });

  it("keeps a fork among its siblings", () => {
    const { items } = list(keys, []);
    expect(resolveForkDropPreview(items, "local:a1", "local:b")).toBeNull();
    expect(resolveForkDropPreview(items, "local:a11", "local:a2")).toBeNull();
    // Over its own fork, a parent stays where it is.
    expect(resolveForkDropPreview(items, "local:a", "local:a2")).toMatchObject({ stays: true });
  });
});
