import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch as expoFetch } from 'expo/fetch';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import api from './api';
import eventService from './eventService';
import type { DashboardMetrics } from './eventStorage';

export type AdminExportFormat = 'xlsx' | 'csv';

export interface AdminExportResult {
  format: AdminExportFormat;
  filename: string;
  /** true cuando el Excel no estuvo disponible y se exportó CSV. */
  fallback: boolean;
  /** true cuando se abrió la hoja nativa de compartir. En web se descarga directamente. */
  shared: boolean;
  message?: string;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_MIME = 'text/csv';

function mimeFor(format: AdminExportFormat): string {
  return format === 'xlsx' ? XLSX_MIME : CSV_MIME;
}

function timestampForFile(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '_',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const session = await AsyncStorage.getItem('@eventia_session_v1');
    if (session) {
      const parsed = JSON.parse(session);
      if (parsed?.token) {
        return { Authorization: `Bearer ${parsed.token}` };
      }
    }
  } catch {
    // La exportación puede funcionar sin token porque /admin/** es público en el backend actual.
  }
  return {};
}

function parseFilename(contentDisposition: string | null, format: AdminExportFormat): string {
  if (contentDisposition) {
    const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(contentDisposition);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1]);
      } catch {
        // Continuar con los otros formatos de cabecera.
      }
    }

    const plainMatch = /filename="?([^";]+)"?/i.exec(contentDisposition);
    if (plainMatch?.[1]) {
      return plainMatch[1].trim();
    }
  }
  return `eventia_reporte_${timestampForFile()}.${format}`;
}

async function fetchReportFromBackend(format: AdminExportFormat): Promise<{
  bytes: Uint8Array;
  filename: string;
}> {
  const baseUrl = String(api.defaults.baseURL ?? '').replace(/\/$/, '');
  const headers = await getAuthHeaders();
  const response = await expoFetch(
    `${baseUrl}/admin/dashboard/export?format=${encodeURIComponent(format)}`,
    { headers },
  );

  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).trim();
    } catch {
      // Sin detalle adicional del servidor.
    }
    throw new Error(
      detail ||
        `El servidor respondió ${response.status} al generar el reporte ${format.toUpperCase()}.`,
    );
  }

  const bytes = await response.bytes();
  if (!bytes || bytes.length === 0) {
    throw new Error('El servidor devolvió un archivo vacío.');
  }

  return {
    bytes,
    filename: parseFilename(response.headers.get('content-disposition'), format),
  };
}

async function deliverFile(
  bytes: Uint8Array,
  filename: string,
  format: AdminExportFormat,
): Promise<boolean> {
  if (Platform.OS === 'web') {
    const blob = new Blob([bytes as unknown as BlobPart], { type: mimeFor(format) });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return false;
  }

  // Import dinámico: expo-file-system no tiene implementación real en web.
  const { File, Paths } = await import('expo-file-system');
  const file = new File(Paths.cache, filename);
  if (file.exists) {
    file.delete();
  }
  file.create();
  file.write(bytes);

  if (!(await Sharing.isAvailableAsync())) {
    throw new Error(
      `El dispositivo no permite compartir archivos. El reporte quedó guardado en: ${file.uri}`,
    );
  }

  await Sharing.shareAsync(file.uri, {
    mimeType: mimeFor(format),
    dialogTitle: format === 'xlsx' ? 'Compartir reporte Excel' : 'Compartir reporte CSV',
    UTI:
      format === 'xlsx'
        ? 'org.openxmlformats.spreadsheetml.sheet'
        : 'public.comma-separated-values-text',
  });

  return true;
}

