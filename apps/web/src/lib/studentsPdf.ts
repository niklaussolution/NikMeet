import { BRAND, INK, MUTED, plain } from '@/lib/meetingPdf';
import { formatDate, formatTime } from '@/lib/meetings';

export interface PdfBatch {
  title: string;
  isActive: boolean;
  students: { name: string; email: string; mobile: string | null; isActive: boolean }[];
}

/** A trainer's students as a PDF: one table per class (batch) with name, email and mobile. */
export async function downloadStudentsPdf(trainer: { name: string; email: string }, batches: PdfBatch[]) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  const now = new Date().toISOString();

  // Header band
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 78, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Niklaus Meet', M, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('Students list', M, 56);
  doc.text(`Generated ${formatDate(now)}, ${formatTime(now)}`, W - M, 56, { align: 'right' });

  // Trainer
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(plain(trainer.name) || 'Trainer', M, 110);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(...MUTED);
  const total = batches.reduce((n, b) => n + b.students.length, 0);
  doc.text(
    `${trainer.email}   |   ${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}   |   ${total} ${total === 1 ? 'student' : 'students'}`,
    M,
    128,
  );
  let y = 156;

  for (const b of batches) {
    if (y > H - 110) {
      doc.addPage();
      y = 50;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    const head = `${plain(b.title)} (${b.students.length})`;
    doc.text(head, M, y);
    const headWidth = doc.getTextWidth(head);
    if (!b.isActive) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...MUTED);
      doc.text('Stopped', M + headWidth + 8, y);
    }
    if (b.students.length === 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(...MUTED);
      doc.text('No students in this batch.', M, y + 16);
      y += 40;
      continue;
    }
    autoTable(doc, {
      startY: y + 6,
      margin: { left: M, right: M },
      head: [['#', 'Name', 'Email', 'Mobile']],
      body: b.students.map((s, i) => [String(i + 1), plain(s.name) + (s.isActive ? '' : ' (inactive)'), s.email, s.mobile || '-']),
      headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold' },
      styles: { fontSize: 9, cellPadding: 5, textColor: INK, overflow: 'linebreak' },
      alternateRowStyles: { fillColor: [255, 247, 237] },
      columnStyles: { 0: { cellWidth: 26 }, 1: { cellWidth: 160 }, 3: { cellWidth: 95 } },
      didParseCell: (d) => {
        if (d.section === 'body' && !b.students[d.row.index]?.isActive) d.cell.styles.textColor = MUTED;
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 28;
  }

  // Page numbers
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 20, { align: 'right' });
    doc.text('Niklaus Meet', M, H - 20);
  }

  const slug = trainer.name.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'trainer';
  doc.save(`${slug}_students_${now.slice(0, 10)}.pdf`);
}
