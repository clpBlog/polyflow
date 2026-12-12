// Runs in the isolated reader. Only plain text and structured arrays leave it.
const MiB = 1024 * 1024;
const maxText = 120_000;
const clip = (s, limit = maxText) => s.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, limit);
const line = s => s.replace(/[ \t\u00a0]+/g, " ").trim().slice(0, 8000);

function check(ok) {
  if (!ok) throw new Error("Invalid or oversized document");
}

function checkMarkup(s) {
  let count = 0;
  for (let i = s.indexOf("<"); i >= 0; i = s.indexOf("<", i + 1)) check(++count <= 300_000);
}

// Read the ZIP central directory. Never extract files or follow relationships
// to external media. The raw deflate stream is wrapped as gzip so Chromium
// checks the uncompressed size and CRC, including when a data descriptor is used.
function officeArchive(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = i => data.getUint16(i, true);
  const u32 = i => data.getUint32(i, true);
  const decode = (i, n) => new TextDecoder().decode(bytes.subarray(i, i + n));
  const last = bytes.length - 22;
  let end = last;
  while (end >= Math.max(0, last - 65535) && (u32(end) !== 0x06054b50 || end + u16(end + 20) !== last)) end--;
  check(end >= Math.max(0, last - 65535) && u32(end + 4) === 0);
  const count = u16(end + 10);
  const start = u32(end + 16);
  check(count <= 10_000 && count === u16(end + 8) && start + u32(end + 12) === end);
  const entries = new Map();
  let at = start;
  for (let n = 0; n < count; n++) {
    check(at + 46 <= end && u32(at) === 0x02014b50);
    const length = u16(at + 28);
    const name = decode(at + 46, length);
    if (/^(word\/document|ppt\/(slides\/slide|notesSlides\/notesSlide)\d{1,8})\.xml$/.test(name)) {
      check(!entries.has(name));
      entries.set(name, at);
    }
    at += 46 + length + u16(at + 30) + u16(at + 32);
  }
  check(at === end);
  let remaining = 32 * MiB;
  async function read(name, rootTag) {
    const entry = entries.get(name);
    check(entry !== undefined);
    const method = u16(entry + 10);
    const compressed = u32(entry + 20);
    const size = u32(entry + 24);
    const local = u32(entry + 42);
    check(!(u16(entry + 8) & 1) && size <= 16 * MiB && size <= remaining);
    remaining -= size;
    check(local + 30 <= start && u32(local) === 0x04034b50 && u16(local + 8) === method);
    const offset = local + 30 + u16(local + 26) + u16(local + 28);
    check(offset + compressed <= start && decode(local + 30, u16(local + 26)) === name);
    const payload = bytes.subarray(offset, offset + compressed);
    let raw = payload;
    if (method === 8) {
      const header = Uint8Array.of(31, 139, 8, 0, 0, 0, 0, 0, 0, 255);
      raw = new Uint8Array(size);
      let written = 0;
      // Bound each compressed chunk as well as the expanded output.
      let pos = 0;
      const input = new ReadableStream({
        start(controller) { controller.enqueue(header); },
        pull(controller) {
          if (pos >= payload.length) {
            controller.enqueue(bytes.subarray(entry + 16, entry + 20));
            controller.enqueue(bytes.subarray(entry + 24, entry + 28));
            return controller.close();
          }
          controller.enqueue(payload.subarray(pos, pos + 8192));
          pos += 8192;
        }
      });
      for await (const chunk of input.pipeThrough(new DecompressionStream("gzip"))) {
        check(written + chunk.length <= size);
        raw.set(chunk, written);
        written += chunk.length;
      }
      check(written === size);
    } else {
      check(method === 0 && size === compressed);
    }
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    checkMarkup(xml);
    check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml));
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    check(!doc.getElementsByTagNameNS("*", "parsererror").length && doc.documentElement.localName === rootTag);
    return doc.documentElement;
  }
  return { entries, read };
}

function blocksResult(format, blocks) {
  const parts = blocks.flatMap(b => b.type === "table" ? b.rows.map(row => row.join(" | ")) : b.text);
  return { format, blocks, text: clip(parts.join("\n\n")) };
}

const descendants = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));
const children = (node, name) => Array.from(node.children).filter(el => el.localName === name);
// Nested paragraphs (e.g. text boxes) are already included in their
// enclosing paragraph. Read each subtree once, even in malformed input.
function outermost(node, name) {
  const matches = [];
  for (const el of descendants(node, name)) {
    if (!matches.at(-1)?.contains(el)) matches.push(el);
  }
  return matches;
}

function runs(node) {
  const parts = [];
  for (const el of descendants(node, "*")) {
    if (el.localName === "t" && !el.childElementCount) parts.push(el.textContent);
    else if (el.localName === "br" || el.localName === "cr") parts.push("\n");
    else if (el.localName === "tab") parts.push("\t");
  }
  return parts.join("");
}

const paragraphs = el => outermost(el, "p").map(p => line(runs(p))).filter(Boolean);
function officeRows(table, rows, columns) {
  return children(table, "tr").slice(0, rows).map(tr =>
    children(tr, "tc").slice(0, columns).map(tc => line(paragraphs(tc).join(" / ")))
  ).filter(row => row.some(Boolean));
}

