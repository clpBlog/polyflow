import { parseDocument } from "./parse-doc.mjs";

export async function extract({ url, filename, isHtml, isPdf }) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Reader input unavailable");
  if (isHtml) return parseDocument({ html: await response.text() });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isPdf) return parseDocument({ bytes, filename });

  const base = new URL("./pdfjs/", import.meta.url).href;
  const pdf = await import(base + "pdf.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
  const task = pdf.getDocument({
    data: bytes, disableFontFace: true, isEvalSupported: false,
    cMapUrl: base + "cmaps/", cMapPacked: true, standardFontDataUrl: base + "standard_fonts/",
    wasmUrl: base + "wasm/", iccUrl: base + "iccs/"
  });
  try {
    const doc = await task.promise;
    const pages = [];
    let remaining = 120_000;
    const deadline = performance.now() + 8_000;
    for (let number = 1; number <= Math.min(doc.numPages, 200) && remaining > 0; number++) {
      const page = await doc.getPage(number);
      let text = "";
      for await (const chunk of page.streamTextContent()) {
        for (const item of chunk.items) {
          text += (item.str || "") + (item.hasEOL ? "\n" : "");
          if (text.length >= remaining) break;
        }
        if (text.length >= remaining) break;
      }
      page.cleanup();
      text = text.slice(0, remaining).trim();
      pages.push({ number, text });
      remaining -= text.length;
      if (performance.now() >= deadline) break;
    }
    const text = pages.map(page => page.text).join("\n\n").trim();
    const warning = remaining <= 0 || pages.length < doc.numPages ? "只提取了部分文字，可在原页查看全文。"
      : text ? "" : "未检测到可提取的文字，可查看 PDF 原页。";
    return { format: "pdf", pageCount: doc.numPages, pages, text, warning };
  } finally {
    await task.destroy();
  }
}
