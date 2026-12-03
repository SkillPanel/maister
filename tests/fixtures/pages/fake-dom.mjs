// A small stand-in for the browser's document, enough for the family's script:
// elements with attributes, classes, children and listeners, a few simple
// selectors, the element holding the focus, and a window that is or is not
// inside another page's frame. The tests that run `family.js` in a `vm`
// context build their pages from it.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function textNode(text) {
  return { tag: '#text', text: String(text), parentNode: null, get textContent() { return this.text; } };
}

export function element(tag, attrs = {}, children = []) {
  const node = {
    tag,
    attrs: { ...attrs },
    children: [],
    parentNode: null,
    listeners: {},
    hidden: false,
    get className() { return this.attrs.class ?? ''; },
    set className(value) { this.attrs.class = String(value); },
    get firstChild() { return this.children[0] ?? null; },
    get textContent() { return this.children.map(child => child.textContent).join(''); },
    set textContent(value) {
      for (const child of this.children) child.parentNode = null;
      this.children = [];
      if (value !== '' && value !== undefined && value !== null) this.appendChild(textNode(value));
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null; },
    hasAttribute(name) { return Object.hasOwn(this.attrs, name); },
    appendChild(child) { return this.insertBefore(child, null); },
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
      const at = ref === null || ref === undefined ? -1 : this.children.indexOf(ref);
      if (at === -1) this.children.push(child);
      else this.children.splice(at, 0, child);
      child.parentNode = this;
      return child;
    },
    replaceChild(child, old) {
      const at = this.children.indexOf(old);
      if (child.parentNode) child.parentNode.children.splice(child.parentNode.children.indexOf(child), 1);
      this.children[at] = child;
      child.parentNode = this;
      old.parentNode = null;
      return old;
    },
    remove() { if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    // The focus goes to a link, a button or an element with a tabindex that is shown on a document's page, as in a browser.
    focus(options) {
      const top = rootOf(this);
      const takes = this.tag === 'button' || (this.tag === 'a' && this.hasAttribute('href')) || this.hasAttribute('tabindex');
      if (!top.ownerDocument || !takes || !shown(this)) return;
      top.ownerDocument.focused = this;
      this.focusOptions = options ?? null;
    },
    click() {
      this.clicks = (this.clicks ?? 0) + 1;
      if (this.listeners.click) this.listeners.click({ target: this });
    },
    classList: null,
    querySelectorAll(selector) { return descendants(this).filter(matcher(selector)); },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
  };
  node.classList = {
    add: name => { if (!classes(node).includes(name)) node.className = [...classes(node), name].join(' '); },
    remove: name => { node.className = classes(node).filter(each => each !== name).join(' '); },
    contains: name => classes(node).includes(name),
    toggle: (name, on) => {
      const want = on === undefined ? !classes(node).includes(name) : !!on;
      if (want) node.classList.add(name);
      else node.classList.remove(name);
      return want;
    },
  };
  for (const child of children) node.appendChild(typeof child === 'string' ? textNode(child) : child);
  return node;
}

function classes(node) {
  return (node.attrs.class ?? '').split(/\s+/).filter(Boolean);
}

function rootOf(node) {
  let top = node;
  while (top.parentNode) top = top.parentNode;
  return top;
}

/** Whether neither the node nor anything it sits in is hidden. */
function shown(node) {
  for (let at = node; at; at = at.parentNode) if (at.hidden) return false;
  return true;
}

function descendants(node) {
  const found = [];
  for (const child of node.children ?? []) {
    if (child.tag === '#text') continue;
    found.push(child, ...descendants(child));
  }
  return found;
}

/** A selector of the form `tag.class[attr]`, any part optional; anything else matches nothing. */
function matcher(selector) {
  const parsed = /^([a-z]*)((?:\.[\w-]+)*)((?:\[[\w-]+\])*)$/.exec(selector.trim());
  if (parsed === null) return () => false;
  const [, tag, cls, attrs] = parsed;
  const wanted = cls.split('.').filter(Boolean);
  const named = [...attrs.matchAll(/\[([\w-]+)\]/g)].map(match => match[1]);
  return node => (!tag || node.tag === tag) && wanted.every(name => classes(node).includes(name)) && named.every(name => node.hasAttribute(name));
}

/** A document whose body carries `attrs` and holds `children`. */
export function fakeDocument(attrs = {}, children = []) {
  const body = element('body', attrs, children);
  const document = {
    body,
    focused: null,
    // The element holding the focus; the body once that element left the page or was hidden, as in a browser.
    get activeElement() { return this.focused && rootOf(this.focused) === body && shown(this.focused) ? this.focused : body; },
    createElement: tag => element(tag),
    createTextNode: text => textNode(text),
    querySelectorAll: selector => body.querySelectorAll(selector),
    querySelector: selector => body.querySelector(selector),
    getElementById: id => descendants(body).find(node => node.attrs.id === id) ?? null,
  };
  body.ownerDocument = document;
  return document;
}

/** A window, inside another page's frame when `framed`, the system's side dark when `dark`. */
export function fakeWindow({ framed = false, dark = false } = {}) {
  const window = { matchMedia: () => ({ matches: dark }), listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; }, location: { reload: () => {} } };
  window.self = window;
  window.top = framed ? {} : window;
  return window;
}

/** The family's script run on a document in a window; returns the global it defines. */
export function runFamily(script, { document, window, intervals = [] }) {
  const context = { window, document, Date, setInterval: (fn, ms) => intervals.push({ fn, ms }) };
  vm.runInNewContext(`${script}\nthis.MAISTER_FAMILY = MAISTER_FAMILY;`, context);
  return context.MAISTER_FAMILY;
}

/** The run's data handed to the script element the family's script added last; `data` null fails the read. */
export function deliver(document, window, data) {
  const tag = document.body.children.filter(child => child.tag === 'script').at(-1);
  if (!tag) throw new Error('no data read was started');
  if (data === null) tag.onerror();
  else {
    window.MAISTER_DATA = data;
    tag.onload();
  }
  return tag;
}

/** An element and what it holds as compact markup, for assertions. */
export function markup(node) {
  if (node.tag === '#text') return node.text;
  const attrs = Object.entries(node.attrs).map(([key, value]) => ` ${key}="${value}"`).join('');
  return `<${node.tag}${attrs}${node.hidden ? ' hidden' : ''}>${node.children.map(markup).join('')}</${node.tag}>`;
}

/** The spans carrying links in a drawn page's markup, as elements of the fake document. */
export function linkSpansOf(html) {
  const unescape = value => value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return [...html.matchAll(/<span class="(fam-link[^"]*)" data-kind="([^"]+)" data-href="([^"]*)">/g)]
    .map(([, cls, kind, href]) => element('span', { class: cls, 'data-kind': kind, 'data-href': unescape(href) }, ['text']));
}

/** The family's script, as shipped. */
export function familyScript(root) {
  return fs.readFileSync(path.join(root, 'plugins/maister/skills/orchestrator-framework/assets/family.js'), 'utf8');
}
