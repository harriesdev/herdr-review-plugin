const REVIEW_TAB = /^(?:review\s+)?PR[\s#-]*(\d+)$/i;

export function reviewPr(tabName) {
  const match = REVIEW_TAB.exec((tabName ?? "").trim());
  return match ? Number(match[1]) : null;
}
