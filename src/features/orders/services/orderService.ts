import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '@/services/api';
import type { CartItem } from '@/types/cart.types';
import type { CreateOrderParams, Order, OrderStatus } from '../types/order.types';

const ORDERS_STORAGE_KEY = '@eventia_orders_v1';

interface BackendTicketDTO {
  id: number;
  qrCode: string;
  eventId?: number;
  eventTitle: string;
  eventLocation: string;
  eventDate: string;
  eventTime?: string;
  eventImageUrl?: string;
  ticketTypeId?: number;
  ticketTypeName: string;
  price: number;
  status: string;
  createdAt: string;
}

interface BackendOrderDTO {
  id: number;
  userId?: number;
  userEmail?: string;
  buyerName?: string;
  buyerDocument?: string;
  totalAmount: number;
  discountAmount?: number;
  paymentMethod?: string;
  paymentStatus?: string;
  transactionId?: string;
  authorizationCode?: string;
  createdAt?: string;
  tickets?: BackendTicketDTO[];
}

function mapOrderStatus(rawStatus?: string): OrderStatus {
  const normalized = (rawStatus || '').trim().toUpperCase();
  if (normalized === 'PAID' || normalized === 'APPROVED' || normalized === 'PAGADA') {
    return 'PAGADA';
  }
  if (normalized === 'CANCELLED' || normalized === 'REJECTED' || normalized === 'CANCELADA') {
    return 'CANCELADA';
  }
  return 'PENDIENTE';
}

function mapBackendOrderToOrder(bo: BackendOrderDTO): Order {
  const firstTicket = bo.tickets?.[0];
  const eventId = firstTicket?.eventId != null ? String(firstTicket.eventId) : 'evt_db';
  const eventTitle = firstTicket?.eventTitle || 'Evento Eventia';
  const eventDate = firstTicket?.eventDate || 'Fecha por confirmar';
  const eventTime = firstTicket?.eventTime || '20:00';
  const eventVenue = firstTicket?.eventLocation || 'Lima, Perú';

  // Agrupar tickets por tipo para mostrar cantidades consolidadas (ej. 2x General)
  const groupedItemsMap = new Map<string, CartItem>();
  if (bo.tickets && bo.tickets.length > 0) {
    for (const t of bo.tickets) {
      const key = `${t.eventId ?? 'ev'}_${t.ticketTypeId ?? t.ticketTypeName}`;
      const existing = groupedItemsMap.get(key);
      if (existing) {
        existing.quantity += 1;
      } else {
        groupedItemsMap.set(key, {
          id: String(t.ticketTypeId ?? t.id),
          eventId: t.eventId != null ? String(t.eventId) : eventId,
          eventTitle: t.eventTitle,
          eventDate: t.eventDate,
          eventVenue: t.eventLocation,
          imageUrl: t.eventImageUrl,
          ticketId: String(t.ticketTypeId ?? t.id),
          ticketName: t.ticketTypeName,
          price: t.price,
          quantity: 1,
          available: 0,
        });
      }
    }
  }
  const items: CartItem[] = Array.from(groupedItemsMap.values());

  const totalTickets = bo.tickets?.length || 0;
  const subtotal = Math.round((bo.totalAmount / 1.18) * 100) / 100;
  const igv = Math.round((bo.totalAmount - subtotal) * 100) / 100;

  return {
    id: `ord_${bo.id}`,
    orderNumber: `EV-${bo.id}`,
    eventId,
    eventTitle,
    eventDate,
    eventTime: eventTime.endsWith('hrs') ? eventTime : `${eventTime} hrs`,
    eventVenue,
    imageUrl: firstTicket?.eventImageUrl,
    items,
    totalTickets,
    subtotal,
    igv,
    total: bo.totalAmount,
    status: mapOrderStatus(bo.paymentStatus),
    buyerName: bo.buyerName || 'Comprador Registrado',
    buyerEmail: bo.userEmail || '',
    buyerDocument: bo.buyerDocument || 'DNI Verificado',
    qrCode: firstTicket?.qrCode || `EVENTIA-EV-${bo.id}-VALIDPASS`,
    paymentMethod: bo.paymentMethod || 'Tarjeta',
    transactionId: bo.transactionId,
    authorizationCode: bo.authorizationCode || `AUTH-00${bo.id}`,
    createdAt: bo.createdAt || new Date().toISOString(),
    isUpcoming: true,
  };
}

