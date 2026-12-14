// Tiny plain-text PDFs built in memory keep these browser tests independent of
// paid model accounts, external document hosts and shared browser state.
export function fixture(name: string, pages: string[][]) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' +
      pages.length +
      ' /Kids [' +
      pages.map((_, i) => 4 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const lines of pages) {
    const content =
      'BT /F1 12 Tf 44 730 Td ' +
      lines.map((line) => '(' + line + ') Tj 0 -22 Td').join('\n') +
      ' ET';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
    );
    objects.push('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
  }
  let pdf = '%PDF-1.4\n';
  const entries = objects.map((value, i) => {
    const offset = pdf.length;
    pdf += i + 1 + ' 0 obj\n' + value + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  const start = pdf.length;
  pdf +=
    'xref\n0 ' +
    (objects.length + 1) +
    '\n0000000000 65535 f \n' +
    entries.join('') +
    'trailer\n<< /Size ' +
    (objects.length + 1) +
    ' /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF';
  return { name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf) };
}
