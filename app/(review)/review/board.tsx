"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDroppable,
  closestCenter,
  pointerWithin,
  rectIntersection,
  type Active,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Over,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { STAGES } from "@/lib/board-types";
import { buildColumns, findColumn, moveInColumns, planDrop, type Columns } from "@/lib/board-order";
import type { ApplicationStage } from "@/lib/schema";
import { useBoardStore, type BoardCard } from "./board-store";

const isStageKey = (id: string) => STAGES.some((s) => s.key === id);

/** Whether the dragged card's center is below the hovered card's center. */
function isBelow(active: Active, over: Over) {
  const rect = active.rect.current.translated;
  return !!rect && rect.top + rect.height / 2 > over.rect.top + over.rect.height / 2;
}

export function Board() {
  const router = useRouter();
  const { cards, starCard, markInterviewSent, markOfferSent, moveCard } = useBoardStore();
  const [starredOnly, setStarredOnly] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  // While dragging, the board renders this layout instead of `cards`, so the
  // preview — including a gap opening in another column — is exactly where
  // the card will be written on drop.
  const [dragColumns, setDragColumns] = useState<Columns | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const filtered = useMemo(
    () => (starredOnly ? cards.filter((c) => c.starred) : cards),
    [cards, starredOnly]
  );
  const baseColumns = useMemo(() => buildColumns(filtered, STAGES), [filtered]);
  const layout = dragColumns ?? baseColumns;

  const columns = useMemo(() => {
    const byId = new Map(filtered.map((c) => [c.id, c]));
    return STAGES.map((s) => ({
      ...s,
      // Cards deleted mid-drag (realtime) drop out here.
      items: layout[s.key].flatMap((id) => byId.get(id) ?? []),
    }));
  }, [filtered, layout]);

  const activeCard = cards.find((c) => c.id === activeId) ?? null;

  /**
   * Prefer the card under the pointer. A column only wins when the pointer is
   * over no card; if that column has cards, snap to the nearest one so a drop
   * in the gaps between cards doesn't fall through to "end of column".
   */
  const collisionDetection = useCallback<CollisionDetection>(
    (args) => {
      const pointerHits = pointerWithin(args);
      const hits = pointerHits.length > 0 ? pointerHits : rectIntersection(args);
      const cardHit = hits.find((h) => !isStageKey(String(h.id)));
      if (cardHit) return [cardHit];

      const columnHit = hits[0];
      if (!columnHit) return [];
      const items = layout[columnHit.id as ApplicationStage] ?? [];
      if (items.length === 0) return [columnHit];
      const nearest = closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((c) => items.includes(String(c.id))),
      });
      return nearest.length > 0 ? nearest : [columnHit];
    },
    [layout]
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
    setDragColumns(baseColumns);
  };

  // Moving into another column updates the layout live; reordering within a
  // column is previewed by the sortable strategy and applied on drop.
  const handleDragOver = ({ active, over }: DragOverEvent) => {
    if (!over || !dragColumns) return;
    const id = String(active.id);
    const overId = String(over.id);
    if (findColumn(dragColumns, id) === findColumn(dragColumns, overId)) return;
    setDragColumns(moveInColumns(dragColumns, id, overId, isBelow(active, over)));
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setDragColumns(null);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const dragged = dragColumns;
    handleDragCancel();
    if (!dragged || !over) return;

    const id = String(active.id);
    const original = cards.find((c) => c.id === id);
    if (!original) return;

    const final = moveInColumns(dragged, id, String(over.id), isBelow(active, over));
    const stage = findColumn(final, id);
    if (!stage) return;

    const unchanged =
      stage === original.stage && final[stage].join() === baseColumns[stage].join();
    if (unchanged) return;

    const updates = planDrop(
      cards.filter((c) => c.stage === stage),
      final[stage],
      id
    );
    for (const u of updates) moveCard(u.id, stage, u.position);
  };

  // Warm the intercepted /review/a/[id] payload while the pointer is still
  // travelling to the click — otherwise the panel can't open until four
  // queries and two signed-URL mints come back.
  const prefetchCard = useCallback(
    (id: string) => router.prefetch(`/review/a/${id}`),
    [router]
  );

  const totalCount = cards.length;
  const starredCount = cards.filter((c) => c.starred).length;

  return (
    <div className="px-6 sm:px-10 py-8 pb-16">
      <div className="flex flex-wrap items-end justify-between gap-6 pb-6 border-b border-rule">
        <div>
          <div className="text-[11px] font-bold tracking-[0.2em] uppercase text-muted mb-3">
            Review board
          </div>
          <div className="text-[38px] leading-none font-extrabold tracking-[-0.03em]">
            Applications
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-[13px] text-[#5c5a51] whitespace-nowrap">
            {totalCount} applicants · {starredCount} starred
          </div>
          <button
            onClick={() => setStarredOnly((v) => !v)}
            className="px-4 py-2.5 border border-border text-[11px] font-bold tracking-[0.14em] uppercase whitespace-nowrap cursor-pointer"
            style={{
              background: starredOnly ? "#E3E8CE" : "transparent",
              color: starredOnly ? "#3F4A22" : "#5C5A51",
            }}
          >
            Starred only
          </button>
        </div>
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div
          className="grid gap-3 mt-7"
          style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
        >
          {columns.map((col) => (
            <Column
              key={col.key}
              stageKey={col.key}
              label={col.label}
              items={col.items}
              archived={col.key === "archived"}
              onOpen={(id) => router.push(`/review/a/${id}`)}
              onStar={starCard}
              onInterviewSent={markInterviewSent}
              onOfferSent={markOfferSent}
              onPrefetch={prefetchCard}
            />
          ))}
        </div>
        <DragOverlay>
          {activeCard && <CardPreview card={activeCard} />}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function Column({
  stageKey,
  label,
  items,
  archived = false,
  onOpen,
  onStar,
  onInterviewSent,
  onOfferSent,
  onPrefetch,
}: {
  stageKey: ApplicationStage;
  label: string;
  items: BoardCard[];
  archived?: boolean;
  onOpen: (id: string) => void;
  onStar: (id: string, next: boolean) => void;
  onInterviewSent: (id: string, next: boolean) => void;
  onOfferSent: (id: string, next: boolean) => void;
  onPrefetch: (id: string) => void;
}) {
  const { setNodeRef } = useDroppable({ id: stageKey });

  return (
    // The whole column is the drop target, not just the card list, so the
    // empty space below the last card still counts as this column.
    <div
      ref={setNodeRef}
      className={`border min-h-[420px] ${
        archived ? "bg-board-archived border-rule" : "bg-board border-rule-soft"
      }`}
    >
      <div
        className={`flex items-center justify-between px-3 py-3 border-b ${
          archived ? "border-rule" : "border-rule-soft"
        }`}
      >
        <div className="text-[11px] font-bold tracking-[0.12em] uppercase">{label}</div>
        <div className="text-[11px] font-bold text-muted">{items.length}</div>
      </div>
      <div className="grid gap-2 p-2 min-h-[80px]">
        <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
          {items.map((item) => (
            <SortableCard
              key={item.id}
              card={item}
              dimmed={archived}
              onOpen={onOpen}
              onStar={onStar}
              onInterviewSent={onInterviewSent}
              onOfferSent={onOfferSent}
              onPrefetch={onPrefetch}
            />
          ))}
        </SortableContext>
        {items.length === 0 && (
          <div className="py-6 px-2 text-center text-xs text-faint">Nothing here yet</div>
        )}
      </div>
    </div>
  );
}

function SortableCard({
  card,
  dimmed = false,
  onOpen,
  onStar,
  onInterviewSent,
  onOfferSent,
  onPrefetch,
}: {
  card: BoardCard;
  dimmed?: boolean;
  onOpen: (id: string) => void;
  onStar: (id: string, next: boolean) => void;
  onInterviewSent: (id: string, next: boolean) => void;
  onOfferSent: (id: string, next: boolean) => void;
  onPrefetch: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <CardBody
        card={card}
        dimmed={dimmed}
        onOpen={onOpen}
        onStar={onStar}
        onInterviewSent={onInterviewSent}
        onOfferSent={onOfferSent}
        onPrefetch={onPrefetch}
      />
    </div>
  );
}

function CardPreview({ card }: { card: BoardCard }) {
  return (
    <div className="rotate-1">
      <CardBody card={card} onOpen={() => {}} onStar={() => {}} onInterviewSent={() => {}} onOfferSent={() => {}} />
    </div>
  );
}

// accent: role label; tint: pastel card background.
const ROLE_COLORS: Record<string, { accent: string; tint: string }> = {
  Architecture: { accent: "#6F7C3C", tint: "#EEF2DF" },
  Engineering: { accent: "#B3261E", tint: "#FBE6E4" },
  Discovery: { accent: "#2F5DA8", tint: "#E3ECF9" },
  "Team Lead": { accent: "#6B3FA0", tint: "#EFE7F8" },
  "Marketing/Outreach": { accent: "#B0306F", tint: "#FBE4EF" },
  Marketing: { accent: "#B0306F", tint: "#FBE4EF" },
  Journalism: { accent: "#2F5DA8", tint: "#E3ECF9" },
  Outreach: { accent: "#B0306F", tint: "#FBE4EF" },
  "Social Media": { accent: "#6B3FA0", tint: "#EFE7F8" },
};
// Fallback for any role added later without a colour.
const DEFAULT_ROLE_COLOR = ROLE_COLORS.Architecture;
const STAR_COLOR = "#E0A800";
const SENT_COLOR = "#2E7D32";
const INACTIVE_ICON_COLOR = "#B9B6A9";

function CardBody({
  card,
  dimmed = false,
  onOpen,
  onStar,
  onInterviewSent,
  onOfferSent,
  onPrefetch,
}: {
  card: BoardCard;
  dimmed?: boolean;
  onOpen: (id: string) => void;
  onStar: (id: string, next: boolean) => void;
  onInterviewSent: (id: string, next: boolean) => void;
  onOfferSent: (id: string, next: boolean) => void;
  onPrefetch?: (id: string) => void;
}) {
  const { accent: roleColor, tint } = ROLE_COLORS[card.subteam] ?? DEFAULT_ROLE_COLOR;
  // Transparent rather than no border, so starring doesn't shift the layout.
  const borderColor = !dimmed && card.starred ? STAR_COLOR : "transparent";

  return (
    <div
      onClick={() => onOpen(card.id)}
      onPointerEnter={() => onPrefetch?.(card.id)}
      className={`bg-surface border p-2.5 cursor-pointer transition-colors${
        dimmed ? " opacity-70" : ""
      }`}
      style={{ borderColor, ...(dimmed ? {} : { backgroundColor: tint }) }}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div
          className={`min-w-0 break-words text-[13px] font-bold tracking-[-0.01em]${dimmed ? " text-muted" : ""}`}
        >
          {card.full_name}
        </div>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onStar(card.id, !card.starred);
          }}
          aria-label={card.starred ? "Unstar" : "Star"}
          className="-m-1.5 p-1.5 text-[22px] leading-none cursor-pointer"
          style={{ color: card.starred ? STAR_COLOR : INACTIVE_ICON_COLOR }}
        >
          {card.starred ? "★" : "☆"}
        </button>
      </div>
      <div className={`mt-1.5 text-xs ${dimmed ? "text-faint" : "text-[#6b6a62]"}`}>
        {card.year}
      </div>
      <div className="mt-2 flex items-end justify-between gap-2.5">
        <div
          className={`min-w-0 break-words text-[10px] font-bold tracking-[0.08em] uppercase${
            dimmed ? " text-muted" : ""
          }`}
          style={dimmed ? undefined : { color: roleColor }}
        >
          {card.subteam}
        </div>
        {card.stage === "interview" && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onInterviewSent(card.id, !card.interview_sent);
            }}
            aria-label={card.interview_sent ? "Mark interview not sent" : "Mark interview sent"}
            title={card.interview_sent ? "Interview sent" : "Interview not sent"}
            className="-m-1.5 p-1.5 cursor-pointer shrink-0"
            style={{ color: card.interview_sent ? SENT_COLOR : INACTIVE_ICON_COLOR }}
          >
            <EnvelopeIcon sent={card.interview_sent} />
          </button>
        )}
        {card.stage === "offer" && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onOfferSent(card.id, !card.offer_sent);
            }}
            aria-label={card.offer_sent ? "Mark offer not sent" : "Mark offer sent"}
            title={card.offer_sent ? "Offer sent" : "Offer not sent"}
            className="-m-1.5 p-1.5 cursor-pointer shrink-0"
            style={{ color: card.offer_sent ? SENT_COLOR : INACTIVE_ICON_COLOR }}
          >
            <EnvelopeIcon sent={card.offer_sent} />
          </button>
        )}
      </div>
    </div>
  );
}

function EnvelopeIcon({ sent }: { sent: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className="block">
      <rect
        x="2.5"
        y="5"
        width="19"
        height="14"
        rx="1.5"
        fill={sent ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M3 6l9 7 9-7"
        fill="none"
        stroke={sent ? "#fff" : "currentColor"}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}
