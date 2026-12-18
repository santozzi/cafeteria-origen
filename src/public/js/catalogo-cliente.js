import { consultar } from './graphql.js';

export const OPERACIONES_CATALOGO = {
  catalogo: `
    query Catalogo($categoria: String, $busqueda: String) {
      productos(categoria: $categoria, busqueda: $busqueda) {
        id
        nombre
        categoria
        precio
        disponible
        imagenUrl
      }
    }
  `,
  crearPedido: `
    mutation CrearPedido($input: CrearPedidoInput!) {
      crearPedido(input: $input) {
        id
        estado
        total
      }
    }
  `,
  crearResena: `
    mutation CrearResena($input: CrearResenaInput!) {
      crearResena(input: $input) {
        id
        texto
        puntaje
      }
    }
  `,
};

function clonarCarrito(carrito) {
  return (carrito ?? []).map((item) => ({ ...item }));
}

function mapearItemsInput(carrito) {
  return carrito.map(({ productoId, cantidad }) => ({ productoId, cantidad }));
}

export async function obtenerCatalogo({ categoria = null, busqueda = null } = {}) {
  const data = await consultar(OPERACIONES_CATALOGO.catalogo, { categoria, busqueda });
  return data?.productos ?? [];
}

export async function enviarPedido(carrito, mesaId = null) {
  const copiaCarrito = clonarCarrito(carrito);
  const input = {
    mesaId: mesaId || null,
    items: mapearItemsInput(copiaCarrito),
  };

  try {
    const data = await consultar(OPERACIONES_CATALOGO.crearPedido, { input });
    return {
      ok: true,
      pedido: data.crearPedido,
      carrito: [],
      mensaje: `Pedido #${data.crearPedido.id} confirmado.`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err,
      carrito: copiaCarrito,
      mensaje: err.message,
    };
  }
}

export async function enviarResena(input) {
  const data = await consultar(OPERACIONES_CATALOGO.crearResena, { input });
  return data.crearResena;
}
