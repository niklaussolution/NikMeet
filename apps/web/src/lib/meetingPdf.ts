import { api } from '@/lib/api';
import { formatDate, formatDuration, formatTime, type MeetingDetail } from '@/lib/meetings';

type Status = 'PRESENT' | 'ABSENT' | 'CUSTOM' | 'UNMARKED';

interface AttendanceData {
  summary: { total: number; present: number; absent: number; custom?: number; unmarked: number };
  rows: {
    participant: { id: string; name: string; email: string; mobile?: string | null };
    status: Status;
    remarks: string | null;
    evidence: { joined: boolean; firstJoinedAt: string | null; lastLeftAt: string | null; minutes: number };
  }[];
}

interface RosterData {
  attendees: {
    displayName: string;
    email: string;
    type: 'HOST' | 'LISTED' | 'UNLISTED';
    role: 'HOST' | 'COHOST' | 'PARTICIPANT';
    participantId: string | null;
    firstJoinedAt: string | null;
    lastLeftAt: string | null;
  }[];
}

export const BRAND: [number, number, number] = [234, 95, 12];
export const INK: [number, number, number] = [20, 17, 15];
export const MUTED: [number, number, number] = [100, 116, 139];

const statusText = (s: Status, remarks: string | null) =>
  s === 'PRESENT' ? 'Present' : s === 'ABSENT' ? 'Absent' : s === 'CUSTOM' ? remarks || 'Custom' : 'Not marked';

/** PDFs use the built-in font, which has no emoji or some symbols: keep text plain. */
export const plain = (s: string) => s.replace(/[^\x20-\x7E -ÿ–—’]/g, '').trim();

/**
 * A meeting report as a PDF: what the meeting was, when it ran, and one
 * table of everyone who joined or was expected, with their attendance.
 */
