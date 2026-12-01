import { createHmac, timingSafeEqual } from 'node:crypto';

export type EntradaAssinatura = {
  xSignature?: string;
  xRequestId?: string;
  dataId?: string;
  secret: string;
};

// Valida o header `x-signature` do Mercado Pago (`ts=...,v1=...`): HMAC-SHA256
// (hex) do manifesto `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`.
export function assinaturaValida(entrada: EntradaAssinatura): boolean {
  const { xSignature, xRequestId, dataId, secret } = entrada;
  if (!xSignature || !xRequestId || !dataId) return false;

  const partes = new Map<string, string>();
  for (const parte of xSignature.split(',')) {
    const [chave, ...valor] = parte.split('=');
    if (chave && valor.length > 0)
      partes.set(chave.trim(), valor.join('=').trim());
  }
  const ts = partes.get('ts');
  const v1 = partes.get('v1');
  if (!ts || !v1) return false;

  const esperado = calcularAssinatura({ dataId, xRequestId, ts, secret });
  const recebido = Buffer.from(v1, 'utf8');
  const calculado = Buffer.from(esperado, 'utf8');
  return (
    recebido.length === calculado.length && timingSafeEqual(recebido, calculado)
  );
}

export function calcularAssinatura(entrada: {
  dataId: string;
  xRequestId: string;
  ts: string;
  secret: string;
}): string {
  // O MP assina o id em minúsculas quando é alfanumérico.
  const id = /^[a-z0-9]+$/i.test(entrada.dataId)
    ? entrada.dataId.toLowerCase()
    : entrada.dataId;
  const manifesto = `id:${id};request-id:${entrada.xRequestId};ts:${entrada.ts};`;
  return createHmac('sha256', entrada.secret).update(manifesto).digest('hex');
}
