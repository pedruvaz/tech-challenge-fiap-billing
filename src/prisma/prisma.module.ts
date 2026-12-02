import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

// Só é importado quando há DATABASE_URL (ver AppModule).
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