function escapeCsv(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (text.includes(';') || text.includes('"') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function appendCsvRow(rows: string[], ...values: unknown[]): void {
  rows.push(values.map(escapeCsv).join(';'));
}

function numberCsv(value?: number | null): string {
  return value === null || value === undefined ? '0' : String(value);
}

function moneyCsv(value?: number | null): string {
  return (value ?? 0).toFixed(2);
}

/**
 * Genera un CSV local con las métricas ya cargadas en el panel.
 * Se usa únicamente si fallan tanto el .xlsx como el CSV del backend.
 */
export function buildLocalCsv(metrics: DashboardMetrics): { content: string; filename: string } {
  const rows: string[] = [];
  const sales = metrics.salesByCategory ?? { general: 0, vip: 0, vipPlus: 0 };
  const revenue = metrics.revenueByCategory ?? { general: 0, vip: 0, vipPlus: 0 };
  const events = metrics.stockMetrics ?? [];

  // BOM + hint para que Excel en español abra las columnas correctamente.
  rows.push('\uFEFFsep=;');
  appendCsvRow(rows, 'EVENTIA - REPORTE ADMINISTRATIVO');
  appendCsvRow(rows, 'Generado', new Date().toLocaleString('es-PE'));
  appendCsvRow(rows, 'Fuente', '/admin/dashboard - datos reales del backend');
  appendCsvRow(rows);

  appendCsvRow(rows, 'MÉTRICAS GENERALES');
  appendCsvRow(rows, 'Métrica', 'Valor');
  appendCsvRow(rows, 'Ingresos totales recaudados', moneyCsv(metrics.totalRevenue));
  appendCsvRow(rows, 'Tickets vendidos', numberCsv(metrics.totalTicketsSold));
  appendCsvRow(rows, 'Eventos activos', numberCsv(events.length));
  appendCsvRow(rows);

  appendCsvRow(rows, 'VENTAS POR CATEGORÍA DE ENTRADA');
  appendCsvRow(rows, 'Categoría', 'Tickets vendidos', 'Ingresos (PEN)');
  appendCsvRow(rows, 'General', numberCsv(sales.general), moneyCsv(revenue.general));
  appendCsvRow(rows, 'VIP', numberCsv(sales.vip), moneyCsv(revenue.vip));
  appendCsvRow(rows, 'VIP+', numberCsv(sales.vipPlus), moneyCsv(revenue.vipPlus));
  appendCsvRow(rows);

  appendCsvRow(rows, 'EVENTOS ACTIVOS');
  appendCsvRow(
    rows,
    'Evento',
    'Categoría',
    'Stock inicial',
    'Stock disponible',
    'Tickets vendidos',
    'Ingresos (PEN)',
    '% Ocupación',
  );

  let totalInitial = 0;
  let totalAvailable = 0;
  let totalSold = 0;
  let totalRevenue = 0;

  for (const event of events) {
    totalInitial += event.totalInitialStock ?? 0;
    totalAvailable += event.currentAvailableStock ?? 0;
    totalSold += event.ticketsSold ?? 0;
    totalRevenue += event.revenue ?? 0;

    appendCsvRow(
      rows,
      event.title,
      event.category,
      numberCsv(event.totalInitialStock),
      numberCsv(event.currentAvailableStock),
      numberCsv(event.ticketsSold),
      moneyCsv(event.revenue),
      `${event.percentSold ?? 0}%`,
    );
  }

  appendCsvRow(
    rows,
    'TOTAL EVENTOS ACTIVOS',
    '',
    numberCsv(totalInitial),
    numberCsv(totalAvailable),
    numberCsv(totalSold),
    moneyCsv(totalRevenue),
    totalInitial > 0 ? `${Math.round((totalSold / totalInitial) * 100)}%` : '0%',
  );

  return {
    content: rows.join('\r\n') + '\r\n',
    filename: `eventia_reporte_${timestampForFile()}.csv`,
  };
}

/**
 * Exporta el reporte administrativo.
 *
 * 1. Intenta el .xlsx generado por el backend con Apache POI.
 * 2. Si falla, intenta el CSV generado por el backend.
 * 3. Si ambos fallan, genera un CSV local con las métricas del panel.
 *
 * En móvil abre la hoja de compartir (guardar en Archivos, Drive, correo, etc.).
 * En web descarga el archivo directamente en el navegador.
 */
export async function exportAdminReport(options?: {
  metrics?: DashboardMetrics | null;
}): Promise<AdminExportResult> {
  let xlsxError: unknown = null;

  try {
    const { bytes, filename } = await fetchReportFromBackend('xlsx');
    const shared = await deliverFile(bytes, filename, 'xlsx');
    return { format: 'xlsx', filename, fallback: false, shared };
  } catch (error) {
    xlsxError = error;
    console.warn('[AdminExport] Falló el Excel, se intentará CSV:', error);
  }

  try {
    const { bytes, filename } = await fetchReportFromBackend('csv');
    const shared = await deliverFile(bytes, filename, 'csv');
    return {
      format: 'csv',
      filename,
      fallback: true,
      shared,
      message: 'El Excel no estuvo disponible; se exportó el reporte en CSV.',
    };
  } catch (csvError) {
    console.warn('[AdminExport] Falló el CSV del backend, se intentará CSV local:', csvError);

    try {
      const metrics = options?.metrics ?? (await eventService.getDashboardMetrics());
      const { content, filename } = buildLocalCsv(metrics);
      const bytes = new TextEncoder().encode(content);
      const shared = await deliverFile(bytes, filename, 'csv');
      const xlsxMessage = xlsxError instanceof Error ? xlsxError.message : String(xlsxError);
      return {
        format: 'csv',
        filename,
        fallback: true,
        shared,
        message: `Se exportó un CSV local porque el backend no pudo generar el Excel. Detalle: ${xlsxMessage}`,
      };
    } catch (localError) {
      const xlsxMessage = xlsxError instanceof Error ? xlsxError.message : String(xlsxError);
      const localMessage = localError instanceof Error ? localError.message : String(localError);
      throw new Error(
        `No se pudo exportar el reporte. Excel: ${xlsxMessage}. CSV local: ${localMessage}`,
      );
    }
  }
}

export default exportAdminReport;
