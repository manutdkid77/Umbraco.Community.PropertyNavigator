// Property Navigator core: data, filtering, jump-to-field and the list UI, shared by every surface that shows the navigator.
// No-build vanilla JS; the bare imports resolve through the backoffice's import map.

import { UmbLitElement } from "@umbraco-cms/backoffice/lit-element";
import { html, css } from "@umbraco-cms/backoffice/external/lit";
import { UMB_DOCUMENT_WORKSPACE_CONTEXT } from "@umbraco-cms/backoffice/document";
import {
  DEFAULT_CONFIG,
  getPropertyNavigatorConfig,
} from "./property-navigator-config.js";

// querySelector that also searches inside nested shadow roots (the backoffice is all shadow DOM).
function deepQuery(selector, root = document) {
  const direct = root.querySelector(selector);
  if (direct) return direct;
  for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) {
      const found = deepQuery(selector, el.shadowRoot);
      if (found) return found;
    }
  }
  return null;
}

// A property description as the editor shows it, in plain text. Descriptions may contain HTML and Markdown, for
// example Clean's "Is Indexable": a sentence, then a collapsed <details> "More information" block with a Markdown
// link. Collapsed <details> blocks are dropped (the editor shows them closed), the rest of the HTML becomes its text
// content (DOMParser runs no scripts and loads nothing), and basic Markdown is reduced to its text.
function plainDescription(text) {
  const toText = (s) => new DOMParser().parseFromString(s, "text/html").body.textContent ?? "";
  const unmark = (s) =>
    s
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // [text](url) and ![alt](url)
      .replace(/`([^`]*)`/g, "$1")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/\*([^*\s][^*]*?)\*/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  const withoutDetails = unmark(toText(text.replace(/<details[\s\S]*?<\/details>/gi, " ")));
  // A description that is only a <details> block keeps its text rather than disappearing.
  return withoutDetails || unmark(toText(text));
}

const RING_PADDING = 10; // px between the field's content and the highlight ring
const RING_INSET = 4; // min px between the ring and the edge of the field's uui-box

// Parent across shadow boundaries (a shadow root's parent is its host).
const parentAcross = (n) => n.parentElement ?? n.getRootNode().host ?? null;

// Parent in the rendered (flattened) tree: a slotted element's parent is its slot, not its light-DOM parent.
const composedParent = (n) => n.assignedSlot ?? parentAcross(n);

// Nearest ancestor that scrolls vertically (following slots, as the fields are slotted into it), or the page.
function scrollParentOf(el) {
  for (let n = composedParent(el); n && n !== document.documentElement; n = composedParent(n)) {
    if (!(n instanceof Element)) continue;
    const { overflowY } = getComputedStyle(n);
    if ((overflowY === "auto" || overflowY === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}

// Centre a field that fits in view; align a taller one (e.g. block previews) to its top, not its middle.
function scrollToField(el) {
  const scroller = scrollParentOf(el);
  const viewHeight =
    scroller === document.scrollingElement ? window.innerHeight : scroller.clientHeight;
  const block = el.getBoundingClientRect().height > viewHeight - RING_PADDING * 2 ? "start" : "center";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block });
}

// Fade a rounded ring in and out around the field we jumped to, padded but clamped inside its box.
function flashProperty(el) {
  el.shadowRoot?.querySelector(".propnav-flash")?.remove();
  const root = el.shadowRoot ?? el;

  const accent =
    getComputedStyle(el).getPropertyValue("--uui-color-focus").trim() ||
    "#3544b1";

  // Content rect = the field minus umb-property-layout's padding (24px top/bottom, none at the sides).
  const host = el.getBoundingClientRect();
  const layout = el.shadowRoot?.querySelector("umb-property-layout");
  const pad = layout ? getComputedStyle(layout) : null;
  const px = (v) => parseFloat(v) || 0;
  let top = host.top + px(pad?.paddingTop) - RING_PADDING;
  let bottom = host.bottom - px(pad?.paddingBottom) + RING_PADDING;
  let left = host.left + px(pad?.paddingLeft) - RING_PADDING;
  let right = host.right - px(pad?.paddingRight) + RING_PADDING;

  // Keep the ring inside the surrounding box so it never pokes out on the first/last field.
  let box = parentAcross(el);
  while (box && box.localName !== "uui-box") box = parentAcross(box);
  if (box) {
    const b = box.getBoundingClientRect();
    top = Math.max(top, b.top + RING_INSET);
    bottom = Math.min(bottom, b.bottom - RING_INSET);
    left = Math.max(left, b.left + RING_INSET);
    right = Math.min(right, b.right - RING_INSET);
  }

  // The ring is positioned relative to the field, so make it a containing block until the animation ends.
  const prevPosition = el.style.position;
  if (getComputedStyle(el).position === "static") el.style.position = "relative";

  // Overlay in the field's shadow root: scrolls with it, takes no layout, can't block clicks.
  const ring = document.createElement("div");
  ring.className = "propnav-flash";
  Object.assign(ring.style, {
    position: "absolute",
    top: `${top - host.top}px`,
    left: `${left - host.left}px`,
    right: `${host.right - right}px`, // inset rather than sized, so the ring grows with the field
    bottom: `${host.bottom - bottom}px`,
    boxSizing: "border-box",
    border: `2px solid ${accent}`,
    borderRadius: "6px",
    pointerEvents: "none",
    zIndex: "1",
  });
  root.appendChild(ring);

  const anim = ring.animate(
    [
      { opacity: 0, transform: "scale(1.015)" },
      { opacity: 1, transform: "scale(1)", offset: 0.15 }, // settle in
      { opacity: 1, transform: "scale(1)", offset: 0.7 }, // hold
      { opacity: 0, transform: "scale(1)" }, // fade out in place
    ],
    { duration: 2200, easing: "ease-out" },
  );
  const cleanup = () => {
    ring.remove();
    el.style.position = prevPosition;
  };
  anim.onfinish = cleanup;
  anim.oncancel = cleanup;
}

export class PropertyNavigatorBase extends UmbLitElement {
  // Reactive state (no-decorator @state()): the node's properties, filter text, its Tabs, the appsettings config,
  // and whether the filter's text field has focus (the Enter-target marker only shows while it does).
  static properties = {
    _properties: { state: true },
    _filter: { state: true },
    _tabs: { state: true },
    _groups: { state: true },
    _config: { state: true },
    _searchFocused: { state: true },
  };

  #workspace; // the document workspace context, once consumed
  #stopAligning = () => {}; // cancels the previous jump's pending re-alignment

  constructor() {
    super();

    this._properties = [];
    this._filter = "";
    this._searchFocused = false;
    this._tabs = [];
    this._groups = new Map();
    // Render with the defaults until the config (fetched once per page) arrives.
    this._config = DEFAULT_CONFIG;
    this._configLoaded = false; // lets surfaces stay inert until they know whether they're enabled
    getPropertyNavigatorConfig(this).then((config) => {
      this._config = config;
      this._configLoaded = true;
    });

    // The callback can fire again (context replaced) or with undefined (context lost).
    this.consumeContext(UMB_DOCUMENT_WORKSPACE_CONTEXT, (context) => {
      this.#workspace = context;
      if (!context) return;

      // Every property on the node's content type (observe() unsubscribes automatically).
      this.observe(
        context.structure.contentTypeProperties,
        (props) => {
          // Descriptions can hold HTML and Markdown, which the editor renders; list and match them as plain text.
          this._properties = (props ?? []).map((p) =>
            p.description ? { ...p, description: plainDescription(p.description) } : p,
          );
        },
        "propNavProperties",
      );

      // The Tabs; each lists the container `ids` merged into it (one per content type/composition that has it).
      this.observe(
        context.structure.contentTypeMergedContainers,
        (containers) => {
          this._tabs = (containers ?? []).filter((c) => c.type === "Tab");
        },
        "propNavContainers",
      );

      // Groups, from every content type and composition: a property inside a group points at the group,
      // and the group's `parent` is the tab it sits on (null for a group that isn't on a tab).
      this.observe(
        context.structure.contentTypes,
        (types) => {
          const groups = new Map();
          for (const type of types ?? []) {
            for (const c of type.containers ?? []) {
              if (c.type === "Group") {
                groups.set(c.id, { parentId: c.parent?.id ?? null, sortOrder: c.sortOrder ?? 0 });
              }
            }
          }
          this._groups = groups;
        },
        "propNavGroups",
      );
    });
  }

  #onSearch = (e) => {
    this._filter = (e.target.value ?? "").toLowerCase();
  };

  // Enter jumps to the top match (the row marked with the Enter hint), like VS Code's command palette.
  // The clear button is slotted into the uui-input, so ignore keys that didn't come from the text field.
  #onSearchKeyDown = (e) => {
    if (e.key !== "Enter" || e.isComposing || !this._filter.trim()) return;
    if (e.composedPath()[0]?.localName !== "input") return;
    const top = this.#filtered()[0];
    if (!top) return;
    e.preventDefault();
    this.#goToProperty(top);
  };

  // Only the text field counts: on the clear button (slotted into the same uui-input) Enter clears, not jumps.
  #onSearchFocusIn = (e) => {
    this._searchFocused = e.composedPath()[0]?.localName === "input";
  };
  #onSearchFocusOut = () => {
    this._searchFocused = false;
  };

  // The clear button is removed once the filter is empty, so hand focus back to the box instead of losing it.
  #clearFilter = async () => {
    this._filter = "";
    await this.updateComplete;
    this.renderRoot.querySelector("uui-input")?.focus();
  };

  // Container id (a tab, or a group on a tab) → its Tab (for sort order, headings and navigation).
  #tabByContainer() {
    const map = new Map();
    for (const tab of this._tabs) {
      for (const tabId of tab.ids ?? []) {
        map.set(tabId, tab);
      }
    }
    for (const [groupId, group] of this._groups) {
      const tab = map.get(group.parentId);
      if (tab) map.set(groupId, tab);
    }
    return map;
  }

  // Where a property sits within its tab: fields directly on the tab first, then by group order.
  #groupOrderOf(property) {
    return this._groups.get(property.container?.id)?.sortOrder ?? -1;
  }

  // Filtered (name, plus alias/description only when shown) then sorted by tab, then by field sortOrder.
  #filtered() {
    const { enableSearch, showAliases, showDescriptions } = this._config;
    const f = enableSearch ? this._filter.trim() : "";
    const has = (text) => (text ?? "").toLowerCase().includes(f);
    const matches = !f
      ? this._properties
      : this._properties.filter(
          (p) =>
            has(p.name) ||
            (showAliases && has(p.alias)) ||
            (showDescriptions && has(p.description)),
        );

    const tabByContainer = this.#tabByContainer();
    // Rank tabs rather than comparing sortOrder directly: tabs can share a sortOrder (e.g. from different
    // compositions), and comparing equal values would interleave their fields. The stable sort keeps tied
    // tabs in the order Umbraco lists them.
    const tabRank = new Map(
      [...this._tabs]
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        .map((tab, i) => [tab, i]),
    );
    const orderOf = (p) =>
      tabRank.get(tabByContainer.get(p.container?.id)) ?? Number.MAX_SAFE_INTEGER;
    return [...matches].sort((a, b) => {
      return (
        orderOf(a) - orderOf(b) ||
        this.#groupOrderOf(a) - this.#groupOrderOf(b) ||
        (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
      );
    });
  }

  // Split the (already tab-ordered) list into consecutive runs per tab for the headings.
  #groups() {
    const tabByContainer = this.#tabByContainer();
    const groups = [];
    let current = null;
    for (const p of this.#filtered()) {
      const label = tabByContainer.get(p.container?.id)?.name ?? "Other";
      if (!current || current.label !== label) {
        current = { label, items: [] };
        groups.push(current);
      }
      current.items.push(p);
    }
    return groups;
  }

  // Route of the sub-tab holding this property, e.g. "/view/content/tab/seo" (plain "/view/content" if no tabs).
  #tabRouteFor(property) {
    const containerId = property?.container?.id;
    const tab = containerId ? this.#tabByContainer().get(containerId) : undefined;
    return tab?.key ? `/view/content/${tab.key}` : "/view/content";
  }

  // Switch to the property's tab, then scroll to and highlight the field.
  #goToProperty(property) {
    this.#stopAligning(); // a new jump replaces any re-alignment still running from the last one
    // Keep the node's base route (".../edit/{id}/{culture}") and swap whatever follows — "/view/…" or a bare
    // "/tab/…" — for the target route; clicking an <a> keeps it an in-app (no reload) navigation.
    const target = this.#tabRouteFor(property);
    const path = window.location.pathname;
    const base = path.match(/^.*?\/edit\/[^/]+\/[^/]+/)?.[0];
    const viewIdx = path.indexOf("/view/");
    const nodeUrl = base ?? (viewIdx === -1 ? path : path.slice(0, viewIdx));

    // ".../tab/x" and ".../view/content/tab/x" show the same tab, but switching between them re-renders it
    // (and resets the scroll), so don't navigate when we're already on the target tab.
    const tabOf = (route) => route.replace(/^\/view\/content(?=\/|$)/, "");
    const onTargetTab = tabOf(path.slice(nodeUrl.length)) === tabOf(target);

    // A re-render replaces the field element, so remember the current one to avoid scrolling to it.
    const selector = `umb-property[data-mark="property:${property.alias}"]`;
    const stale = onTargetTab ? null : deepQuery(selector);

    if (!onTargetTab) {
      const a = document.createElement("a");
      a.href = nodeUrl + target;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    this._onNavigated();

    // Waiting for the field and re-aligning it both end as soon as the user scrolls, clicks or types, or jumps again.
    const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"];
    let timers = [];
    let polling;
    const stop = () => {
      clearTimeout(polling);
      timers.forEach(clearTimeout);
      USER_INPUT.forEach((type) => window.removeEventListener(type, stop, true));
    };
    this.#stopAligning = stop;
    // Attach after this event loop turn so the keypress/click that triggered the jump doesn't count.
    setTimeout(() => USER_INPUT.forEach((type) => window.addEventListener(type, stop, true)));

    // The tab renders its fields after navigating, which can take seconds with block previews, so poll (every 50ms,
    // up to ~5s) for the field.
    let tries = 0;
    const tick = () => {
      const found = deepQuery(selector);
      // Skip the pre-navigation element while it might still be swapped out (~500ms); after that it's the real one.
      const el = found && (found !== stale || tries >= 10) ? found : null;
      if (el) {
        // Editors keep growing as they load, so re-align a few times.
        timers = [250, 600, 1200, 2000, 3000].map((ms) => setTimeout(() => scrollToField(el), ms));
        setTimeout(stop, 3100);
        scrollToField(el);
        // The ring rides along with the field, so on the same tab show it straight away; after a tab switch,
        // wait for the fields to finish laying out.
        if (this._config.highlightField) {
          timers.push(setTimeout(() => flashProperty(el), onTargetTab ? 0 : 350));
        }
        return;
      }
      if (tries++ < 100) {
        polling = setTimeout(tick, 50);
      } else {
        stop();
        console.warn("[PropNav] could not find", selector);
      }
    };
    // Already on the tab: the field is there now. Otherwise give the tab a moment to start rendering.
    if (onTargetTab) tick();
    else polling = setTimeout(tick, 50);
  }

  // Hook for subclasses, called right after a jump starts (the dropdown closes itself).
  _onNavigated() {}

  // Wrap each match of the filter text in <mark> so you can see why a row matched.
  #highlight(text) {
    const value = text ?? "";
    const f = this._filter.trim();
    if (!f) return value;
    const lower = value.toLowerCase();
    const parts = [];
    let i = 0;
    for (let idx = lower.indexOf(f, i); idx !== -1; idx = lower.indexOf(f, i)) {
      if (idx > i) parts.push(value.slice(i, idx));
      parts.push(html`<mark>${value.slice(idx, idx + f.length)}</mark>`);
      i = idx + f.length;
    }
    parts.push(value.slice(i));
    return parts;
  }

  // The filter box. Its placeholder is the SearchPlaceholder setting if set, otherwise it names
  // only what the filter can match with the current config.
  #renderSearch() {
    const { showAliases, showDescriptions, searchPlaceholder } = this._config;
    const fields = ["name", showAliases && "alias", showDescriptions && "description"]
      .filter(Boolean);
    const placeholder =
      typeof searchPlaceholder === "string" && searchPlaceholder.trim()
        ? searchPlaceholder.trim()
        : fields.length === 1
          ? "Filter by name…"
          : `Filter by ${fields.slice(0, -1).join(", ")} or ${fields.at(-1)}…`;
    return html`
      <uui-input
        type="text"
        label="Filter properties"
        autocomplete="off"
        placeholder=${placeholder}
        .value=${this._filter}
        @input=${this.#onSearch}
        @keydown=${this.#onSearchKeyDown}
        @focusin=${this.#onSearchFocusIn}
        @focusout=${this.#onSearchFocusOut}
        style="width: 100%; margin-bottom: var(--uui-size-6);"
      >
        <uui-icon name="search" slot="prepend" class="search-icon"></uui-icon>
        ${this._filter
          ? html`<uui-button
              slot="append"
              compact
              label="Clear filter"
              style="height: 100%;"
              @click=${this.#clearFilter}
            >
              <uui-icon name="remove"></uui-icon>
            </uui-button>`
          : ""}
      </uui-input>
    `;
  }

  // The search box plus the grouped results; subclasses wrap this in their own container.
  renderNavigator() {
    const { enableSearch, showAliases, showDescriptions } = this._config;
    const groups = this.#groups();
    // While typing in the filter, the first row is what Enter jumps to: mark it, and say so to screen readers.
    // Once focus moves into the list, the focus ring is the only marker, so there's never two "current" rows.
    const filtering = enableSearch && this._searchFocused && this._filter.trim() !== "";
    const top = filtering ? groups[0]?.items[0] : undefined;
    const count = groups.reduce((n, g) => n + g.items.length, 0);
    const status = !filtering
      ? ""
      : top
        ? `${count} ${count === 1 ? "match" : "matches"}. Press Enter to go to ${top.name}.`
        : "No matching properties.";
    return html`
      ${enableSearch ? this.#renderSearch() : ""}
      <span class="visually-hidden" role="status">${status}</span>
      ${groups.length === 0
        ? html`<p>No matching properties.</p>`
        : groups.map(
            (g) => html`
              <div class="tab-group">
                <h4 class="tab-heading">${g.label}</h4>
                ${g.items.map(
                  (p) => html`
                    <uui-menu-item
                      class=${p === top ? "top-match" : ""}
                      select-mode="highlight"
                      label=${p.name}
                      @click-label=${() => this.#goToProperty(p)}
                    >
                      <span slot="label" class="prop-label">
                        ${p === top
                          ? html`<kbd class="enter-hint" aria-hidden="true">Enter</kbd>`
                          : ""}
                        <span class="prop-line">
                          <strong>${this.#highlight(p.name)}</strong>
                          ${showAliases
                            ? html`— <code>${this.#highlight(p.alias)}</code>`
                            : ""}
                        </span>
                        ${showDescriptions && p.description
                          ? html`<span class="prop-desc"
                              >${this.#highlight(p.description)}</span
                            >`
                          : ""}
                      </span>
                    </uui-menu-item>
                  `,
                )}
              </div>
            `,
          )}
    `;
  }

  // List styles shared by subclasses (combine via `static styles = [PropertyNavigatorBase.coreStyles, …]`).
  static coreStyles = css`
    .tab-group {
      margin-bottom: var(--uui-size-7);
    }
    .tab-heading {
      margin: 0 0 var(--uui-size-1);
      padding-bottom: var(--uui-size-1);
      border-bottom: 2px solid var(--uui-color-divider);
      font-size: var(--uui-size-4);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--uui-color-text-alt);
    }
    uui-menu-item {
      --uui-menu-item-flat-structure: 1; /* no caret column: the list is flat */
      /* select-mode="highlight" swaps the browser's black focus ring for UUI's own. Keep it always on, because UUI
         otherwise hides it until the Tab key is pressed, so arrow keys wouldn't show it. */
      --uui-show-focus-outline: 1;
    }
    /* uui-menu-item keeps its label on one line; let long names and descriptions wrap instead. */
    .prop-label {
      display: block;
      min-width: 0;
      white-space: normal;
      overflow-wrap: anywhere; /* long URLs in descriptions would otherwise be clipped by the item */
      padding: var(--uui-size-2) 0;
    }
    .prop-desc {
      display: block;
      margin-top: var(--uui-size-1);
      font-size: var(--uui-size-4);
      color: var(--uui-color-text-alt);
    }
    code {
      font-family: monospace;
      color: var(--uui-color-interactive);
    }
    mark {
      background: var(--uui-color-current, #fdf0c8);
      color: inherit;
      border-radius: 2px;
      padding: 0 1px;
    }
    .search-icon {
      padding-left: var(--uui-size-space-3);
      color: var(--uui-color-text-alt);
    }
    /* The row Enter jumps to while filtering. Not --uui-color-current: that's the <mark> colour. */
    uui-menu-item.top-match {
      background: var(--uui-color-surface-emphasis);
      border-radius: var(--uui-border-radius);
    }
    .enter-hint {
      float: right;
      margin-left: var(--uui-size-space-3);
      padding: 0 var(--uui-size-space-2);
      font-family: inherit;
      font-size: var(--uui-size-3);
      line-height: 1.6;
      color: var(--uui-color-text-alt);
      border: 1px solid var(--uui-color-border);
      border-radius: var(--uui-border-radius);
    }
    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      padding: 0;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
      border: 0;
    }
  `;
}
