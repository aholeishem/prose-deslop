import type { Boundaries, DomNode } from '../../extension/src/extract.js';

/** A minimal fake DOM: just what extract() reads. */
export interface FakeNode extends DomNode {
  childNodes: FakeNode[];
  attrs?: Record<string, string>;
}

export function t(data: string): FakeNode {
  return { nodeType: 3, nodeName: '#text', nodeValue: data, childNodes: [] };
}

type Child = FakeNode | string;

export function h(tag: string, attrs: Record<string, string> | Child | null = null, ...children: Child[]): FakeNode {
  let realAttrs: Record<string, string> = {};
  if (attrs && (typeof attrs === 'string' || 'nodeType' in attrs)) children.unshift(attrs as Child);
  else if (attrs) realAttrs = attrs as Record<string, string>;
  return {
    nodeType: 1,
    nodeName: tag.toUpperCase(),
    nodeValue: null,
    attrs: realAttrs,
    childNodes: children.map((c) => (typeof c === 'string' ? t(c) : c)),
    getAttribute(name: string) {
      return realAttrs[name] ?? null;
    },
  };
}

/** Text nodes in document order. */
export function textNodes(root: FakeNode): FakeNode[] {
  if (root.nodeType === 3) return [root];
  return root.childNodes.flatMap(textNodes);
}

/** The DOM text between two boundaries (what a Range would contain). */
export function rangeText(root: FakeNode, b: Boundaries): string {
  const nodes = textNodes(root);
  const from = nodes.indexOf(b.start.node as FakeNode);
  const to = nodes.indexOf(b.end.node as FakeNode);
  if (from < 0 || to < 0) throw new Error('boundary outside root');
  if (from === to) return (nodes[from]!.nodeValue ?? '').slice(b.start.offset, b.end.offset);
  let out = (nodes[from]!.nodeValue ?? '').slice(b.start.offset);
  for (let i = from + 1; i < to; i++) out += nodes[i]!.nodeValue ?? '';
  return out + (nodes[to]!.nodeValue ?? '').slice(0, b.end.offset);
}
