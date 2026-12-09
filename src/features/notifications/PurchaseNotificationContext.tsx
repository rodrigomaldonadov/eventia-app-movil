import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Order } from '@/features/orders/types/order.types';

export interface PurchaseNotification {
  orderId: string;
  orderNumber: string;
  eventTitle: string;
  totalTickets: number;
  total: number;
}

interface PurchaseNotificationContextType {
  activeNotification: PurchaseNotification | null;
  preparePurchaseNotification: (order: Order) => Promise<boolean>;
  showPendingNotification: () => void;
  dismissNotification: () => void;
}

const NOTIFIED_ORDERS_STORAGE_KEY = '@eventia_notified_orders_v1';
const AUTO_DISMISS_MS = 6500;
const SHOW_DELAY_MS = 180;
const MAX_STORED_IDS = 100;

const PurchaseNotificationContext = createContext<PurchaseNotificationContextType>({
  activeNotification: null,
  preparePurchaseNotification: async () => false,
  showPendingNotification: () => {},
  dismissNotification: () => {},
});

/**
 * Proveedor global de notificaciones in-app para compras aprobadas.
 * Garantiza emisión única por orden real en memoria y AsyncStorage.
 */
export function PurchaseNotificationProvider({ children }: { children: React.ReactNode }) {
  const [activeNotification, setActiveNotification] = useState<PurchaseNotification | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const storageLoadedRef = useRef(false);
  const pendingNotificationRef = useRef<PurchaseNotification | null>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (showTimerRef.current) {
      clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const ensureNotifiedIdsLoaded = useCallback(async () => {
    if (storageLoadedRef.current) return;
    try {
      const raw = await AsyncStorage.getItem(NOTIFIED_ORDERS_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === 'string' && id.trim()) {
              notifiedIdsRef.current.add(id);
            }
          }
        }
      }
    } catch {
      // Continuar con caché en memoria si falla AsyncStorage
    } finally {
      storageLoadedRef.current = true;
    }
  }, []);

  useEffect(() => {
    void ensureNotifiedIdsLoaded();
    return () => {
      clearTimers();
    };
  }, [ensureNotifiedIdsLoaded, clearTimers]);

  const dismissNotification = useCallback(() => {
    clearTimers();
    setActiveNotification(null);
  }, [clearTimers]);

  const preparePurchaseNotification = useCallback(
    async (order: Order): Promise<boolean> => {
      if (!order || order.status !== 'PAGADA') return false;
      if (!order.id || !order.orderNumber) return false;
      if (!Number.isFinite(order.totalTickets) || order.totalTickets <= 0) return false;
      if (!Number.isFinite(order.total) || order.total <= 0) return false;

      await ensureNotifiedIdsLoaded();

      if (notifiedIdsRef.current.has(order.id)) {
        return false;
      }

      notifiedIdsRef.current.add(order.id);
      const idsToPersist = Array.from(notifiedIdsRef.current).slice(-MAX_STORED_IDS);
      try {
        await AsyncStorage.setItem(NOTIFIED_ORDERS_STORAGE_KEY, JSON.stringify(idsToPersist));
      } catch {
        // No bloquear el flujo de compra si falla la persistencia local
      }

      pendingNotificationRef.current = {
        orderId: order.id,
        orderNumber: order.orderNumber,
        eventTitle: order.eventTitle || 'Tu evento en Eventia',
        totalTickets: order.totalTickets,
        total: order.total,
      };

      return true;
    },
    [ensureNotifiedIdsLoaded],
  );

  const showPendingNotification = useCallback(() => {
    const next = pendingNotificationRef.current;
    if (!next) return;
    pendingNotificationRef.current = null;

    clearTimers();

    showTimerRef.current = setTimeout(() => {
      setActiveNotification(next);
      showTimerRef.current = null;

      dismissTimerRef.current = setTimeout(() => {
        setActiveNotification(null);
        dismissTimerRef.current = null;
      }, AUTO_DISMISS_MS);
    }, SHOW_DELAY_MS);
  }, [clearTimers]);

  return (
    <PurchaseNotificationContext.Provider
      value={{
        activeNotification,
        preparePurchaseNotification,
        showPendingNotification,
        dismissNotification,
      }}>
      {children}
    </PurchaseNotificationContext.Provider>
  );
}

export function usePurchaseNotification() {
  return useContext(PurchaseNotificationContext);
}
