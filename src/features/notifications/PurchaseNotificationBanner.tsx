import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { formatPricePEN } from '@/data/events';
import { usePurchaseNotification } from './PurchaseNotificationContext';

/**
 * Banner flotante in-app que confirma una compra aprobada con datos reales de la orden.
 */
export function PurchaseNotificationBanner() {
  const { activeNotification, dismissNotification } = usePurchaseNotification();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();

  const translateY = useRef(new Animated.Value(-24)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!activeNotification) return;

    translateY.setValue(-24);
    opacity.setValue(0);

    Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: Platform.OS !== 'web',
        tension: 70,
        friction: 11,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 220,
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start();
  }, [activeNotification, opacity, translateY]);

  if (!activeNotification) {
    return null;
  }

  const ticketsLabel =
    activeNotification.totalTickets === 1
      ? '1 entrada'
      : `${activeNotification.totalTickets} entradas`;

  const handlePressCard = () => {
    dismissNotification();
    if (!pathname.startsWith('/tickets')) {
      router.push('/(tabs)/tickets');
    }
  };

  return (
    <View
      pointerEvents="box-none"
      style={[styles.overlay, { top: Math.max(insets.top, 12) + 8 }]}>
      <Animated.View
        style={[
          styles.animatedContainer,
          { opacity, transform: [{ translateY }] },
        ]}>
        <Pressable
          accessibilityRole="alert"
          onPress={handlePressCard}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}>
          <View style={styles.iconCircle}>
            <Ionicons name="checkmark-circle" size={22} color="#34D399" />
          </View>

          <View style={styles.textColumn}>
            <Text style={styles.title}>Compra confirmada</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {activeNotification.eventTitle}
            </Text>
            <Text style={styles.summary} numberOfLines={2}>
              Orden #{activeNotification.orderNumber} • {ticketsLabel} •{' '}
              {formatPricePEN(activeNotification.total)}
            </Text>
          </View>

          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Cerrar notificación"
            hitSlop={10}
            onPress={dismissNotification}
            style={styles.closeBtn}>
            <Ionicons name="close" size={18} color="#94A3B8" />
          </TouchableOpacity>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: Spacing.three,
    zIndex: 9999,
    elevation: 20,
  },
  animatedContainer: {
    width: '100%',
    maxWidth: MaxContentWidth,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#181A1E',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.45)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 10,
  },
  cardPressed: {
    opacity: 0.92,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#133526',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  textColumn: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#CBD5E1',
  },
  summary: {
    fontSize: 12,
    fontWeight: '700',
    color: '#34D399',
    fontVariant: ['tabular-nums'],
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
