import { consultar } from './graphql.js';

const INTERVALO_MS = 10_000;

const QUERY_PEDIDOS_POR_ESTADO = `
  query PedidosPorEstado($estado: EstadoPedido!) {
    pedidos(estado: $estado) {
      id
      estado
      mesa { id numero }
      items { cantidad producto { nombre } }
    }
  }
`;

const MUTATION_CAMBIAR_ESTADO = `
  mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!) {
    cambiarEstadoPedido(id: $id, estado: $estado) { id estado }
  }
`;

function obtenerElementosDom() {
  return {
    elPendientes: document.getElementById('lista-pendientes'),
    elPreparacion: document.getElementById('lista-preparacion'),
    elError: document.getElementById('mensaje-error'),
    elEstado: document.getElementById('estado-actualizacion'),
  };
}

function establecerError(elError, mensaje) {
  if (!elError) return;
  elError.textContent = mensaje;
  elError.hidden = !mensaje;
}

function crearListaItems(items) {
  const ul = document.createElement('ul');
  for (const item of items ?? []) {
    const li = document.createElement('li');
    li.textContent = `${item.cantidad}x ${item.producto?.nombre ?? 'Producto'}`;
    ul.appendChild(li);
  }
  return ul;
}

function crearTarjetaPedido(pedido, configuracion, onCambiarEstado) {
  const card = document.createElement('article');

  const h3 = document.createElement('h3');
  const mesaTexto = pedido.mesa?.numero ? `Mesa ${pedido.mesa.numero}` : 'Para llevar';
  h3.textContent = `Pedido #${pedido.id} — ${mesaTexto}`;
  card.appendChild(h3);

  card.appendChild(crearListaItems(pedido.items));

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = configuracion.textoBoton;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    await onCambiarEstado(pedido.id, configuracion.siguienteEstado, btn);
  });
  card.appendChild(btn);

  return card;
}

function renderizarColumna(contenedor, pedidos, configuracion, onCambiarEstado) {
  if (!contenedor) return;
  contenedor.replaceChildren();

  if (!pedidos.length) {
    const p = document.createElement('p');
    p.textContent = configuracion.textoVacio;
    contenedor.appendChild(p);
    return;
  }

  for (const pedido of pedidos) {
    contenedor.appendChild(crearTarjetaPedido(pedido, configuracion, onCambiarEstado));
  }
}

export async function cargarCola() {
  const { elPendientes, elPreparacion, elError, elEstado } = obtenerElementosDom();

  const onCambiarEstado = async (id, estado, btn) => {
    try {
      await consultar(MUTATION_CAMBIAR_ESTADO, { id, estado });
      await cargarCola();
    } catch (err) {
      establecerError(elError, err.message);
      btn.disabled = false;
    }
  };

  try {
    establecerError(elError, '');
    const [resPendientes, resPreparacion] = await Promise.all([
      consultar(QUERY_PEDIDOS_POR_ESTADO, { estado: 'PENDIENTE' }),
      consultar(QUERY_PEDIDOS_POR_ESTADO, { estado: 'EN_PREPARACION' }),
    ]);

    renderizarColumna(
      elPendientes,
      resPendientes?.pedidos ?? [],
      {
        siguienteEstado: 'EN_PREPARACION',
        textoBoton: 'Pasar a preparación',
        textoVacio: 'No hay pedidos pendientes.',
      },
      onCambiarEstado
    );

    renderizarColumna(
      elPreparacion,
      resPreparacion?.pedidos ?? [],
      {
        siguienteEstado: 'LISTO',
        textoBoton: 'Marcar como listo',
        textoVacio: 'No hay pedidos en preparación.',
      },
      onCambiarEstado
    );

    if (elEstado) {
      elEstado.textContent = `Última actualización: ${new Date().toLocaleTimeString('es-AR')}`;
    }
  } catch (err) {
    establecerError(elError, err.message);
  }
}

cargarCola();
setInterval(cargarCola, INTERVALO_MS);