export async function downloadMeetingPdf(meetingId: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const m = await api<MeetingDetail>(`/meetings/${meetingId}`);
  const [att, roster] = await Promise.all([
    api<AttendanceData>(`/meetings/${meetingId}/attendance`).catch(() => null),
    api<RosterData>(`/meetings/${meetingId}/roster`).catch(() => null),
  ]);

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const M = 40;

  // Header band
  doc.setFillColor(...BRAND);
  doc.rect(0, 0, W, 78, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Niklaus Meet', M, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('Meeting report', M, 56);
  doc.text(`Generated ${formatDate(new Date().toISOString())}, ${formatTime(new Date().toISOString())}`, W - M, 56, { align: 'right' });

  // Title
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const title = doc.splitTextToSize(plain(m.title) || 'Meeting', W - 2 * M);
  doc.text(title, M, 110);
  let y = 110 + title.length * 18;

  const start = m.startedAt ?? m.scheduledStart;
  const end = m.endedAt ?? (m.status === 'LIVE' ? null : m.scheduledEnd);
  const ranMinutes = m.startedAt && m.endedAt ? Math.round((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 60000) : null;
  const statusLabel = { SCHEDULED: 'Scheduled', LIVE: 'Live now', ENDED: 'Ended', CANCELLED: 'Cancelled' }[m.status] ?? m.status;

  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    theme: 'plain',
    styles: { fontSize: 10, cellPadding: { top: 3, bottom: 3, left: 0, right: 8 }, textColor: INK },
    columnStyles: { 0: { cellWidth: 110, textColor: MUTED } },
    body: [
      ['Type', m.series ? `Class session (${plain(m.series.title)})` : m.kind === 'CLASS' ? 'Class' : 'General meeting'],
      ['Host', plain(m.host.name)],
      ['Date', formatDate(start)],
      ['Scheduled', `${formatTime(m.scheduledStart)} – ${formatTime(m.scheduledEnd)}`],
      ['Held', m.startedAt ? `${formatTime(m.startedAt)} – ${end ? formatTime(end) : 'still running'}` : 'Not started'],
      ...(ranMinutes !== null ? [['Duration', formatDuration(ranMinutes)]] : []),
      ['Status', statusLabel],
    ],
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;

  const heading = (text: string) => {
    if (y > doc.internal.pageSize.getHeight() - 120) {
      doc.addPage();
      y = 50;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text(text, M, y);
    y += 8;
  };

  // One table: everyone who joined, then expected people who did not, each with their attendance.
  const marks = new Map((att?.rows ?? []).map((r) => [r.participant.id, r]));
  const joined = (roster?.attendees ?? []).filter((a) => a.firstJoinedAt);
  const joinedListed = new Set(joined.map((a) => a.participantId).filter(Boolean));
  type Line = { name: string; email: string; mobile: string; role: string; joinedAt: string; leftAt: string; status: Status | null; remarks: string | null };
  const lines: Line[] = [
    ...joined.map((a) => {
      const mark = a.participantId ? marks.get(a.participantId) : undefined;
      return {
        name: a.displayName,
        email: a.email,
        mobile: mark?.participant.mobile || '-',
        role: a.role === 'HOST' ? 'Host' : a.role === 'COHOST' ? 'Co-host' : a.type === 'LISTED' ? 'Participant' : 'Guest',
        joinedAt: formatTime(a.firstJoinedAt!),
        leftAt: a.lastLeftAt ? formatTime(a.lastLeftAt) : '-',
        status: mark ? mark.status : null,
        remarks: mark?.remarks ?? null,
      };
    }),
    ...(att?.rows ?? [])
      .filter((r) => !joinedListed.has(r.participant.id))
      .map((r) => ({
        name: r.participant.name,
        email: r.participant.email,
        mobile: r.participant.mobile || '-',
        role: 'Participant',
        joinedAt: 'Did not join',
        leftAt: '-',
        status: r.status,
        remarks: r.remarks,
      })),
  ];

  heading(`Participants (${lines.length})`);
  if (att && att.rows.length > 0) {
    const s = att.summary;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    doc.text(`Present ${s.present}   |   Absent ${s.absent}   |   Custom ${s.custom ?? 0}   |   Not marked ${s.unmarked}   |   Expected ${s.total}`, M, y + 10);
    y += 14;
  }
  if (lines.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    doc.text('No one joined.', M, y + 12);
  } else {
    autoTable(doc, {
      startY: y + 4,
      margin: { left: M, right: M },
      head: [['#', 'Name', 'Email', 'Mobile', 'Role', 'Joined', 'Left', 'Attendance']],
      body: lines.map((l, i) => [
        String(i + 1),
        plain(l.name),
        l.email,
        l.mobile,
        l.role,
        l.joinedAt,
        l.leftAt,
        // Host and guests have no attendance.
        l.status ? plain(statusText(l.status, l.remarks)) : '-',
      ]),
      headStyles: { fillColor: BRAND, textColor: 255, fontStyle: 'bold' },
      styles: { fontSize: 8.5, cellPadding: 4.5, textColor: INK, overflow: 'linebreak' },
      alternateRowStyles: { fillColor: [255, 247, 237] },
      columnStyles: { 0: { cellWidth: 22 }, 3: { cellWidth: 70 }, 7: { fontStyle: 'bold' } },
      didParseCell: (d) => {
        if (d.section !== 'body') return;
        const l = lines[d.row.index];
        if (d.column.index === 5 && l?.joinedAt === 'Did not join') d.cell.styles.textColor = MUTED;
        if (d.column.index !== 7) return;
        const st = l?.status;
        d.cell.styles.textColor = st === 'PRESENT' ? [4, 120, 87] : st === 'ABSENT' ? [185, 28, 28] : st === 'CUSTOM' ? [109, 40, 217] : MUTED;
      },
    });
  }

  // Page numbers
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(`Page ${p} of ${pages}`, W - M, doc.internal.pageSize.getHeight() - 20, { align: 'right' });
    doc.text('Niklaus Meet', M, doc.internal.pageSize.getHeight() - 20);
  }

  const day = new Date(start).toISOString().slice(0, 10);
  const slug =
    m.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'meeting';
  doc.save(`meeting-${slug}-${day}.pdf`);
}
