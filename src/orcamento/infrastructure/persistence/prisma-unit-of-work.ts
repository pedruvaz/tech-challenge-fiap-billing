import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { UnitOfWork } from '../../application/ports/unit-of-work';

@Injectable()
export class PrismaUnitOfWork extends UnitOfWork {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    return this.prisma.executarEmTransacao(fn);
  }
}
