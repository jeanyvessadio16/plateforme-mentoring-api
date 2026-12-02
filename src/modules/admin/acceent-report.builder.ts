import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

/**
 * Charte graphique officielle ACCEENT Mentoring
 */
export const ACCEENT_COLORS = {
  primaryNavy: '#0B1026',
  secondaryPlum: '#836182',
  accentLilac: '#D6A8D0',
  mutedSlate: '#45556C',
  zebraRow: '#F8F9FB',
  plumTint: '#F5EBF3',
  borderLight: '#E2E6EE',
  white: '#FFFFFF',
  successBg: '#DCFCE7',
  successText: '#14532D',
  warningBg: '#FEF3C7',
  warningText: '#92400E',
  dangerBg: '#FEE2E2',
  dangerText: '#991B1B',
} as const;

const EXCEL_ARGB = {
  primaryNavy: 'FF0B1026',
  secondaryPlum: 'FF836182',
  accentLilac: 'FFD6A8D0',
  mutedSlate: 'FF45556C',
  zebraRow: 'FFF8F9FB',
  plumTint: 'FFF5EBF3',
  borderLight: 'FFE2E6EE',
  white: 'FFFFFFFF',
  successBg: 'FFDCFCE7',
  successText: 'FF14532D',
  warningBg: 'FFFEF3C7',
  warningText: 'FF92400E',
  dangerBg: 'FFFEE2E2',
  dangerText: 'FF991B1B',
} as const;

let cachedLogoBuffer: Buffer | null | undefined;

export function loadAcceentLogoBuffer(): Buffer | null {
  if (cachedLogoBuffer !== undefined) {
    return cachedLogoBuffer;
  }

  const candidates = [
    resolve(import.meta.dirname, '../../assets/logo-acceent-violet.png'),
    resolve(process.cwd(), 'src/assets/logo-acceent-violet.png'),
    resolve(process.cwd(), 'dist/assets/logo-acceent-violet.png'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      try {
        cachedLogoBuffer = readFileSync(candidate);
        return cachedLogoBuffer;
      } catch {
        // Fallback silencieux si lecture impossible
      }
    }
  }

  cachedLogoBuffer = null;
  return null;
}

function unknownToString(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return String(value);
  }
  if (value instanceof Date) {
    return formatFrenchDateTime(value);
  }
  return JSON.stringify(value);
}

