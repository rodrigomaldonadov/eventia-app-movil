import { useCallback, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';

import type { Order } from '../types/order.types';
import { shareReceiptPdf } from '../services/receiptPdfService';

/**
 * Genera y comparte la boleta PDF de una orden.
 * En iOS/Android abre la hoja nativa para guardar en Archivos o compartir.
 */
export function useReceiptDownload() {
  const [downloadingOrderId, setDownloadingOrderId] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const downloadReceipt = useCallback(async (order: Order) => {
    if (inFlightRef.current) return;

    inFlightRef.current = true;
    setDownloadingOrderId(order.id);

    try {
      const receipt = await shareReceiptPdf(order);

      if (Platform.OS === 'web') {
        Alert.alert(
          'Boleta lista',
          'Se abrió el diálogo de impresión. Elige "Guardar como PDF" para conservar tu comprobante.',
        );
        return;
      }

      if (receipt && !receipt.shared) {
        Alert.alert(
          'Boleta generada',
          `El PDF se generó como ${receipt.fileName}, pero este dispositivo no permite abrir el menú para compartirlo.`,
        );
      }
    } catch (error: any) {
      Alert.alert(
        'No se pudo generar la boleta',
        error?.message || 'Verifica el espacio disponible en tu dispositivo e inténtalo nuevamente.',
      );
    } finally {
      inFlightRef.current = false;
      setDownloadingOrderId(null);
    }
  }, []);

  const isDownloading = useCallback(
    (orderId?: string) => Boolean(orderId && downloadingOrderId === orderId),
    [downloadingOrderId],
  );

  return { downloadReceipt, isDownloading };
}

export default useReceiptDownload;
