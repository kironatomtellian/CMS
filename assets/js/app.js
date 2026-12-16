/**
 * Kiron CMS — single-file client app.
 *
 * Reads { key, schema, data, mtime } from #editor-data, renders a form, and
 * lets you save it back. Schema shape is documented in inc/schemas.php.
 */
(function () {
  "use strict";

  const base = (window.CMS && window.CMS.base) || "";

  // --- DOM helpers ---------------------------------------------------------

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "html") node.innerHTML = v;
        else if (k === "text") node.textContent = v;
        else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
        else if (k.startsWith("data-") || k === "for" || k === "type" || k === "name") node.setAttribute(k, v);
        else node[k] = v;
      }
    }
    if (children) {
      (Array.isArray(children) ? children : [children]).forEach((c) => {
        if (c == null) return;
        node.append(c.nodeType ? c : document.createTextNode(String(c)));
      });
    }
    return node;
  }

  function api(path, opts) {
    return fetch(base + path, opts).then(async (r) => {
      let body = null;
      try { body = await r.json(); } catch (e) {}
      if (!r.ok || (body && body.ok === false)) {
        const err = new Error((body && body.error) || r.statusText || "Request failed");
        err.body = body;
        err.status = r.status;
        throw err;
      }
      return body || {};
    });
  }

  // --- Toast ---------------------------------------------------------------

  const toastEl = document.getElementById("toast");
  let toastTimer = null;

  function toast(msg, kind) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = "toast toast--show" + (kind ? " toast--" + kind : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.className = "toast";
    }, 3200);
  }

  // --- Path helpers --------------------------------------------------------

  // Fields the form does not show (an image's size, a concert's notes) are
  // carried over untouched, so saving never drops data the site still reads.
  function keep(orig) {
    return orig && typeof orig === "object" && !Array.isArray(orig) ? Object.assign({}, orig) : {};
  }

  function getAt(obj, path) {
    let cur = obj;
    for (const seg of path) {
      if (cur == null) return undefined;
      cur = cur[seg];
    }
    return cur;
  }

  // --- Form rendering ------------------------------------------------------

  // Each rendered field stores a "read()" function on its DOM node. The
  // top-level submit walks the tree and calls them to produce the JSON.

  function renderField(field, value, onDirty) {
    if (field.type === "object") return renderObject(field, value, onDirty);
    if (field.type === "list") return renderList(field, value, onDirty);
    if (field.type === "image") return renderImage(field, value, onDirty);
    if (field.type === "select") return renderSelect(field, value, onDirty);
    if (field.type === "textarea") return renderTextarea(field, value, onDirty);
    if (field.type === "date") return renderText(field, value, onDirty, { inputType: "date" });
    return renderText(field, value, onDirty, {});
  }

  function renderText(field, value, onDirty, opts) {
    const input = el("input", {
      class: "field__input",
      type: opts.inputType || "text",
      value: value == null ? "" : String(value),
      placeholder: field.placeholder || "",
      oninput: onDirty,
    });
    return wrapField(field, input, () => coerce(field, input.value));
  }

  function renderTextarea(field, value, onDirty) {
    const ta = el("textarea", {
      class: "field__textarea",
      rows: field.rows || 4,
      placeholder: field.placeholder || "",
      oninput: onDirty,
    });
    ta.value = value == null ? "" : String(value);
    if (field.counter === "words") {
      const count = el("span", { class: "field__count" });
      const update = () => {
        const n = ta.value.trim() ? ta.value.trim().split(/\s+/).length : 0;
        count.textContent = n + " words";
      };
      ta.addEventListener("input", update);
      update();
      const node = wrapField(field, ta, () => coerce(field, ta.value));
      node.append(count);
      return node;
    }
    return wrapField(field, ta, () => coerce(field, ta.value));
  }

  function renderSelect(field, value, onDirty) {
    const sel = el("select", { class: "field__select", onchange: onDirty });
    const opts = (field.options || []).slice();
    // A value the list doesn't know yet stays selectable instead of being replaced.
    if (value != null && value !== "" && !opts.some(([v]) => String(v) === String(value))) opts.push([value, String(value)]);
    opts.forEach(([v, label]) => {
      const o = el("option", { value: v, text: label });
      if (String(value ?? "") === String(v)) o.selected = true;
      sel.append(o);
    });
    return wrapField(field, sel, () => coerce(field, sel.value));
  }

  function renderImage(field, value, onDirty) {
    const pathInput = el("input", {
      class: "field__input image__input",
      type: "text",
      value: value == null ? "" : String(value),
      placeholder: "/img/...",
      oninput: () => { updatePreview(); onDirty(); },
    });
    const preview = el("div", { class: "image__preview" }, "no image");
    const file = el("input", { type: "file", accept: "image/*" });
    const progress = el("span", { class: "image__progress" });
    const uploadBtn = el("button", {
      class: "btn btn--small",
      type: "button",
      onclick: () => file.click(),
    }, "Upload…");
    const clearBtn = el("button", {
      class: "btn btn--small btn--ghost",
      type: "button",
      onclick: () => { pathInput.value = ""; updatePreview(); onDirty(); },
    }, "Clear");

    file.addEventListener("change", async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      const form = new FormData();
      form.append("file", f);
      progress.textContent = "Uploading " + f.name + "…";
      try {
        const r = await api("/api/upload", { method: "POST", body: form });
        pathInput.value = r.path;
        updatePreview();
        onDirty();
        progress.textContent = "Uploaded.";
        toast("Image uploaded.", "ok");
        setTimeout(() => { progress.textContent = ""; }, 2400);
      } catch (e) {
        progress.textContent = "";
        toast("Upload failed: " + e.message, "err");
      } finally {
        file.value = "";
      }
    });

    function updatePreview() {
      const p = pathInput.value.trim();
      if (!p) {
        preview.style.backgroundImage = "";
        preview.textContent = "no image";
      } else {
        preview.textContent = "";
        preview.style.backgroundImage = "url(" + JSON.stringify(p).slice(1, -1) + ")";
      }
    }
    updatePreview();

    const body = el("div", { class: "image__body" }, [
      pathInput,
      el("div", { class: "image__row" }, [uploadBtn, clearBtn, progress, file]),
    ]);
    // hide native file input
    file.style.display = "none";

    const wrap = el("div", { class: "image" }, [preview, body]);
    return wrapField(field, wrap, () => coerce(field, pathInput.value));
  }

  function wrapField(field, control, read) {
    const labelText = field.label || field.key || "";
    const cls = "field" + (field.optional ? " field--optional" : "");
    const lbl = el("label", { class: cls }, [
      el("span", { class: "field__label", text: labelText }),
      control,
      field.help ? el("span", { class: "field__help", text: field.help }) : null,
    ]);
    lbl._read = read;
    return lbl;
  }

  function renderObject(field, value, onDirty) {
    const obj = (value && typeof value === "object" && !Array.isArray(value)) ? value : {};
    const inner = el("div");
    const reads = [];
    (field.fields || []).forEach((sub) => {
      const sv = obj[sub.key];
      const node = renderField(sub, sv, onDirty);
      reads.push({ key: sub.key, node });
      inner.append(node);
    });
    const group = el("div", { class: "group" }, [
      field.label ? el("h3", { class: "group__title", text: field.label }) : null,
      inner,
    ]);
    group._child = (k) => reads.find((r) => r.key === k)?.node;
    group._read = () => {
      const out = keep(obj);
      reads.forEach(({ key, node }) => {
        const v = node._read();
        if (v === undefined) return;
        out[key] = v;
      });
      return out;
    };
    return group;
  }

  function renderList(field, value, onDirty) {
    const items = Array.isArray(value) ? value.slice() : [];
    const itemSpec = field.item || {};

    // root container
    const listBox = el("div", { class: "list" });
    const empty = el("div", { class: "list--empty", text: "Nothing yet — click Add below." });

    const itemNodes = []; // { node, read, kind? }

    function refreshLabels() {
      itemNodes.forEach(({ node, summary }, i) => {
        const head = node.querySelector(":scope > .list__item-head strong");
        if (head) head.textContent = (field.item_label || "Item") + " " + (i + 1);
        if (summary) summary();
      });
      if (itemNodes.length === 0 && listBox.contains(empty) === false) {
        listBox.prepend(empty);
      } else if (itemNodes.length > 0 && listBox.contains(empty)) {
        empty.remove();
      }
    }

    function addItem(initialValue, initialKind) {
      const entry = buildListItem(field, itemSpec, initialValue, initialKind, onDirty, {
        remove() {
          const idx = itemNodes.indexOf(entry);
          if (idx > -1) {
            itemNodes.splice(idx, 1);
            entry.node.remove();
            refreshLabels();
            onDirty();
          }
        },
        sortable: !field.fixedOrder,
        reordered() {
          itemNodes.sort((a, b) => (a.node.compareDocumentPosition(b.node) & 4 ? -1 : 1));
          refreshLabels();
          if (field.onReorder) field.onReorder();
          onDirty();
        },
      });
      itemNodes.push(entry);
      // Long lists start folded, so a season reads as a list of dates.
      if (items.length > 6 && initialValue !== undefined) entry.node.classList.add("list__item--folded");
      // Only this list's own add bar: a nested list inside an item has one too.
      if (addRow && addRow.parentNode === listBox) listBox.insertBefore(entry.node, addRow);
      else listBox.append(entry.node);
      refreshLabels();
    }

    // Add bar
    let addRow;
    if (itemSpec.one_of) {
      const buttons = Object.entries(itemSpec.one_of).map(([kind, def]) =>
        el("button", {
          class: "btn btn--small",
          type: "button",
          onclick: () => { addItem(undefined, kind); onDirty(); },
        }, "+ " + (def.label || kind))
      );
      addRow = el("div", { class: "list__add" }, buttons);
    } else {
      addRow = el("div", { class: "list__add" }, [
        el("button", {
          class: "btn btn--small",
          type: "button",
          onclick: () => { addItem(undefined); onDirty(); },
        }, "+ Add " + (field.item_label || "item").toLowerCase()),
      ]);
    }

    // Search across a long list (concerts, reviews, photos).
    let search = null;
    if (items.length > 8) {
      search = el("input", {
        class: "field__input list__search",
        type: "search",
        placeholder: "Search " + (field.item_label || "item").toLowerCase() + "s…",
        oninput: () => {
          const q = search.value.trim().toLowerCase();
          itemNodes.forEach(({ node }) => {
            node.hidden = Boolean(q) && !node.textContent.toLowerCase().includes(q) &&
              ![...node.querySelectorAll("input, textarea")].some((i) => i.value.toLowerCase().includes(q));
          });
        },
      });
    }

    // Seed existing items
    items.forEach((v) => {
      let kind;
      if (itemSpec.one_of && v && typeof v === "object" && v.kind && itemSpec.one_of[v.kind]) {
        kind = v.kind;
      } else if (itemSpec.one_of) {
        kind = Object.keys(itemSpec.one_of)[0];
      }
      addItem(v, kind);
    });
    listBox.append(addRow);
    refreshLabels();

    const wrap = el("div", { class: "field" }, [
      field.label ? el("span", { class: "field__label", text: field.label }) : null,
      search,
      listBox,
      field.help ? el("span", { class: "field__help", text: field.help }) : null,
    ]);
    wrap._read = () => itemNodes.map((e) => e.read());
    wrap._child = (i) => itemNodes[Number(i)];
    return wrap;
  }

  function buildListItem(parentField, itemSpec, initialValue, kind, onDirty, hooks) {
    const summaryEl = el("span", { class: "list__item-summary" });
    const head = el("div", { class: "list__item-head", onclick: (e) => {
      if (e.target.closest("button")) return;
      node.classList.toggle("list__item--folded");
    } }, [
      hooks.sortable ? dragHandle(() => node, hooks.reordered) : null,
      el("strong", { text: (parentField.item_label || "Item") }),
      summaryEl,
      el("div", { class: "list__item-actions" }, [
        el("button", { class: "icon-btn", type: "button", title: "Remove", "data-act": "remove", onclick: () => {
          if (confirm("Remove this item?")) hooks.remove();
        } }, "×"),
      ]),
    ]);

    const body = el("div", { class: "list__item-body" });

    let read;
    let child = () => null;
    if (itemSpec.one_of) {
      const def = itemSpec.one_of[kind];
      const kindLabel = el("p", { class: "muted", style: "margin: 0 0 12px; font-size: 12px;", text: def.label });
      body.append(kindLabel);
      const reads = [];
      (def.fields || []).forEach((sub) => {
        const sv = initialValue && typeof initialValue === "object" ? initialValue[sub.key] : undefined;
        const node = renderField(sub, sv, onDirty);
        reads.push({ key: sub.key, node });
        body.append(node);
      });
      child = (k) => reads.find((r) => r.key === k)?.node;
      read = () => {
        const out = Object.assign(keep(initialValue), { kind });
        reads.forEach(({ key, node }) => {
          const v = node._read();
          if (v === undefined) return;
          out[key] = v;
        });
        return out;
      };
    } else if (itemSpec.scalar) {
      // Single-field scalar item — value stored directly, not wrapped in an object.
      const sub = itemSpec.fields[0];
      const node = renderField(sub, initialValue, onDirty);
      body.append(node);
      child = () => node;
      read = () => node._read();
    } else {
      const reads = [];
      (itemSpec.fields || []).forEach((sub) => {
        const sv = initialValue && typeof initialValue === "object" ? initialValue[sub.key] : undefined;
        const node = renderField(sub, sv, onDirty);
        reads.push({ key: sub.key, node });
        body.append(node);
      });
      child = (k) => reads.find((r) => r.key === k)?.node;
      read = () => {
        const out = keep(initialValue);
        reads.forEach(({ key, node }) => {
          const v = node._read();
          if (v === undefined) return;
          out[key] = v;
        });
        return out;
      };
    }

    const node = el("div", { class: "list__item" }, [head, body]);
    // One line that says what the item is, e.g. "2027-05-05 · Vienna".
    const summary = () => {
      let v;
      try { v = read(); } catch (e) { return; }
      if (v == null) return;
      if (typeof v !== "object") { summaryEl.textContent = String(v).slice(0, 90); return; }
      const parts = ["date", "city", "name", "title", "publication", "label", "venue", "alt", "src", "body", "quote"]
        .map((k) => v[k]).filter((x) => typeof x === "string" && x.trim()).slice(0, 2);
      summaryEl.textContent = parts.join(" · ").slice(0, 90);
    };
    body.addEventListener("input", summary);
    body.addEventListener("change", summary);
    summary();
    return { node, read, summary, _child: child, scalar: Boolean(itemSpec.scalar) };
  }

  // --- Drag to reorder -----------------------------------------------------

  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function dragHandle(getItem, done) {
    const handle = el("button", {
      class: "drag", type: "button", title: "Drag to move",
      html: '<svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true" fill="currentColor"><circle cx="3" cy="3" r="1.5"/><circle cx="9" cy="3" r="1.5"/><circle cx="3" cy="9" r="1.5"/><circle cx="9" cy="9" r="1.5"/><circle cx="3" cy="15" r="1.5"/><circle cx="9" cy="15" r="1.5"/></svg>',
    });
    handle.setAttribute("aria-label", "Drag to move. With the keyboard: up and down arrow keys.");
    const siblings = (item) => [...item.parentNode.children].filter((n) => n.classList.contains("list__item") && !n.hidden);

    function place(item, ref, after) {
      const others = siblings(item).filter((n) => n !== item);
      const before = others.map((n) => n.getBoundingClientRect().top);
      if (after) ref.after(item); else ref.before(item);
      if (calm) return;
      others.forEach((n, i) => {
        const d = before[i] - n.getBoundingClientRect().top;
        if (d) n.animate([{ transform: `translateY(${d}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
      });
    }

    handle.addEventListener("keydown", (e) => {
      const dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      const item = getItem(), all = siblings(item), other = all[all.indexOf(item) + dir];
      if (!other) return;
      place(item, other, dir > 0);
      handle.focus();
      done();
    });

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const item = getItem();
      const start = siblings(item).indexOf(item);
      let grab = e.clientY - item.getBoundingClientRect().top;
      let y = e.clientY, offset = 0, raf = 0;
      item.classList.add("list__item--dragging");
      document.body.classList.add("is-dragging");

      const follow = () => {
        const natural = item.getBoundingClientRect().top - offset;
        offset = y - grab - natural;
        item.style.transform = `translateY(${offset}px)`;
        const all = siblings(item), i = all.indexOf(item);
        const top = natural + offset, bottom = top + item.offsetHeight;
        const prev = all[i - 1], next = all[i + 1];
        const mid = (n) => { const r = n.getBoundingClientRect(); return r.top + r.height / 2; };
        if (prev && top < mid(prev)) place(item, prev, false);
        else if (next && bottom > mid(next)) place(item, next, true);
      };
      const tick = () => {
        const edge = 90;
        if (y < edge + 60) window.scrollBy(0, -10);
        else if (y > window.innerHeight - edge) window.scrollBy(0, 10);
        follow();
        raf = requestAnimationFrame(tick);
      };
      const move = (ev) => { y = ev.clientY; };
      const end = () => {
        cancelAnimationFrame(raf);
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", end);
        document.removeEventListener("pointercancel", end);
        item.style.transform = "";
        if (!calm && offset) item.animate([{ transform: `translateY(${offset}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" });
        item.classList.remove("list__item--dragging");
        document.body.classList.remove("is-dragging");
        if (siblings(item).indexOf(item) !== start) done();
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", end);
      document.addEventListener("pointercancel", end);
      raf = requestAnimationFrame(tick);
    });
    return handle;
  }

  // --- Coercion ------------------------------------------------------------

  function coerce(field, raw) {
    if (raw == null) raw = "";
    if (typeof raw === "string") raw = raw.trim();
    if (raw === "") {
      // Empty fields are null for optional / select-with-blank, otherwise ""
      if (field.optional || (field.type === "select" && hasBlankOption(field))) return null;
      return "";
    }
    if (field.type === "select") {
      // Find the value's "true" type from the options (numeric strings stay strings here).
      return raw;
    }
    return raw;
  }

  function hasBlankOption(field) {
    return (field.options || []).some((opt) => opt[0] === "" || opt[0] === null);
  }

  // --- Top-level editor wiring --------------------------------------------

  const dataNode = document.getElementById("editor-data");
  const editorBody = document.querySelector("[data-editor-body]");
  const editorRoot = document.querySelector("[data-editor]");
  const statusNode = document.querySelector("[data-status]");
  const saveBtn = document.querySelector('[data-action="save"]');
  let rootRead = null;
  let dirty = false;
  let mtime = 0;
  let key = "";
  let rootChild = null;
  let manualOrder = false;

  function setStatus(text, kind) {
    if (!statusNode) return;
    statusNode.className = "panel__meta" + (kind ? " status-" + kind : "");
    statusNode.textContent = text;
  }

  function markDirty() {
    if (!dirty) {
      dirty = true;
      setStatus("Unsaved changes", "dirty");
    }
  }

  function readForm() {
    const out = rootRead();
    return out;
  }

  if (dataNode && editorBody) {
    let payload;
    try {
      payload = JSON.parse(dataNode.textContent);
    } catch (e) {
      editorBody.innerHTML = '<p class="muted">Could not parse editor data.</p>';
      return;
    }
    key = payload.key;
    mtime = payload.mtime;
    editorBody.innerHTML = "";

    if (payload.schema.root_is_list) {
      const listField = {
        type: "list",
        key: "",
        label: null,
        item_label: payload.schema.list.item_label,
        item: payload.schema.list.item,
        fixedOrder: Boolean(payload.schema.sort) && !payload.schema.manual_order,
        onReorder: () => { manualOrder = true; },
      };
      const node = renderList(listField, payload.data, markDirty);
      editorBody.append(node);
      rootRead = () => node._read();
      rootChild = node._child;
    } else {
      const reads = [];
      (payload.schema.fields || []).forEach((field) => {
        const node = renderField(field, payload.data ? payload.data[field.key] : undefined, markDirty);
        reads.push({ key: field.key, node });
        editorBody.append(node);
      });
      rootChild = (k) => reads.find((r) => r.key === k)?.node;
      rootRead = () => {
        const out = keep(payload.data);
        reads.forEach(({ key, node }) => {
          const v = node._read();
          if (v === undefined) return;
          out[key] = v;
        });
        return out;
      };
    }

    // A schedule that was dragged into its own order can go back to date order.
    if (payload.schema.manual_order && saveBtn) {
      const reset = el("button", { class: "btn btn--ghost", type: "button", text: "Sort by date", onclick: async () => {
        if (!confirm("Put the concerts back in date order? This saves the schedule.")) return;
        try {
          await api("/api/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, data: readForm(), resetOrder: true }) });
          dirty = false;
          location.reload();
        } catch (e) {
          toast("Could not sort: " + e.message, "err");
        }
      } });
      saveBtn.before(reset);
    }

    setStatus("Loaded.");
  }

  if (saveBtn) {
    saveBtn.addEventListener("click", async () => {
      if (!rootRead) return;
      const data = readForm();
      saveBtn.disabled = true;
      saveBtn.classList.add("btn--busy");
      setStatus("Saving…", "saving");
      try {
        const r = await api("/api/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, data, manualOrder }),
        });
        dirty = false;
        manualOrder = false;
        mtime = r.mtime;
        runReview(true);
        setStatus("Saved · " + new Date(mtime * 1000).toLocaleTimeString(), "saved");
        toast("Saved.", "ok");
      } catch (e) {
        setStatus("Save failed: " + e.message, "err");
        toast("Save failed: " + e.message, "err");
      } finally {
        saveBtn.disabled = false;
        saveBtn.classList.remove("btn--busy");
      }
    });
  }

  // Warn on unload when dirty
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && saveBtn) {
      e.preventDefault();
      saveBtn.click();
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // --- Check with Claude ---------------------------------------------------

  const reviewBtn = document.querySelector('[data-action="review"]');
  const reviewBox = document.querySelector("[data-review]");
  const KIND = { mistake: "Mistake", inconsistency: "Inconsistent", missing: "Missing" };
  let reviewRun = 0;

  function resolvePath(path) {
    let cur = { _child: rootChild }, item = null;
    for (const seg of String(path).split(".")) {
      if (cur.scalar) { cur = cur._child(); }
      if (!cur || !cur._child) return { field: null, item };
      cur = cur._child(seg);
      if (!cur) return { field: null, item };
      if (cur.node) item = cur.node;
    }
    if (cur.scalar) cur = cur._child();
    return { field: cur instanceof Element ? cur : null, item };
  }

  function findingCard(f, onGone) {
    const { field, item } = resolvePath(f.path);
    const input = field && field.querySelector("input:not([type=file]), textarea, select");
    const actions = el("div", { class: "finding__actions" });
    const card = el("div", { class: "finding finding--" + f.kind }, [
      el("span", { class: "finding__kind", text: KIND[f.kind] || "Note" }),
      el("p", { class: "finding__msg", text: f.message }),
      f.suggestion ? el("p", { class: "finding__suggest", text: f.suggestion }) : null,
      actions,
    ]);
    const gone = () => { card.remove(); onGone(); };
    if (input && f.suggestion && input.tagName !== "SELECT") {
      actions.append(el("button", { class: "btn btn--small btn--primary", type: "button", text: "Use this", onclick: () => {
        if (f.current && input.value.trim() !== String(f.current).trim()) {
          toast("That field has changed since the check. Run it again.", "err");
          return;
        }
        input.value = f.suggestion;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        gone();
      } }));
    }
    if (field) {
      actions.append(el("button", { class: "btn btn--small", type: "button", text: "Show", onclick: () => {
        if (item) item.classList.remove("list__item--folded");
        field.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
        field.classList.add("field--flash");
        setTimeout(() => field.classList.remove("field--flash"), 1600);
      } }));
    }
    actions.append(el("button", { class: "btn btn--small btn--ghost", type: "button", text: "Dismiss", onclick: gone }));
    return card;
  }

  async function runReview(quiet) {
    if (!reviewBox || !rootRead) return;
    const run = ++reviewRun;
    reviewBox.hidden = false;
    reviewBox.className = "review review--busy";
    reviewBox.replaceChildren(el("p", { class: "review__head", text: "Claude is reading this section…" }));
    if (reviewBtn) reviewBtn.disabled = true;
    try {
      const r = await api("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, data: readForm() }),
      });
      if (run !== reviewRun) return;
      const found = r.findings || [];
      const head = el("p", { class: "review__head" });
      const list = el("div", { class: "review__list" });
      const count = () => {
        const n = list.children.length;
        head.textContent = n ? "Claude found " + n + (n === 1 ? " thing" : " things") + " to look at" : "Claude checked this section. Nothing to fix.";
      };
      found.forEach((f) => list.append(findingCard(f, count)));
      count();
      reviewBox.className = "review";
      reviewBox.replaceChildren(head, list);
    } catch (e) {
      if (run !== reviewRun) return;
      reviewBox.className = "review review--off";
      reviewBox.replaceChildren(el("p", { class: "review__head", text: e.message }));
      if (!quiet) toast(e.message, "err");
    } finally {
      if (reviewBtn) reviewBtn.disabled = false;
    }
  }

  if (reviewBtn) reviewBtn.addEventListener("click", () => runReview(false));

  // --- Today: one-click spelling fixes -----------------------------------

  document.querySelectorAll('[data-action="fix"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const r = await api("/api/fix", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: btn.dataset.key, wrong: btn.dataset.wrong, right: btn.dataset.right }),
        });
        toast(`Fixed in ${r.changed} place${r.changed === 1 ? "" : "s"}. Publish to put it live.`, "ok");
        btn.closest(".issue")?.remove();
      } catch (e) {
        btn.disabled = false;
        toast("Fix failed: " + e.message, "err");
      }
    });
  });

  // --- Publish -------------------------------------------------------------

  const publishBtn = document.getElementById("publishBtn");
  if (publishBtn) {
    publishBtn.addEventListener("click", async () => {
      if (dirty) {
        if (!confirm("You have unsaved changes that won't be published. Continue anyway?")) return;
      }
      const dlg = openPublishDialog();
      try {
        const r = await api("/api/publish", { method: "POST" });
        dlg.complete(r.log || []);
      } catch (e) {
        dlg.fail(e.message, (e.body && e.body.log) || []);
      }
    });
  }

  function openPublishDialog() {
    const log = el("pre", { text: "Starting publish…\n" });
    const closeBtn = el("button", { class: "btn", type: "button", text: "Close", disabled: true, onclick: close });

    const dialog = el("div", { class: "dialog" }, [
      el("div", { class: "dialog__head" }, [el("h2", { class: "dialog__title", text: "Publishing" })]),
      el("div", { class: "dialog__body" }, [log]),
      el("div", { class: "dialog__foot" }, [closeBtn]),
    ]);
    const backdrop = el("div", { class: "dialog-backdrop" }, [dialog]);
    document.body.append(backdrop);
    requestAnimationFrame(() => backdrop.classList.add("dialog-backdrop--show"));

    function close() {
      backdrop.classList.remove("dialog-backdrop--show");
      setTimeout(() => backdrop.remove(), 200);
    }

    return {
      complete(lines) {
        log.textContent = (lines || []).join("\n") + "\n\n✓ Published.";
        closeBtn.disabled = false;
        closeBtn.classList.add("btn--primary");
        toast("Published to website.", "ok");
      },
      fail(msg, lines) {
        log.textContent = (lines || []).join("\n") + "\n\n✗ " + msg;
        closeBtn.disabled = false;
        closeBtn.classList.add("btn--danger");
        toast("Publish failed.", "err");
      },
    };
  }
})();
