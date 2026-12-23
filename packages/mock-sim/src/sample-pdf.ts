/** Text of a PDF string: Latin letters only, brackets escaped. */
function pdfText(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, "\\$&");
}

/**
 * A small made-up document (A-56) for Preview, where a server's files are not downloaded. Its
 * pages say what they stand for, so nobody takes it for the real one.
 */
export function samplePdf(name: string, pages = 3): Uint8Array {
  const title = pdfText(name);
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 1; i <= pages; i++) {
    const lines = [
      `BT /F1 30 Tf 60 740 Td (${title}) Tj ET`,
      `BT /F1 16 Tf 60 708 Td (Sample page ${i} of ${pages}) Tj ET`,
      "BT /F1 12 Tf 60 680 Td (Preview shows this in place of the file your server sends.) Tj ET",
      "0.8 G 1 w 60 660 m 535 660 l S",
      "0.92 g 60 440 475 190 re f",
      ...[400, 376, 352, 328].map((y, n) => `0.86 g 60 ${y} ${470 - n * 60} 10 re f`),
    ].join("\n");
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${lines.length} >>\nstream\n${lines}\nendstream`,
    );
  }
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
