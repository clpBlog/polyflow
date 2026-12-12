// Minimal synthetic Office XML parts packed with Python zipfile. No external files.

export function docxBytes() {
  return Buffer.from(
    "UEsDBBQAAAAIAAAAIQCQMCCk0wAAAIoBAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK1GoyM3JK7Yqt1XKKCkp" +
    "sNLXL07OSM1NLNbLL0jNA8ql5RflJpYAuUXp+uX5RSkFRfnJqcXFmXnpuTn6RgYGZvq5iZl5SnY25VZJ+SmVILoATAQUgang" +
    "ksqcVIVyq7LEHFslj9TEFKBOQyV9Oxt9uBowUWL3Yv2+5yu6n67rfNY3CSRbAlZTBFGJbm5eaW5AETZTwlNTsxUMseovScoB" +
    "UxCVyXAjoTpdEktSsejTh6nF1BGSX5CZjFuLPsQufajN+rAQ0keEvh0AUEsBAhQDFAAAAAgAAAAhAJAwIKTTAAAAigEAABEA" +
    "AAAAAAAAAAAAAIABAAAAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAABAAEAPwAAAAIBAAAAAA==", "base64");
}

export function pptxBytes() {
  return Buffer.from(
    "UEsDBBQAAAAIAAAAIQC1LhhawQAAAI8BAAAVAAAAcHB0L3NsaWRlcy9zbGlkZTEueG1sjZE9bsMwDIWvYvgAoZOhg6BoyNyh" +
    "iHMBwmJjA5JMUGx+bh/LrtEGyJDlIwnyPYKgZZODr24xpGx4X/eqbABy11PEvBmZ0tT7HiWiTqWcgYUyJUUdxhQD7JrmAyIO" +
    "qf41wXdMvOB1SOcnvbNsujb4EjOfhGjJCtOl5S9ZsiVyX+mdaV/roIFqcBbWJvyf19th9Hdn0XCBFKj7pE5/hCyUolBm8ixe" +
    "JbBuX/ja6Ujoq65HVpJq+5Yh/N0H68kw/8E9AFBLAwQUAAAAAAAAACEAlPKQ/FEBAABRAQAAHwAAAHBwdC9ub3Rlc1NsaWRl" +
    "cy9ub3Rlc1NsaWRlMS54bWw8cDpub3RlcyB4bWxuczpwPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvcHJl" +
    "c2VudGF0aW9ubWwvMjAwNi9tYWluIiB4bWxuczphPSJodHRwOi8vc2NoZW1hcy5vcGVueG1sZm9ybWF0cy5vcmcvZHJhd2lu" +
    "Z21sLzIwMDYvbWFpbiI+PHA6Y1NsZD48cDpzcFRyZWU+PHA6c3A+PHA6dHhCb2R5PjxhOnA+PGE6cj48YTp0PuS4i+WRqOiu" +
    "qOiuujwvYTp0PjwvYTpyPjwvYTpwPjwvcDp0eEJvZHk+PC9wOnNwPjxwOnNwPjxwOnR4Qm9keT48YTpwPjxhOnI+PGE6dD4x" +
    "PC9hOnQ+PC9hOnI+PC9hOnA+PC9wOnR4Qm9keT48L3A6c3A+PC9wOnNwVHJlZT48L3A6Y1NsZD48L3A6bm90ZXM+UEsBAhQD" +
    "FAAAAAgAAAAhALUuGFrBAAAAjwEAABUAAAAAAAAAAAAAAIABAAAAAHBwdC9zbGlkZXMvc2xpZGUxLnhtbFBLAQIUAxQAAAAA" +
    "AAAAIQCU8pD8UQEAAFEBAAAfAAAAAAAAAAAAAACAAfQAAABwcHQvbm90ZXNTbGlkZXMvbm90ZXNTbGlkZTEueG1sUEsFBgAA" +
    "AAACAAIAkAAAAIICAAAAAA==", "base64");
}

// A complete two-page PDF with selectable text and distinct page content.
export function pdfBytes() {
  const page = stream => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 560 720] /Resources << /Font << /F1 3 0 R >> >> /Contents ${stream} 0 R >>`;
  const content = (title, body) => {
    const data = [
      "0.56 0.12 0.20 rg 40 670 480 4 re f",
      "BT /F1 12 Tf 40 632 Td (COURSE GUIDE) Tj ET",
      `0.09 0.13 0.21 rg BT /F1 27 Tf 40 582 Td (${title}) Tj ET`,
      `BT /F1 15 Tf 40 534 Td (${body}) Tj ET`
    ].join("\n");
    return `<< /Length ${data.length} >>\nstream\n${data}\nendstream`;
  };
  const parts = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [4 0 R 6 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    page(5), content("Teaching schedule", "Week 1     Introduction and course overview"),
    page(7), content("Attendance requirements", "Please attend all scheduled classes.")
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  parts.forEach((object, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 ${parts.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(pdf + `trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
}
