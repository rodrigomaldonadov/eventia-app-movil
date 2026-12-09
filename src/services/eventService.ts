import api from './api';
import { eventStorage, type DashboardMetrics } from './eventStorage';
import type {
  EventCategory,
  EventDetailResponse,
  EventItem,
  EventListResponse,
  TicketAvailabilityResponse,
  TicketTier,
  TicketType,
  ValidateTicketsPayload,
  ValidateTicketsResponse,
} from '@/types/event.types';

function extractCityFromVenue(location?: string): string {
  if (!location || !location.trim()) return 'Lima';
  const parts = location.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    return parts[parts.length - 1];
  }
  return 'Lima';
}

function normalizeTime(rawTime?: string): string {
  if (!rawTime) return '20:00';
  const trimmed = String(rawTime).trim();
  const match = trimmed.match(/^(\d{2}:\d{2})/);
  return match ? match[1] : trimmed;
}

function normalizeTicketTier(name?: string, tier?: string): TicketTier | undefined {
  const candidate = (tier || name || '').toLowerCase();
  if (candidate.includes('+') || candidate.includes('plus')) return 'VIP+';
  if (candidate.includes('vip')) return 'VIP';
  if (candidate.includes('general')) return 'General';
  return undefined;
}

function normalizeTicketFromBackend(raw: any): TicketType {
  const available = Number(raw?.available ?? raw?.availableCapacity ?? 0);
  const total = Number(raw?.total ?? raw?.totalCapacity ?? available);

  return {
    id: String(raw?.id ?? ''),
    name: String(raw?.name ?? 'General'),
    tier: normalizeTicketTier(raw?.name, raw?.tier),
    price: Number(raw?.price ?? 0),
    available,
    total,
    totalCapacity: total,
    availableCapacity: available,
    sold: Math.max(0, total - available),
    description: raw?.description ?? undefined,
  };
}

/**
 * Normaliza un EventDTO del backend al contrato EventItem del catálogo,
 * conservando featured, city, organizer, venue, imageUrl y tickets con IDs string.
 */
export function normalizeEventFromBackend(raw: any): EventItem {
  const rawTickets = Array.isArray(raw?.tickets)
    ? raw.tickets
    : Array.isArray(raw?.ticketTypes)
      ? raw.ticketTypes
      : [];

  const venue = String(raw?.venue ?? raw?.location ?? 'Lugar por confirmar');
  const city =
    raw?.city && String(raw.city).trim().length > 0
      ? String(raw.city).trim()
      : extractCityFromVenue(venue);
  const organizer =
    raw?.organizer && String(raw.organizer).trim().length > 0
      ? String(raw.organizer).trim()
      : 'Eventia Oficial';
  const imageUrl = raw?.imageUrl ?? raw?.bannerUrl ?? undefined;

  return {
    id: String(raw?.id ?? ''),
    title: String(raw?.title ?? 'Evento Eventia'),
    category: (raw?.category ?? raw?.categoryName ?? 'Música') as EventCategory,
    date: String(raw?.date ?? ''),
    time: normalizeTime(raw?.time ?? raw?.startTime),
    venue,
    city,
    description: String(raw?.description ?? ''),
    organizer,
    featured: Boolean(raw?.featured),
    imageUrl,
    bannerUrl: raw?.bannerUrl ?? imageUrl,
    edition: raw?.edition ?? undefined,
    capacity: raw?.capacity != null ? Number(raw.capacity) : undefined,
    active: raw?.active !== undefined ? Boolean(raw.active) : true,
    hasSoldTickets: Boolean(raw?.hasSoldTickets),
    soldTicketsCount: raw?.soldTicketsCount != null ? Number(raw.soldTicketsCount) : undefined,
    totalRevenue: raw?.totalRevenue != null ? Number(raw.totalRevenue) : undefined,
    tickets: rawTickets.map(normalizeTicketFromBackend),
  };
}

function getBackendErrorMessage(error: any, fallbackMessage: string): string {
  return error?.response?.data?.message || fallbackMessage;
}

/**
 * Servicio para consultar eventos, validar disponibilidad y gestionar métricas contra Spring Boot + MySQL.
 * No usa fallbacks locales silenciosos que oculten fallas de conexión con el backend.
 */
