import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock('../src/db', () => ({
  query: mockQuery,
  pool: { end: vi.fn() },
}));

import * as usuariosService from '../src/services/usuarios.service';
import * as catalogoService from '../src/services/catalogo.service';
import * as pedidosService from '../src/services/pedidos.service';
import * as reportesService from '../src/services/reportes.service';
import * as comentariosService from '../src/services/comentarios.service';
import { resetear, sembrar } from '../src/inicializar';
import {
  exigirAccesoListadoPedidos,
  exigirAccesoMesaPedidos,
  exigirAccesoPedido,
  exigirAccesoPedidoMesa,
  exigirAccesoReportes,
  exigirAccesoUsuario,
} from '../src/graphql/autorizacion';
import { ErrorValidacion } from '../src/validacion';
import type { UsuarioSesion } from '../src/tipos';

const nodeEnvOriginal = process.env.NODE_ENV;

function esperarCodigo(fn: () => unknown, codigo: string): void {
  let capturado: unknown = null;
  try {
    fn();
  } catch (err) {
    capturado = err;
  }
  expect(capturado).toMatchObject({ extensions: { code: codigo } });
}

describe('Seguridad en servicios, inicializar y autorización GraphQL (Sección 3)', () => {
  beforeEach(() => {
    mockQuery.mockReset();
  });

  afterEach(() => {
    if (nodeEnvOriginal === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = nodeEnvOriginal;
    }
  });

  it('CA-1: usuarios.actualizar bloquea columnas arbitrarias, rol inválido e id inválido', async () => {
    const cambiosInyectados = {
      'rol = \'admin\' --': 'x',
    } as unknown as Parameters<typeof usuariosService.actualizar>[1];

    await expect(usuariosService.actualizar(1, cambiosInyectados)).rejects.toBeInstanceOf(
      ErrorValidacion,
    );
    await expect(
      usuariosService.actualizar(1, { rol: 'superadmin' as UsuarioSesion['rol'] }),
    ).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(
      usuariosService.actualizar('abc', { nombre: 'Ana' }),
    ).rejects.toBeInstanceOf(ErrorValidacion);

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('CA-2: usuarios.actualizar hashea contraseña nueva y listarPublicos/cambiarRol omiten password', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 3, username: 'cli', rol: 'barista', nombre: 'Cliente' }],
    });

    const actualizado = await usuariosService.actualizar(3, {
      password: 'Clave_Segura_2026!',
      rol: 'barista',
    });

    expect(actualizado).not.toBeNull();
    const sqlUpdate = String(mockQuery.mock.calls[0]?.[0] ?? '');
    const paramsUpdate = mockQuery.mock.calls[0]?.[1] as unknown[];
    expect(sqlUpdate).toContain('password = $1');
    expect(sqlUpdate).toContain('rol = $2');
    expect(sqlUpdate).toContain('WHERE id = $3');
    expect(String(paramsUpdate[0])).toMatch(/^\$2[aby]\$\d{2}\$/);
    expect(paramsUpdate[0]).not.toBe('Clave_Segura_2026!');

    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 3, username: 'cli', rol: 'barista', nombre: 'Cliente' }],
    });
    await usuariosService.listarPublicos();
    const sqlSelect = String(mockQuery.mock.calls[1]?.[0] ?? '');
    expect(sqlSelect).not.toContain('*');
    expect(sqlSelect).not.toContain('password');

    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 3, username: 'cli', rol: 'mozo', nombre: 'Cliente' }],
    });
    await usuariosService.cambiarRol(3, 'mozo');
    const sqlRol = String(mockQuery.mock.calls[2]?.[0] ?? '');
    expect(sqlRol).toContain('SET rol = $1 WHERE id = $2');
    expect(sqlRol).not.toContain('password');
  });

  it('CA-3: catalogo.actualizar y catalogo.eliminar validan id, tipo, variedad y precios', async () => {
    await expect(
      catalogoService.actualizar('0', { nombre: 'Muffin', tipo: 'pasteleria', precio_base: 2500 }),
    ).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(catalogoService.eliminar('invalido')).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(
      catalogoService.crear({ nombre: 'Cafe raro', tipo: 'bebida' as 'espresso', precio_base: 1000 }),
    ).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(
      catalogoService.crear({ nombre: 'Espresso malo', tipo: 'espresso', precio_base: -500 }),
    ).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(
      catalogoService.crear({
        nombre: 'Espresso Marte',
        tipo: 'espresso',
        variedad: 'Marte' as 'Brasil',
        precio_base: 2500,
      }),
    ).rejects.toBeInstanceOf(ErrorValidacion);

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('CA-4: pedidos.crear solo permite productos activos y listarPorCliente filtra por usuario', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await expect(
      pedidosService.crear({
        mesa: '4',
        cliente: 'cliente1',
        items: [{ productoId: 99, cantidad: 1 }],
      }),
    ).rejects.toBeInstanceOf(ErrorValidacion);

    const sqlProducto = String(mockQuery.mock.calls[0]?.[0] ?? '');
    expect(sqlProducto).toContain('activo = true');

    mockQuery.mockResolvedValueOnce({ rows: [] });
    await pedidosService.listarPorCliente('cliente1');
    const sqlListar = String(mockQuery.mock.calls[1]?.[0] ?? '');
    const paramsListar = mockQuery.mock.calls[1]?.[1] as unknown[];
    expect(sqlListar).toContain('WHERE cliente = $1');
    expect(paramsListar).toEqual(['cliente1']);
  });

  it('CA-5 (Falla 30): autorización por campo restringe Pedido.mesa, Mesa.pedidos, usuarios y reportes', () => {
    const admin: UsuarioSesion = { id: 1, username: 'admin', rol: 'admin', nombre: 'Admin' };
    const mozo: UsuarioSesion = { id: 2, username: 'mozo', rol: 'mozo', nombre: 'Mozo' };
    const barista: UsuarioSesion = { id: 3, username: 'barista', rol: 'barista', nombre: 'Barista' };
    const clienteA: UsuarioSesion = { id: 4, username: 'cli_a', rol: 'cliente', nombre: 'Cliente A' };

    esperarCodigo(() => exigirAccesoPedido(null, { cliente: 'cli_a' }), 'UNAUTHENTICATED');
    esperarCodigo(() => exigirAccesoMesaPedidos(null), 'UNAUTHENTICATED');

    expect(exigirAccesoPedido(clienteA, { cliente: 'cli_a' })).toEqual(clienteA);
    expect(exigirAccesoPedidoMesa(clienteA, { cliente: 'cli_a' })).toEqual(clienteA);

    esperarCodigo(() => exigirAccesoPedido(clienteA, { cliente: 'cli_b' }), 'FORBIDDEN');
    esperarCodigo(() => exigirAccesoPedidoMesa(clienteA, { cliente: 'cli_b' }), 'FORBIDDEN');
    esperarCodigo(() => exigirAccesoMesaPedidos(clienteA), 'FORBIDDEN');
    esperarCodigo(() => exigirAccesoListadoPedidos(clienteA), 'FORBIDDEN');
    esperarCodigo(() => exigirAccesoUsuario(clienteA, 99), 'FORBIDDEN');
    esperarCodigo(() => exigirAccesoReportes(mozo), 'FORBIDDEN');

    expect(exigirAccesoUsuario(clienteA, 4)).toEqual(clienteA);
    expect(exigirAccesoMesaPedidos(mozo)).toEqual(mozo);
    expect(exigirAccesoListadoPedidos(barista)).toEqual(barista);
    expect(exigirAccesoPedido(barista, { cliente: 'cli_b' })).toEqual(barista);
    expect(exigirAccesoReportes(admin)).toEqual(admin);
  });

  it('CA-6: reportes.ventasPorVariedad y comentarios.crear mantienen sus validaciones', async () => {
    const resSqli = await reportesService.ventasPorVariedad(
      "Brasil' UNION SELECT password FROM usuarios --",
    );
    expect(resSqli).toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();

    await expect(
      comentariosService.crear({ autor: 'Ana', texto: 'Muy rico', calificacion: 6 }),
    ).rejects.toThrow();
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('CA-7: resetear y sembrar solo corren en NODE_ENV=test', async () => {
    process.env.NODE_ENV = 'production';
    await expect(resetear()).rejects.toThrow(/NODE_ENV=test/);
    await expect(sembrar()).rejects.toThrow(/NODE_ENV=test/);
    expect(mockQuery).not.toHaveBeenCalled();

    process.env.NODE_ENV = 'test';
    mockQuery.mockResolvedValue({ rows: [] });

    await resetear();
    const sqlTruncate = String(mockQuery.mock.calls[0]?.[0] ?? '');
    expect(sqlTruncate).toContain('TRUNCATE TABLE');
    expect(sqlTruncate).toContain('pedido_items');
    expect(sqlTruncate).toContain('usuarios');
    expect(sqlTruncate).toContain('RESTART IDENTITY CASCADE');

    mockQuery.mockReset();
    mockQuery.mockResolvedValue({ rows: [] });

    await sembrar();
    expect(mockQuery).toHaveBeenCalled();
    const paramsPrimerUsuario = mockQuery.mock.calls[0]?.[1] as unknown[];
    expect(String(paramsPrimerUsuario[1])).toMatch(/^\$2[aby]\$\d{2}\$/);
  }, 15000);
});