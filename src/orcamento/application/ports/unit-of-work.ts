// Porta de transação: tudo que o `fn` gravar (domínio e outbox) entra na mesma
// transação. Se `fn` lançar, nada é gravado (no adapter Prisma).
export abstract class UnitOfWork {
  abstract run<T>(fn: () => Promise<T>): Promise<T>;
}
