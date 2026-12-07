import { View } from "gpui-kit";
import { spaces } from "herdr";
import { PrReview } from "./review.js";
import { Worktree } from "./worktree.js";
import { reviewPr } from "./tabs.js";

function activeTab() {
  const space = spaces().find((s) => s.active);
  return space?.tabs.find((t) => t.active) ?? null;
}

export default class PrChanges extends View {
  init(given, cx) {
    this.worktree = Object.create(Worktree.prototype);
    this.worktree.init(given, cx);
    this.review = Object.create(PrReview.prototype);
    this.review.init({ ...(given ?? {}), panel: true }, cx);
  }

  render(cx) {
    const pr = reviewPr(activeTab()?.name);
    if (pr) {
      this.review.showPr(pr, cx);
      return this.review.render(cx);
    }
    return this.worktree.render(cx);
  }
}
