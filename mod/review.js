import { View, div } from "gpui-kit";
import { v_flex, h_flex, EditorState, Editor, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { exec, readTextFile, appHome, theme, settings, props, checking, nextCommand, run, spaces, window } from "herdr";
import { prFolderName } from "./paths.js";
import { opener } from "./host.js";
import { unifiedRows, rowIndex, layoutItems, clickTarget, commentSpan, wrappedLines, firstChange, changeMarks, allFilesRows, allFilesItems, itemAt } from "./rows.js";

const SEVERITY = {
  critical: ["Critical", "ansi1"],
  major: ["Major", "ansi3"],
  minor: ["Minor", "ansi4"],
  question: ["Question", "ansi5"],
  user: ["Yours", "accent"],
};
const NONE = "#00000000";
const CARD_LINES = 12;
const LINE = 17;
const codeFont = () => (typeof settings().font === "string" && settings().font) || "JetBrains Mono";
const codeSize = () => Math.max(10, (Number(settings().font_size) || 14) - 1);
const rowHeight = (size) => Math.round(size * 1.7);
const charWidth = (size) => size * 0.62;
const newId = () => `u-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const firstLine = (text) => (text ?? "").split("\n").find((l) => l.trim())?.trim() ?? "";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function ago(ms) {
  const minutes = Math.round((Date.now() - ms) / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export class PrReview extends View {
  init(given, cx) {
    this.panel = given?.panel === true;
    this.cache = new Map();
    this.compact = false;
    this.showComments = true;
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    this.draft = EditorState.new({ language: "markdown", value: "", soft_wrap: true, line_numbers: false, folding: false, font_size: 12 });
    this.mode = this.panel ? "review" : "list";
    this.reviews = null;
    this.data = null;
    this.comments = [];
    this.open = null;
    this.rows = [];
    this.items = [];
    this.sizes = [];
    this.cards = new Map();
    this.marked = new Set();
    this.targeted = new Set();
    this.view = "split";
    this.editor = null;
    this.confirm = null;
    this.busy = null;
    this.note = null;
    this.width = 900;
    this.fontSize = codeSize();
    this.row = rowHeight(this.fontSize);
    if (checking()) return;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/mods/pr-review/config.json`);
        this.cfg = text ? JSON.parse(text) : null;
        if (!this.cfg?.helper) throw new Error("mods/pr-review/config.json is missing: run herdr-review/install.sh");
        this.cfg = { ...this.cfg, ...(await this.call(["config"], 30000)).config };
        if (this.panel) return;
        const pr = Number(props()?.pr);
        if (pr) await this.load(pr, cx, { fetch: props()?.fetch !== false });
        else await this.list(cx);
      } catch (error) {
        this.cfgError = String(error?.message ?? error);
        this.note = { level: "error", text: this.cfgError };
      }
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "submit") this.ask("post", cx);
        else if (command === "approve") this.ask("approve", cx);
        else if (command === "view") this.setView(this.view === "split" ? "unified" : "split", cx);
        else if (command === "reload" && this.data) this.reload(cx);
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        await cx.sleep(3000);
        if (await this.syncComments()) cx.notify();
      }
    });
  }

  prFolder(pr) {
    return this.cfg?.workDir && this.cfg?.prFolder ? `${this.cfg.workDir}/${prFolderName(this.cfg.prFolder, pr)}` : "the work folder";
  }

  machine() {
    return this.cfg?.machine || null;
  }

  idle(pr) {
    return this.data?.pr.id === pr && !this.busy && !this.editor && !this.dirty?.has(pr) && !this.savingPrs?.has(pr);
  }

  async syncComments() {
    const pr = this.data?.pr.id;
    const path = this.data?.paths?.state;
    if (!pr || !path || !this.idle(pr)) return false;
    const text = await readTextFile(path, { on: this.machine() }).catch(() => null);
    let comments = null;
    try { comments = text ? JSON.parse(text).comments : null; } catch { comments = null; }
    if (!Array.isArray(comments) || !this.idle(pr) || JSON.stringify(comments) === JSON.stringify(this.comments)) return false;
    this.comments = comments;
    this.rebuild();
    return true;
  }

  openTab() {
    const pr = this.data?.pr.id;
    if (!pr) return;
    const name = `Review PR ${pr}`;
    for (const space of spaces()) {
      const tab = space.tabs.find((t) => t.name === name);
      if (!tab) continue;
      if (!space.active) run("space.select", { id: space.id });
      run("tab.select", { id: tab.id });
      return;
    }
    run("tab.new", { name, mod: "pr-review", props: { pr, fetch: false } });
  }

  async call(args, timeout = 180000) {
    const result = await exec(this.cfg.node || "node", [this.cfg.helper, ...args], { timeout, on: this.machine() });
    let out = null;
    try { out = JSON.parse(result.stdout.trim().split("\n").pop()); } catch { out = null; }
    if (!out) throw new Error((result.stderr || result.stdout || `pr-review exited with ${result.code}`).trim().slice(0, 600));
    if (!out.ok) throw new Error(out.error);
    return out;
  }

  async list(cx) {
    this.mode = "list";
    this.busy = "listing";
    cx.notify();
    try {
      this.reviews = (await this.call(["list"], 30000)).reviews;
    } catch (error) {
      this.note = { level: "error", text: error.message };
    } finally {
      this.busy = null;
    }
  }

  async load(pr, cx, { fetch = true } = {}) {
    this.mode = "review";
    this.busy = "loading";
    this.loadingPr = pr;
    this.data = null;
    this.editor = null;
    this.confirm = null;
    this.note = null;
    cx.notify();
    try {
      const data = await this.call(["load", String(pr), ...(fetch ? [] : ["--no-fetch"])], 300000);
      const withComments = data.files.find((f) => data.comments.some((c) => c.path === f.path));
      const entry = { data, comments: data.comments, open: (withComments ?? data.files[0])?.path ?? null };
      this.cache.set(pr, entry);
      if (this.panel && this.wantPr !== pr) return;
      this.restore(entry);
      if (data.warnings.length) this.note = { level: "warning", text: data.warnings.join(" · ") };
    } catch (error) {
      if (!this.panel || this.wantPr === pr) this.note = { level: "error", text: error.message };
    } finally {
      if (!this.panel || this.wantPr === pr) this.busy = null;
    }
  }

  reload(cx) {
    const pr = this.data?.pr.id ?? this.loadingPr;
    if (!pr || this.busy) return;
    this.cache.delete(pr);
    cx.spawn(async (cx) => { await this.load(pr, cx); cx.notify(); });
  }

  restore(entry) {
    this.data = entry.data;
    this.comments = entry.comments;
    this.open = entry.open;
    if (this.viewPr !== entry.data.pr.id) { this.view = "split"; this.viewPr = entry.data.pr.id; }
    this.loadingPr = entry.data.pr.id;
    this.busy = null;
    this.waiting = null;
    this.rebuild();
    if (this.all()) this.scroll?.scroll_to_item(0, "top");
    else this.scroll?.scroll_to_item(firstChange(this.rows, this.items), "center");
  }

  remember() {
    if (this.data) this.cache.set(this.data.pr.id, { data: this.data, comments: this.comments, open: this.open });
  }

  showPr(pr, cx) {
    if (this.wantPr === pr) return;
    this.remember();
    this.wantPr = pr;
    this.editor = null;
    this.confirm = null;
    this.note = null;
    const cached = this.cache.get(pr);
    if (cached) { this.restore(cached); return; }
    this.data = null;
    this.comments = [];
    this.loadingPr = pr;
    this.busy = "loading";
    this.waiting = null;
    cx.spawn(async (cx) => {
      while (!this.cfg && !this.cfgError) await cx.sleep(50);
      if (this.cfgError || this.wantPr !== pr) return;
      const review = () => this.call(["find", String(pr)], 30000).then((out) => out.review).catch(() => null);
      while (this.wantPr === pr && !(await review())) {
        if (this.waiting !== pr) { this.waiting = pr; this.busy = null; cx.notify(); }
        await cx.sleep(5000);
      }
      if (this.wantPr !== pr) return;
      this.waiting = null;
      await this.load(pr, cx);
      cx.notify();
    });
  }

  showList(cx) {
    this.data = null;
    this.editor = null;
    this.confirm = null;
    this.note = null;
    cx.spawn(async (cx) => { await this.list(cx); cx.notify(); });
    cx.notify();
  }

  file() {
    return this.data?.files.find((f) => f.path === this.open) ?? null;
  }

  stale() {
    return Boolean(this.data?.pr.head && this.data.head !== this.data.pr.head);
  }

  pending() {
    return this.comments.filter((c) => c.approved && !c.posted && !c.stale && c.text.trim());
  }

  cardFor(comment) {
    const cpl = Math.floor((this.cardWidth() - 24) / 6.4);
    const lines = (comment.text || "(empty)").split("\n");
    const shown = [];
    let used = 0;
    for (const line of lines) {
      const n = wrappedLines(line, cpl);
      if (used + n > CARD_LINES) {
        const room = CARD_LINES - used;
        if (room > 0) shown.push(line.slice(0, room * cpl));
        used = CARD_LINES;
        break;
      }
      shown.push(line);
      used += n;
    }
    const clipped = shown.length < lines.length || shown.join("\n").length < (comment.text || "").length;
    const text = clipped ? `${shown.join("\n").trimEnd()} …` : shown.join("\n");
    const height = 44 + (comment.title ? 21 : 0) + Math.max(1, used) * LINE + 8;
    const card = { text, height };
    this.cards.set(comment.id, card);
    return card;
  }

  cardWidth() {
    return Math.max(260, Math.min(860, this.width - (this.shown() === "split" ? 40 : 100)));
  }

  rebuild() {
    this.cards = new Map();
    const sizeOf = (c) => this.cardFor(c).height;
    if (this.all()) {
      this.rows = allFilesRows(this.data?.files ?? [], this.comments);
      this.items = allFilesItems(this.rows, this.comments, sizeOf);
    } else {
      this.rows = unifiedRows(this.file()?.lines ?? []);
      this.items = layoutItems(this.rows, this.comments, this.open, sizeOf);
    }
    this.sizes = this.items.map((it) => (it.kind === "comment" ? it.height : this.row));
    this.contentHeight = this.sizes.reduce((sum, h) => sum + h, 0);
    this.marks = changeMarks(this.rows, this.items, this.sizes);
    this.longest = Math.max(0, ...this.rows.map((r) => (r.text ?? "").length));
    this.gutter = Math.ceil(Math.max(3, String(Math.max(0, ...this.rows.map((r) => r.right ?? r.left ?? 0))).length) * charWidth(this.fontSize)) + 10;
    this.marked = new Set();
    for (const c of this.comments) {
      if (!c.line || !this.inView(c.path)) continue;
      this.mark(this.marked, c.path, c.side, c.line, c.endLine ?? c.line);
    }
    this.targeted = new Set();
    const target = this.editor?.new ?? (this.editor?.id ? this.comments.find((c) => c.id === this.editor.id) : null);
    if (target?.line && this.inView(target.path)) this.mark(this.targeted, target.path, target.side, target.line, target.endLine ?? target.line);
  }

  inView(path) {
    return Boolean(path) && (this.all() || path === this.open);
  }

  mark(set, path, side, from, to) {
    for (let line = from; line <= Math.max(from, to); line++) {
      const i = rowIndex(this.rows, side, line, this.all() ? path : undefined);
      if (i >= 0) set.add(i);
    }
  }

  shown() {
    return this.compact ? "unified" : this.view;
  }

  all() {
    return this.shown() === "split";
  }

  setView(view, cx) {
    this.view = view;
    this.rebuild();
    if (this.all()) this.scrollToFile(this.open);
    else this.scroll.scroll_to_item(firstChange(this.rows, this.items), "center");
    cx.notify();
  }

  scrollToFile(path) {
    const at = this.items.findIndex((it) => it.kind === "row" && this.rows[it.i].kind === "file" && this.rows[it.i].path === path);
    if (at < 0) return;
    const zoom = Number(settings().zoom) || 1;
    const top = this.sizes.slice(0, at).reduce((sum, h) => sum + h, 0);
    const below = top > (this.scroll.offset().y / zoom);
    const height = this.diffHeight ?? 0;
    this.scroll.scroll_to_item(below && height > 0 ? Math.max(at, itemAt(this.sizes, top + height) - 1) : at, "top");
  }

  openFile(path, cx) {
    if (this.all()) {
      this.open = path;
      this.scrollToFile(path);
      cx.notify();
      return;
    }
    if (this.open === path) return;
    this.open = path;
    if (this.editor?.new && this.editor.new.path && this.editor.new.path !== path) this.editor = null;
    this.rebuild();
    this.scroll.scroll_to_item(firstChange(this.rows, this.items), "center");
    cx.notify();
  }

  showComment(id, cx) {
    const comment = this.comments.find((c) => c.id === id);
    if (!comment) return;
    this.focused = id;
    if (comment.path && comment.path !== this.open && this.data?.files.some((f) => f.path === comment.path)) {
      this.open = comment.path;
      if (this.editor?.new && this.editor.new.path !== comment.path) this.editor = null;
    }
    this.rebuild();
    const at = this.items.findIndex((it) => it.key === `c:${id}`);
    if (at < 0) { this.openComment(id, cx); return; }
    this.scroll.scroll_to_item(at, "center");
    cx.notify();
  }

  openComment(id, cx) {
    const comment = this.comments.find((c) => c.id === id);
    if (!comment) return;
    this.focused = id;
    this.confirm = null;
    this.editor = { id };
    this.draft.set_value(comment.text);
    if (comment.path && comment.path !== this.open && this.data?.files.some((f) => f.path === comment.path)) this.open = comment.path;
    this.rebuild();
    const at = this.items.findIndex((it) => it.key === `c:${id}`);
    if (at >= 0) this.scroll.scroll_to_item(at, "center");
    if (!comment.posted) this.draft.focus();
    cx.notify();
  }

  newComment(target, cx) {
    this.confirm = null;
    this.editor = { new: target };
    this.draft.set_value("");
    this.rebuild();
    this.draft.focus();
    cx.notify();
  }

  closeEditor(cx) {
    this.editor = null;
    this.draft.blur();
    this.handle.focus();
    this.rebuild();
    cx.notify();
  }

  saveEditor(cx, approve) {
    const text = this.draft.value().trim();
    if (!this.editor) return;
    if (this.editor.new) {
      if (!text) return;
      const { path, line, side } = this.editor.new;
      this.comments = [...this.comments, { id: newId(), origin: "user", severity: "user", title: "", path, line: line ?? null, endLine: line ?? null, side: side ?? "right", text, original: text, approved: approve !== false, edited: false, posted: null }];
    } else {
      const id = this.editor.id;
      this.comments = this.comments.map((c) => {
        if (c.id !== id || c.posted) return c;
        const next = { ...c, text: text || c.text };
        if (approve !== undefined) next.approved = approve;
        next.edited = c.origin === "agent" && next.text !== c.original;
        return next;
      });
    }
    this.persist(cx);
    this.closeEditor(cx);
  }

  deleteComment(id, cx) {
    this.comments = this.comments.filter((c) => c.id !== id || c.origin !== "user" || c.posted);
    this.persist(cx);
    this.closeEditor(cx);
  }

  toggleApprove(id, cx) {
    this.comments = this.comments.map((c) => (c.id === id && !c.posted ? { ...c, approved: !c.approved } : c));
    this.persist(cx);
    this.rebuild();
    cx.notify();
  }

  persist(cx) {
    if (!this.data) return;
    const pr = this.data.pr.id;
    this.dirty ??= new Set();
    this.savingPrs ??= new Set();
    this.dirty.add(pr);
    if (this.savingPrs.has(pr)) return;
    this.savingPrs.add(pr);
    cx.spawn(async (cx) => {
      try {
        while (this.dirty.has(pr)) {
          this.dirty.delete(pr);
          const current = this.data?.pr.id === pr;
          const source = current ? this.comments : this.cache.get(pr)?.comments;
          if (!source) break;
          const payload = JSON.stringify(source.map(({ id, origin, path, line, endLine, side, text, approved }) => ({ id, origin, path, line, endLine, side, text, approved })));
          const out = await this.call(["save", String(pr), payload], 30000);
          if (this.dirty.has(pr)) continue;
          if (this.data?.pr.id === pr) {
            this.comments = out.comments;
            this.rebuild();
          } else if (this.cache.has(pr)) {
            this.cache.get(pr).comments = out.comments;
          }
        }
      } catch (error) {
        this.note = { level: "error", text: `Couldn't save: ${error.message}` };
      } finally {
        this.savingPrs.delete(pr);
        cx.notify();
      }
    });
  }

  get saving() {
    return (this.savingPrs?.size ?? 0) > 0;
  }

  ask(what, cx) {
    if (!this.data || this.busy) return;
    if (what === "post" && (!this.pending().length || this.stale())) return;
    this.confirm = this.confirm === what ? null : what;
    cx.notify();
  }

  act(cx) {
    const what = this.confirm;
    if (!what || !this.data || this.busy) return;
    this.confirm = null;
    this.busy = what === "post" ? "posting" : "approving";
    this.note = null;
    const pr = this.data.pr.id;
    cx.spawn(async (cx) => {
      try {
        while (this.saving) await cx.sleep(50);
        if (what === "post") {
          const out = await this.call(["post", String(pr)], 600000);
          if (this.data?.pr.id === pr) { this.comments = out.comments; this.rebuild(); }
          else if (this.cache.has(pr)) this.cache.get(pr).comments = out.comments;
          const failed = out.failed.map((f) => `${f.id}: ${f.error}`).join(" · ");
          this.note = out.failed.length
            ? { level: "error", text: `Posted ${out.posted.length}, ${out.failed.length} failed: ${failed}` }
            : { level: "success", text: `Posted ${plural(out.posted.length, "comment")} to PR ${pr}` };
        } else {
          await this.call(["approve", String(pr)], 120000);
          const target = this.data?.pr.id === pr ? this.data : this.cache.get(pr)?.data;
          if (target) target.pr.myVote = 10;
          this.note = { level: "success", text: `Approved PR ${pr}` };
        }
      } catch (error) {
        this.note = { level: "error", text: error.message };
      } finally {
        this.busy = null;
        cx.notify();
      }
    });
    cx.notify();
  }

  openInBrowser() {
    if (this.data?.pr.url) exec(...opener(window()?.platform, this.data.pr.url)).catch(() => {});
  }

  render(cx) {
    const size = codeSize();
    if (size !== this.fontSize) {
      this.fontSize = size;
      this.row = rowHeight(size);
      this.rebuild();
    }
    const t = theme();
    return v_flex().id("pr-review").size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      .on_size_change((s, cx) => {
        const compact = s.width / (Number(settings().zoom) || 1) < 760;
        if (compact !== this.compact) { this.compact = compact; this.rebuild(); cx.notify(); }
      })
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.confirm) { this.confirm = null; cx.stop_propagation(); cx.notify(); }
        else if (e.key === "escape" && this.editor) { this.closeEditor(cx); cx.stop_propagation(); }
        else if (e.key === "enter" && (e.modifiers?.control || e.modifiers?.platform) && this.editor) { this.saveEditor(cx); cx.stop_propagation(); }
      })
      .child(this.mode === "list" ? this.listHeader(t) : this.reviewHeader(t))
      .when(Boolean(this.confirm), (e) => e.child(this.confirmBar(t)))
      .when(Boolean(this.note), (e) => e.child(this.noteBar(t)))
      .child(this.mode === "list" ? this.listBody(t) : this.reviewBody(t));
  }

  button(id, label, { primary = false, enabled = true, color, tip } = {}, action) {
    const t = theme();
    const bg = !enabled ? t.raised : primary ? (color ?? t.solid) : t.raised;
    const fg = !enabled ? t.dim : primary ? (color ? "#ffffff" : t.solid_foreground) : t.foreground;
    return div().id(id).h(26).px(12).flex().items_center().rounded(6).flex_none().bg(bg).text_color(fg).text_size(12).font_medium()
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => { cx.stop_propagation(); action(cx); }))
      .when(Boolean(tip), (e) => e.tooltip(tip))
      .child(label);
  }

  link(id, label, action, color) {
    const t = theme();
    return div().id(id).h(26).px(8).flex().items_center().flex_none().rounded(6).text_size(12).text_color(color ?? t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); action(cx); })
      .child(label);
  }

  chip(label, color) {
    return div().px(5).py(1).rounded(4).flex_none().bg(color + "2e").text_color(color).text_size(10.5).font_medium().child(label);
  }

  bar(t) {
    return h_flex().h(44).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome ?? t.surface);
  }

  listHeader(t) {
    return this.bar(t)
      .child(div().font_semibold().child("PR reviews"))
      .when(Boolean(this.reviews), (e) => e.child(this.chip(`${this.reviews.length}`, t.muted)))
      .child(div().flex_1())
      .child(this.link("reviews-refresh", this.busy === "listing" ? "Refreshing…" : "Refresh", (cx) => cx.spawn(async (cx) => { await this.list(cx); cx.notify(); })));
  }

  listBody(t) {
    if (!this.reviews) {
      return div().p(16).text_color(t.dim).child(this.cfg || checking() ? "Loading reviews…" : "");
    }
    if (!this.reviews.length) return div().p(16).text_color(t.dim).child(`No reviews in ${this.prFolder("*")}/${this.cfg?.review ?? ""} yet`);
    const verdictColor = (v) => (v === "APPROVE" ? t.ansi2 : v === "CHANGES_REQUIRED" ? t.ansi1 : t.ansi3);
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id("reviews").absolute().inset_0().overflow_y_scroll().p(8).gap(2).children(this.reviews.map((r) =>
        h_flex().id(`review-${r.pr}`).px(10).py(8).gap(10).items_center().rounded(8).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => cx.spawn(async (cx) => { await this.load(r.pr, cx); cx.notify(); }))
          .child(div().w(64).flex_none().font_family(codeFont()).text_size(12).text_color(t.muted).child(`PR ${r.pr}`))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().truncate().child(r.title || `PR ${r.pr}`))
            .child(h_flex().gap(8).text_size(11).text_color(t.dim)
              .child(div().child(plural(r.comments, "comment")))
              .when(r.approved > 0, (e) => e.child(div().text_color(t.ansi2).child(`${r.approved} approved`)))
              .when(r.posted > 0, (e) => e.child(div().child(`${r.posted} posted here`)))
              .when(r.postedBefore && !r.posted, (e) => e.child(div().child("posted earlier")))
              .child(div().child(ago(r.modified)))))
          .when(Boolean(r.approvedByMe), (e) => e.child(this.chip("approved", "#ffffff")))
          .when(!r.approvedByMe && Boolean(r.verdict), (e) => e.child(this.chip(r.verdict.replace("_", " ").toLowerCase(), verdictColor(r.verdict)))))))
      .child(Scrollbar.vertical("reviews").absolute().inset_0());
  }

  reviewHeader(t) {
    const pr = this.data?.pr;
    const pending = this.pending().length;
    const approved = pr?.myVote === 10;
    const working = Boolean(this.busy);
    const segment = (id, label, view) => div().id(id).h(22).px(10).flex().items_center().rounded(5).text_size(12).cursor_pointer()
      .when(this.view === view, (e) => e.bg(t.background).text_color(t.foreground).shadow_sm())
      .when(this.view !== view, (e) => e.text_color(t.dim).hover((s) => s.text_color(t.foreground)))
      .on_click((_e, cx) => this.setView(view, cx))
      .child(label);
    const number = div().font_family(codeFont()).text_size(12).text_color(t.muted).flex_none().child(`PR ${pr?.id ?? this.loadingPr ?? ""}`);
    const repo = pr?.repo ? div().px(6).py(1).rounded(4).flex_none().border_1().border_color(t.border).font_family(codeFont()).text_size(11.5).text_color(t.muted).child(pr.repo) : null;
    const title = div().id("pr-title").min_w(0).flex_shrink(1).truncate().font_semibold().cursor_pointer().hover((s) => s.text_color(t.accent))
      .on_click(() => this.openInBrowser()).tooltip(pr ? `${pr.repo}: ${pr.source} → ${pr.target}\nby ${pr.author}\nClick to open in the browser` : "")
      .child(pr?.title ?? this.data?.review.title ?? (this.waiting ? "Waiting for the review…" : "Loading…"));
    const verdict = this.data?.review.verdict ? this.chip(this.data.review.verdict.replace("_", " ").toLowerCase(), t.muted) : null;
    const reload = this.data && !working ? this.link("reload", "↻", (cx) => this.reload(cx)).tooltip("Reload the PR and the review") : null;
    const tab = this.panel && this.data ? this.link("open-tab", "⧉", () => this.openTab()).tooltip("Open this review in its own tab") : null;
    const submit = this.button("submit", this.busy === "posting" ? "Posting…" : `Submit${pending ? ` · ${pending}` : ""}`,
      { primary: true, enabled: pending > 0 && !working && !this.stale(), tip: this.stale() ? "The PR has new commits: reload first" : pending ? `Post ${plural(pending, "approved comment")} to the PR` : "Approve a comment to post it" },
      (cx) => this.ask("post", cx));
    const approve = this.button("approve-pr", this.busy === "approving" ? "Approving…" : approved ? "Approved ✓" : "Approve",
      { primary: true, color: t.ansi2, enabled: !working && !approved, tip: approved ? "You've approved this PR" : "Vote Approve on the PR" },
      (cx) => this.ask("approve", cx));
    if (this.compact) {
      return v_flex().flex_none().px(12).py(6).gap(4).border_b(1).border_color(t.border).bg(t.chrome ?? t.surface)
        .child(h_flex().h(26).gap(8).items_center()
          .when(!this.panel, (e) => e.child(this.link("back", "‹", (cx) => this.showList(cx)).tooltip("All reviews")))
          .child(number)
          .when(Boolean(repo), (e) => e.child(repo))
          .when(Boolean(verdict), (e) => e.child(verdict))
          .child(div().flex_1())
          .when(Boolean(reload), (e) => e.child(reload))
          .when(Boolean(tab), (e) => e.child(tab)))
        .child(h_flex().h(28).gap(8).items_center()
          .child(title)
          .child(div().flex_1())
          .when(Boolean(this.data), (e) => e.child(submit).child(approve)));
    }
    return this.bar(t)
      .when(!this.panel, (e) => e.child(this.link("back", "‹ Reviews", (cx) => this.showList(cx))))
      .child(number)
      .when(Boolean(repo), (e) => e.child(repo))
      .child(title)
      .when(Boolean(verdict), (e) => e.child(verdict))
      .child(div().flex_1())
      .when(Boolean(reload), (e) => e.child(reload))
      .when(Boolean(tab), (e) => e.child(tab))
      .when(Boolean(this.data), (e) => e
        .child(h_flex().p(2).gap(2).rounded(7).bg(t.raised).flex_none().child(segment("view-unified", "Unified", "unified")).child(segment("view-split", "Split", "split")))
        .child(submit)
        .child(approve));
  }

  confirmBar(t) {
    const pr = this.data?.pr;
    const n = this.pending().length;
    const text = this.confirm === "post"
      ? `Post ${plural(n, "approved comment")} to PR ${pr?.id} in ${pr?.repo}? Everyone on the PR will see them.`
      : `Vote Approve on PR ${pr?.id} (${pr?.repo})?`;
    return h_flex().flex_none().px(14).py(8).gap(8).items_center().bg(t.accent + "1f").border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).text_size(12).whitespace_normal().child(text))
      .child(this.button("confirm-yes", this.confirm === "post" ? "Post" : "Approve", { primary: true }, (cx) => this.act(cx)))
      .child(this.link("confirm-no", "Cancel", (cx) => { this.confirm = null; cx.notify(); }));
  }

  noteBar(t) {
    const color = this.note.level === "error" ? t.ansi1 : this.note.level === "warning" ? t.ansi3 : t.ansi2;
    return h_flex().flex_none().px(14).py(6).gap(8).items_start().border_b(1).border_color(t.border).bg(color + "14")
      .child(div().flex_1().min_w(0).text_size(12).text_color(color).whitespace_normal().child(this.note.text))
      .child(this.link("note-close", "×", (cx) => { this.note = null; cx.notify(); }));
  }

  reviewBody(t) {
    if (!this.data) {
      const spinner = div().frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90);
      return v_flex().p(16).gap(6).text_color(t.dim).text_size(12)
        .when(Boolean(this.waiting), (e) => e
          .child(h_flex().gap(8).child(spinner).child(`Waiting for the review of PR ${this.waiting}`))
          .child(div().whitespace_normal().child(`It shows here once the agent writes ${this.prFolder(this.waiting)}/${this.cfg?.review ?? ""}.`)))
        .when(this.busy === "loading" && !this.waiting, (e) => e.child(h_flex().gap(8).child(spinner).child(`Loading PR ${this.loadingPr}: fetching its branches and comments…`)))
        .when(!this.busy && !this.waiting && Boolean(this.loadingPr), (e) => e.child(this.link("retry", "Try again", (cx) => this.reload(cx), t.accent)));
    }
    if (this.compact) {
      return v_flex().flex_1().min_h(0)
        .child(v_flex().flex_none().bg(t.surface).border_b(1).border_color(t.border)
          .child(this.filesSection(t, 104))
          .child(this.commentsHeading(t, true))
          .when(this.showComments, (e) => e.child(this.commentsList(t, Math.min(180, Math.max(40, this.comments.length * 52 + 8)))).child(this.commentsFooter(t))))
        .child(this.diffPane(t));
    }
    return h_flex().flex_1().min_h(0).items_stretch()
      .child(this.sidebar(t))
      .child(this.diffPane(t));
  }

  heading(t, label, extra) {
    return h_flex().px(12).pt(10).pb(4).gap(6).items_center().text_size(11).font_semibold().text_color(t.muted).child(label)
      .when(Boolean(extra), (e) => e.child(div().font_normal().text_color(t.dim).child(extra)));
  }

  commentsHeading(t, foldable) {
    const approvedCount = this.comments.filter((c) => c.approved && !c.posted).length;
    const label = `${this.comments.length} · ${approvedCount} approved`;
    if (!foldable) return this.heading(t, "COMMENTS", label);
    return h_flex().id("comments-fold").px(12).pt(8).pb(4).gap(6).items_center().text_size(11).font_semibold().text_color(t.muted).cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.showComments = !this.showComments; cx.notify(); })
      .child(this.showComments ? "▾ COMMENTS" : "▸ COMMENTS")
      .child(div().font_normal().text_color(t.dim).child(label));
  }

  commentsList(t, height) {
    const inDiff = new Set(this.data.files.map((f) => f.path));
    const list = v_flex().id("comments").absolute().inset_0().overflow_y_scroll().px(6).pb(8).gap(2)
      .when(!this.comments.length, (e) => e.child(div().px(6).py(4).text_size(12).text_color(t.dim).child("The review has no comments. Click a line to write one.")))
      .children(this.comments.map((c) => this.sideComment(c, t, inDiff)));
    return div().relative().min_h(0).when(height === undefined, (e) => e.flex_1()).when(height !== undefined, (e) => e.flex_none().h(height))
      .child(list)
      .child(Scrollbar.vertical("comments").absolute().inset_0());
  }

  commentsFooter(t) {
    return h_flex().flex_none().px(10).py(6).gap(6).border_t(1).border_color(t.border)
      .child(this.link("general-new", "+ General comment", (cx) => this.newComment({ path: null, line: null, side: "right" }, cx), t.accent))
      .child(div().flex_1())
      .when((this.data.existing?.length ?? 0) > 0, (e) => e.child(div().min_w(0).truncate().text_size(11).text_color(t.dim).tooltip(`${plural(this.data.existing.length, "earlier comment")} of yours on the PR`).child(`${plural(this.data.existing.length, "earlier comment")} of yours`)));
  }

  sidebar(t) {
    return v_flex().w(320).flex_none().min_h(0).border_r(1).border_color(t.border).bg(t.surface)
      .child(this.filesSection(t, 240))
      .child(div().mx(12).mt(6).border_t(1).border_color(t.border))
      .child(this.commentsHeading(t, false))
      .child(this.commentsList(t))
      .child(this.commentsFooter(t));
  }

  filesSection(t, maxHeight) {
    const counts = {};
    for (const c of this.comments) if (c.path) counts[c.path] = (counts[c.path] ?? 0) + 1;
    const files = this.data.files;
    const statusColor = (s) => (s === "A" ? t.ansi2 : s === "D" ? t.ansi1 : s === "R" ? t.ansi4 : t.ansi3);
    return v_flex().flex_none()
      .child(this.heading(t, "FILES", `${files.length}`))
      .child(div().flex_none().h(Math.min(maxHeight, Math.max(32, files.length * 26 + 8))).relative()
        .child(v_flex().id("files").absolute().inset_0().overflow_y_scroll().px(6).children(files.map((f) => {
          const parts = f.path.split("/");
          const name = parts.pop();
          return h_flex().id(`file-${f.path}`).h(26).flex_none().px(6).gap(6).items_center().rounded(6).cursor_pointer()
            .when(this.open === f.path, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.openFile(f.path, cx))
            .tooltip(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path)
            .child(div().w(12).flex_none().text_size(11).text_color(statusColor(f.status)).child(f.status))
            .child(h_flex().flex_1().min_w(0).text_size(12).child(div().text_color(t.dim).truncate().child(parts.length ? `${parts.join("/")}/` : "")).child(div().flex_none().max_w(200).truncate().child(name)))
            .when(Boolean(counts[f.path]), (e) => e.child(div().px(5).rounded(4).bg(t.accent + "33").text_size(10).child(String(counts[f.path]))))
            .when(f.add > 0, (e) => e.child(div().text_size(10.5).text_color(t.ansi2).child(`+${f.add}`)))
            .when(f.del > 0, (e) => e.child(div().text_size(10.5).text_color(t.ansi1).child(`−${f.del}`)));
        })))
        .child(Scrollbar.vertical("files").absolute().inset_0()));
  }

  sideComment(c, t, inDiff) {
    const [label, key] = SEVERITY[c.severity] ?? SEVERITY.user;
    const color = t[key] ?? t.accent;
    const selected = this.editor?.id === c.id || this.focused === c.id;
    const where = c.path ? `${c.path.split("/").pop()} · ${commentSpan(c)}${!inDiff.has(c.path) ? " · not in the diff" : ""}` : "general";
    const box = c.posted
      ? div().size(18).flex_none().flex().items_center().justify_center().rounded(4).bg(t.raised).text_size(10).text_color(t.dim).tooltip(`Posted as thread ${c.posted.threadId}`).child("↗")
      : div().id(`approve-${c.id}`).size(18).flex_none().flex().items_center().justify_center().rounded(4).border_1().cursor_pointer()
        .border_color(c.approved ? t.ansi2 : t.input ?? t.border).bg(c.approved ? t.ansi2 : NONE).text_color("#ffffff").text_size(12).font_bold()
        .hover((s) => s.border_color(t.ansi2))
        .tooltip(c.approved ? "Approved: will be posted on Submit. Click to unapprove" : "Approve this comment for posting")
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleApprove(c.id, cx); })
        .child(c.approved ? "✓" : "");
    return h_flex().id(`side-${c.id}`).px(6).py(6).gap(8).items_start().rounded(6).cursor_pointer().flex_none()
      .when(selected, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.showComment(c.id, cx))
      .child(box)
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().text_size(11)
          .child(this.chip(label, color))
          .child(div().min_w(0).truncate().text_color(t.dim).child(where))
          .when(c.edited, (e) => e.child(div().flex_none().text_color(t.dim).child("edited")))
          .when(Boolean(this.earlier(c)), (e) => e.child(div().flex_none().text_color(t.ansi3).tooltip(`Your thread ${this.earlier(c).id} is on this line: ${firstLine(this.earlier(c).content)}`).child("on PR?"))))
        .child(div().text_size(12).truncate().text_color(c.posted ? t.dim : t.foreground).child(c.title || firstLine(c.text) || "(empty)")));
  }

  diffPane(t) {
    const all = this.all();
    const file = all ? null : this.file();
    const files = this.data?.files ?? [];
    const title = all ? `All ${plural(files.length, "file")} · changes with 3 lines around them` : file ? (file.oldPath ? `${file.oldPath} → ${file.path}` : file.path) : "No file";
    const size = this.fontSize;
    const unified = this.shown() === "unified";
    const minWidth = unified ? Math.max(300, this.longest * charWidth(size) + this.gutter * 2 + 40) : 0;
    const list = v_virtual_list("diff", this.items.length, this.sizes.length ? this.sizes : this.row, (i) => this.items[i].key,
      (range) => this.items.slice(range.start, range.end).map((it) => (it.kind === "comment" ? this.card(it, t) : this.rowElement(this.rows[it.i], it.i, t))))
      .size_full().track_scroll(this.scroll)
      .on_item_click((key, cx) => {
        if (key.startsWith("c:")) { this.openComment(key.slice(2), cx); return; }
        const row = this.rows[Number(key.slice(2))];
        const target = clickTarget(row, this.shown());
        const path = row?.path ?? this.open;
        if (target && path) this.newComment({ path, ...target }, cx);
      });
    return v_flex().flex_1().min_w(0).min_h(0).relative()
      .on_size_change((s, cx) => {
        const zoom = Number(settings().zoom) || 1;
        const width = s.width / zoom;
        const height = s.height / zoom - 32;
        if (Math.abs(height - (this.diffHeight ?? 0)) > 4) { this.diffHeight = height; cx.notify(); }
        if (Math.abs(width - this.width) > 4) { this.width = width; this.rebuild(); cx.notify(); }
      })
      .child(h_flex().h(32).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .child(div().min_w(0).truncate().when(!all, (e) => e.font_family(codeFont())).child(title))
        .child(div().flex_1())
        .when(Boolean(file?.truncated), (e) => e.child(div().text_size(11).text_color(t.ansi3).child("diff cut short")))
        .when(Boolean(file) || (all && files.length > 0), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(all ? "Unified shows one whole file · click a line to comment" : "Click a line to comment"))))
      .child(div().flex_1().min_h(0).relative().font_family(codeFont()).text_size(size)
        .when(Boolean(file?.binary), (e) => e.child(div().p(16).text_color(t.dim).child("Binary file")))
        .when(!file?.binary, (e) => e
          .child(unified
            ? div().id("diff-x").size_full().overflow_x_scrollbar().child(div().w_full().min_w(minWidth).h_full().child(list))
            : div().size_full().child(list))
          .when(this.contentHeight > (this.diffHeight ?? Infinity) && this.marks.length > 0, (e) => e.child(this.markStrip(t)))
          .child(Scrollbar.vertical("diff").viewport_from_layout().absolute().inset_0()))
        .when(Boolean(this.editor), (e) => e.child(this.editorCard(t))));
  }

  rowElement(row, i, t) {
    const h = this.row;
    if (row.kind === "file") {
      const f = row.file;
      return h_flex().w_full().h(h).flex_none().items_center().gap(8).px(12).bg(t.raised).border_t(1).border_color(t.border)
        .font_family(settings().ui_font ?? "Geist").text_size(12)
        .child(div().flex_none().text_color(f.status === "A" ? t.ansi2 : f.status === "D" ? t.ansi1 : f.status === "R" ? t.ansi4 : t.ansi3).child(f.status))
        .child(div().min_w(0).truncate().font_semibold().child(f.oldPath ? `${f.oldPath} → ${f.path}` : f.path))
        .when(f.add > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${f.add}`)))
        .when(f.del > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${f.del}`)))
        .when(Boolean(f.truncated), (e) => e.child(div().flex_none().text_size(11).text_color(t.ansi3).child("diff cut short")));
    }
    if (row.kind === "gap" || row.kind === "note") {
      return h_flex().w_full().h(h).flex_none().items_center().px(12).bg(t.raised + "55").text_color(t.dim)
        .child(row.kind === "gap" ? `⋯ ${plural(row.count, "unchanged line")}` : row.text);
    }
    if (row.kind === "@") {
      return h_flex().w_full().h(h).flex_none().items_center().px(12).bg(t.raised).text_color(t.dim).child(div().truncate().child(row.text));
    }
    const targeted = this.targeted.has(i);
    const edge = targeted ? t.accent : this.marked.has(i) ? t.accent + "77" : NONE;
    const number = (n) => div().w(this.gutter).flex_none().text_right().pr(8).text_color(targeted ? t.foreground : t.dim).child(n ? String(n) : "");
    if (this.shown() === "split") {
      const half = (n, text, kind) => {
        if (text === null || text === undefined) return div().flex_1().min_w(0).h_full().bg(t.raised + "55");
        const tint = kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : null;
        return h_flex().flex_1().min_w(0).h_full().items_center()
          .when(Boolean(tint), (e) => e.bg(tint + (targeted ? "44" : "1e")))
          .when(!tint && targeted, (e) => e.bg(t.selected))
          .child(number(n))
          .child(div().w(14).flex_none().text_color(tint ?? NONE).child(kind === "+" ? "+" : kind === "-" ? "−" : ""))
          .child(div().flex_1().min_w(0).truncate().child(text));
      };
      return h_flex().w_full().h(h).flex_none().border_l(2).border_color(edge)
        .child(half(row.left, row.leftText, row.leftKind))
        .child(div().w(1).h_full().flex_none().bg(t.border))
        .child(half(row.right, row.rightText, row.rightKind));
    }
    const tint = row.kind === "+" ? t.ansi2 : row.kind === "-" ? t.ansi1 : null;
    return h_flex().w_full().h(h).flex_none().items_center().border_l(2).border_color(edge)
      .when(Boolean(tint), (e) => e.bg(tint + (targeted ? "44" : "1e")))
      .when(!tint && targeted, (e) => e.bg(t.selected))
      .child(number(row.left))
      .child(number(row.right))
      .child(div().w(16).flex_none().text_center().text_color(tint ?? NONE).child(row.kind === "+" ? "+" : row.kind === "-" ? "−" : ""))
      .child(div().flex_1().whitespace_nowrap().child(row.text));
  }

  markStrip(t) {
    const color = { add: t.ansi2, del: t.ansi1, change: t.ansi3, comment: t.accent };
    return div().absolute().top(0).bottom(0).right(0).w(10)
      .children(this.marks.map((m) => div().absolute().right(2).w(6).rounded(1).min_h(3)
        .top(`${(m.top * 100).toFixed(3)}%`).h(`${(m.height * 100).toFixed(3)}%`)
        .bg(color[m.kind])));
  }

  card(it, t) {
    const c = it.comment;
    const [label, key] = SEVERITY[c.severity] ?? SEVERITY.user;
    const color = t[key] ?? t.accent;
    const editing = this.editor?.id === c.id;
    const shown = this.cards.get(c.id) ?? this.cardFor(c);
    const status = c.posted ? `Posted · thread ${c.posted.threadId}` : c.approved ? "✓ Approved" : "Not approved";
    const border = editing || this.focused === c.id ? t.accent : c.posted ? t.border : c.approved ? t.ansi2 : color + "99";
    return div().w_full().h(it.height).flex_none().pl(this.shown() === "split" ? 16 : this.gutter * 2 + 20).pr(12).py(4).font_family(settings().ui_font ?? "Geist")
      .child(v_flex().w(this.cardWidth()).h_full().overflow_hidden().rounded(8).border_1().border_color(border).bg(t.surface).px(10).py(6).gap(4).cursor_pointer()
        .child(h_flex().h(18).flex_none().gap(6).items_center().text_size(11)
          .child(this.chip(label, color))
          .child(div().min_w(0).truncate().text_color(t.dim).child(`${commentSpan(c)}${it.outside ? " · outside the diff" : ""}${c.edited ? " · edited" : ""}`))
          .child(div().flex_1())
          .when(Boolean(this.earlier(c)), (e) => e.child(div().flex_none().text_color(t.ansi3).child("you commented on this line already ·")))
          .child(div().flex_none().text_color(c.posted ? t.dim : c.approved ? t.ansi2 : t.muted).child(status)))
        .when(Boolean(c.title), (e) => e.child(div().h(17).flex_none().text_size(12).font_semibold().truncate().child(c.title)))
        .child(div().flex_none().text_size(12).line_height(`${LINE}px`).whitespace_normal().text_color(c.posted ? t.muted : t.foreground).child(shown.text)));
  }

  earlier(c) {
    if (c.posted || !c.path) return null;
    return (this.data?.existing ?? []).find((e) => e.path === c.path && e.line === c.line) ?? null;
  }

  editorCard(t) {
    const comment = this.editor.id ? this.comments.find((c) => c.id === this.editor.id) : null;
    const target = this.editor.new ?? comment;
    if (!target) return div();
    const [label, key] = SEVERITY[comment?.severity ?? "user"] ?? SEVERITY.user;
    const color = t[key] ?? t.accent;
    const posted = Boolean(comment?.posted);
    const stop = (e, cx) => cx.stop_propagation();
    const where = target.path ? `${target.path}${target.line ? ` · ${commentSpan(target)}` : ""}` : "General comment on the PR";
    return v_flex().id("editor").absolute().top(10).right(16).w(Math.min(520, Math.max(320, this.width - 40))).max_h_full().gap(8).p(12)
      .rounded(10).border_1().border_color(t.border).bg(t.popover ?? t.surface).shadow_lg().font_family(settings().ui_font ?? "Geist").text_size(12)
      .on_mouse_down("left", stop).on_mouse_up("left", stop).on_click(stop)
      .child(h_flex().gap(6).items_center()
        .child(this.chip(this.editor.new ? "New comment" : label, color))
        .when(Boolean(comment?.edited), (e) => e.child(div().text_size(11).text_color(t.dim).child("edited")))
        .child(div().flex_1())
        .child(this.link("editor-close", "×", (cx) => this.closeEditor(cx))))
      .child(div().text_size(11).text_color(t.dim).whitespace_normal().child(where))
      .when(Boolean(comment?.title), (e) => e.child(div().font_semibold().whitespace_normal().child(comment.title)))
      .when(Boolean(comment) && comment.origin === "agent" && !comment.drafted, (e) => e.child(div().text_size(11).text_color(t.ansi3).whitespace_normal().child("The review didn't draft a comment for this finding, so this is the finding itself. Rewrite it before you approve it.")))
      .child(posted
        ? div().id("posted-text").max_h(320).overflow_y_scroll().p(8).rounded(6).bg(t.background).whitespace_normal().text_color(t.muted).child(comment.text)
        : div().h(220).rounded(6).border_1().border_color(t.input ?? t.border).bg(t.background).overflow_hidden().child(Editor.new(this.draft).size_full()))
      .child(h_flex().gap(6).items_center().flex_wrap()
        .when(posted, (e) => e.child(div().text_color(t.dim).child(`Posted as thread ${comment.posted.threadId}`)))
        .when(Boolean(this.editor.new), (e) => e
          .child(this.button("editor-add", "Add and approve", { primary: true, tip: "Ctrl+Enter" }, (cx) => this.saveEditor(cx, true)))
          .child(this.button("editor-add-only", "Add", {}, (cx) => this.saveEditor(cx, false))))
        .when(!posted && Boolean(comment), (e) => e
          .child(comment.approved
            ? this.button("editor-unapprove", "Unapprove", {}, (cx) => this.saveEditor(cx, false))
            : this.button("editor-approve", "Approve", { primary: true, color: t.ansi2, tip: "Save and approve for posting" }, (cx) => this.saveEditor(cx, true)))
          .child(this.button("editor-save", "Save", {}, (cx) => this.saveEditor(cx)))
          .when(comment.origin === "agent" && comment.edited, (e) => e.child(this.link("editor-reset", "Reset", (cx) => { this.draft.set_value(comment.original); cx.notify(); })))
          .when(comment.origin === "user", (e) => e.child(this.link("editor-delete", "Delete", (cx) => this.deleteComment(comment.id, cx), t.ansi1))))
        .child(div().flex_1())
        .child(this.link("editor-cancel", "Cancel", (cx) => this.closeEditor(cx))));
  }
}
