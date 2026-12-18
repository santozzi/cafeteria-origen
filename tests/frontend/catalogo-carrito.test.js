import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  obtenerCatalogo,
  enviarPedido,
  enviarResena,
} from '../../src/public/js/catalogo-cliente.js';

describe('Catálogo, carrito y reseñas', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('conserva el carrito si crearPedido falla', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        errors: [{ message: 'Mesa inexistente', extensions: { code: 'BAD_USER_INPUT' } }],
      }),
    });

    const carritoInicial = [{ productoId: '1', cantidad: 2 }];
    const resultado = await enviarPedido(carritoInicial, '999');

    expect(resultado.ok).toBe(false);
    expect(resultado.carrito).toEqual(carritoInicial);
    expect(resultado.mensaje).toBe('Mesa inexistente');
  });

  it('vacía el carrito si crearPedido se crea correctamente', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: { crearPedido: { id: '55', estado: 'PENDIENTE', total: 4500 } },
      }),
    });

    const resultado = await enviarPedido([{ productoId: '1', cantidad: 1 }], '2');

    expect(resultado.ok).toBe(true);
    expect(resultado.carrito).toEqual([]);
    expect(resultado.pedido.id).toBe('55');
  });

  it('obtiene productos filtrados y envía reseñas', async () => {
    fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { productos: [{ id: '1', nombre: 'Espresso' }] } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { crearResena: { id: '9', puntaje: 5, texto: 'Excelente' } },
        }),
      });

    const prods = await obtenerCatalogo({ categoria: 'CAFE', busqueda: 'Esp' });
    const resena = await enviarResena({ productoId: '1', puntaje: 5, texto: 'Excelente' });

    expect(prods).toHaveLength(1);
    expect(resena.id).toBe('9');
  });
});
