export const MERCADO_PAGO_CONFIG = Symbol('MERCADO_PAGO_CONFIG');

export type MercadoPagoConfig = {
  accessToken: string;
  notificationUrl?: string;
  sandbox: boolean;
  timeoutMs: number;
};

export function lerConfigMercadoPago(
  env: NodeJS.ProcessEnv = process.env,
): MercadoPagoConfig {
  const timeout = Number(env.MERCADO_PAGO_TIMEOUT_MS);
  return {
    accessToken: env.MERCADO_PAGO_ACCESS_TOKEN ?? '',
    notificationUrl: env.MERCADO_PAGO_NOTIFICATION_URL || undefined,
    sandbox: env.MERCADO_PAGO_SANDBOX === 'true',
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 10_000,
  };
}
