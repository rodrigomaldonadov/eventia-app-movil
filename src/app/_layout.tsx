import '@/global.css';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { EventiaHeader } from '@/components/eventia-header';
import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AuthProvider } from '@/hooks/use-auth';
import { CartProvider } from '@/hooks/use-cart';
import { PurchaseNotificationBanner } from '@/features/notifications/PurchaseNotificationBanner';
import { PurchaseNotificationProvider } from '@/features/notifications/PurchaseNotificationContext';

SplashScreen.preventAutoHideAsync();

/**
 * Layout raíz: Stack general de Eventia.
 * - `(tabs)`: Home/Catálogo, Entradas y Perfil.
 * - `event/[id]`: detalle de cada evento.
 * - `cart`: carrito de compras y selección de entradas.
 * - `login`: acceso.
 * - `register`: crear cuenta.
 */
export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <AuthProvider>
      <CartProvider>
        <PurchaseNotificationProvider>
          <ThemeProvider value={DarkTheme}>
            <StatusBar style="light" />
            <AnimatedSplashOverlay />
            <Stack screenOptions={{ header: () => <EventiaHeader /> }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="event/[id]" options={{ title: 'Detalle del evento', header: undefined }} />
              <Stack.Screen name="cart" options={{ title: 'Carrito de compras', header: undefined }} />
              <Stack.Screen name="checkout" options={{ title: 'Checkout seguro', header: undefined }} />
              <Stack.Screen name="payment" options={{ title: 'Pasarela de pago', header: undefined }} />
              <Stack.Screen name="login" options={{ headerShown: false }} />
              <Stack.Screen name="forgot-password" options={{ headerShown: false }} />
              <Stack.Screen name="register" options={{ title: 'Crear cuenta' }} />
              <Stack.Screen name="admin/dashboard" options={{ title: 'Dashboard Administrativo' }} />
              <Stack.Screen name="admin/events" options={{ title: 'Gestión de Eventos' }} />
              <Stack.Screen name="admin/event-form" options={{ title: 'Configurar Evento' }} />
              <Stack.Screen name="admin/users" options={{ title: 'Gestión de Usuarios' }} />
            </Stack>
            <PurchaseNotificationBanner />
          </ThemeProvider>
        </PurchaseNotificationProvider>
      </CartProvider>
    </AuthProvider>
  );
}
