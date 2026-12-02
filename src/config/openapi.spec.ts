import { Test } from '@nestjs/testing';
import { criarDocumentoOpenApi } from './openapi';
import { AppModule } from '../app.module';

describe('criarDocumentoOpenApi', () => {
  it('documenta todas as rotas com tag, operação e resposta', async () => {
    process.env.MESSAGING_DRIVER = 'memory';
    process.env.LOG_LEVEL = 'silent';
    delete process.env.DATABASE_URL;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication();
    const doc = criarDocumentoOpenApi(app);
    await app.close();

    const rotas = Object.keys(doc.paths).sort();
    expect(rotas).toEqual([
      '/aprovacao/confirmar',
      '/aprovacao/processar',
      '/health/live',
      '/health/ready',
      '/orcamentos',
      '/orcamentos/{id}',
      '/webhooks/mercado-pago',
    ]);
    for (const [caminho, item] of Object.entries(doc.paths)) {
      for (const [metodo, op] of Object.entries(item)) {
        const operacao = op as {
          tags?: string[];
          summary?: string;
          responses?: object;
        };
        const nome = `${metodo} ${caminho}`;
        expect({ nome, tags: operacao.tags?.length }).toEqual({
          nome,
          tags: 1,
        });
        expect({ nome, resumo: Boolean(operacao.summary) }).toEqual({
          nome,
          resumo: true,
        });
        expect(Object.keys(operacao.responses ?? {}).length).toBeGreaterThan(0);
      }
    }
  });
});
