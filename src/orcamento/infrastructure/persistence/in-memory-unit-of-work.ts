import { Injectable } from '@nestjs/common';
import { UnitOfWork } from '../../application/ports/unit-of-work';

// Sem banco não há transação a abrir (nem rollback): só executa `fn`.
@Injectable()
export class InMemoryUnitOfWork extends UnitOfWork {
  run<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }
}
