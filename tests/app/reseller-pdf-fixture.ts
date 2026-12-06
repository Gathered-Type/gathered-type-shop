/** A one-page PDF with real objects, a classic xref table, and valid offsets. */
export function minimalResellerPdf(size = 0): Uint8Array<ArrayBuffer> {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>",
  ];
  const render = () => {
    let body = "%PDF-1.4\n";
    const offsets = objects.map((value, i) => {
      const offset = body.length;
      body += `${i + 1} 0 obj\n${value}\nendobj\n`;
      return offset;
    });
    const start = body.length;
    const entries = offsets
      .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
      .join("");
    return (
      body +
      `xref\n0 4\n0000000000 65535 f \n${entries}` +
      `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
    );
  };
  let pdf = render();
  if (size > pdf.length) {
    // Preserve the xref offsets and keep the entire trailer near the end.
    pdf = pdf.replace(
      "trailer\n",
      " ".repeat(size - pdf.length - 1) + "\ntrailer\n",
    );
  }
  return new TextEncoder().encode(pdf);
}