export function sanitizeSpreadsheetText(value: unknown): string {
  const str = unknownToString(value);
  if (/^[\t\r\n ]*[=+\-@|]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function pdfSafeText(value: unknown): string {
  if (value === null || value === undefined) {
    return '—';
  }
  const str = unknownToString(value)
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(/[•·]/g, '-')
    .trim();
  return str.length > 0 ? str : '—';
}

export function formatFrenchDateTime(date: Date | string): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return String(date);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function formatRoleFr(role: string | null | undefined): string {
  switch (role) {
    case 'BENEFICIAIRE':
      return 'Bénéficiaire';
    case 'MENTOR':
      return 'Mentor';
    case 'EXPERT':
      return 'Expert';
    case 'PARTENAIRE':
      return 'Partenaire';
    case 'ADMIN':
      return 'Administrateur';
    default:
      return role || 'Non renseigné';
  }
}

export function formatStatusFr(status: string | null | undefined): string {
  switch (status) {
    case 'ACTIVE':
      return 'Actif';
    case 'PENDING':
      return 'En attente';
    case 'SUSPENDED':
      return 'Suspendu';
    case 'REJECTED':
      return 'Refusé';
    default:
      return status || '—';
  }
}

export function formatGenderFr(sexe: string | null | undefined): string {
  if (sexe === 'FEMME') return 'Femme';
  if (sexe === 'HOMME') return 'Homme';
  return 'Non renseigné';
}

export function formatResidenceFr(milieu: string | null | undefined): string {
  if (milieu === 'RURAL') return 'Rural';
  if (milieu === 'URBAIN') return 'Urbain';
  return 'Non renseigné';
}

function getColumnLetter(colNumber: number): string {
  let temp = colNumber;
  let letter = '';
  while (temp > 0) {
    const mod = (temp - 1) % 26;
    letter = String.fromCharCode(65 + mod) + letter;
    temp = Math.floor((temp - 1) / 26);
  }
  return letter;
}

export interface BrandedExcelColumn {
  header: string;
  key: string;
  width: number;
  align?: 'left' | 'center' | 'right';
  isStatus?: boolean;
  isHighlight?: boolean;
}

export interface BrandedExcelSheetSpec {
  sheetName: string;
  title: string;
  subtitle: string;
  summaryText: string;
  columns: BrandedExcelColumn[];
  rows: Array<Record<string, string | number>>;
  footerLabel?: string;
}

export async function buildBrandedExcelBuffer(
  sheets: BrandedExcelSheetSpec[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'ACCEENT Mentoring';
  workbook.company = 'ACCEENT';
  workbook.created = new Date();
  workbook.modified = new Date();

  const logoBuffer = loadAcceentLogoBuffer();
  const logoImageId = logoBuffer
    ? workbook.addImage({
        buffer: logoBuffer as unknown as ExcelJS.Buffer,
        extension: 'png',
      })
    : null;

  const generatedLabel = `Généré le ${formatFrenchDateTime(new Date())} UTC · Plateforme Digitale ACCEENT Mentoring`;

  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(spec.sheetName, {
      views: [{ state: 'frozen', ySplit: 6, showGridLines: false }],
      pageSetup: {
        paperSize: 9,
        orientation: spec.columns.length > 5 ? 'landscape' : 'portrait',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    const colCount = Math.max(2, spec.columns.length);
    const lastColLetter = getColumnLetter(colCount);

    // Configurer les largeurs de colonnes sans écraser les lignes 1..5
    sheet.columns = spec.columns.map((col) => ({
      key: col.key,
      width: col.width,
    }));

    // Lignes 1 à 3 : Bandeau d'en-tête ACCEENT avec logo
    sheet.getRow(1).height = 24;
    sheet.getRow(2).height = 20;
    sheet.getRow(3).height = 18;

    for (let r = 1; r <= 3; r++) {
      for (let c = 1; c <= colCount; c++) {
        const cell = sheet.getCell(r, c);
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: EXCEL_ARGB.white },
        };
        if (r === 3) {
          cell.border = {
            bottom: { style: 'medium', color: { argb: EXCEL_ARGB.secondaryPlum } },
          };
        }
      }
    }

    const titleStartCol = colCount >= 4 ? 3 : 2;
    const titleStartLetter = getColumnLetter(titleStartCol);

    if (logoImageId !== null) {
      sheet.addImage(logoImageId, {
        tl: { col: 0.12, row: 0.12 },
        ext: { width: 108, height: 72 },
      });
    } else {
      const brandCell = sheet.getCell('A1');
      brandCell.value = 'ACCEENT';
      brandCell.font = {
        name: 'Calibri',
        size: 16,
        bold: true,
        color: { argb: EXCEL_ARGB.secondaryPlum },
      };
    }

    if (titleStartCol <= colCount) {
      sheet.mergeCells(`${titleStartLetter}1:${lastColLetter}1`);
      sheet.mergeCells(`${titleStartLetter}2:${lastColLetter}2`);
      sheet.mergeCells(`${titleStartLetter}3:${lastColLetter}3`);
    }

    const titleCell = sheet.getCell(`${titleStartLetter}1`);
    titleCell.value = spec.title;
    titleCell.font = {
      name: 'Calibri',
      size: 15,
      bold: true,
      color: { argb: EXCEL_ARGB.primaryNavy },
    };
    titleCell.alignment = { vertical: 'bottom', horizontal: 'left' };

    const subtitleCell = sheet.getCell(`${titleStartLetter}2`);
    subtitleCell.value = spec.subtitle;
    subtitleCell.font = {
      name: 'Calibri',
      size: 10.5,
      bold: true,
      color: { argb: EXCEL_ARGB.secondaryPlum },
    };
    subtitleCell.alignment = { vertical: 'middle', horizontal: 'left' };

    const metaCell = sheet.getCell(`${titleStartLetter}3`);
    metaCell.value = generatedLabel;
    metaCell.font = {
      name: 'Calibri',
      size: 9,
      italic: true,
      color: { argb: EXCEL_ARGB.mutedSlate },
    };
    metaCell.alignment = { vertical: 'top', horizontal: 'left' };

    // Ligne 4 : Bandeau récapitulatif lilas ACCEENT
    sheet.mergeCells(`A4:${lastColLetter}4`);
    const summaryRow = sheet.getRow(4);
    summaryRow.height = 24;
    const summaryCell = sheet.getCell('A4');
    summaryCell.value = spec.summaryText;
    summaryCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_ARGB.plumTint },
    };
    summaryCell.font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: EXCEL_ARGB.primaryNavy },
    };
    summaryCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    summaryCell.border = {
      bottom: { style: 'thin', color: { argb: EXCEL_ARGB.accentLilac } },
    };

    // Ligne 5 : Espacement respirant
    sheet.getRow(5).height = 8;

    // Ligne 6 : En-tête du tableau aux couleurs ACCEENT (#0B1026)
    const headerRow = sheet.getRow(6);
    headerRow.height = 28;
    spec.columns.forEach((col, index) => {
      const cell = headerRow.getCell(index + 1);
      cell.value = col.header;
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: EXCEL_ARGB.primaryNavy },
      };
      cell.font = {
        name: 'Calibri',
        size: 10.5,
        bold: true,
        color: { argb: EXCEL_ARGB.white },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: col.align ?? 'left',
        indent: col.align === 'center' || col.align === 'right' ? 0 : 1,
      };
      cell.border = {
        top: { style: 'thin', color: { argb: EXCEL_ARGB.primaryNavy } },
        bottom: { style: 'medium', color: { argb: EXCEL_ARGB.accentLilac } },
        left: { style: 'thin', color: { argb: 'FF1E294B' } },
        right: { style: 'thin', color: { argb: 'FF1E294B' } },
      };
    });

    sheet.autoFilter = {
      from: 'A6',
      to: `${lastColLetter}6`,
    };

    // Lignes de données (7..N)
    spec.rows.forEach((rowData, rowIndex) => {
      const excelRowNumber = 7 + rowIndex;
      const row = sheet.getRow(excelRowNumber);
      row.height = 22;
      const isZebra = rowIndex % 2 === 1;
      const defaultBg = isZebra ? EXCEL_ARGB.zebraRow : EXCEL_ARGB.white;

      spec.columns.forEach((col, colIndex) => {
        const cell = row.getCell(colIndex + 1);
        const rawVal = rowData[col.key];
        cell.value =
          typeof rawVal === 'number'
            ? rawVal
            : sanitizeSpreadsheetText(rawVal ?? '');

        let cellBg: string = defaultBg;
        let fontColor: string = EXCEL_ARGB.primaryNavy;
        let isBold = Boolean(col.isHighlight);

        if (col.isHighlight) {
          fontColor = EXCEL_ARGB.secondaryPlum;
        }

        if (col.isStatus) {
          const statusStr = String(rawVal ?? '');
          isBold = true;
          if (statusStr === 'Actif') {
            cellBg = EXCEL_ARGB.successBg;
            fontColor = EXCEL_ARGB.successText;
          } else if (statusStr === 'En attente') {
            cellBg = EXCEL_ARGB.warningBg;
            fontColor = EXCEL_ARGB.warningText;
          } else if (statusStr === 'Suspendu' || statusStr === 'Refusé') {
            cellBg = EXCEL_ARGB.dangerBg;
            fontColor = EXCEL_ARGB.dangerText;
          }
        }

        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: cellBg },
        };
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: isBold,
          color: { argb: fontColor },
        };
        cell.alignment = {
          vertical: 'middle',
          horizontal: col.align ?? 'left',
          indent: col.align === 'center' || col.align === 'right' ? 0 : 1,
          wrapText: false,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: EXCEL_ARGB.borderLight } },
          bottom: { style: 'thin', color: { argb: EXCEL_ARGB.borderLight } },
          left: { style: 'thin', color: { argb: EXCEL_ARGB.borderLight } },
          right: { style: 'thin', color: { argb: EXCEL_ARGB.borderLight } },
        };
      });
    });

    // Ligne de pied de tableau
    const footerRowIndex = 7 + spec.rows.length;
    sheet.mergeCells(`A${footerRowIndex}:${lastColLetter}${footerRowIndex}`);
    const footerRow = sheet.getRow(footerRowIndex);
    footerRow.height = 24;
    const footerCell = sheet.getCell(`A${footerRowIndex}`);
    footerCell.value =
      spec.footerLabel ??
      `Total : ${spec.rows.length} ligne(s) exportée(s) — ACCEENT Mentoring`;
    footerCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_ARGB.plumTint },
    };
    footerCell.font = {
      name: 'Calibri',
      size: 9.5,
      bold: true,
      color: { argb: EXCEL_ARGB.primaryNavy },
    };
    footerCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    footerCell.border = {
      top: { style: 'medium', color: { argb: EXCEL_ARGB.secondaryPlum } },
      bottom: { style: 'thin', color: { argb: EXCEL_ARGB.accentLilac } },
    };
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer as ArrayBuffer);
}

