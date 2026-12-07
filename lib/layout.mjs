function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function usePanel(layout, { mod = "pr-changes", title } = {}) {
  const block = findNode(layout, "changes");
  if (!block || block.type !== "block" || !block.content?.mod) {
    throw new Error("The layout has no block with id \"changes\" showing a mod");
  }
  const next = structuredClone(layout);
  const target = findNode(next, "changes");
  target.content = { ...target.content, mod };
  if (title) next.title = title;
  return next;
}
