// Com DATABASE_URL: Postgres (Prisma). Sem: tudo em memória (dev e testes).
// Em produção a ausência é erro: subir em memória perderia orçamentos e
// outbox a cada restart, sem ninguém notar.
export function usarBanco(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.DATABASE_URL) return true;
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'DATABASE_URL é obrigatória com NODE_ENV=production: o serviço não sobe em memória em produção.',
    );
  }
  return false;
}
