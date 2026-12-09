import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useTheme } from '@/hooks/use-theme';
import { useEventiaTheme } from '@/hooks/use-eventia-theme';
import { MaxContentWidth, Spacing, Eventia } from '@/constants/theme';
import { CATEGORY_COVER } from '@/data/events';
import { eventService } from '@/services/eventService';
import type { EventItem, TicketType, ValidateTicketsPayload } from '@/types/event.types';
import { useCart } from '@/hooks/use-cart';
import { useAuth } from '@/hooks/use-auth';
import { EventInfoSection } from '@/components/event/EventInfoSection';
import { TicketCard } from '@/components/event/TicketCard';
import { EventCheckoutBar } from '@/components/event/EventCheckoutBar';

export default function EventDetailScreen() {
  const router = useRouter();
  const theme = useTheme();
  const eventia = useEventiaTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { addEventSelection, totalTickets: cartTotalTickets } = useCart();
  const { isAdmin } = useAuth();

  const handleGoBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  // Carga siempre el evento real desde el backend para evitar IDs de tickets locales falsos
  const [event, setEvent] = useState<EventItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  const fetchEvent = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setLoadError(null);
      const data = await eventService.getEventById(id);
      setEvent(data);
    } catch (e: any) {
      setLoadError(e?.message || 'No se pudo conectar con el servidor para cargar el evento.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      fetchEvent();
    }, [fetchEvent]),
  );

  if (loading && !event) {
    return (
      <ThemedView style={styles.centerContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        <SafeAreaView style={styles.notFoundContent}>
          <ActivityIndicator size="large" color={Eventia.primary} />
          <ThemedText themeColor="textSecondary" style={styles.centerText}>
            Cargando información del evento...
          </ThemedText>
        </SafeAreaView>
      </ThemedView>
    );
  }

  if (loadError && !event) {
    return (
      <ThemedView style={styles.centerContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        <SafeAreaView style={styles.notFoundContent}>
          <Ionicons name="cloud-offline-outline" size={56} color="#EF4444" />
          <ThemedText type="subtitle" style={styles.centerText}>
            Error de conexión
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.centerText}>
            {loadError}
          </ThemedText>
          <Pressable
            onPress={fetchEvent}
            style={[styles.backButton, { backgroundColor: eventia.primaryContainer }]}>
            <ThemedText type="smallBold" style={styles.backButtonText}>
              Reintentar
            </ThemedText>
          </Pressable>
        </SafeAreaView>
      </ThemedView>
    );
  }

  if (!event) {
    return (
      <ThemedView style={styles.centerContainer}>
        <Stack.Screen options={{ headerShown: false }} />
        <SafeAreaView style={styles.notFoundContent}>
          <Ionicons name="alert-circle-outline" size={56} color={theme.textSecondary} />
          <ThemedText type="subtitle" style={styles.centerText}>
            Evento no encontrado
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.centerText}>
            El evento solicitado no existe o ya no se encuentra disponible.
          </ThemedText>
          <Pressable
            onPress={handleGoBack}
            style={[styles.backButton, { backgroundColor: eventia.primaryContainer }]}>
            <ThemedText type="smallBold" style={styles.backButtonText}>
              Volver al catálogo
            </ThemedText>
          </Pressable>
        </SafeAreaView>
      </ThemedView>
    );
  }

  // Aumenta la cantidad de una entrada validando su stock y rol
  const handleIncrement = (ticket: TicketType) => {
    if (isAdmin) {
      Alert.alert(
        'Modo Administrador',
        'Las cuentas de administración están restringidas para adquirir entradas. Inicia sesión con una cuenta de cliente para realizar compras.'
      );
      return;
    }
    const current = quantities[ticket.id] ?? 0;
    if (current >= ticket.available) {
      Alert.alert('Límite de stock', `Solo quedan ${ticket.available} entradas disponibles.`);
      return;
    }
    setQuantities({ ...quantities, [ticket.id]: current + 1 });
  };

  // Disminuye la cantidad de una entrada
  const handleDecrement = (ticketId: string) => {
    const current = quantities[ticketId] ?? 0;
    if (current <= 0) return;
    const next = { ...quantities };
    if (current === 1) {
      delete next[ticketId];
    } else {
      next[ticketId] = current - 1;
    }
    setQuantities(next);
  };

  // Conteo total y subtotal calculado
  const totalTickets = Object.values(quantities).reduce((acc, qty) => acc + qty, 0);
  const subtotal = event.tickets.reduce((sum, ticket) => {
    const qty = quantities[ticket.id] ?? 0;
    return sum + qty * ticket.price;
  }, 0);

  // Valida y prepara las entradas para transferir al carrito
  const handleContinue = async () => {
    if (isAdmin) {
      Alert.alert(
        'Modo Administrador',
        'Las cuentas de administración no pueden realizar compras.'
      );
      return;
    }

    if (totalTickets === 0) {
      Alert.alert('Selecciona tus entradas', 'Debes seleccionar al menos una entrada para continuar.');
      return;
    }

    const payload: ValidateTicketsPayload = {
      eventId: event.id,
      items: Object.entries(quantities).map(([ticketId, quantity]) => ({
        ticketId,
        quantity,
      })),
    };

    try {
      const result = await eventService.validateTickets(payload);
      if (!result.valid) {
        Alert.alert('Disponibilidad', result.message ?? 'No hay suficiente disponibilidad.');
        return;
      }

      // Agrega las entradas al carrito compartido directamente
      addEventSelection(event, quantities);
      setQuantities({});

      // Redirige al carrito para continuar el flujo de compra
      router.push('/cart' as never);
    } catch (error: any) {
      Alert.alert(
        'Error de conexión',
        error?.message || 'No se pudo validar el stock con el servidor. Verifica tu conexión.',
      );
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Barra superior con botón de regreso y acceso al carrito */}
      <View style={[styles.topBar, { backgroundColor: theme.background }]}>
        <View style={styles.topBarInner}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Volver al catálogo"
            onPress={handleGoBack}
            hitSlop={10}
            style={({ pressed }) => [styles.backIconCircle, pressed && styles.pressed]}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </Pressable>

          <ThemedText type="smallBold" style={styles.topBarTitle}>
            Detalle del Evento
          </ThemedText>

          {!isAdmin ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ir al carrito de compras"
              onPress={() => router.push('/cart' as never)}
              hitSlop={10}
              style={({ pressed }) => [styles.cartIconCircle, pressed && styles.pressed]}>
              <Ionicons name="cart-outline" size={20} color={theme.text} />
              {cartTotalTickets > 0 && (
                <View style={styles.cartBadge}>
                  <ThemedText style={styles.cartBadgeText}>
                    {cartTotalTickets > 99 ? '99+' : cartTotalTickets}
                  </ThemedText>
                </View>
              )}
            </Pressable>
          ) : (
            <View style={{ width: 36, height: 36 }} />
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: 24 }]}>
        <View style={styles.mainWrapper}>
          {/* Imagen de Portada */}
          <View style={styles.imageContainer}>
            {event.imageUrl ? (
              <Image
                source={{ uri: event.imageUrl }}
                style={styles.heroImage}
                contentFit="cover"
                transition={200}
              />
            ) : (
              <View
                style={[styles.heroPlaceholder, { backgroundColor: CATEGORY_COVER[event.category] }]}>
                <ThemedText type="title" style={styles.placeholderInitial}>
                  {event.title.charAt(0)}
                </ThemedText>
              </View>
            )}
          </View>

          {/* Información del Evento y Entradas */}
          <View style={styles.contentSection}>
            <EventInfoSection event={event} />

            <View style={styles.ticketsSection}>
              <View style={styles.ticketsSectionHeader}>
                <ThemedText type="smallBold" style={styles.ticketsSectionTitle}>
                  Selecciona tus entradas
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  Precios en PEN
                </ThemedText>
              </View>

              <View style={styles.ticketsList}>
                {event.tickets.map((ticket) => (
                  <TicketCard
                    key={ticket.id}
                    ticket={ticket}
                    quantity={quantities[ticket.id] ?? 0}
                    onIncrement={() => handleIncrement(ticket)}
                    onDecrement={() => handleDecrement(ticket.id)}
                  />
                ))}
              </View>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Barra Inferior Fija de Subtotales y Continuar */}
      {isAdmin ? (
        <View style={[styles.adminBannerBar, { backgroundColor: theme.backgroundElement, borderTopColor: theme.backgroundSelected }]}>
          <Ionicons name="shield-checkmark-outline" size={20} color="#6366F1" />
          <ThemedText style={{ color: theme.textSecondary, fontSize: 13, fontWeight: '600', flex: 1, marginLeft: 8 }}>
            Modo Administrador: Vista de solo lectura. Las compras de entradas están deshabilitadas.
          </ThemedText>
        </View>
      ) : (
        <EventCheckoutBar
          totalTickets={totalTickets}
          subtotal={subtotal}
          onContinue={handleContinue}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  adminBannerBar: {
    padding: Spacing.four,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFoundContent: {
    padding: Spacing.four,
    alignItems: 'center',
    gap: Spacing.two,
    maxWidth: 400,
  },
  centerText: {
    textAlign: 'center',
  },
  backButton: {
    marginTop: Spacing.three,
    paddingHorizontal: Spacing.four,
    paddingVertical: 12,
    borderRadius: 12,
  },
  backButtonText: {
    color: '#FFFFFF',
  },
  topBar: {
    width: '100%',
    zIndex: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.06)',
  },
  topBarInner: {
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: 8,
  },
  topBarTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  backIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.04)',
  },
  cartIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.04)',
    position: 'relative',
  },
  cartBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#4F46E5',
    borderRadius: 9,
    minWidth: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  cartBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  scroll: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    alignItems: 'center',
  },
  mainWrapper: {
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  imageContainer: {
    width: '100%',
    height: 220,
    backgroundColor: '#1E1B4B',
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroPlaceholder: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderInitial: {
    color: '#FFFFFF',
    fontSize: 64,
    fontWeight: 'bold',
    opacity: 0.8,
  },
  contentSection: {
    padding: Spacing.three,
    gap: 20,
  },
  ticketsSection: {
    gap: 12,
  },
  ticketsSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  ticketsSectionTitle: {
    fontSize: 17,
  },
  ticketsList: {
    gap: 12,
  },
  pressed: {
    opacity: 0.8,
  },
});
