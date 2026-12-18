import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { consultar, GraphQLError } from '../../src/public/js/graphql.js';

describe('Cliente GraphQL (consultar)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('envía POST a /graphql con operación nombrada y variables y devuelve data', async () => {
    const query = 'query Productos { productos { id nombre } }';
    const variables = { categoria: 'CAFE' };
    fetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ data: { productos: [{ id: '1', nombre: 'Flat White' }] } }),
    });

    const data = await consultar(query, variables);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ query, variables }),
    });
    expect(data).toEqual({ productos: [{ id: '1', nombre: 'Flat White' }] });
  });

  it('lanza GraphQLError cuando la respuesta trae errors aunque HTTP sea 200', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({
        data: null,
        errors: [{ message: 'No autorizado', extensions: { code: 'FORBIDDEN' } }],
      }),
    });

    await expect(consultar('query Usuarios { usuarios { id } }')).rejects.toMatchObject({
      name: 'GraphQLError',
      message: 'No autorizado',
      code: 'FORBIDDEN',
    });
  });

  it('lanza GraphQLError ante error de red', async () => {
    fetch.mockRejectedValue(new Error('Network down'));

    await expect(consultar('query Ping { yo { id } }')).rejects.toBeInstanceOf(GraphQLError);
  });
});
