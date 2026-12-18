import type { UsuarioSesion } from '../tipos';
import {
  aRolGraphQL,
  crearErrorGraphQL,
  exigirRol,
  type RolGraphQL,
} from './seguridad';

const ROLES_PERSONAL: readonly RolGraphQL[] = ['ADMIN', 'BARISTA', 'MOZO'];

export function esPersonal(usuario: UsuarioSesion | null | undefined): boolean {
  if (!usuario) {
    return false;
  }
  const rol = aRolGraphQL(usuario.rol);
  return rol !== null && ROLES_PERSONAL.includes(rol);
}

export function exigirAutenticado(
  usuario: UsuarioSesion | null | undefined,
): UsuarioSesion {
  if (!usuario) {
    throw crearErrorGraphQL(
      'UNAUTHENTICATED',
      'Tenés que iniciar sesión para realizar esta operación',
    );
  }
  return usuario;
}

export function exigirAccesoPedido(
  usuario: UsuarioSesion | null | undefined,
  pedido: { cliente: string },
): UsuarioSesion {
  const actual = exigirAutenticado(usuario);
  if (esPersonal(actual)) {
    return actual;
  }
  if (pedido.cliente === actual.username) {
    return actual;
  }
  throw crearErrorGraphQL('FORBIDDEN', 'No tenés permisos para ver este pedido');
}

export function exigirAccesoPedidoMesa(
  usuario: UsuarioSesion | null | undefined,
  pedido: { cliente: string },
): UsuarioSesion {
  return exigirAccesoPedido(usuario, pedido);
}

export function exigirAccesoMesaPedidos(
  usuario: UsuarioSesion | null | undefined,
): UsuarioSesion {
  return exigirRol(usuario, ROLES_PERSONAL);
}

export function exigirAccesoListadoPedidos(
  usuario: UsuarioSesion | null | undefined,
): UsuarioSesion {
  return exigirRol(usuario, ROLES_PERSONAL);
}

export function exigirAccesoUsuario(
  usuario: UsuarioSesion | null | undefined,
  usuarioObjetivoId: number,
): UsuarioSesion {
  const actual = exigirAutenticado(usuario);
  if (aRolGraphQL(actual.rol) === 'ADMIN' || actual.id === usuarioObjetivoId) {
    return actual;
  }
  throw crearErrorGraphQL('FORBIDDEN', 'No tenés permisos para ver este usuario');
}

export function exigirAccesoReportes(
  usuario: UsuarioSesion | null | undefined,
): UsuarioSesion {
  return exigirRol(usuario, ['ADMIN']);
}