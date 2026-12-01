import { runInSagaContext } from '../../saga-context/saga-context';
import { logMixin, urlSemQuery } from './logger.module';

describe('logMixin', () => {
  it('fora de saga não acrescenta campos de saga', () => {
    expect(logMixin()).not.toHaveProperty('sagaId');
  });

  it('dentro de saga inclui sagaId e correlationId', () => {
    const fields = runInSagaContext(
      { sagaId: 's1', correlationId: 'c1' },
      logMixin,
    );
    expect(fields).toMatchObject({ sagaId: 's1', correlationId: 'c1' });
  });
});

describe('urlSemQuery', () => {
  it('remove a query string (onde viaja o token de aprovação)', () => {
    expect(urlSemQuery('/aprovacao/confirmar?token=segredo&acao=aprovar')).toBe(
      '/aprovacao/confirmar',
    );
  });

  it('mantém URLs sem query', () => {
    expect(urlSemQuery('/health')).toBe('/health');
  });
});
