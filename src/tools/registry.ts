import { GROUP_ORDER, type ToolGroup, type ToolMeta } from './types';

/**
 * 自动发现 src/tools/<id>/manifest.ts。
 * _template 与以 _ 开头的目录会被排除。
 */
const discovered = import.meta.glob<{ default: ToolMeta }>(['./*/manifest.ts', '!./_*/manifest.ts'], {
  eager: true,
});

export const tools: ToolMeta[] = Object.values(discovered)
  .map((module) => module.default)
  .filter((meta): meta is ToolMeta => Boolean(meta?.id))
  .sort(compareTools);

function compareTools(a: ToolMeta, b: ToolMeta): number {
  const groupDelta = GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group);
  if (groupDelta !== 0) return groupDelta;
  const orderDelta = (a.order ?? 1000) - (b.order ?? 1000);
  if (orderDelta !== 0) return orderDelta;
  return a.title.localeCompare(b.title, 'zh-Hans-CN');
}

export function findTool(id: string | null | undefined): ToolMeta | undefined {
  if (!id) return undefined;
  return tools.find((tool) => tool.id === id);
}

export function firstTool(): ToolMeta | undefined {
  return tools[0];
}

export interface ToolGroupBucket {
  group: ToolGroup;
  tools: ToolMeta[];
}

/** 按分组聚合，只保留非空分组，用于导航渲染。 */
export function groupedTools(): ToolGroupBucket[] {
  const buckets = new Map<ToolGroup, ToolMeta[]>();
  for (const tool of tools) {
    const list = buckets.get(tool.group) ?? [];
    list.push(tool);
    buckets.set(tool.group, list);
  }
  return GROUP_ORDER.filter((group) => buckets.has(group)).map((group) => ({
    group,
    tools: buckets.get(group) as ToolMeta[],
  }));
}
