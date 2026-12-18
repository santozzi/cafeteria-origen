import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

function montarDomBarra() {
  document.body.innerHTML = `
    <p id="estado-actualizacion"></p>
    <section id="mensaje-error" hidden></section>
    <div id="lista-pendientes"></div>
    <div id="lista-preparacion"></div>
  `;
}

describe('Pantalla Cola de Barra', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    montarDomBarra();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('carga pedidos PENDIENTE y EN_PREPARACION y refresca cada 10 segundos', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const { variables } = JSON.parse(init.body);
      if (variables.estado === 'PENDIENTE') {
        return {
          ok: true,
          json: async () => ({
            data: {
              pedidos: [
                {
                  id: '10',
                  estado: 'PENDIENTE',
                  mesa: { id: '3', numero: 3 },
                  items: [{ cantidad: 2, producto: { nombre: 'Cortado' } }],
                },
              ],
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ data: { pedidos: [] } }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await import('../../src/public/js/barra.js');
    await vi.waitFor(() => {
      expect(document.getElementById('lista-pendientes').textContent).toContain(
        'Pedido #10 — Mesa 3'
      );
      expect(document.getElementById('lista-pendientes').textContent).toContain('2x Cortado');
    });

    const llamadasIniciales = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(llamadasIniciales);
  });

  it('avanza el estado de un pedido al hacer clic en su botón', async () => {
    let estadoPedido = 'PENDIENTE';
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const { query, variables } = JSON.parse(init.body);
      if (query.includes('CambiarEstadoPedido')) {
        estadoPedido = variables.estado;
        return {
          ok: true,
          json: async () => ({
            data: { cambiarEstadoPedido: { id: variables.id, estado: estadoPedido } },
          }),
        };
      }
      if (variables.estado === 'PENDIENTE') {
        return {
          ok: true,
          json: async () => ({
            data: {
              pedidos:
                estadoPedido === 'PENDIENTE'
                  ? [
                      {
                        id: '12',
                        estado: 'PENDIENTE',
                        mesa: { id: '1', numero: 1 },
                        items: [{ cantidad: 1, producto: { nombre: 'Espresso' } }],
                      },
                    ]
                  : [],
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          data: {
            pedidos:
              estadoPedido === 'EN_PREPARACION'
                ? [
                    {
                      id: '12',
                      estado: 'EN_PREPARACION',
                      mesa: { id: '1', numero: 1 },
                      items: [{ cantidad: 1, producto: { nombre: 'Espresso' } }],
                    },
                  ]
                : [],
          },
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    await import('../../src/public/js/barra.js');
    await vi.waitFor(() => {
      expect(document.querySelector('#lista-pendientes button')).not.toBeNull();
    });

    const btn = document.querySelector('#lista-pendientes button');
    btn.click();

    await vi.waitFor(() => {
      expect(document.getElementById('lista-preparacion').textContent).toContain(
        'Pedido #12 — Mesa 1'
      );
    });
  });
});
