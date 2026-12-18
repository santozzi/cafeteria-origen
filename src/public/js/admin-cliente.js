import { consultar } from './graphql.js';

export const OPERACIONES_ADMIN = {
  yo: `
    query Yo {
      yo {
        id
        email
        rol
      }
    }
  `,
  login: `
    mutation Login($email: String!, $password: String!) {
      login(email: $email, password: $password) {
        id
        email
        rol
      }
    }
  `,
  logout: `
    mutation Logout {
      logout
    }
  `,
  usuarios: `
    query Usuarios {
      usuarios {
        id
        email
        rol
      }
    }
  `,
  cambiarRol: `
    mutation CambiarRol($usuarioId: ID!, $rol: RolUsuario!) {
      cambiarRol(usuarioId: $usuarioId, rol: $rol) {
        id
        email
        rol
      }
    }
  `,
  reportePorOrigen: `
    query ReportePorOrigen {
      reportePorOrigen {
        origen
        cantidadPedidos
        total
      }
    }
  `,
  probarConexion: `
    mutation ProbarConexion($objetivo: String!) {
      probarConexion(objetivo: $objetivo)
    }
  `,
};

export async function obtenerUsuarioActual() {
  const data = await consultar(OPERACIONES_ADMIN.yo);
  return data?.yo ?? null;
}

export async function iniciarSesion(email, password) {
  const data = await consultar(OPERACIONES_ADMIN.login, { email, password });
  return data?.login;
}

export async function cerrarSesion() {
  const data = await consultar(OPERACIONES_ADMIN.logout);
  return Boolean(data?.logout);
}

export async function listarUsuarios() {
  const data = await consultar(OPERACIONES_ADMIN.usuarios);
  return data?.usuarios ?? [];
}

export async function actualizarRolUsuario(usuarioId, rol) {
  const data = await consultar(OPERACIONES_ADMIN.cambiarRol, { usuarioId, rol });
  return data?.cambiarRol;
}

export async function obtenerReporteOrigen() {
  const data = await consultar(OPERACIONES_ADMIN.reportePorOrigen);
  return data?.reportePorOrigen ?? [];
}

export async function probarConexionAdmin(objetivo) {
  const data = await consultar(OPERACIONES_ADMIN.probarConexion, { objetivo });
  return Boolean(data?.probarConexion);
}
