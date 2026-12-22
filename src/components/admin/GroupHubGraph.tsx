"use client";

import { useMemo, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  type Node,
  type Edge,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { formatInr } from "@/lib/billing-math";
import {
  NodeInspectorDrawer,
  type InspectedNodeData,
} from "@/components/admin/NodeInspectorDrawer";
import { HangTagChip } from "@/components/ui/HangTagChip";

export interface GraphPayload {
  hub: {
    id: string;
    group_code: string;
    title: string;
    fabric_note: string | null;
    base_price: number;
    available_count: number;
    total_count: number;
    pending_unclip_count: number;
    derived_status: "active" | "completed" | "empty";
  };
  variants: Array<{
    id: string;
    group_id: string;
    origin_group_id: string | null;
    origin_group_code: string | null;
    color_label: string;
    image_urls: string[];
    retail_price: number;
    cost_price: number | null;
    fabric_override: string | null;
    dress_items: Array<{
      id: string;
      size_code: string;
      shelf_note: string | null;
      active_qr_tag_id: string | null;
      status: string;
      qr_tags: { id: string; tag_code: string; short_token: string; status: string } | null;
    }>;
  }>;
  ghost_moves: Array<{
    event_id: string;
    to_group_id: string;
    to_group_code: string;
    to_group_title: string;
    note: string | null;
    created_at: string;
  }>;
  events: Array<{
    id: string;
    dress_item_id: string | null;
    variant_id: string | null;
    event_type: string;
    note: string | null;
    created_at: string;
  }>;
  other_groups: Array<{ id: string; group_code: string; title: string }>;
}

function HubNode({ data }: NodeProps) {
  const hub = data as GraphPayload["hub"];
  const pct = hub.total_count > 0 ? hub.available_count / hub.total_count : 0;
  const r = 44;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - pct);

  return (
    <div className="flex w-52 flex-col items-center rounded-3xl border-2 border-[#B45309]/60 bg-white p-4 text-center shadow-[0_12px_32px_rgba(28,25,23,0.1)]">
      <Handle type="source" position={Position.Bottom} className="!bg-[#B45309]" />
      <Handle type="source" position={Position.Right} id="r" className="!bg-[#B45309]" />
      <Handle type="source" position={Position.Left} id="l" className="!bg-[#B45309]" />
      <Handle type="source" position={Position.Top} id="t" className="!bg-[#B45309]" />

      {/* SVG Radial Completion Ring Medallion */}
      <div className="relative flex h-24 w-24 items-center justify-center">
        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={r} fill="none" stroke="#F3EDE4" strokeWidth="7" />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={hub.derived_status === "completed" ? "#64748B" : "#059669"}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-[10px] font-semibold text-[#B45309]">
            {hub.group_code}
          </span>
          <span className="text-sm font-bold tabular-nums text-[#1C1917]">
            {hub.available_count}/{hub.total_count}
          </span>
        </div>
      </div>

      <h3 className="mt-1 font-serif text-base font-bold leading-tight text-[#1C1917]">
        {hub.title}
      </h3>
      {hub.fabric_note && <p className="text-[11px] text-[#78716C]">{hub.fabric_note}</p>}
      <p className="mt-1 text-xs font-bold tabular-nums text-[#1C1917]">
        {formatInr(hub.base_price)}
      </p>
    </div>
  );
}

interface GraphPieceNode extends Record<string, unknown> {
  item_id: string;
  variant_id: string;
  color_label: string;
  size_code: string;
  status: string;
  shelf_note: string | null;
  retail_price: number;
  cost_price: number | null;
  fabric_override: string | null;
  origin_group_code: string | null;
  image_url: string | null;
  qr_tag: { id: string; tag_code: string; short_token: string; status: string } | null;
  _dimmed?: boolean;
}

function PieceNode({ data }: NodeProps) {
  const piece = data as GraphPieceNode;
  const isSold = piece.status === "sold";
  const pendingUnclip = isSold && Boolean(piece.qr_tag);

  return (
    <div
      className={`relative w-40 cursor-pointer rounded-2xl border bg-white p-2 pb-3 shadow-[0_6px_18px_rgba(28,25,23,0.08)] transition duration-200 hover:scale-[1.03] ${
        piece._dimmed ? "opacity-35" : "opacity-100"
      } ${
        pendingUnclip
          ? "border-[#D97706] ring-1 ring-[#D97706]/35"
          : isSold
          ? "border-slate-300"
          : "border-[#E6DDD0]"
      }`}
    >
      <Handle type="target" position={Position.Top} className="!bg-[#78716C]" />
      {/* Polaroid punched top eyelet hole */}
      <span
        aria-hidden="true"
        className="mx-auto mb-1.5 block h-2.5 w-2.5 rounded-full border border-[#D6CBBC] bg-[#FAF7F2] shadow-inner"
      />
      <div className="aspect-[4/3] w-full overflow-hidden rounded-xl bg-[#F3EDE4]">
        {piece.image_url && (
          <img src={piece.image_url} alt="" className="h-full w-full object-cover" />
        )}
      </div>
      <div className="mt-2 space-y-1 text-center">
        <p className="truncate font-serif text-sm font-bold leading-tight text-[#1C1917]">
          {piece.color_label}
        </p>
        <p className="text-[10px] font-medium tabular-nums text-[#78716C]">
          Size {piece.size_code} · {formatInr(piece.retail_price)}
        </p>
        <div className="flex justify-center">
          <HangTagChip
            tagCode={piece.qr_tag ? piece.qr_tag.tag_code : "FREED"}
            status={pendingUnclip ? "pending_unclip" : isSold ? "sold_freed" : "available"}
            size="sm"
          />
        </div>
        {piece.origin_group_code && (
          <p className="text-[9px] font-bold text-[#0284C7]">From {piece.origin_group_code}</p>
        )}
      </div>
    </div>
  );
}

function GhostNode({ data }: NodeProps) {
  const g = data as { to_group_code: string; to_group_title: string; _dimmed?: boolean };
  return (
    <div
      className={`w-40 rounded-xl border border-dashed border-[#0284C7] bg-[#F0F9FF] px-3 py-2 text-center transition ${
        g._dimmed ? "opacity-35" : "opacity-90"
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#0284C7]" />
      <p className="font-mono text-[10px] font-bold text-[#0284C7]">Moved → {g.to_group_code}</p>
      <p className="truncate text-[10px] text-[#0369A1]">{g.to_group_title}</p>
    </div>
  );
}

const nodeTypes = {
  hub: HubNode,
  piece: PieceNode,
  ghost: GhostNode,
};

export function GroupHubGraph({
  graph,
  onMutated,
}: {
  graph: GraphPayload;
  onMutated: () => void;
}) {
  const [selected, setSelected] = useState<GraphPieceNode | null>(null);

  const { nodes, edges } = useMemo(() => {
    const ns: Node[] = [];
    const es: Edge[] = [];
    const hasSelection = Boolean(selected);

    ns.push({
      id: "hub",
      type: "hub",
      position: { x: 0, y: 0 },
      data: graph.hub,
    });

    const allPieces: GraphPieceNode[] = [];
    for (const v of graph.variants) {
      for (const it of v.dress_items ?? []) {
        const tagRel = Array.isArray(it.qr_tags) ? it.qr_tags[0] : it.qr_tags;
        allPieces.push({
          item_id: it.id,
          variant_id: v.id,
          color_label: v.color_label,
          size_code: it.size_code,
          status: it.status,
          shelf_note: it.shelf_note,
          retail_price: v.retail_price,
          cost_price: v.cost_price,
          fabric_override: v.fabric_override,
          origin_group_code: v.origin_group_code,
          image_url: v.image_urls?.[0] ?? null,
          qr_tag: tagRel ?? null,
        });
      }
    }

    const count = allPieces.length;
    const radius = Math.max(270, count * 38);

    allPieces.forEach((p, idx) => {
      const angle = (2 * Math.PI * idx) / Math.max(1, count) - Math.PI / 2;
      const x = Math.round(Math.cos(angle) * radius);
      const y = Math.round(Math.sin(angle) * (radius * 0.8));
      const pendingUnclip = p.status === "sold" && Boolean(p.qr_tag);
      const isSold = p.status === "sold";
      const dimmed = hasSelection && selected?.item_id !== p.item_id;

      ns.push({
        id: p.item_id,
        type: "piece",
        position: { x, y },
        data: { ...(p as unknown as Record<string, unknown>), _dimmed: dimmed },
      });

      es.push({
        id: `e-${p.item_id}`,
        source: "hub",
        target: p.item_id,
        animated: pendingUnclip,
        style: {
          stroke: pendingUnclip ? "#D97706" : isSold ? "#94A3B8" : "#059669",
          strokeWidth: pendingUnclip ? 2.5 : 2,
          strokeDasharray: isSold ? "6 4" : undefined,
          opacity: dimmed ? 0.25 : 1,
        },
      });
    });

    graph.ghost_moves.slice(0, 6).forEach((gm, idx) => {
      const gid = `ghost-${gm.event_id}`;
      ns.push({
        id: gid,
        type: "ghost",
        position: { x: radius + 170, y: -110 + idx * 86 },
        data: {
          to_group_code: gm.to_group_code,
          to_group_title: gm.to_group_title,
          _dimmed: hasSelection,
        },
      });
      es.push({
        id: `eg-${gm.event_id}`,
        source: "hub",
        target: gid,
        style: {
          stroke: "#0284C7",
          strokeWidth: 1.5,
          strokeDasharray: "4 4",
          opacity: hasSelection ? 0.25 : 0.9,
        },
      });
    });

    return { nodes: ns, edges: es };
  }, [graph, selected]);

  const relatedEvents = selected
    ? graph.events.filter(
        (e) => e.dress_item_id === selected.item_id || e.variant_id === selected.variant_id
      )
    : [];

  const inspectedNode: InspectedNodeData | null = selected
    ? {
        kind: "item",
        itemId: selected.item_id,
        variantId: selected.variant_id,
        colorLabel: selected.color_label,
        sizeCode: selected.size_code,
        shelfNote: selected.shelf_note,
        retailPrice: selected.retail_price,
        costPrice: selected.cost_price,
        status: selected.status,
        tagId: selected.qr_tag?.id ?? null,
        tagCode: selected.qr_tag?.tag_code ?? null,
        shortToken: selected.qr_tag?.short_token ?? null,
        originGroupCode: selected.origin_group_code,
        events: relatedEvents.map((e) => ({
          id: e.id,
          event_type: e.event_type,
          note: e.note,
          created_at: e.created_at,
        })),
      }
    : null;

  return (
    <div className="drafting-mat relative h-[68vh] min-h-[500px] w-full overflow-hidden rounded-3xl border border-[var(--border-warm)] shadow-xs">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.28 }}
        onPaneClick={() => setSelected(null)}
        onNodeClick={(_evt, node) => {
          if (node.type === "piece") {
            setSelected(node.data as GraphPieceNode);
          }
        }}
      >
        <Background gap={18} size={1} color="#CFC5B4" />
        <Controls />
      </ReactFlow>

      <NodeInspectorDrawer
        node={inspectedNode}
        otherGroups={graph.other_groups}
        onClose={() => setSelected(null)}
        onChanged={() => {
          setSelected(null);
          onMutated();
        }}
      />
    </div>
  );
}
