import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '@/services/api';
import type {
  InstallmentOption,
  PaymentTransactionRequest,
  PaymentTransactionResponse,
  TransactionStatus,
} from '../types/payment.types';

const TRANSACTIONS_STORAGE_KEY = '@eventia_transactions_v1';

interface BackendPaymentResponse {
  success?: boolean;
  message?: string;
  statusDetail?: string;
  transactionId?: string;
  authorizationCode?: string;
  status?: string;
  paymentStatus?: string;
  gateway?: string;
  amount?: number;
  currency?: string;
  installments?: number;
  lastFourDigits?: string;
  createdAt?: string;
}

/**
 * Homologa los estados de pago devueltos por el backend (PAID/APPROVED/REJECTED/CANCELLED/PENDING)
 * al contrato de estados del frontend ('approved' | 'rejected' | 'pending' | 'processing').
 */
export function normalizePaymentStatus(
  rawStatus?: string,
  rawPaymentStatus?: string,
  success?: boolean,
): TransactionStatus {
  const candidate = (rawStatus || rawPaymentStatus || '').trim().toUpperCase();

  if (candidate === 'APPROVED' || candidate === 'PAID') {
    return 'approved';
  }
  if (candidate === 'REJECTED' || candidate === 'CANCELLED' || candidate === 'FAILED' || candidate === 'DECLINED') {
    return 'rejected';
  }
  if (candidate === 'PENDING') {
    return 'pending';
  }
  if (candidate === 'PROCESSING') {
    return 'processing';
  }

  return success === true ? 'approved' : 'rejected';
}

