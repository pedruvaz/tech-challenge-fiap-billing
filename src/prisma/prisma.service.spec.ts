import { PrismaService } from './prisma.service';

describe('PrismaService', () => {
  let service: PrismaService;

  beforeEach(() => {
    process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/db';
    service = new PrismaService();
  });

  it('fora de transação, client é o próprio serviço (não um tx)', () => {
    expect(service.client).toHaveProperty('$transaction');
  });

  it('dentro da transação, client é o tx e chamadas aninhadas reaproveitam a externa', async () => {
    const tx = { marcador: 'tx' };
    const spy = jest
      .spyOn(service, '$transaction')
      .mockImplementation((fn: (t: unknown) => Promise<unknown>) => fn(tx));

    const resultado = await service.executarEmTransacao(async () => {
      expect(service.client).toBe(tx);
      await service.executarEmTransacao(() => Promise.resolve());
      return 'ok';
    });

    expect(resultado).toBe('ok');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(service.client).not.toBe(tx);
  });

  it('conecta e desconecta no ciclo de vida', async () => {
    const conectar = jest.spyOn(service, '$connect').mockResolvedValue();
    const desconectar = jest.spyOn(service, '$disconnect').mockResolvedValue();
    await service.onModuleInit();
    await service.onModuleDestroy();
    expect(conectar).toHaveBeenCalled();
    expect(desconectar).toHaveBeenCalled();
  });
});
