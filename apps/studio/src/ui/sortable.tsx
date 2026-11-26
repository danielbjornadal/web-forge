import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import type { HTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./misc";

export type DragHandleProps = HTMLAttributes<HTMLElement> & { label: string };

/**
 * A vertical list whose items move by dragging their handle, or with the keyboard
 * (space on the handle, arrows, space). `onMove` gets the old and new index.
 */
export function SortableList<T>({
  items,
  getId,
  onMove,
  renderItem,
  className,
}: {
  items: readonly T[];
  getId: (item: T, index: number) => string;
  onMove: (from: number, to: number) => void;
  renderItem: (item: T, index: number, handle: (label: string) => ReactNode) => ReactNode;
  className?: string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = items.map(getId);
  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) onMove(from, to);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <ul className={className}>
          {items.map((item, index) => (
            <SortableRow key={ids[index]} id={ids[index] ?? String(index)}>
              {(handle) => renderItem(item, index, handle)}
            </SortableRow>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({
  id,
  children,
}: {
  id: string;
  children: (handle: (label: string) => ReactNode) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  const style = {
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
    transition,
  };
  const handle = (label: string) => (
    <button
      type="button"
      ref={setActivatorNodeRef}
      aria-label={label}
      title={label}
      className="inline-flex size-7 shrink-0 cursor-grab touch-none items-center justify-center rounded text-ink-soft hover:bg-ink/5 active:cursor-grabbing"
      {...attributes}
      {...listeners}
    >
      <Icon name="grip" />
    </button>
  );
  return (
    <li ref={setNodeRef} style={style} className={cx(isDragging && "relative z-10 opacity-80")}>
      {children(handle)}
    </li>
  );
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}
