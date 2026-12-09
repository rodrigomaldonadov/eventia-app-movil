import qrcode from 'qrcode-generator';

import type { Order } from '../types/order.types';

const INTERNAL_RECEIPT_DISCLAIMER =
  'Este documento es un comprobante interno de compra generado por Eventia para el comprador. No constituye una boleta electrónica, factura electrónica ni comprobante de pago electrónico SUNAT.';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CARD: 'Tarjeta de crédito/débito',
  TARJETA: 'Tarjeta de crédito/débito',
  CREDIT_CARD: 'Tarjeta de crédito',
  DEBIT_CARD: 'Tarjeta de débito',
  CULQI: 'Tarjeta (Culqi)',
  YAPE: 'Yape',
  PLIN: 'Plin',
  CASH: 'Efectivo',
  EFECTIVO: 'Efectivo',
  TRANSFER: 'Transferencia bancaria',
  TRANSFERENCIA: 'Transferencia bancaria',
};

const STATUS_LABELS: Record<Order['status'], string> = {
  PAGADA: 'Pagada',
  PENDIENTE: 'Pendiente',
  CANCELADA: 'Cancelada',
};

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const [integer, decimals] = Math.abs(safe).toFixed(2).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${safe < 0 ? '-' : ''}S/ ${grouped}.${decimals}`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function formatEventDate(value?: string): string {
  if (!value) return 'Por confirmar';
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${pad(parsed.getDate())}/${pad(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
}

function formatDateTime(value?: string): string {
  if (!value) return 'Sin registrar';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return `${pad(parsed.getDate())}/${pad(parsed.getMonth() + 1)}/${parsed.getFullYear()} ${pad(
    parsed.getHours(),
  )}:${pad(parsed.getMinutes())}`;
}

function formatPaymentMethod(value?: string): string {
  const raw = (value || '').trim();
  if (!raw) return 'No especificado';
  const key = raw.toUpperCase();
  return PAYMENT_METHOD_LABELS[key] || raw;
}

function buildQrSvg(content: string, size = 138): string {
  if (!content.trim()) return '';
  try {
    const qr = qrcode(0, 'M');
    qr.addData(content);
    qr.make();

    const modules = qr.getModuleCount();
    const quietZone = 4;
    const totalModules = modules + quietZone * 2;
    let cells = '';
    for (let row = 0; row < modules; row += 1) {
      for (let col = 0; col < modules; col += 1) {
        if (qr.isDark(row, col)) {
          cells += `<rect x="${col}" y="${row}" width="1" height="1"/>`;
        }
      }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${totalModules} ${totalModules}" shape-rendering="crispEdges" role="img" aria-label="Código QR de la orden"><rect width="${totalModules}" height="${totalModules}" fill="#ffffff"/><g fill="#0f172a" transform="translate(${quietZone} ${quietZone})">${cells}</g></svg>`;
  } catch {
    return '';
  }
}

function buildTicketsRows(order: Order): string {
  const items = order.items || [];
  if (items.length === 0) {
    return `<tr><td colspan="4" class="empty-row">El detalle de entradas no está disponible para esta orden.</td></tr>`;
  }

  return items
    .map((item) => {
      const quantity = Number(item.quantity) || 0;
      const unitPrice = Number(item.price) || 0;
      return `<tr>
        <td>${escapeHtml(item.ticketName || 'Entrada')}</td>
        <td class="center">${quantity}</td>
        <td class="right">${formatMoney(unitPrice)}</td>
        <td class="right">${formatMoney(unitPrice * quantity)}</td>
      </tr>`;
    })
    .join('');
}

