# Boleta PDF de tickets (Integrante 2)

## Qué se implementó

- Generación de **una boleta PDF por orden de compra** desde la app móvil.
- Datos tomados de la orden real devuelta por el backend (`GET /orders/my-orders`), sin datos de prueba hardcodeados:
  - Comprador: nombre, correo y documento.
  - Evento: título, fecha, hora y lugar.
  - Entradas: tipo, cantidad, precio unitario y total por línea.
  - Totales: subtotal, IGV 18 % (incluido) y total pagado.
  - Pago: método, estado, fecha de compra, transacción y código de autorización (cuando existen).
  - Orden: número de orden (`EV-<id>`), ID interno del backend y **código QR real del ticket**.
- Botón **“Descargar boleta”** en:
  - La tarjeta de la orden (vista colapsada y detalle expandido).
  - El detalle del ticket / modal del pase QR.
- Hoja nativa de compartir de iOS/Android (`expo-sharing`): permite guardar en Archivos, Drive, WhatsApp, correo, etc.
- Aviso explícito en el PDF y en la interfaz: **comprobante interno, no es una boleta electrónica SUNAT**.

## Archivos principales

| Archivo | Rol |
| --- | --- |
| `src/features/orders/services/receiptHtml.ts` | Construye el HTML A4 de la boleta y el QR local. |
| `src/features/orders/services/receiptPdfService.ts` | Genera el PDF, lo renombra y abre la hoja de compartir. |
| `src/features/orders/hooks/use-receipt-download.ts` | Estado de descarga, manejo de errores y avisos. |
| `src/features/orders/components/PurchasedOrderCard.tsx` | Botón en la tarjeta de la orden. |
| `src/features/orders/components/TicketQrModal.tsx` | Botón en el detalle del ticket. |
| `src/features/orders/components/HeroTicketPass.tsx` | Botón en el pase destacado. |
| `src/app/payment.tsx` | Envía el documento real del perfil al registrar la orden (sin DNI de prueba fijo). |

Dependencias añadidas: `expo-print`, `expo-sharing`, `expo-file-system` y `qrcode-generator`.

## Cómo demostrarlo

1. Inicia sesión y compra entradas reales hasta completar el pago.
2. Abre **Mis Entradas y Eventos** y expande la orden recién comprada.
3. Verifica el **N° de orden**, el **titular** y el **código QR** mostrados en la tarjeta.
4. Pulsa **Descargar boleta**. El PDF se genera en el dispositivo y se abre la hoja de compartir; elige **Guardar en Archivos** o compartirlo.
5. Abre el PDF y comprueba:
   - El número de orden coincide con la tarjeta y con el backend.
   - El texto y la imagen del QR corresponden al `qrCode` real del ticket.
   - El tipo y la cantidad de entradas coinciden con la orden.
6. Confirma la orden en el backend con `GET /orders/my-orders?email=<correo>` (o directamente en MySQL) y contrasta el `id`, el `totalAmount`, el `paymentMethod` y el `qrCode` del ticket con los datos del PDF.

## Notas técnicas

- El PDF se arma en el cliente a partir de la respuesta real del backend; no se usan datos de ejemplo ni se reutiliza una plantilla estática.
- El QR se genera localmente con `qrcode-generator`, sin depender de un servicio externo, y codifica exactamente el `qrCode` del ticket.
- El PDF usa tamaño A4 y se verificó que ocupa una sola página.
- En web, el botón abre el diálogo de impresión para elegir “Guardar como PDF”; en iOS/Android usa la hoja nativa de compartir.