export const paymentService = {
  /**
   * Detecta la marca de la tarjeta basándose en los primeros dígitos.
   */
  detectCardBrand(cardNumber: string): 'visa' | 'mastercard' | 'amex' | 'generic' {
    const cleanNumber = cardNumber.replace(/\s+/g, '');
    if (/^4/.test(cleanNumber)) return 'visa';
    if (/^(5[1-5]|2[2-7])/.test(cleanNumber)) return 'mastercard';
    if (/^3[47]/.test(cleanNumber)) return 'amex';
    return 'generic';
  },

  /**
   * Formatea el número de tarjeta en bloques de 4 dígitos (ej: 4532 8821 9910 8910).
   */
  formatCardNumber(val: string): string {
    const clean = val.replace(/\D/g, '').slice(0, 16);
    return clean.replace(/(\d{4})(?=\d)/g, '$1 ');
  },

  /**
   * Formatea la fecha de vencimiento (MM/AA).
   */
  formatExpiry(val: string): string {
    const clean = val.replace(/\D/g, '').slice(0, 4);
    if (clean.length >= 3) {
      return `${clean.slice(0, 2)}/${clean.slice(2)}`;
    }
    return clean;
  },

  /**
   * Genera las opciones de cuotas disponibles para Mercado Pago / Tarjetas de crédito.
   */
  calculateInstallments(totalAmount: number): InstallmentOption[] {
    const options: InstallmentOption[] = [
      {
        installments: 1,
        amountPerInstallment: Math.round(totalAmount * 100) / 100,
        totalAmount,
        hasInterest: false,
        interestText: 'Sin interés',
      },
      {
        installments: 3,
        amountPerInstallment: Math.round((totalAmount / 3) * 100) / 100,
        totalAmount,
        hasInterest: false,
        interestText: '3 cuotas sin interés',
      },
      {
        installments: 6,
        amountPerInstallment: Math.round((totalAmount / 6) * 100) / 100,
        totalAmount,
        hasInterest: false,
        interestText: '6 cuotas sin interés (Mercado Pago)',
      },
      {
        installments: 12,
        amountPerInstallment: Math.round(((totalAmount * 1.1) / 12) * 100) / 100,
        totalAmount: Math.round(totalAmount * 1.1 * 100) / 100,
        hasInterest: true,
        interestText: '10% de recargo bancario',
      },
    ];
    return options;
  },

  /**
   * Procesa el cobro contra el endpoint real del backend POST /payments/charge.
   * No aprueba pagos localmente si falla la conexión con el backend.
   */
  async processPayment(request: PaymentTransactionRequest): Promise<PaymentTransactionResponse> {
    const cleanCard = request.card?.cardNumber.replace(/\s+/g, '') || '';

    const payload = {
      amount: request.amount,
      currency: request.currency,
      email: request.payer.email,
      cardNumber: cleanCard,
      cvv: request.card?.cvv || '',
      expirationMonth: request.card?.expiryMonth || '',
      expirationYear: request.card?.expiryYear || '',
      cardHolder: request.card?.cardHolder || request.payer.fullName,
      installments: request.card?.installments || 1,
      orderReference: request.orderId,
      gateway: request.gateway,
      description: request.description,
    };

    try {
      const response = await api.post<BackendPaymentResponse>('/payments/charge', payload);
      const data = response.data;

      if (!data) {
        throw new Error('El servidor de pagos devolvió una respuesta vacía.');
      }

      const normalizedStatus = normalizePaymentStatus(data.status, data.paymentStatus, data.success);

      const normalizedResponse: PaymentTransactionResponse = {
        transactionId: data.transactionId || `TXN-${Date.now().toString(36).toUpperCase()}`,
        orderId: request.orderId,
        status: normalizedStatus,
        statusDetail:
          data.statusDetail ||
          data.message ||
          (normalizedStatus === 'approved'
            ? 'Transacción aprobada satisfactoriamente.'
            : 'La transacción fue rechazada por la pasarela de pago.'),
        gateway: request.gateway,
        amount: typeof data.amount === 'number' ? data.amount : request.amount,
        currency: (data.currency as 'PEN' | 'USD') || request.currency,
        authorizationCode: data.authorizationCode,
        createdAt: data.createdAt || new Date().toISOString(),
        installments: data.installments || request.card?.installments || 1,
        lastFourDigits: data.lastFourDigits || cleanCard.slice(-4) || undefined,
      };

      await this.saveTransaction(normalizedResponse);
      return normalizedResponse;
    } catch (error: any) {
      // Si el backend respondió con 4xx (datos inválidos / pago rechazado), devolver rechazo real
      if (error?.response && error.response.status >= 400 && error.response.status < 500) {
        const backendData = error.response.data as BackendPaymentResponse | undefined;
        const rejectedResponse: PaymentTransactionResponse = {
          transactionId: backendData?.transactionId || `TXN-ERR-${Date.now().toString(36).toUpperCase()}`,
          orderId: request.orderId,
          status: 'rejected',
          statusDetail:
            backendData?.statusDetail ||
            backendData?.message ||
            'El pago no pudo ser procesado. Verifica los datos ingresados.',
          gateway: request.gateway,
          amount: request.amount,
          currency: request.currency,
          createdAt: new Date().toISOString(),
          installments: request.card?.installments || 1,
          lastFourDigits: cleanCard.slice(-4) || undefined,
        };
        await this.saveTransaction(rejectedResponse);
        return rejectedResponse;
      }

      // Error de red o 5xx: no ocultar con simulación local
      const serverMessage = error?.response?.data?.message;
      throw new Error(
        serverMessage ||
          'No se pudo conectar con el servidor de pagos. Verifica que el backend esté disponible e intenta nuevamente.',
      );
    }
  },

  /**
   * Guarda el historial de transacciones en almacenamiento local.
   */
  async saveTransaction(txn: PaymentTransactionResponse): Promise<void> {
    try {
      const raw = await AsyncStorage.getItem(TRANSACTIONS_STORAGE_KEY);
      const list: PaymentTransactionResponse[] = raw ? JSON.parse(raw) : [];
      list.unshift(txn);
      await AsyncStorage.setItem(TRANSACTIONS_STORAGE_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn('[PaymentService]: Error al guardar transacción en AsyncStorage', e);
    }
  },

  /**
   * Recupera todas las transacciones locales guardadas.
   */
  async getTransactions(): Promise<PaymentTransactionResponse[]> {
    try {
      const raw = await AsyncStorage.getItem(TRANSACTIONS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },
};

export default paymentService;