async function parseWord(archive) {
  const doc = await archive.read("word/document.xml", "document");
  const [body] = children(doc, "body");
  check(body);
  const blocks = [];
  for (const node of body.children) {
    if (blocks.length >= 600) break;
    if (node.localName === "p") {
      const text = clip(runs(node), 8000);
      if (!text) continue;
      const [style] = descendants(node, "pStyle");
      const value = style?.getAttributeNS(style.namespaceURI, "val") || style?.getAttribute("val") || "";
      const type = /heading\s*[1-4]|title|标题/i.test(value) ? "heading"
        : descendants(node, "numPr").length ? "bullet" : "paragraph";
      blocks.push({ type, text });
    } else if (node.localName === "tbl") {
      const rows = officeRows(node, 80, 12);
      if (rows.length) blocks.push({ type: "table", rows });
    }
  }
  return blocksResult("docx", blocks);
}

async function parseSlides(archive) {
  const names = [...archive.entries.keys()].filter(name => name.startsWith("ppt/slides/"));
  const id = name => name.match(/\d+/)[0];
  check(names.length);
  const slides = [];
  for (const name of names.sort((a, b) => id(a) - id(b)).slice(0, 160)) {
    const root = await archive.read(name, "sld");
    const number = slides.length + 1;
    let title = "";
    const bullets = [];
    for (const shape of outermost(root, "sp")) {
      const lines = paragraphs(shape);
      if (!title && descendants(shape, "ph").some(ph => /^(title|ctrTitle|subTitle)$/.test(ph.getAttribute("type")))) {
        title = lines.shift() || "";
      }
      bullets.push(...lines.slice(0, 61 - bullets.length));
    }
    title ||= bullets.shift() || `Slide ${number}`;
    const tables = outermost(root, "tbl").slice(0, 6).map(t => officeRows(t, 40, 10)).filter(rows => rows.length);
    const notesPath = `ppt/notesSlides/notesSlide${id(name)}.xml`;
    const notes = archive.entries.has(notesPath)
      ? paragraphs(await archive.read(notesPath, "notes")).filter(s => !/^\d+$/.test(s)).join("\n").slice(0, 2000)
      : "";
    slides.push({ number, title, bullets: bullets.slice(0, 60), tables, notes });
  }
  const parts = slides.map(s => [`[Slide ${s.number}] ${s.title}`, ...s.bullets, s.notes].join("\n").trim());
  return { format: "pptx", slides, pageCount: slides.length, text: clip(parts.join("\n\n")) };
}

// Template contents are inert. Never attach any source node to a live page.
function parseHtml(html) {
  check(html.length <= 4 * MiB);
  checkMarkup(html);
  const template = document.createElement("template");
  template.innerHTML = html;
  const root = template.content;
  for (const el of root.querySelectorAll("script, style, noscript, template, svg, math, iframe, object, embed, head, title")) el.remove();
  const blocks = [];
  let parts = [];
  function flush(type) {
    const text = clip(parts.join(""), 8000);
    parts = [];
    if (text && blocks.length < 600) blocks.push({ type, text });
  }
  function walk(parent, type, depth) {
    check(depth < 120);
    for (const node of parent.childNodes) {
      if (blocks.length >= 600) break;
      const tag = node.localName;
      if (node.nodeType === Node.TEXT_NODE) parts.push(node.data);
      else if (tag === "br") parts.push("\n");
      else if (tag === "table") {
        flush(type);
        const rows = Array.from(node.rows).slice(0, 80).map(row =>
          Array.from(row.cells).slice(0, 12).map(cell => line(cell.textContent))
        ).filter(row => row.some(Boolean));
        if (rows.length && blocks.length < 600) blocks.push({ type: "table", rows });
      } else if (/^(h[1-6]|li|p|div|section|article|blockquote|pre)$/.test(tag)) {
        flush(type);
        const kind = tag === "li" ? "bullet" : tag.startsWith("h") ? "heading" : type;
        walk(node, kind, depth + 1);
        flush(kind);
      } else if (tag) walk(node, type, depth + 1);
    }
  }
  walk(root, "paragraph", 0);
  flush("paragraph");
  return blocksResult("html", blocks);
}

export async function parseDocument({ bytes, filename = "", html }) {
  const unsupported = { format: "binary", blocks: [], text: "" };
  try {
    if (typeof html === "string") return parseHtml(html);
    check(bytes instanceof Uint8Array && bytes.length <= 64 * MiB);
    const ext = filename.toLowerCase().split(".").pop();
    if (ext === "docx" || ext === "pptx" || (bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4)) {
      const archive = officeArchive(bytes);
      if (ext === "docx" || archive.entries.has("word/document.xml")) return await parseWord(archive);
      if (ext === "pptx" || archive.entries.size) return await parseSlides(archive);
      return unsupported;
    }
    if (ext === "html" || ext === "htm") {
      check(bytes.length <= 4 * MiB);
      return parseHtml(new TextDecoder().decode(bytes));
    }
    if (/^(txt|md|markdown|csv|json|py|js|sql|r|tex)$/.test(ext)) {
      const text = clip(new TextDecoder().decode(bytes.subarray(0, 2 * MiB)));
      const blocks = text.split("\n\n").filter(s => s.trim()).slice(0, 500).map(text => ({ type: "paragraph", text }));
      return { format: "text", blocks, text };
    }
    return unsupported;
  } catch {
    return { ...unsupported, warning: "文件格式不符或超出解析限制，无法预览。" };
  }
}
