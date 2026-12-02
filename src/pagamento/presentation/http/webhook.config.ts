export const WEBHOOK_CONFIG = Symbol('MERCADO_PAGO_WEBHOOK_CONFIG');

export type WebhookConfig = { secret?: string; producao: boolean };

export function lerConfigWebhook(
  env: NodeJS.ProcessEnv = process.env,
): WebhookConfig {
  return {
    secret: env.MERCADO_PAGO_WEBHOOK_SECRET || undefined,
    producao: env.NODE_ENV === 'production',
  };
}
