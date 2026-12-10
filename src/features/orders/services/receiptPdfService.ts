import { Platform } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

import type { Order } from '../types/order.types';
import { buildReceiptHtml } from './receiptHtml';

export { buildReceiptHtml } from './receiptHtml';

export interface ReceiptFile {
  uri: string;
  fileName: string;
  shared: boolean;
}

function buildFileName(order: Order): string {
  const safeOrder = (order.orderNumber || order.id || 'orden')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `Boleta-${safeOrder || 'Eventia'}.pdf`;
}

function openReceiptOnWeb(html: string): void {
  const browserWindow = typeof window !== 'undefined' ? window : undefined;
  if (!browserWindow) {
    throw new Error('La impresión del comprobante no está disponible en este entorno.');
  }

  const printWindow = browserWindow.open('', '_blank');
  if (!printWindow) {
    throw new Error(
      'El navegador bloqueó la ventana de impresión. Habilita las ventanas emergentes e inténtalo de nuevo.',
    );
  }

  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  setTimeout(() => printWindow.print(), 350);
}

/**
 * Genera el PDF de la boleta a partir de los datos reales de la orden
 * (comprador, evento, entradas, pago y código QR devueltos por el backend).
 */
export async function generateReceiptPdf(order: Order): Promise<ReceiptFile | null> {
  const html = buildReceiptHtml(order);

  if (Platform.OS === 'web') {
    openReceiptOnWeb(html);
    return null;
  }

  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const fileName = buildFileName(order);

  try {
    // Import dinámico: expo-file-system no se usa en web.
    const { File, Paths } = await import('expo-file-system');
    const source = new File(uri);
    const target = new File(Paths.cache, fileName);
    if (target.exists) {
      target.delete();
    }
    await source.copy(target);
    return { uri: target.uri, fileName, shared: false };
  } catch {
    // Si el renombrado falla, el PDF original en caché sigue siendo válido.
    return { uri, fileName, shared: false };
  }
}

/**
 * Genera el PDF y abre la hoja nativa para compartirlo o guardarlo
 * (Archivos, Drive, WhatsApp, correo, etc.) desde el celular.
 */
export async function shareReceiptPdf(order: Order): Promise<ReceiptFile | null> {
  const receipt = await generateReceiptPdf(order);
  if (!receipt) return null;

  if (Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
    await Sharing.shareAsync(receipt.uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
      dialogTitle: `Boleta ${order.orderNumber} - Eventia`,
    });
    return { ...receipt, shared: true };
  }

  return receipt;
}

export default { buildReceiptHtml, generateReceiptPdf, shareReceiptPdf };