export function buildReceiptHtml(order: Order): string {
  const buyerName = order.buyerName?.trim() || 'No registrado';
  const buyerEmail = order.buyerEmail?.trim() || 'No registrado';
  const buyerDocument = order.buyerDocument?.trim() || 'No registrado';
  const orderNumber = order.orderNumber || order.id;
  const backendId = order.id?.startsWith('ord_') ? order.id.slice(4) : order.id;
  const total = Number(order.total) || 0;
  const subtotal = Number(order.subtotal) || 0;
  const igv = Number(order.igv) || 0;
  const qrContent = order.qrCode?.trim() || '';
  const qrSvg = buildQrSvg(qrContent);
  const paymentStatus = STATUS_LABELS[order.status] || order.status;
  const issuedAt = formatDateTime(new Date().toISOString());

  const optionalRows = [
    order.transactionId
      ? `<div class="detail-row"><span>Transacción</span><strong>${escapeHtml(
          order.transactionId,
        )}</strong></div>`
      : '',
    order.authorizationCode
      ? `<div class="detail-row"><span>Autorización</span><strong>${escapeHtml(
          order.authorizationCode,
        )}</strong></div>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Boleta ${escapeHtml(orderNumber)}</title>
  <style>
    @page { size: A4; margin: 13mm; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      font-size: 10.5px;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .doc { width: 100%; max-width: 720px; margin: 0 auto; }
    .header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 18px;
      padding-bottom: 14px;
      border-bottom: 3px solid #3525cd;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-mark {
      width: 42px; height: 42px; border-radius: 12px;
      background: #3525cd; color: #ffffff;
      font-size: 22px; font-weight: 800;
      display: flex; align-items: center; justify-content: center;
    }
    .brand-name { font-size: 18px; font-weight: 800; letter-spacing: 1.5px; color: #1e1b4b; }
    .brand-sub { font-size: 9px; color: #64748b; letter-spacing: 0.4px; text-transform: uppercase; }
    .doc-meta { text-align: right; }
    .doc-title { font-size: 16px; font-weight: 800; color: #3525cd; letter-spacing: 0.4px; }
    .doc-subtitle { font-size: 9.5px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.6px; }
    .order-pill {
      display: inline-block; margin-top: 6px;
      background: #eef2ff; color: #3525cd;
      border: 1px solid #c7d2fe; border-radius: 999px;
      padding: 4px 10px; font-size: 11px; font-weight: 800;
    }
    .grid { display: flex; gap: 12px; margin-top: 14px; }
    .card {
      flex: 1; min-width: 0;
      border: 1px solid #e2e8f0; border-radius: 10px;
      padding: 10px 12px; background: #f8fafc;
    }
    .card-title {
      font-size: 8.5px; font-weight: 800; letter-spacing: 1px;
      color: #3525cd; text-transform: uppercase; margin-bottom: 6px;
    }
    .detail-row { display: flex; gap: 8px; margin: 2.5px 0; }
    .detail-row span { color: #64748b; width: 74px; flex-shrink: 0; }
    .detail-row strong { color: #0f172a; font-weight: 600; word-break: break-word; }
    .section-title {
      margin-top: 16px; margin-bottom: 6px;
      font-size: 9px; font-weight: 800; letter-spacing: 1px;
      color: #3525cd; text-transform: uppercase;
    }
    table.tickets { width: 100%; border-collapse: collapse; }
    table.tickets th {
      background: #eeefff; color: #312e81;
      font-size: 8.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px;
      padding: 7px 9px; text-align: left;
      border-top: 1px solid #c7d2fe; border-bottom: 1px solid #c7d2fe;
    }
    table.tickets td {
      padding: 7px 9px; border-bottom: 1px solid #e2e8f0;
      font-size: 10.5px; vertical-align: top;
    }
    table.tickets .center { text-align: center; }
    table.tickets .right { text-align: right; }
    .empty-row { color: #64748b; font-style: italic; }
    .bottom-grid { display: flex; gap: 12px; margin-top: 14px; align-items: stretch; }
    .bottom-left { flex: 1.25; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
    .totals { border: 1px solid #e2e8f0; border-radius: 10px; padding: 9px 12px; background: #ffffff; }
    .total-row { display: flex; justify-content: space-between; padding: 3px 0; color: #475569; }
    .total-row strong { color: #0f172a; }
    .total-row.grand {
      margin-top: 5px; padding-top: 8px; border-top: 2px solid #3525cd;
      font-size: 14px; font-weight: 800; color: #1e1b4b;
    }
    .total-row.grand strong { color: #3525cd; }
    .qr-card {
      flex: 0 0 210px;
      border: 1px solid #c7d2fe; border-radius: 12px;
      background: #f8faff; padding: 10px;
      display: flex; flex-direction: column; align-items: center; text-align: center;
    }
    .qr-title { font-size: 8.5px; font-weight: 800; letter-spacing: 1px; color: #3525cd; text-transform: uppercase; }
    .qr-box {
      background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px;
      padding: 5px; margin: 6px 0 5px;
    }
    .qr-code {
      font-family: 'Courier New', monospace; font-size: 8.5px; font-weight: 700;
      color: #334155; word-break: break-all; line-height: 1.25;
    }
    .qr-hint { margin-top: 5px; font-size: 8px; color: #64748b; }
    .disclaimer {
      margin-top: 14px;
      border: 1px solid #fcd34d; background: #fffbeb;
      border-radius: 8px; padding: 8px 11px;
      color: #78350f; font-size: 8.8px; line-height: 1.4;
    }
    .disclaimer strong { color: #92400e; }
    .footer {
      margin-top: 10px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; gap: 12px;
      color: #94a3b8; font-size: 8px;
    }
  </style>
</head>
<body>
  <div class="doc">
    <header class="header">
      <div class="brand">
        <div class="brand-mark">E</div>
        <div>
          <div class="brand-name">EVENTIA</div>
          <div class="brand-sub">Entradas y experiencias</div>
        </div>
      </div>
      <div class="doc-meta">
        <div class="doc-title">BOLETA DE COMPRA</div>
        <div class="doc-subtitle">Comprobante interno</div>
        <div class="order-pill">Orden ${escapeHtml(orderNumber)}</div>
        <div class="brand-sub" style="margin-top:6px">Emitida: ${escapeHtml(issuedAt)}</div>
      </div>
    </header>

    <section class="grid">
      <div class="card">
        <div class="card-title">Comprador</div>
        <div class="detail-row"><span>Nombre</span><strong>${escapeHtml(buyerName)}</strong></div>
        <div class="detail-row"><span>Correo</span><strong>${escapeHtml(buyerEmail)}</strong></div>
        <div class="detail-row"><span>Documento</span><strong>${escapeHtml(buyerDocument)}</strong></div>
        <div class="detail-row"><span>ID sistema</span><strong>#${escapeHtml(backendId)}</strong></div>
      </div>
      <div class="card">
        <div class="card-title">Evento</div>
        <div class="detail-row"><span>Evento</span><strong>${escapeHtml(order.eventTitle)}</strong></div>
        <div class="detail-row"><span>Fecha</span><strong>${escapeHtml(
          formatEventDate(order.eventDate),
        )}</strong></div>
        <div class="detail-row"><span>Hora</span><strong>${escapeHtml(
          order.eventTime || 'Por confirmar',
        )}</strong></div>
        <div class="detail-row"><span>Lugar</span><strong>${escapeHtml(
          order.eventVenue || 'Por confirmar',
        )}</strong></div>
      </div>
    </section>

    <div class="section-title">Detalle de entradas</div>
    <table class="tickets">
      <thead>
        <tr>
          <th>Tipo de entrada</th>
          <th class="center" style="width:52px">Cant.</th>
          <th class="right" style="width:90px">P. unitario</th>
          <th class="right" style="width:90px">Total</th>
        </tr>
      </thead>
      <tbody>
        ${buildTicketsRows(order)}
      </tbody>
    </table>

    <section class="bottom-grid">
      <div class="bottom-left">
        <div class="card">
          <div class="card-title">Pago</div>
          <div class="detail-row"><span>Método</span><strong>${escapeHtml(
            formatPaymentMethod(order.paymentMethod),
          )}</strong></div>
          <div class="detail-row"><span>Estado</span><strong>${escapeHtml(paymentStatus)}</strong></div>
          <div class="detail-row"><span>Compra</span><strong>${escapeHtml(
            formatDateTime(order.createdAt),
          )}</strong></div>
          ${optionalRows}
        </div>
        <div class="totals">
          <div class="total-row"><span>Subtotal</span><strong>${formatMoney(subtotal)}</strong></div>
          <div class="total-row"><span>IGV 18% (incluido)</span><strong>${formatMoney(igv)}</strong></div>
          <div class="total-row grand"><span>TOTAL PAGADO</span><strong>${formatMoney(total)}</strong></div>
          <div class="total-row"><span>Entradas</span><strong>${Number(order.totalTickets) || 0}</strong></div>
        </div>
      </div>

      <div class="qr-card">
        <div class="qr-title">Pase digital</div>
        <div class="qr-box">${qrSvg || '<div class="qr-code">QR no disponible</div>'}</div>
        <div class="qr-code">${escapeHtml(qrContent || 'Sin código QR')}</div>
        <div class="qr-hint">Escanea este código al ingresar.<br />Coincide con la orden ${escapeHtml(
          orderNumber,
        )} en el sistema.</div>
      </div>
    </section>

    <div class="disclaimer">
      <strong>Importante:</strong> ${escapeHtml(INTERNAL_RECEIPT_DISCLAIMER)}
    </div>

    <footer class="footer">
      <span>Eventia App Móvil · Orden ${escapeHtml(orderNumber)} · ID #${escapeHtml(backendId)}</span>
      <span>Precios en soles (PEN)</span>
    </footer>
  </div>
</body>
</html>`;
}

export default { buildReceiptHtml };