export interface BrandedPdfKpiPill {
  label: string;
  value: string;
}

export interface BrandedPdfTableColumn {
  header: string;
  key: string;
  widthRatio: number;
  align?: 'left' | 'center' | 'right';
  isStatus?: boolean;
  isHighlight?: boolean;
}

export interface BrandedPdfTableSection {
  sectionTitle?: string;
  columns: BrandedPdfTableColumn[];
  rows: Array<Record<string, string | number>>;
}

export interface BrandedPdfReportOptions {
  orientation?: 'portrait' | 'landscape';
  title: string;
  subtitle: string;
  kpiPills: BrandedPdfKpiPill[];
  sections: BrandedPdfTableSection[];
}

export async function buildBrandedPdfBuffer(
  options: BrandedPdfReportOptions,
): Promise<Buffer> {
  const margin = 34;
  const doc = new PDFDocument({
    size: 'A4',
    layout: options.orientation ?? 'portrait',
    margin,
    bufferPages: true,
    info: {
      Title: options.title,
      Author: 'ACCEENT Mentoring',
      Creator: 'ACCEENT Mentoring API',
    },
  });

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const pdfPromise = new Promise<Buffer>((resolvePromise, rejectPromise) => {
    doc.on('end', () => resolvePromise(Buffer.concat(chunks)));
    doc.on('error', rejectPromise);
  });

  const logoBuffer = loadAcceentLogoBuffer();
  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = pageHeight - 48;
  const generatedStr = `Généré le ${formatFrenchDateTime(new Date())} UTC`;

  const drawMainHeader = (): number => {
    const bannerY = margin;
    const bannerH = 70;

    // Bandeau principal Navy #0B1026
    doc
      .save()
      .roundedRect(margin, bannerY, contentWidth, bannerH, 10)
      .fill(ACCEENT_COLORS.primaryNavy)
      .restore();

    // Liseré bas Plum #836182 & Lilas #D6A8D0
    doc
      .save()
      .rect(margin + 10, bannerY + bannerH - 4, contentWidth - 20, 4)
      .fill(ACCEENT_COLORS.accentLilac)
      .restore();

    // Médaillon blanc accueillant le logo officiel ACCEENT
    const logoBoxX = margin + 12;
    const logoBoxY = bannerY + 9;
    const logoBoxW = 86;
    const logoBoxH = 50;
    doc
      .save()
      .roundedRect(logoBoxX, logoBoxY, logoBoxW, logoBoxH, 7)
      .fill(ACCEENT_COLORS.white)
      .restore();

    if (logoBuffer) {
      try {
        doc.image(logoBuffer, logoBoxX + 4, logoBoxY + 2, {
          fit: [logoBoxW - 8, logoBoxH - 4],
          align: 'center',
          valign: 'center',
        });
      } catch {
        doc
          .fillColor(ACCEENT_COLORS.secondaryPlum)
          .font('Helvetica-Bold')
          .fontSize(11)
          .text('ACCEENT', logoBoxX, logoBoxY + 18, {
            width: logoBoxW,
            align: 'center',
          });
      }
    } else {
      doc
        .fillColor(ACCEENT_COLORS.secondaryPlum)
        .font('Helvetica-Bold')
        .fontSize(11)
        .text('ACCEENT', logoBoxX, logoBoxY + 18, {
          width: logoBoxW,
          align: 'center',
        });
    }

    // Titre & sous-titre
    const textX = logoBoxX + logoBoxW + 14;
    const textW = contentWidth - logoBoxW - 38;
    doc
      .fillColor(ACCEENT_COLORS.white)
      .font('Helvetica-Bold')
      .fontSize(14)
      .text(pdfSafeText(options.title), textX, bannerY + 13, {
        width: textW,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .fillColor(ACCEENT_COLORS.accentLilac)
      .font('Helvetica')
      .fontSize(9.5)
      .text(pdfSafeText(options.subtitle), textX, bannerY + 33, {
        width: textW,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .fillColor('#CBD5E1')
      .font('Helvetica')
      .fontSize(8)
      .text(pdfSafeText(generatedStr), textX, bannerY + 49, {
        width: textW,
        lineBreak: false,
      });

    let cursorY = bannerY + bannerH + 12;

    // Cartes KPI synthétiques
    if (options.kpiPills.length > 0) {
      const gap = 8;
      const count = options.kpiPills.length;
      const cardW = (contentWidth - gap * (count - 1)) / count;
      const cardH = 42;

      options.kpiPills.forEach((pill, idx) => {
        const cardX = margin + idx * (cardW + gap);
        doc
          .save()
          .roundedRect(cardX, cursorY, cardW, cardH, 6)
          .fillAndStroke(ACCEENT_COLORS.zebraRow, ACCEENT_COLORS.borderLight)
          .restore();

        doc
          .save()
          .rect(cardX + 6, cursorY, cardW - 12, 2.5)
          .fill(
            idx % 2 === 0
              ? ACCEENT_COLORS.secondaryPlum
              : ACCEENT_COLORS.primaryNavy,
          )
          .restore();

        doc
          .fillColor(ACCEENT_COLORS.mutedSlate)
          .font('Helvetica-Bold')
          .fontSize(7)
          .text(pdfSafeText(pill.label).toUpperCase(), cardX + 8, cursorY + 8, {
            width: cardW - 16,
            lineBreak: false,
            ellipsis: true,
          });

        doc
          .fillColor(ACCEENT_COLORS.primaryNavy)
          .font('Helvetica-Bold')
          .fontSize(12)
          .text(pdfSafeText(pill.value), cardX + 8, cursorY + 21, {
            width: cardW - 16,
            lineBreak: false,
            ellipsis: true,
          });
      });

      cursorY += cardH + 14;
    }

    return cursorY;
  };

  const drawContinuationHeader = (): number => {
    const barY = margin;
    const barH = 26;
    doc
      .save()
      .roundedRect(margin, barY, contentWidth, barH, 5)
      .fill(ACCEENT_COLORS.plumTint)
      .restore();

    doc
      .fillColor(ACCEENT_COLORS.primaryNavy)
      .font('Helvetica-Bold')
      .fontSize(9)
      .text(
        `ACCEENT Mentoring — ${pdfSafeText(options.title)} (suite)`,
        margin + 10,
        barY + 8,
        { width: contentWidth - 20, lineBreak: false, ellipsis: true },
      );

    return barY + barH + 10;
  };

  const drawTableHeader = (
    y: number,
    cols: Array<BrandedPdfTableColumn & { computedWidth: number }>,
  ): number => {
    const headerH = 22;
    doc
      .save()
      .rect(margin, y, contentWidth, headerH)
      .fill(ACCEENT_COLORS.primaryNavy)
      .restore();

    doc
      .save()
      .rect(margin, y + headerH - 2, contentWidth, 2)
      .fill(ACCEENT_COLORS.accentLilac)
      .restore();

    let colX = margin;
    for (const col of cols) {
      doc
        .fillColor(ACCEENT_COLORS.white)
        .font('Helvetica-Bold')
        .fontSize(8)
        .text(pdfSafeText(col.header), colX + 5, y + 6.5, {
          width: col.computedWidth - 10,
          align: col.align ?? 'left',
          lineBreak: false,
          ellipsis: true,
        });
      colX += col.computedWidth;
    }

    return y + headerH;
  };

  let currentY = drawMainHeader();

  for (const section of options.sections) {
    const ratioSum =
      section.columns.reduce((acc, c) => acc + c.widthRatio, 0) || 1;
    const computedCols = section.columns.map((col) => ({
      ...col,
      computedWidth: (col.widthRatio / ratioSum) * contentWidth,
    }));

    if (currentY + 56 > bottomLimit) {
      doc.addPage();
      currentY = drawContinuationHeader();
    }

    if (section.sectionTitle) {
      doc
        .save()
        .rect(margin, currentY + 1, 3.5, 13)
        .fill(ACCEENT_COLORS.secondaryPlum)
        .restore();

      doc
        .fillColor(ACCEENT_COLORS.primaryNavy)
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .text(pdfSafeText(section.sectionTitle), margin + 9, currentY + 1.5, {
          width: contentWidth - 10,
          lineBreak: false,
        });
      currentY += 19;
    }

    currentY = drawTableHeader(currentY, computedCols);

    if (section.rows.length === 0) {
      const emptyH = 24;
      doc
        .save()
        .rect(margin, currentY, contentWidth, emptyH)
        .fillAndStroke(ACCEENT_COLORS.zebraRow, ACCEENT_COLORS.borderLight)
        .restore();
      doc
        .fillColor(ACCEENT_COLORS.mutedSlate)
        .font('Helvetica')
        .fontSize(8.5)
        .text('Aucune donnée enregistrée pour cette section.', margin + 8, currentY + 7, {
          width: contentWidth - 16,
          align: 'center',
          lineBreak: false,
        });
      currentY += emptyH + 14;
      continue;
    }

    const rowH = 20;
    section.rows.forEach((row, rowIndex) => {
      if (currentY + rowH > bottomLimit) {
        doc.addPage();
        currentY = drawContinuationHeader();
        currentY = drawTableHeader(currentY, computedCols);
      }

      const bg =
        rowIndex % 2 === 1 ? ACCEENT_COLORS.zebraRow : ACCEENT_COLORS.white;

      doc
        .save()
        .rect(margin, currentY, contentWidth, rowH)
        .fillAndStroke(bg, ACCEENT_COLORS.borderLight)
        .restore();

      let colX = margin;
      for (const col of computedCols) {
        const textVal = pdfSafeText(row[col.key]);

        if (col.isStatus) {
          let pillBg: string = ACCEENT_COLORS.plumTint;
          let pillFg: string = ACCEENT_COLORS.primaryNavy;
          if (textVal === 'Actif') {
            pillBg = ACCEENT_COLORS.successBg;
            pillFg = ACCEENT_COLORS.successText;
          } else if (textVal === 'En attente') {
            pillBg = ACCEENT_COLORS.warningBg;
            pillFg = ACCEENT_COLORS.warningText;
          } else if (textVal === 'Suspendu' || textVal === 'Refusé') {
            pillBg = ACCEENT_COLORS.dangerBg;
            pillFg = ACCEENT_COLORS.dangerText;
          }

          const pillW = Math.min(col.computedWidth - 10, 56);
          const pillX =
            col.align === 'center'
              ? colX + (col.computedWidth - pillW) / 2
              : colX + 5;
          doc
            .save()
            .roundedRect(pillX, currentY + 3.5, pillW, 13, 6)
            .fill(pillBg)
            .restore();
          doc
            .fillColor(pillFg)
            .font('Helvetica-Bold')
            .fontSize(7.2)
            .text(textVal, pillX + 2, currentY + 6.2, {
              width: pillW - 4,
              align: 'center',
              lineBreak: false,
              ellipsis: true,
            });
        } else {
          doc
            .fillColor(
              col.isHighlight
                ? ACCEENT_COLORS.secondaryPlum
                : ACCEENT_COLORS.primaryNavy,
            )
            .font(col.isHighlight ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(8)
            .text(textVal, colX + 5, currentY + 6, {
              width: col.computedWidth - 10,
              align: col.align ?? 'left',
              lineBreak: false,
              ellipsis: true,
            });
        }

        colX += col.computedWidth;
      }

      currentY += rowH;
    });

    currentY += 14;
  }

  // Numérotation et pied de page ACCEENT sur toutes les pages
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const footerLineY = pageHeight - 30;

    doc
      .save()
      .moveTo(margin, footerLineY)
      .lineTo(pageWidth - margin, footerLineY)
      .lineWidth(0.75)
      .strokeColor(ACCEENT_COLORS.accentLilac)
      .stroke()
      .restore();

    doc
      .fillColor(ACCEENT_COLORS.mutedSlate)
      .font('Helvetica')
      .fontSize(7.5)
      .text(
        'ACCEENT Mentoring — Document administratif officiel',
        margin,
        footerLineY + 7,
        { width: contentWidth * 0.7, align: 'left', lineBreak: false },
      );

    doc
      .fillColor(ACCEENT_COLORS.secondaryPlum)
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .text(
        `Page ${i + 1} sur ${range.count}`,
        margin + contentWidth * 0.7,
        footerLineY + 7,
        { width: contentWidth * 0.3, align: 'right', lineBreak: false },
      );
  }

  doc.end();
  return pdfPromise;
}
