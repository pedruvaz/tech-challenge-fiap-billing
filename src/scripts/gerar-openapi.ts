// Gera docs/openapi.json: sobe o app em memória (sem banco, fila nem
// Mercado Pago), monta o documento do Swagger e grava. Rode com
// `npm run openapi` (compila antes, para o plugin do Swagger do Nest entrar).
import './ambiente-openapi';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { criarDocumentoOpenApi } from '../config/openapi';

async function gerar(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  try {
    const documento = criarDocumentoOpenApi(app);
    const destino = resolve(
      process.cwd(),
      process.argv[2] ?? 'docs/openapi.json',
    );
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, `${JSON.stringify(documento, null, 2)}\n`);
    process.stdout.write(`OpenAPI gravado em ${destino}\n`);
  } finally {
    await app.close();
  }
}

void gerar();
