import { usarBanco } from './database';

describe('usarBanco', () => {
  it('usa o banco quando há DATABASE_URL', () => {
    expect(usarBanco({ DATABASE_URL: 'postgresql://x' })).toBe(true);
    expect(
      usarBanco({ DATABASE_URL: 'postgresql://x', NODE_ENV: 'production' }),
    ).toBe(true);
  });

  it('sem DATABASE_URL fora de produção usa memória', () => {
    expect(usarBanco({})).toBe(false);
    expect(usarBanco({ NODE_ENV: 'test' })).toBe(false);
  });

  it('em produção sem DATABASE_URL falha no boot com erro claro', () => {
    expect(() => usarBanco({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL é obrigatória/,
    );
    expect(() =>
      usarBanco({ NODE_ENV: 'production', DATABASE_URL: '' }),
    ).toThrow(/DATABASE_URL/);
  });
});
