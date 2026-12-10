import React, { useRef, useState } from 'react';
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/hooks/use-auth';
import { useCart } from '@/hooks/use-cart';
import { MaxContentWidth, Spacing, Eventia } from '@/constants/theme';
import { formatPricePEN } from '@/data/events';

import { CreditCardVisual } from '@/features/payments/components/CreditCardVisual';
import { PaymentProcessingModal } from '@/features/payments/components/PaymentProcessingModal';
import { paymentService } from '@/features/payments/services/paymentService';
import { orderService } from '@/features/orders/services/orderService';
import { eventService } from '@/services/eventService';
import { findUserByEmail } from '@/services/user-storage';
import { usePurchaseNotification } from '@/features/notifications/PurchaseNotificationContext';
import type {
  PaymentGatewayType,
  PaymentTransactionRequest,
  PaymentTransactionResponse,
} from '@/features/payments/types/payment.types';

export default function PaymentScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { user } = useAuth();
  const { items, subtotal, igv, total, totalTickets, clearCart } = useCart();
  const { preparePurchaseNotification, showPendingNotification } = usePurchaseNotification();
  const hasCompletedPurchaseRef = useRef(false);

  const [selectedGateway, setSelectedGateway] = useState<PaymentGatewayType>('card');
  const [cardNumber, setCardNumber] = useState('4000 0000 0000 0000');
  const [cardHolder, setCardHolder] = useState(
    user?.fullName ? user.fullName.toUpperCase() : 'CLIENTE PRUEBA'
  );
  const [expiry, setExpiry] = useState('12/28');
  const [cvv, setCvv] = useState('123');

  // Estados de Modal y procesamiento
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [transactionResult, setTransactionResult] = useState<PaymentTransactionResponse | null>(null);

  const eventTitle = items[0]?.eventTitle || 'Evento Eventia';

  const handleCardNumberChange = (text: string) => {
    setCardNumber(paymentService.formatCardNumber(text));
  };

  const handleExpiryChange = (text: string) => {
    setExpiry(paymentService.formatExpiry(text));
  };

  // Simular botón de prueba rápida con tarjetas Culqi oficial
  const setTestScenario = (type: 'approved' | 'insufficient_funds' | 'expired') => {
    if (type === 'approved') {
      setCardNumber('4000 0000 0000 0000');
      setExpiry('12/28');
      setCvv('123');
    } else if (type === 'insufficient_funds') {
      setCardNumber('4000 0000 0000 0002');
      setExpiry('12/28');
      setCvv('123');
    } else if (type === 'expired') {
      setCardNumber('4000 0000 0000 0003');
      setExpiry('01/22');
      setCvv('123');
    }
  };

  const executeTransaction = async () => {
    if (isProcessing || hasCompletedPurchaseRef.current) return;

    if (items.length === 0 || total <= 0) {
      Alert.alert(
        'Carrito vacío',
        'No hay entradas seleccionadas para pagar. Agrega boletos desde el catálogo e intenta nuevamente.',
      );
      return;
    }

    if (selectedGateway === 'card') {
      if (cardNumber.replace(/\s+/g, '').length < 16) {
        Alert.alert('Tarjeta Inválida', 'Por favor ingresa un número de tarjeta de 16 dígitos.');
        return;
      }
      if (!cardHolder.trim()) {
        Alert.alert('Nombre Requerido', 'Ingresa el nombre del titular tal como figura en el plástico.');
        return;
      }
      if (expiry.length < 5) {
        Alert.alert('Vencimiento Inválido', 'Ingresa el formato MM/AA.');
        return;
      }
      if (cvv.length < 3) {
        Alert.alert('Código CVV', 'Ingresa los 3 dígitos del reverso de tu tarjeta.');
        return;
      }
    }

    setIsModalVisible(true);
    setIsProcessing(true);
    setTransactionResult(null);

    // Documento real del perfil (registro local) para que la orden y la boleta
    // no muestren un DNI de prueba compartido entre compradores.
    const storedBuyer = await findUserByEmail(user?.email || '');
    const buyerDocument = (storedBuyer?.documentNumber || '').trim();

    const request: PaymentTransactionRequest = {
      orderId: `ORD-${Date.now().toString(36).toUpperCase()}`,
      amount: total,
      currency: 'PEN',
      gateway: selectedGateway,
      description: `Entradas (${totalTickets}) para ${eventTitle}`,
      payer: {
        fullName: cardHolder,
        email: user?.email || 'comprador@eventia.io',
        documentType: 'DNI',
        documentNumber: buyerDocument || '00000000',
      },
      card: {
        cardNumber,
        cardHolder,
        expiryMonth: expiry.slice(0, 2),
        expiryYear: expiry.slice(3),
        cvv,
        installments: 1,
        brand: paymentService.detectCardBrand(cardNumber),
      },
    };

    try {
      const res = await paymentService.processPayment(request);

      if (res.status === 'approved') {
        const createdOrder = await orderService.createOrder({
          items,
          subtotal,
          igv,
          total,
          buyerName: cardHolder,
          buyerEmail: user?.email || 'comprador@eventia.io',
          buyerDocument: buyerDocument || undefined,
          paymentMethod: `Culqi (${request.card?.brand?.toUpperCase() || 'Tarjeta'})`,
          transactionId: res.transactionId,
          authorizationCode: res.authorizationCode,
          paymentStatus: 'PAID',
          paymentApproved: true,
        });

        hasCompletedPurchaseRef.current = true;
        clearCart();
        await preparePurchaseNotification(createdOrder);

        // Actualizar caché local si existiera (el stock oficial ya fue descontado en MySQL por POST /orders)
        try {
          await eventService.decrementBatchStock(
            items.map((i) => ({
              eventId: i.eventId,
              ticketId: i.ticketId,
              quantity: i.quantity,
            })),
          );
        } catch {
          // Ignorar fallo de caché local
        }
      }

      setTransactionResult(res);
    } catch (error: any) {
      setTransactionResult({
        transactionId: `ERR-${Date.now().toString(36).toUpperCase()}`,
        orderId: request.orderId,
        status: 'rejected',
        statusDetail:
          error?.message ||
          'No se pudo completar la operación con el servidor. Verifica tu conexión e intenta nuevamente.',
        gateway: request.gateway,
        amount: request.amount,
        currency: request.currency,
        createdAt: new Date().toISOString(),
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSuccessRedirect = () => {
    setIsModalVisible(false);
    router.replace('/(tabs)/tickets');
    showPendingNotification();
  };

  const handleModalClose = () => {
    if (isProcessing) return;
    setIsModalVisible(false);
    if (hasCompletedPurchaseRef.current) {
      router.replace('/(tabs)/tickets');
      showPendingNotification();
    }
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.background }]} edges={['top']}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* Top Header */}
      <View style={[styles.topBar, { backgroundColor: theme.background }]}>
        <View style={styles.topBarInner}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="arrow-back" size={22} color={theme.text} />
          </TouchableOpacity>
          <Text style={[styles.topBarTitle, { color: theme.text }]}>Pasarela de Pago Segura</Text>
          <View style={styles.secureBadge}>
            <Ionicons name="lock-closed" size={16} color="#34D399" />
          </View>
        </View>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}>
        <View style={styles.mainWrapper}>
          {/* Tarjeta Visual de Crédito / Débito */}
          <CreditCardVisual
            cardNumber={cardNumber}
            cardHolder={cardHolder}
            expiry={expiry}
          />

          {/* Sandbox Test Scenarios Toolbar */}
          <View style={styles.sandboxBox}>
            <View style={styles.sandboxHeader}>
              <Ionicons name="flask-outline" size={15} color={Eventia.primary} />
              <Text style={styles.sandboxTitle}>Tarjetas de Prueba Culqi (Sandbox)</Text>
            </View>
            <View style={styles.sandboxButtonsRow}>
              <TouchableOpacity
                onPress={() => setTestScenario('approved')}
                style={[styles.sandboxPill, styles.pillSuccess]}>
                <Text style={styles.pillTextSuccess}>Aprobada (OK)</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setTestScenario('insufficient_funds')}
                style={[styles.sandboxPill, styles.pillDanger]}>
                <Text style={styles.pillTextDanger}>Fondos Insuf.</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setTestScenario('expired')}
                style={[styles.sandboxPill, styles.pillWarn]}>
                <Text style={styles.pillTextWarn}>Expirada</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Formulario de Entrada de Tarjeta */}
          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>Detalles de la Tarjeta</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Número de Tarjeta</Text>
              <View style={styles.inputWithIcon}>
                <TextInput
                  value={cardNumber}
                  onChangeText={handleCardNumberChange}
                  placeholder="4000 0000 0000 0000"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numeric"
                  maxLength={19}
                  style={styles.textInput}
                />
                <Ionicons name="card-outline" size={20} color="#64748B" />
              </View>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Nombre del Titular (en el plástico)</Text>
              <TextInput
                value={cardHolder}
                onChangeText={setCardHolder}
                placeholder="CLIENTE PRUEBA"
                placeholderTextColor="#94A3B8"
                autoCapitalize="characters"
                style={styles.textInputRegular}
              />
            </View>

            <View style={styles.rowInputs}>
              <View style={[styles.inputGroup, { flex: 1 }]}>
                <Text style={styles.inputLabel}>Vencimiento</Text>
                <TextInput
                  value={expiry}
                  onChangeText={handleExpiryChange}
                  placeholder="MM/AA"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numeric"
                  maxLength={5}
                  style={styles.textInputRegular}
                />
              </View>

              <View style={[styles.inputGroup, { flex: 1 }]}>
                <View style={styles.cvvLabelRow}>
                  <Text style={styles.inputLabel}>CVV / CVC</Text>
                  <Ionicons name="help-circle-outline" size={14} color="#94A3B8" />
                </View>
                <TextInput
                  value={cvv}
                  onChangeText={setCvv}
                  placeholder="•••"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numeric"
                  maxLength={4}
                  secureTextEntry
                  style={styles.textInputRegular}
                />
              </View>
            </View>
          </View>

          {/* Botón de Confirmación y Pago */}
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={isProcessing}
            onPress={executeTransaction}
            style={[styles.payButton, isProcessing && { opacity: 0.6 }]}>
            <Ionicons name="lock-closed" size={18} color="#FFFFFF" />
            <Text style={styles.payButtonText}>
              Pagar {formatPricePEN(total || 0)} con Culqi
            </Text>
          </TouchableOpacity>

          <View style={styles.footerSeal}>
            <Ionicons name="shield-checkmark-outline" size={16} color="#64748B" />
            <Text style={styles.footerSealText}>
              Transacción protegida por Culqi Online Payments
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Modal de Procesamiento y Respuesta */}
      <PaymentProcessingModal
        visible={isModalVisible}
        isProcessing={isProcessing}
        result={transactionResult}
        onSuccess={handleSuccessRedirect}
        onRetry={executeTransaction}
        onClose={handleModalClose}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    width: '100%',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  topBarInner: {
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.three,
    paddingVertical: 10,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  topBarTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  secureBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#133526',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: Spacing.three,
    alignItems: 'center',
    paddingBottom: 36,
  },
  mainWrapper: {
    width: '100%',
    maxWidth: MaxContentWidth,
    gap: 16,
  },
  sandboxBox: {
    backgroundColor: '#1E2024',
    borderRadius: 12,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: '#2E3135',
  },
  sandboxHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sandboxTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E2E8F0',
  },
  sandboxButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sandboxPill: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillSuccess: {
    backgroundColor: '#133526',
    borderWidth: 1,
    borderColor: '#065F46',
  },
  pillTextSuccess: {
    color: '#34D399',
    fontSize: 11,
    fontWeight: '700',
  },
  pillDanger: {
    backgroundColor: '#3B1215',
    borderWidth: 1,
    borderColor: '#7F1D1D',
  },
  pillTextDanger: {
    color: '#F87171',
    fontSize: 11,
    fontWeight: '700',
  },
  pillWarn: {
    backgroundColor: '#382811',
    borderWidth: 1,
    borderColor: '#78350F',
  },
  pillTextWarn: {
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '700',
  },
  formCard: {
    backgroundColor: '#1E2024',
    borderRadius: 14,
    padding: 14,
    gap: 12,
    borderWidth: 1,
    borderColor: '#2E3135',
  },
  formSectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  inputGroup: {
    gap: 4,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#CBD5E1',
  },
  cvvLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  inputWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#161719',
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  textInput: {
    flex: 1,
    fontSize: 14,
    color: '#FFFFFF',
    paddingVertical: 10,
  },
  textInputRegular: {
    backgroundColor: '#161719',
    borderWidth: 1,
    borderColor: '#374151',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#FFFFFF',
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 12,
  },
  payButton: {
    backgroundColor: '#4F46E5',
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#4F46E5',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  payButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  footerSeal: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
  },
  footerSealText: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
    flexShrink: 1,
    lineHeight: 16,
  },
});
