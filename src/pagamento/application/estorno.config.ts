export const ESTORNO_CONFIG = Symbol('ESTORNO_CONFIG');

export type EstornoConfig = {
  maxTentativas: number;
  // Espera antes da 2ª tentativa; dobra a cada nova tentativa.
  backoffMs: number;
  // Injetável para os testes não esperarem.
  sleep: (ms: number) => Promise<void>;
};

function inteiroPositivo(valor: string | undefined, padrao: number): number {
  const n = Number(valor);
  return Number.isInteger(n) && n > 0 ? n : padrao;
}

export function lerConfigEstorno(
  env: NodeJS.ProcessEnv = process.env,
): EstornoConfig {
  return {
    maxTentativas: inteiroPositivo(env.ESTORNO_MAX_TENTATIVAS, 3),
    backoffMs: inteiroPositivo(env.ESTORNO_BACKOFF_MS, 500),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