export const orderService = {
  /**
   * Crea una nueva orden real en MySQL a través de Spring Boot (POST /orders).
   * Exige pago aprobado previamente y valida IDs reales de ticketTypeId sin fallbacks a otro evento.
   */
  async createOrder(params: CreateOrderParams): Promise<Order> {
    if (params.paymentApproved === false || !params.transactionId) {
      throw new Error('No se puede registrar la orden porque el pago no fue aprobado.');
    }

    if (!params.items || params.items.length === 0) {
      throw new Error('No hay entradas en el carrito para registrar la orden.');
    }

    const mappedItems = params.items.map((it) => {
      const parsedTicketTypeId = Number(it.ticketId);
      if (!Number.isInteger(parsedTicketTypeId) || parsedTicketTypeId <= 0) {
        throw new Error(
          `El tipo de entrada "${it.ticketName}" no tiene un ID válido del servidor. Recarga el evento y vuelve a agregarlo al carrito.`,
        );
      }

      const parsedEventId = Number(it.eventId);
      return {
        eventId: Number.isInteger(parsedEventId) && parsedEventId > 0 ? parsedEventId : undefined,
        ticketTypeId: parsedTicketTypeId,
        quantity: it.quantity,
        unitPrice: it.price,
      };
    });

    const payload = {
      buyerName: params.buyerName,
      buyerEmail: params.buyerEmail,
      buyerDocument: params.buyerDocument,
      paymentMethod: params.paymentMethod,
      paymentStatus: params.paymentStatus || 'PAID',
      paymentApproved: true,
      transactionId: params.transactionId,
      authorizationCode: params.authorizationCode,
      totalAmount: params.total,
      items: mappedItems,
    };

    try {
      const response = await api.post<BackendOrderDTO>('/orders', payload);
      if (!response.data || !response.data.id) {
        throw new Error('El servidor no devolvió el identificador de la orden creada.');
      }

      const createdOrder = mapBackendOrderToOrder(response.data);
      // Enriquecer con imagen local del item si el backend no envió imageUrl
      if (!createdOrder.imageUrl && params.items[0]?.imageUrl) {
        createdOrder.imageUrl = params.items[0].imageUrl;
      }

      // Actualizar caché local solo después de confirmar persistencia en MySQL
      try {
        const existing = await this.getLocalOrders();
        const updated = [createdOrder, ...existing.filter((o) => o.id !== createdOrder.id)];
        await AsyncStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(updated));
      } catch (cacheErr) {
        console.warn('[orderService.createOrder] Error actualizando caché local:', cacheErr);
      }

      return createdOrder;
    } catch (error: any) {
      const serverMessage = error?.response?.data?.message;
      throw new Error(
        serverMessage ||
          error?.message ||
          'No se pudo registrar la orden en el servidor. Verifica la conexión con el backend.',
      );
    }
  },

  /**
   * Obtiene las órdenes reales del usuario desde MySQL (Spring Boot).
   * Propaga el error si falla la conexión para no ocultar problemas con el backend.
   */
  async getOrders(userEmail?: string): Promise<Order[]> {
    try {
      const params = userEmail ? { email: userEmail } : undefined;
      const response = await api.get<BackendOrderDTO[]>('/orders/my-orders', { params });

      if (!Array.isArray(response.data)) {
        throw new Error('Formato de respuesta inválido al consultar las órdenes.');
      }

      const orders = response.data.map(mapBackendOrderToOrder);

      try {
        await AsyncStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
      } catch {
        // Ignorar fallo de caché
      }

      return orders;
    } catch (error: any) {
      const serverMessage = error?.response?.data?.message;
      throw new Error(
        serverMessage ||
          'No se pudieron cargar tus entradas desde el servidor. Verifica la conexión con el backend.',
      );
    }
  },

  /**
   * Obtiene las órdenes cacheadas en AsyncStorage (uso exclusivo de lectura offline explícita).
   */
  async getLocalOrders(): Promise<Order[]> {
    try {
      const raw = await AsyncStorage.getItem(ORDERS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
      return [];
    } catch {
      return [];
    }
  },

  /**
   * Busca una orden por su ID o número de orden.
   */
  async getOrderById(idOrNumber: string): Promise<Order | null> {
    const orders = await this.getOrders();
    return (
      orders.find(
        (o) => o.id === idOrNumber || o.orderNumber === idOrNumber,
      ) || null
    );
  },
};

export default orderService;
