import { GraphQLError } from 'graphql';
import type { GraphqlContext, RolSesion } from '../contexto';

export function exigirSesion(ctx: GraphqlContext) {
  if (!ctx.usuario) {
    throw new GraphQLError('Debes iniciar sesión para realizar esta operación', {
      extensions: { code: 'UNAUTHENTICATED' },
    });
  }
  return ctx.usuario;
}

export function exigirRol(ctx: GraphqlContext, rolesPermitidos: RolSesion[]) {
  const usuario = exigirSesion(ctx);
  if (!rolesPermitidos.includes(usuario.rol)) {
    throw new GraphQLError('No tenés permisos para ejecutar esta acción', {
      extensions: { code: 'FORBIDDEN' },
    });
  }
  return usuario;
}