import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ChevronRightIcon, GitBranchIcon } from "lucide-react";
import { useGT } from "gt-react";
import { cn } from "../../lib/utils";
import { textDirection } from "../../textDirection";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const FORK_INDENT_REM = 1;
/** Deeper forks keep this indent, so their titles stay readable in a narrow sidebar. */
const MAX_FORK_INDENTS = 5;

const visibleDepth = (depth: number) => Math.min(depth, MAX_FORK_INDENTS);

/** The room before a row in a fork tree: one column for each level above it and one for its arrow. */
export function forkIndent(depth: number, inGroup: boolean) {
  return `${(visibleDepth(depth) + 1) * FORK_INDENT_REM + (inGroup ? 1.25 : 0)}rem`;
}

/** The lines and the arrow in the room `forkIndent` leaves. */
export function ForkTreeGutter(props: {
  threadKey: string;
  title: string;
  depth: number;
  forkCount: number;
  collapsed: boolean;
  inGroup: boolean;
  onToggle: ((threadKey: string) => void) | undefined;
}) {
  const gt = useGT();
  const depth = visibleDepth(props.depth);
  const label = props.title;
  const toggleLabel = props.collapsed ? gt`Expand ${{ label }}` : gt`Collapse ${{ label }}`;
  return (
    <span
      className={cn(
        "pointer-events-none absolute inset-y-0 z-10 flex",
        props.inGroup ? "start-5" : "start-0",
      )}
    >
      {Array.from({ length: depth }, (_, level) => (
        <span key={level} aria-hidden className="flex w-4 justify-center">
          <span className="w-px bg-sidebar-foreground opacity-20" />
        </span>
      ))}
      {props.forkCount > 0 ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-fork-tree-toggle=""
              data-sidebar-action-for={props.threadKey}
              aria-expanded={!props.collapsed}
              aria-label={toggleLabel}
              className="pointer-events-auto flex w-4 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              // The list item starts a drag from any press inside it.
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => props.onToggle?.(props.threadKey)}
            />
          }
          side="right"
          label={
            props.collapsed ? (
              <>
                {toggleLabel} ({props.forkCount})
              </>
            ) : (
              toggleLabel
            )
          }
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5", props.collapsed ? "rtl:rotate-180" : "rotate-90")}
          />
        </SharedTooltipTrigger>
      ) : null}
    </span>
  );
}

/** Names the parent of a fork that is not nested under it. */
export function ForkSourceHint(props: {
  /** Null when the parent is not loaded. */
  title: string | null;
  parentRef: ScopedThreadRef;
  onOpen: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { title } = props;
  const className = "flex h-5 max-w-full min-w-0 items-center gap-1 px-2.5 text-xs";
  if (title === null)
    return (
      <div className={cn(className, "text-secondary-label")}>
        <GitBranchIcon aria-hidden className="size-3 shrink-0" />
        <span className="truncate">{gt`Forked from conversation`}</span>
      </div>
    );
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={gt`Open parent thread: ${{ title }}`}
          className={cn(
            className,
            "cursor-pointer rounded-sm text-start text-secondary-label outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => props.onOpen(props.parentRef)}
        />
      }
      side="right"
      label={<span dir={textDirection(title)}>{title}</span>}
    >
      <GitBranchIcon aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{gt`Forked from ${{ title }}`}</span>
    </SharedTooltipTrigger>
  );
}
