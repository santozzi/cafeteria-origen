import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  obtenerUsuarioActual,
  iniciarSesion,
  cerrarSesion,
  listarUsuarios,
  actualizarRolUsuario,
  obtenerReporteOrigen,
  probarConexionAdmin,
} from '../../src/public/js/admin-cliente.js';

describe('Cliente Admin GraphQL', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('realiza login, consulta usuarios y cambia rol', async () => {
    fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { login: { id: '1', email: 'admin@origen.ar', rol: 'ADMIN' } },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { usuarios: [{ id: '2', email: 'mozo@origen.ar', rol: 'MOZO' }] },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: { cambiarRol: { id: '2', email: 'mozo@origen.ar', rol: 'ADMIN' } },
        }),
      });

    const user = await iniciarSesion('admin@origen.ar', '1234');
    const usuarios = await listarUsuarios();
    const actualizado = await actualizarRolUsuario('2', 'ADMIN');

    expect(user.rol).toBe('ADMIN');
    expect(usuarios).toHaveLength(1);
    expect(actualizado.rol).toBe('ADMIN');
  });

  it('propaga FORBIDDEN cuando no tiene permisos de administración', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        errors: [{ message: 'Acceso denegado', extensions: { code: 'FORBIDDEN' } }],
      }),
    });

    await expect(obtenerReporteOrigen()).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Acceso denegado',
    });
  });

  it('soporta yo, logout y probarConexion', async () => {
    fetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { yo: null } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { probarConexion: true } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { logout: true } }) });

    expect(await obtenerUsuarioActual()).toBeNull();
    expect(await probarConexionAdmin('db')).toBe(true);
    expect(await cerrarSesion()).toBe(true);
  });
});
