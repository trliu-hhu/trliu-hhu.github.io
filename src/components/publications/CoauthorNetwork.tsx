'use client';

import { useMemo, useState } from 'react';
import { Publication } from '@/types/publication';

interface CoauthorNetworkProps {
  publications: Publication[];
  networkPublications?: Publication[];
  selectedAuthor?: string;
  onSelectAuthor?: (authorName: string) => void;
  affiliations?: Record<string, string>;
}

interface AuthorNode {
  id: string;
  isOwner: boolean;
  count: number;
  papers: Publication[];
  x: number;
  y: number;
  r: number;
}

interface AuthorEdge {
  source: string;
  target: string;
  weight: number;
}

interface ColorToken {
  text: string;
  dot: string;
}

const WIDTH = 680;
const HEIGHT = 320;
const CX = WIDTH / 2;
const CY = HEIGHT / 2 - 4;

// 第 0 位留给本人所在单位（红色），其余单位使用不与红色冲突的色板
const AFFILIATION_PALETTE: ColorToken[] = [
  { text: 'text-red-600 dark:text-red-500', dot: 'bg-red-600 dark:bg-red-500' },
  { text: 'text-sky-600 dark:text-sky-400', dot: 'bg-sky-600 dark:bg-sky-400' },
  { text: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-600 dark:bg-emerald-400' },
  { text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-600 dark:bg-amber-400' },
  { text: 'text-violet-600 dark:text-violet-400', dot: 'bg-violet-600 dark:bg-violet-400' },
  { text: 'text-teal-600 dark:text-teal-400', dot: 'bg-teal-600 dark:bg-teal-400' },
  { text: 'text-indigo-600 dark:text-indigo-400', dot: 'bg-indigo-600 dark:bg-indigo-400' },
  { text: 'text-orange-600 dark:text-orange-400', dot: 'bg-orange-600 dark:bg-orange-400' },
  { text: 'text-cyan-600 dark:text-cyan-400', dot: 'bg-cyan-600 dark:bg-cyan-400' },
  { text: 'text-fuchsia-600 dark:text-fuchsia-400', dot: 'bg-fuchsia-600 dark:bg-fuchsia-400' },
];

const DEFAULT_COLOR: ColorToken = {
  text: 'text-neutral-400 dark:text-neutral-500',
  dot: 'bg-neutral-400 dark:bg-neutral-500',
};

function normalizeAuthorKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function normalizeCompactKey(name: string): string {
  return name.toLowerCase().replace(/[\s.,'’`"()\-_/]/g, '');
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function getStarPoints(cx: number, cy: number, outerR: number, innerR: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(1)},${(cy + Math.sin(angle) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

export default function CoauthorNetwork({
  publications,
  networkPublications,
  selectedAuthor = '',
  onSelectAuthor,
  affiliations,
}: CoauthorNetworkProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [hoveredAffiliation, setHoveredAffiliation] = useState<string | null>(null);
  const [showAllEdges, setShowAllEdges] = useState(true);
  const [collapsed, setCollapsed] = useState(false);

  // 同时建立 单位映射 和 标准姓名映射（自动把 Tian-Run Liu 归并到 Tianrun Liu）
  const { affiliationMap, canonicalNameMap } = useMemo(() => {
    const orgMap = new Map<string, string>();
    const nameMap = new Map<string, string>();
    if (!affiliations) return { affiliationMap: orgMap, canonicalNameMap: nameMap };
    for (const [name, org] of Object.entries(affiliations)) {
      const displayName = normalizeAuthorKey(name);
      const compactKey = normalizeCompactKey(displayName);
      if (compactKey && org.trim()) {
        orgMap.set(compactKey, org.trim());
        nameMap.set(compactKey, displayName);
      }
    }
    return { affiliationMap: orgMap, canonicalNameMap: nameMap };
  }, [affiliations]);

  // 记录下方精选论文的标题集合，用于去重合并和打“已展示”标记
  const featuredTitleKeys = useMemo(() => {
    const set = new Set<string>();
    for (const pub of publications) {
      const key = normalizeTitleKey(pub.title);
      if (key) set.add(key);
    }
    return set;
  }, [publications]);

  // 合并精选论文 + Google Scholar 全部论文并按标题去重
  const mergedPublications = useMemo(() => {
    const result: Publication[] = [];
    const seenTitles = new Set<string>();

    const addPub = (pub: Publication) => {
      const key = normalizeTitleKey(pub.title) || pub.id;
      if (seenTitles.has(key)) return;
      seenTitles.add(key);
      result.push(pub);
    };

    publications.forEach(addPub);
    (networkPublications || []).forEach(addPub);

    return result.sort((a, b) => b.year - a.year);
  }, [publications, networkPublications]);

  const { nodes, edges, byId, ownerId } = useMemo(() => {
    const nodeMap = new Map<string, AuthorNode>();
    const edgeMap = new Map<string, AuthorEdge>();
    const restrictToAffiliated = affiliationMap.size > 0;
    let detectedOwner = '';

    for (const pub of mergedPublications) {
      const seen = new Set<string>();
      for (const author of pub.authors) {
        const rawName = normalizeAuthorKey(author.name);
        if (!rawName) continue;
        const compactKey = normalizeCompactKey(rawName);

        // 只保留在 [author_affiliations] 中赋予了单位的作者（以及本人）
        if (restrictToAffiliated && !affiliationMap.has(compactKey) && !author.isHighlighted) {
          continue;
        }

        // 优先使用 [author_affiliations] 里的标准拼写，自动合并连字符/空格变体
        const name =
          canonicalNameMap.get(compactKey) ??
          (author.isHighlighted && detectedOwner ? detectedOwner : rawName);

        if (seen.has(name)) continue;
        seen.add(name);

        if (author.isHighlighted) {
          detectedOwner = name;
        }

        const existing = nodeMap.get(name);
        if (existing) {
          existing.count += 1;
          existing.papers.push(pub);
          if (author.isHighlighted) existing.isOwner = true;
        } else {
          nodeMap.set(name, {
            id: name,
            isOwner: Boolean(author.isHighlighted),
            count: 1,
            papers: [pub],
            x: CX,
            y: CY,
            r: 10,
          });
        }
      }

      const uniqueAuthors = Array.from(seen);
      for (let i = 0; i < uniqueAuthors.length; i++) {
        for (let j = i + 1; j < uniqueAuthors.length; j++) {
          const [a, b] = [uniqueAuthors[i], uniqueAuthors[j]].sort();
          const key = `${a}|||${b}`;
          const existingEdge = edgeMap.get(key);
          if (existingEdge) {
            existingEdge.weight += 1;
          } else {
            edgeMap.set(key, { source: a, target: b, weight: 1 });
          }
        }
      }
    }

    const nodeList = Array.from(nodeMap.values()).sort((a, b) => {
      if (a.isOwner) return -1;
      if (b.isOwner) return 1;
      return b.count - a.count || a.id.localeCompare(b.id);
    });
    const edgeList = Array.from(edgeMap.values());

    // 确定性初始排布（不使用 Math.random，避免 SSR 水合不一致）
    const others = nodeList.filter((n) => !n.isOwner);
    nodeList.forEach((n) => {
      if (n.isOwner) {
        n.x = CX;
        n.y = CY;
        n.r = 19;
      } else {
        const idx = others.indexOf(n);
        const angle = (2 * Math.PI * idx) / Math.max(1, others.length) - Math.PI / 2;
        const distScale = n.count >= 3 ? 0.72 : n.count === 2 ? 0.88 : 1.0;
        n.x = CX + Math.cos(angle) * 215 * distScale;
        n.y = CY + Math.sin(angle) * 110 * distScale;
        n.r = Math.min(16, 7 + Math.sqrt(n.count) * 3.1);
      }
    });

    const nodeById = new Map(nodeList.map((n) => [n.id, n]));

    // 轻量力导向迭代，避免节点与文字重叠
    for (let iter = 0; iter < 140; iter++) {
      const fx = new Map<string, number>(nodeList.map((n) => [n.id, 0]));
      const fy = new Map<string, number>(nodeList.map((n) => [n.id, 0]));

      for (let i = 0; i < nodeList.length; i++) {
        for (let j = i + 1; j < nodeList.length; j++) {
          const u = nodeList[i];
          const v = nodeList[j];
          let dx = v.x - u.x;
          const dy = v.y - u.y;
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) dx = 0.5;
          const effDx = dx / 1.45;
          const effDy = dy / 0.85;
          const distSq = effDx * effDx + effDy * effDy + 40;
          const dist = Math.sqrt(distSq);
          const rep = 4400 / distSq;
          const rx = (effDx / dist) * rep * 1.45;
          const ry = (effDy / dist) * rep * 0.85;
          fx.set(u.id, (fx.get(u.id) || 0) - rx);
          fy.set(u.id, (fy.get(u.id) || 0) - ry);
          fx.set(v.id, (fx.get(v.id) || 0) + rx);
          fy.set(v.id, (fy.get(v.id) || 0) + ry);
        }
      }

      for (const e of edgeList) {
        const u = nodeById.get(e.source);
        const v = nodeById.get(e.target);
        if (!u || !v) continue;
        const dx = v.x - u.x;
        const dy = v.y - u.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const ideal = Math.max(92, 175 - Math.log2(e.weight + 1) * 28);
        const k = u.isOwner || v.isOwner ? 0.045 : 0.025;
        const force = (dist - ideal) * k;
        const sx = (dx / dist) * force;
        const sy = (dy / dist) * force;
        fx.set(u.id, (fx.get(u.id) || 0) + sx);
        fy.set(u.id, (fy.get(u.id) || 0) + sy);
        fx.set(v.id, (fx.get(v.id) || 0) - sx);
        fy.set(v.id, (fy.get(v.id) || 0) - sy);
      }

      for (const n of nodeList) {
        if (n.isOwner) continue;
        const cxPull = (CX - n.x) * 0.006;
        const cyPull = (CY - n.y) * 0.012;
        n.x += Math.max(-8, Math.min(8, ((fx.get(n.id) || 0) + cxPull) * 0.18));
        n.y += Math.max(-8, Math.min(8, ((fy.get(n.id) || 0) + cyPull) * 0.18));
        n.x = Math.max(82, Math.min(WIDTH - 82, n.x));
        n.y = Math.max(28, Math.min(HEIGHT - 36, n.y));
      }
    }

    return { nodes: nodeList, edges: edgeList, byId: nodeById, ownerId: detectedOwner };
  }, [mergedPublications, affiliationMap, canonicalNameMap]);

  // 按单位分组并分配确定性颜色（本人所在单位优先对应红色，其余按人数降序分配）
  const { affiliationColorMap, legendItems } = useMemo(() => {
    const stats = new Map<string, { count: number; hasOwner: boolean }>();

    for (const node of nodes) {
      const org = affiliationMap.get(normalizeCompactKey(node.id));
      if (!org) continue;
      const existing = stats.get(org);
      if (existing) {
        existing.count += 1;
        if (node.isOwner) existing.hasOwner = true;
      } else {
        stats.set(org, { count: 1, hasOwner: node.isOwner });
      }
    }

    const sortedOrgs = Array.from(stats.entries()).sort((a, b) => {
      if (a[1].hasOwner !== b[1].hasOwner) return a[1].hasOwner ? -1 : 1;
      return b[1].count - a[1].count || a[0].localeCompare(b[0]);
    });

    const colorMap = new Map<string, ColorToken>();
    let otherColorIdx = 1;
    const items = sortedOrgs.map(([org, info]) => {
      const color = info.hasOwner
        ? AFFILIATION_PALETTE[0]
        : AFFILIATION_PALETTE[1 + ((otherColorIdx++ - 1) % (AFFILIATION_PALETTE.length - 1))];
      colorMap.set(org, color);
      return { name: org, count: info.count, hasOwner: info.hasOwner, color };
    });

    return { affiliationColorMap: colorMap, legendItems: items };
  }, [nodes, affiliationMap]);

  if (nodes.length <= 1) return null;

  const getNodeAffiliation = (authorId: string): string | undefined =>
    affiliationMap.get(normalizeCompactKey(authorId));

  const getNodeColor = (node: AuthorNode): ColorToken => {
    if (node.isOwner) return AFFILIATION_PALETTE[0];
    const org = getNodeAffiliation(node.id);
    if (org) {
      return affiliationColorMap.get(org) ?? DEFAULT_COLOR;
    }
    return DEFAULT_COLOR;
  };

  const hasFeaturedPapers = (authorId: string): boolean =>
    publications.some((pub) =>
      pub.authors.some(
        (a) => normalizeCompactKey(a.name) === normalizeCompactKey(authorId)
      )
    );

  const handleNodeClick = (node: AuthorNode) => {
    // 本人节点不响应点击
    if (node.isOwner) return;

    const nextPinned = pinnedId === node.id ? null : node.id;
    setPinnedId(nextPinned);

    if (!onSelectAuthor) return;

    if (!nextPinned) {
      if (normalizeCompactKey(selectedAuthor) === normalizeCompactKey(node.id)) {
        onSelectAuthor('');
      }
      return;
    }

    // 合作者在下方精选论文里有文章 -> 同步筛选下方列表；否则清空下方筛选避免变空白
    if (hasFeaturedPapers(nextPinned)) {
      onSelectAuthor(nextPinned);
    } else {
      onSelectAuthor('');
    }
  };

  const clearSelection = () => {
    const prevPinned = pinnedId;
    setPinnedId(null);
    if (
      onSelectAuthor &&
      prevPinned &&
      normalizeCompactKey(selectedAuthor) === normalizeCompactKey(prevPinned)
    ) {
      onSelectAuthor('');
    }
  };

  const activeId = hoveredAffiliation ? null : hoveredId || pinnedId;
  const activeAffiliation = activeId ? getNodeAffiliation(activeId) : undefined;
  const pinnedNode = pinnedId ? byId.get(pinnedId) ?? null : null;
  const pinnedHasFeatured = pinnedNode ? hasFeaturedPapers(pinnedNode.id) : false;
  const collaboratorCount = nodes.filter((n) => !n.isOwner).length;

  const visibleEdges = showAllEdges
    ? edges
    : edges.filter((e) => e.source === ownerId || e.target === ownerId);

  const connectedSet = new Set<string>();
  if (activeId) {
    connectedSet.add(activeId);
    visibleEdges.forEach((e) => {
      if (e.source === activeId) connectedSet.add(e.target);
      if (e.target === activeId) connectedSet.add(e.source);
    });
  }

  return (
    <div className="mb-8 bg-white dark:bg-neutral-900 rounded-xl border border-neutral-200 dark:border-neutral-800 shadow-sm overflow-hidden">
      <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-primary">合作者网络</h2>
          <span className="text-xs text-neutral-500 dark:text-neutral-400">
            统计 {mergedPublications.length} 篇论文 · {collaboratorCount} 位合作者
          </span>
        </div>
        <div className="flex items-center gap-2">
          {!collapsed && (
            <button
              type="button"
              onClick={() => setShowAllEdges((prev) => !prev)}
              className="px-2.5 py-1 text-xs rounded-md border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-accent hover:text-accent transition-colors"
            >
              {showAllEdges ? '仅看与我连线' : '显示全部连线'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="px-2.5 py-1 text-xs rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-accent transition-colors"
          >
            {collapsed ? '展开' : '收起'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="p-4">
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              className="w-full h-auto max-h-[340px] select-none"
              role="img"
              aria-label="论文合作者网络图"
            >
              <g>
                {visibleEdges.map((edge) => {
                  const u = byId.get(edge.source);
                  const v = byId.get(edge.target);
                  if (!u || !v) return null;

                  const edgeTouchesHoveredOrg =
                    Boolean(hoveredAffiliation) &&
                    (getNodeAffiliation(edge.source) === hoveredAffiliation ||
                      getNodeAffiliation(edge.target) === hoveredAffiliation);

                  const isHighlighted = hoveredAffiliation
                    ? edgeTouchesHoveredOrg
                    : Boolean(activeId) &&
                      (edge.source === activeId || edge.target === activeId);

                  const dimmed = hoveredAffiliation
                    ? !edgeTouchesHoveredOrg
                    : Boolean(activeId) && !isHighlighted;

                  const involvesOwner = u.isOwner || v.isOwner;

                  return (
                    <line
                      key={`${edge.source}-${edge.target}`}
                      x1={u.x}
                      y1={u.y}
                      x2={v.x}
                      y2={v.y}
                      className={
                        isHighlighted
                          ? 'text-accent'
                          : involvesOwner
                            ? 'text-neutral-400 dark:text-neutral-500'
                            : 'text-neutral-300 dark:text-neutral-700'
                      }
                      stroke="currentColor"
                      strokeWidth={1.2 + Math.min(4.5, edge.weight * 0.75)}
                      strokeOpacity={
                        dimmed ? 0.12 : isHighlighted ? 0.85 : involvesOwner ? 0.55 : 0.35
                      }
                      strokeLinecap="round"
                    />
                  );
                })}
              </g>

              <g>
                {nodes.map((node) => {
                  const nodeOrg = getNodeAffiliation(node.id);
                  const nodeColor = getNodeColor(node);
                  const isInHoveredOrg =
                    Boolean(hoveredAffiliation) && nodeOrg === hoveredAffiliation;
                  const isSelected = pinnedId === node.id;
                  const isActive = activeId === node.id;
                  const showHalo = isInHoveredOrg || isSelected || isActive;
                  const dimmed = hoveredAffiliation
                    ? !isInHoveredOrg
                    : Boolean(activeId) && !connectedSet.has(node.id);

                  return (
                    <g
                      key={node.id}
                      opacity={dimmed ? 0.22 : 1}
                      className={
                        node.isOwner
                          ? 'transition-opacity duration-150'
                          : 'cursor-pointer transition-opacity duration-150'
                      }
                      onMouseEnter={node.isOwner ? undefined : () => setHoveredId(node.id)}
                      onMouseLeave={node.isOwner ? undefined : () => setHoveredId(null)}
                      onClick={node.isOwner ? undefined : () => handleNodeClick(node)}
                    >
                      {node.isOwner ? (
                        <>
                          {/* 本人节点：红色五角星 + 常驻淡淡外光晕，不显示篇数且无悬停/点击详情 */}
                          <polygon
                            points={getStarPoints(node.x, node.y, node.r + 7, (node.r + 7) * 0.43)}
                            className={nodeColor.text}
                            fill="currentColor"
                            fillOpacity={isInHoveredOrg ? 0.28 : 0.14}
                            strokeLinejoin="round"
                          />
                          <polygon
                            points={getStarPoints(node.x, node.y, node.r + 3, (node.r + 3) * 0.43)}
                            className={`${nodeColor.text} stroke-white dark:stroke-neutral-900`}
                            fill="currentColor"
                            strokeWidth={2}
                            strokeLinejoin="round"
                          />
                        </>
                      ) : (
                        <>
                          {showHalo && (
                            <circle
                              cx={node.x}
                              cy={node.y}
                              r={node.r + 5}
                              className={nodeColor.text}
                              fill="currentColor"
                              fillOpacity={0.2}
                            />
                          )}
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={node.r}
                            className={`${nodeColor.text} stroke-white dark:stroke-neutral-900`}
                            fill="currentColor"
                            strokeWidth={2}
                          />
                          {node.r >= 11 && (
                            <text
                              x={node.x}
                              y={node.y + 4}
                              textAnchor="middle"
                              fontSize={11}
                              fontWeight={600}
                              className="fill-white dark:fill-neutral-950 pointer-events-none"
                            >
                              {node.count}
                            </text>
                          )}
                        </>
                      )}
                      <text
                        x={node.x}
                        y={node.y + node.r + (node.isOwner ? 18 : 15)}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={node.isOwner || isActive || isInHoveredOrg ? 600 : 500}
                        className="fill-neutral-700 dark:fill-neutral-300 pointer-events-none"
                      >
                        {node.id}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>

          {legendItems.length > 0 && (
            <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              {legendItems.map((item) => {
                const isHovered = hoveredAffiliation === item.name;
                return (
                  <button
                    key={item.name}
                    type="button"
                    onMouseEnter={() => setHoveredAffiliation(item.name)}
                    onMouseLeave={() => setHoveredAffiliation(null)}
                    className={`inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full transition-colors ${
                      isHovered
                        ? 'bg-neutral-100 dark:bg-neutral-800 text-primary font-medium'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-primary'
                    }`}
                  >
                    {item.hasOwner ? (
                      <svg
                        viewBox="0 0 12 12"
                        className={`w-3 h-3 shrink-0 ${item.color.text}`}
                        aria-hidden="true"
                      >
                        <polygon
                          points="6,0.6 7.6,4.1 11.4,4.6 8.6,7.2 9.3,11 6,9.1 2.7,11 3.4,7.2 0.6,4.6 4.4,4.1"
                          fill="currentColor"
                        />
                      </svg>
                    ) : (
                      <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.color.dot}`} />
                    )}
                    <span>{item.name}</span>
                    {item.count > 1 && (
                      <span className="text-neutral-400 dark:text-neutral-500">
                        ({item.count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <p className="mt-2.5 text-xs text-neutral-500 dark:text-neutral-400 flex flex-wrap justify-between gap-2">
            <span>
              {hoveredAffiliation
                ? `当前查看单位：${hoveredAffiliation}（共 ${
                    legendItems.find((i) => i.name === hoveredAffiliation)?.count ?? 0
                  } 位合作者）`
                : activeId
                  ? `当前查看：${activeId}${activeAffiliation ? `（${activeAffiliation}）` : ''} · 共 ${
                      byId.get(activeId)?.count ?? 0
                    } 篇，点击节点查看全部合著论文`
                  : '提示：点击任意合作者节点可查看合著论文并联动筛选下方列表，悬停单位图例可高亮同单位作者'}
            </span>
            <span>节点大小 = 合作篇数 · 线宽 = 合著次数</span>
          </p>

          {/* 点击合作者节点后，在网络图底部直接展示合著论文的年份与标题列表 */}
          {pinnedNode && (
            <div className="mt-3 pt-3 border-t border-neutral-200 dark:border-neutral-800">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-primary">
                    与 {pinnedNode.id} 的合著论文（{pinnedNode.papers.length} 篇）
                  </span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400">
                    {pinnedHasFeatured ? '已同步筛选下方列表' : '下方精选列表未包含'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="text-xs text-neutral-500 hover:text-accent transition-colors"
                >
                  清除选中
                </button>
              </div>

              <ul className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                {pinnedNode.papers.map((paper) => {
                  const isFeatured = featuredTitleKeys.has(normalizeTitleKey(paper.title));
                  const venue = paper.journal || paper.conference;
                  return (
                    <li
                      key={`${pinnedNode.id}-${paper.id}-${paper.year}`}
                      className="flex items-start gap-2 text-xs leading-relaxed"
                    >
                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 shrink-0 mt-0.5">
                        {paper.year}
                      </span>
                      <div className="min-w-0">
                        <span className="text-neutral-800 dark:text-neutral-200">
                          {paper.title}
                        </span>
                        {venue && (
                          <span className="text-neutral-500 dark:text-neutral-400">
                            {' '}— {venue}
                          </span>
                        )}
                        {isFeatured && (
                          <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-accent/10 text-accent font-medium">
                            已展示
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