export const eventService = {
  /**
   * Obtiene la lista general de eventos desde el backend (con filtrado opcional por categoría o búsqueda).
   */
  async getEvents(params?: { category?: string; search?: string }): Promise<EventItem[]> {
    try {
      const response = await api.get<EventListResponse | any[]>('/events', { params });
      const rawList = Array.isArray(response.data) ? response.data : response.data?.data;
      if (!Array.isArray(rawList)) {
        throw new Error('Respuesta inválida del servidor al cargar eventos.');
      }
      return rawList.map(normalizeEventFromBackend);
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(
          error,
          'No se pudo conectar con el servidor para cargar los eventos. Verifica tu conexión.',
        ),
      );
    }
  },

  /**
   * Obtiene el detalle de un evento por su ID desde el backend.
   */
  async getEventById(id: string): Promise<EventItem | null> {
    try {
      const response = await api.get<EventDetailResponse | any>(`/events/${id}`);
      const rawEvent =
        response.data && typeof response.data === 'object' && 'data' in response.data && response.data.data
          ? response.data.data
          : response.data;
      if (!rawEvent) {
        return null;
      }
      return normalizeEventFromBackend(rawEvent);
    } catch (error: any) {
      if (error?.response?.status === 404) {
        return null;
      }
      throw new Error(
        getBackendErrorMessage(
          error,
          'No se pudo conectar con el servidor para cargar el detalle del evento.',
        ),
      );
    }
  },

  /**
   * Consulta el stock disponible de un tipo de entrada en tiempo real desde el backend.
   */
  async checkTicketAvailability(
    eventId: string,
    ticketId: string,
  ): Promise<TicketAvailabilityResponse> {
    const event = await this.getEventById(eventId);
    const ticket = event?.tickets.find((t) => String(t.id) === String(ticketId));
    const available = ticket?.available ?? 0;

    return {
      ticketId,
      available,
      isAvailable: available > 0,
    };
  },

  /**
   * Valida la cantidad de entradas seleccionadas frente al stock real en el backend.
   */
  async validateTickets(payload: ValidateTicketsPayload): Promise<ValidateTicketsResponse> {
    try {
      const response = await api.post<ValidateTicketsResponse>(
        `/events/${payload.eventId}/validate-tickets`,
        payload,
      );
      if (!response.data) {
        throw new Error('El servidor no devolvió una respuesta de validación.');
      }
      return response.data;
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(
          error,
          'No se pudo validar la disponibilidad con el servidor. Verifica la conexión con el backend.',
        ),
      );
    }
  },

  // Funciones CRUD para Administrador conectadas a MySQL / Spring Boot
  async createEvent(eventData: Omit<EventItem, 'id'>): Promise<EventItem> {
    const mappedTickets = eventData.tickets?.map((t) => ({
      name: t.name,
      price: Number(t.price) || 0,
      available: Number(t.available) || 0,
      totalCapacity: Number(t.available) || 0,
      availableCapacity: Number(t.available) || 0,
      zone: t.name,
    }));
    const payload = {
      title: eventData.title,
      description: eventData.description,
      date: eventData.date,
      time: eventData.time,
      venue: eventData.venue,
      location: eventData.venue,
      city: eventData.city,
      featured: Boolean(eventData.featured),
      category: eventData.category,
      categoryName: eventData.category,
      imageUrl: eventData.imageUrl,
      bannerUrl: eventData.imageUrl,
      tickets: mappedTickets,
      ticketTypes: mappedTickets,
    };

    try {
      const response = await api.post<any>('/events', payload);
      return normalizeEventFromBackend(response.data);
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(error, 'No se pudo crear el evento en el servidor.'),
      );
    }
  },

  async updateEvent(id: string, updates: Partial<EventItem>): Promise<EventItem> {
    const mappedTickets = updates.tickets?.map((t) => ({
      name: t.name,
      price: Number(t.price) || 0,
      available: Number(t.available) || 0,
      totalCapacity: Number(t.available) || 0,
      availableCapacity: Number(t.available) || 0,
      zone: t.name,
    }));
    const payload = {
      title: updates.title,
      description: updates.description,
      date: updates.date,
      time: updates.time,
      venue: updates.venue,
      location: updates.venue,
      city: updates.city,
      featured: updates.featured,
      category: updates.category,
      categoryName: updates.category,
      imageUrl: updates.imageUrl,
      bannerUrl: updates.imageUrl,
      tickets: mappedTickets,
      ticketTypes: mappedTickets,
    };

    try {
      const response = await api.put<any>(`/events/${id}`, payload);
      return normalizeEventFromBackend(response.data);
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(error, 'No se pudo actualizar el evento en el servidor.'),
      );
    }
  },

  async deleteEvent(id: string): Promise<boolean> {
    try {
      await api.delete(`/events/${id}`);
      return true;
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(error, 'No se pudo eliminar el evento en el servidor.'),
      );
    }
  },

  decrementBatchStock: eventStorage.decrementBatchStock.bind(eventStorage),

  async getDashboardMetrics(): Promise<DashboardMetrics> {
    try {
      const response = await api.get<DashboardMetrics>('/admin/dashboard');
      if (!response.data) {
        throw new Error('Respuesta vacía del servidor al obtener métricas del panel admin.');
      }
      return response.data;
    } catch (error: any) {
      throw new Error(
        getBackendErrorMessage(
          error,
          'No se pudieron cargar las métricas del panel administrativo desde el servidor.',
        ),
      );
    }
  },
};

export default eventService;
